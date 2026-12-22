"""Calculations checked against values worked out by hand."""
import math

import numpy as np
import pytest
from app.services import finance, knowledge, market, risk, weather
from shapely.geometry import box

FARM = box(0, 0, 400, 300)  # a 400 x 300 m field in metres


# ---------------------------------------------------------------- weather
def hourly(day, n=24, rh=95.0):
    return dict(time=[f"{day}T{h:02d}:00" for h in range(n)], temperature_2m=[10 + h / 2 for h in range(n)], relative_humidity_2m=[rh if h < 8 else 60 for h in range(n)], precipitation=[0.5] * n, wind_speed_10m=[10.0] * n, wind_direction_10m=[350 if h % 2 else 10 for h in range(n)])


def test_daily_aggregation():
    d = weather.aggregate(hourly("2026-07-01"), "2026-07-01")[0]
    assert d["temp_min"] == 10 and d["temp_max"] == 21.5 and d["humid_hours"] == 8 and d["rainfall_mm"] == 12 and d["kind"] == "forecast"
    assert min(d["wind_direction"], 360 - d["wind_direction"]) < 1  # north, not 180


def test_incomplete_day_is_left_out():
    assert weather.aggregate(hourly("2026-07-01", 15), "2026-07-01") == []


# ---------------------------------------------------------------- disease weather rules
def day(i, **k):
    return {**dict(day=f"2026-07-{i:02d}", temp_min=12, temp_max=25, temp_mean=20, humid_hours=0, humidity_mean=60, rainfall_mm=0), **k}


def test_two_day_rule_needs_consecutive_days():
    r = knowledge.entry("potato__late_blight")["weather_rule"]
    wet = dict(humid_hours=7)
    assert risk.assess(r, [day(1, **wet), day(2), day(3, **wet)], 3)["favourable_days"] == 0
    assert risk.assess(r, [day(1, **wet), day(2, **wet), day(3)], 3)["favourable_days"] == 2
    assert risk.assess(r, [day(1, temp_min=8, **wet), day(2, **wet), day(3)], 3)["favourable_days"] == 0


def test_wetness_table():
    r = knowledge.entry("apple__scab")["weather_rule"]
    f = [x["favourable"] for x in risk.assess(r, [day(1, temp_mean=20, humid_hours=6), day(2, temp_mean=6, humid_hours=17), day(3, temp_mean=6, humid_hours=18)], 3)["days"]]
    assert f[0] is False and f[1:] == [False, True]
    assert risk.assess(r, [day(i, temp_mean=35, humid_hours=24) for i in (1, 2, 3)], 3)["favourable_days"] == 0


def test_every_rule_in_the_knowledge_base_runs():
    days = [day(i, humid_hours=10) for i in range(1, 15)]
    for e in knowledge.all_entries():
        a = risk.assess(e["weather_rule"], days, 14)
        assert a["suitability"] in ("low", "moderate", "high") if e["weather_rule"] else a["reason"] == "no_weather_rule"


def test_short_forecast_is_unavailable():
    assert risk.assess(knowledge.entry("potato__late_blight")["weather_rule"], [day(1)], 7)["suitability"] == "unavailable"


# ---------------------------------------------------------------- spatial estimate
def test_interpolation_refuses_too_few_points():
    s = risk.idw_surface(np.array([[10, 10], [50, 50]]), np.array([1.0, 0.0]), FARM)
    assert not s["available"] and s["reason"] == "not_enough_observations"


def test_interpolation_of_a_real_gradient():
    g = np.array([(x, y) for x in range(40, 400, 80) for y in range(40, 300, 70)], float)
    s = risk.idw_surface(g, (g[:, 0] > 200).astype(float), FARM)
    assert s["available"] and s["rmse"] < s["baseline_rmse"]
    left = [c["value"] for c in s["cells"] if c["x"] < 60 and c["value"] is not None]
    right = [c["value"] for c in s["cells"] if c["x"] > 340 and c["value"] is not None]
    assert max(left) < 0.5 < min(right)


def test_interpolation_refuses_noise():
    g = np.array([(x, y) for x in range(40, 400, 80) for y in range(40, 300, 70)], float)
    v = np.array([(i // 4 + i % 4) % 2 for i in range(len(g))], float)  # a checkerboard: neighbours always differ
    assert risk.idw_surface(g, v, FARM)["reason"] == "no_spatial_pattern"


# ---------------------------------------------------------------- finance
def test_finance_by_hand():
    r = finance.calculate(finance.PlanInput(area_ha=2, yield_kg_per_ha=10000, price_per_kg=15, seed=10000, fertilizer=20000, labour=40000, irrigation=5000, treatment=6000, other=4000, assumed_loss_percent=30, assumed_effectiveness_percent=80))
    assert r["expected"] == dict(yield_kg=20000, revenue=300000, production_cost=85000, profit=215000, cost_per_kg=4.25, break_even_price=4.25)
    assert r["scenarios"]["disease_untreated"]["profit"] == 14000 * 15 - 79000
    assert r["scenarios"]["disease_treated"]["yield_kg"] == pytest.approx(18800)
    assert r["treatment"]["loss_avoided_kg"] == pytest.approx(4800) and r["treatment"]["net_benefit"] == pytest.approx(66000)
    assert r["break_even_yield_kg"] == pytest.approx(5666.67) and math.isclose(r["treatment"]["break_even_effectiveness_percent"], 6.7, abs_tol=0.05)


def test_finance_without_price_has_no_break_even():
    r = finance.calculate(finance.PlanInput(area_ha=1, yield_kg_per_ha=0, price_per_kg=0, seed=100))
    assert r["break_even_yield_kg"] is None and r["expected"]["cost_per_kg"] is None


# ---------------------------------------------------------------- knowledge and market
def test_knowledge_is_sourced_and_doses_come_only_from_the_approved_list():
    import re
    notes = {"approved", "leaf_spot", "none", "virus", "vector", "antibiotic", "chilli", "cucurbit"}
    for e in knowledge.all_entries():
        assert e["sources"] and all(s["url"].startswith("https://") for s in e["sources"])
        # management and prevention text never carries a dose; sprays and doses live only in the approved-use list
        text = " ".join([*e["cultural"], *e["prevention"]]).lower()
        assert not re.search(r"\b\d+(\.\d+)?\s?(g|ml|kg|l)\s?(/|per)", text), e["id"]
        c = e["chemical"]
        assert c["note"] in notes and c["reference_url"].startswith("https://ppqs.gov.in/") and "30.09.2026" in c["list"], e["id"]
        assert bool(c["sprays"]) == (c["note"] in {"approved", "leaf_spot", "vector", "chilli", "cucurbit"}), e["id"]
        for sp in c["sprays"]:
            assert sp["unit"] in {"g", "ml"} and sp["basis"] in {"ha", "tree", "conc"} and re.fullmatch(r"\d+(\.\d+)?(-\d+(\.\d+)?)?", sp["per_litre"]), (e["id"], sp)
            assert re.search(r"\d+(\.\d+)?\s?%", sp["product"]), (e["id"], sp)  # the formulation strength, as on the label


def test_crop_names_used_by_farmers():
    assert knowledge.crop_key("Maize") == "corn" and knowledge.for_crop("Capsicum") and knowledge.for_crop("Tomato")


def test_every_disease_has_complete_hindi_and_kannada_text():
    english = {e["id"]: e for e in knowledge.all_entries()}
    for e in english.values():
        assert set(e.get("translations", {})) == {"hi", "kn"}, e["id"]
        for lang, t in e["translations"].items():
            assert t["disease_name"] and t["chemical"] and t["note"], (e["id"], lang)
            assert bool(t.get("weather")) == bool((e.get("weather_rule") or {}).get("text")), (e["id"], lang)
    # a translation that drops or adds a point is caught
    broken = {"entries": {"tomato__early_blight": {**english["tomato__early_blight"]["translations"]["hi"], "symptoms": ["one"]}}}
    broken["entries"]["tomato__early_blight"] = {k: v for k, v in broken["entries"]["tomato__early_blight"].items() if k not in ("chemical", "region", "note")}
    assert knowledge.translation_problems(english, "hi", broken) == ["hi: tomato__early_blight.symptoms has 1 points, English has 2"]
    assert knowledge.translation_problems(english, "hi", {"entries": {"made_up": {}}}) == ["hi: made_up has no English entry"]


def test_market_record_parsing():
    ok = dict(state="Karnataka", district="Mandya", market="Mandya", commodity="Tomato", variety="Local", arrival_date="18/12/2026", min_price="900", max_price="1500", modal_price="1200")
    assert market.parse(ok)["modal_price"] == 1200.0 and str(market.parse(ok)["arrival_date"]) == "2026-12-18"
    assert market.parse({**ok, "modal_price": "NR"}) is None and market.parse({**ok, "arrival_date": ""}) is None


# ---------------------------------------------------------------- report
def test_report_states_the_strongest_support_for_each_disease():
    from app.services import reports
    im = lambda *d: dict(report=dict(diseases=[dict(label=x, agreement=a) for x, a in d]))  # noqa: E731
    scan = dict(images=[im(("b", "classifier_only"), ("a", "detector_only")), im(("b", "both_models")), dict(report=None)])
    assert list(reports._found(scan).items()) == [("a", "detector_only"), ("b", "both_models")]


# ---------------------------------------------------------------- scan summary
def _tax():
    return {"classes": {"tomato__early_blight": dict(crop="tomato", healthy=False, display_name="Early blight"), "tomato__late_blight": dict(crop="tomato", healthy=False, display_name="Late blight"),
                        "tomato__healthy": dict(crop="tomato", healthy=True, display_name="Healthy")}}


def _rep(diseases=(), regions=(), top=()):
    return dict(status="completed", diseases=[dict(label=a, reliability=b) for a, b in diseases], regions=[dict(detector_label=a, detector_confidence=b, classifier_label=c, classifier_confidence=d) for a, b, c, d in regions],
                image_classification=dict(out_of_distribution=False, top_k=[dict(label=a, confidence=b) for a, b in top]) if top else None)


def test_best_guess_prefers_a_disease_both_models_confirmed():
    from app.services import scan_plan as sp
    g = sp.best_guess([_rep([("tomato__early_blight", 0.8)], [("tomato__early_blight", 0.6, "tomato__early_blight", 0.8)], [("tomato__late_blight", 0.85)]), None], _tax())
    assert g["label"] == "tomato__early_blight" and g["confirmed"] and g["confidence"] == 0.8 and g["level"] == "high" and g["runner_up"]["label"] == "tomato__late_blight"


def test_best_guess_without_agreement_still_gives_an_answer_but_never_a_strong_one():
    from app.services import scan_plan as sp
    g = sp.best_guess([_rep([], [("tomato__early_blight", 0.5, "tomato__late_blight", 0.95)])], _tax())
    assert g["label"] == "tomato__late_blight" and not g["confirmed"] and g["level"] == "good" and g["runner_up"]["label"] == "tomato__early_blight"
    assert sp.best_guess([_rep([], [("tomato__early_blight", 0.4, None, None)])], _tax())["level"] == "possible"


def test_best_guess_healthy_and_close_calls():
    from app.services import scan_plan as sp
    assert sp.best_guess([_rep(top=[("tomato__healthy", 0.9), ("tomato__late_blight", 0.05)])], _tax())["healthy"]
    assert sp.best_guess([_rep(top=[("tomato__healthy", 0.6), ("tomato__late_blight", 0.55)])], _tax())["label"] == "tomato__late_blight"
    assert sp.best_guess([dict(status="rejected"), None], _tax()) is None


def test_severity_bands_take_the_worst_photo():
    from app.services import scan_plan as sp
    seg = lambda v: dict(segmentation=dict(severity_percent=v, per_disease=[]))  # noqa: E731
    assert sp.severity([seg(3.0), seg(12.0), None], "x") == dict(percent=12.0, stage="moderate")
    assert sp.severity([seg(None)], "x") == dict(percent=None, stage=None)
    assert sp.severity([dict(segmentation=dict(severity_percent=40.0, per_disease=[dict(label="x", severity_percent=2.0)]))], "x")["stage"] == "early"


def _hours(day="2026-12-22", rain=(), wind=8.0, start=0, n=24):
    return [dict(time=f"{day}T{h:02d}:00", temperature=25.0, humidity=60, rain_mm=1.0 if h in rain else 0.0, wind_speed=wind) for h in range(start, start + n)]


def test_spray_windows_avoid_night_rain_and_wind():
    from app.services import scan_plan as sp
    w = sp.spray_windows(_hours())
    assert [(x["start"], x["end"], x["hours"]) for x in w["windows"]] == [("06:00", "18:00", 12)] and w["next_rain"] is None
    w = sp.spray_windows(_hours(rain=(12,)))  # spray must stay dry for 4 hours, so 08:00 to 12:00 is lost
    assert [(x["start"], x["end"]) for x in w["windows"]] == [("06:00", "08:00"), ("13:00", "18:00")] and w["next_rain"]["time"].endswith("12:00")
    assert sp.spray_windows(_hours(wind=22.0))["windows"] == []
    two = sp.spray_windows(_hours() + _hours("2026-12-23"))["windows"]
    assert [x["day"] for x in two] == ["2026-12-22", "2026-12-23"]


def test_mandi_prices_fall_back_to_india_and_report_problems(monkeypatch):
    from datetime import date

    from app.errors import not_configured
    from app.services import scan_plan as sp
    rec = lambda m, d, p, day=21: dict(market=m, district=d, state="Karnataka", arrival_date=date(2026, 12, day), modal_price=p, min_price=p - 100, max_price=p + 100)  # noqa: E731
    calls = []
    monkeypatch.setattr(market, "fetch", lambda c, s=None, d=None: calls.append((c, s)) or ([rec("A", "Kolar", 1000), rec("B", "Mandya", 2000), rec("C", "Mysuru", 1600), rec("Typo", "Hassan", 5), rec("Old", "Mandya", 9000, 20)] if s else []))
    p = sp.prices("tomato", "Karnataka", "Mandya")
    assert p["available"] and p["commodity"] == "Tomato" and p["median_modal"] == 1600 and p["markets"] == 3 and p["nearby"][0]["market"] == "B" and p["scope"] == "state"
    monkeypatch.setattr(market, "fetch", lambda c, s=None, d=None: [] if s else [rec("X", "Pune", 1200)])
    assert sp.prices("corn", "Kerala", None)["scope"] == "india"
    assert sp.prices("maple", "Karnataka", None) == dict(available=False, reason="no_mandi_series", crop="maple")

    def off(*_a, **_k):
        raise not_configured("Market prices", "Set the key.")
    monkeypatch.setattr(market, "fetch", off)
    assert sp.prices("tomato", None, None)["reason"] == "not_configured"


def test_urgency_and_starting_values():
    from app.services import scan_plan as sp
    sick, well = dict(healthy=False), dict(healthy=True)
    assert sp.urgency(sick, "early", "fast") == dict(level="act_now", check_again_days=2)
    assert sp.urgency(sick, "moderate", "slow")["level"] == "this_week" and sp.urgency(sick, "early", "slow")["level"] == "watch"
    assert sp.urgency(well, "severe", "fast")["level"] == "none" and sp.urgency(None, None, None)["level"] == "none"
    assert sp._starting_loss("severe", "fast") == 45 and sp._starting_loss(None, "slow") == 5


def test_every_crop_with_advice_has_a_mandi_series():
    from app.services import scan_plan as sp
    assert {e["crop"] for e in knowledge.all_entries()} <= set(sp.COMMODITY)


# ---------------------------------------------------------------- best mandi
def test_mandi_names_for_the_place_search():
    from app.services import mandis
    assert mandis.names_to_try("Binny Mill (F&V), Bangalore") == ["Binny Mill", "Bangalore"]
    assert mandis.names_to_try("Hosur(Uzhavar Sandhai )") == ["Hosur"]
    assert mandis.names_to_try("APMC Kolhapur") == ["Kolhapur"]
    assert mandis.names_to_try("Guramkonda Sub-yard of AMC Valmikipuram") == ["Guramkonda Valmikipuram"]
    assert mandis.district_names("Bengaluru South") == ["Bengaluru South", "Bengaluru"]
    assert round(mandis.km(12.97, 77.59, 13.14, 78.13)) == 61  # Bengaluru to Kolar: 19 km north and 58 km east


def test_best_mandi_prices_and_distances(monkeypatch):
    from datetime import date

    from app.services import mandis

    def rec(name, district, state, price, day=21):
        return dict(market=name, district=district, state=state, arrival_date=date(2026, 12, day), modal_price=float(price), min_price=price - 200.0, max_price=price + 300.0, variety="Local")
    feeds = {"Karnataka": [rec("Kolar APMC", "Kolar", "Karnataka", 1000), rec("Kolar APMC", "Kolar", "Karnataka", 1200), rec("Typo APMC", "Kolar", "Karnataka", 9),
                           rec("Old APMC", "Mandya", "Karnataka", 3000, day=10), rec("Lost APMC", "Nowhere", "Karnataka", 1500)],
             "Tamil Nadu": [rec("Hosur(Uzhavar Sandhai )", "Krishnagiri", "Tamil Nadu", 2200), rec("Far APMC", "Kanyakumari", "Tamil Nadu", 2600)]}
    monkeypatch.setattr(mandis.market, "fetch", lambda c, s=None, d=None: feeds.get(s, []))
    places = {"kolar|karnataka": (13.14, 78.13, True), "hosur|tamilnadu": (12.74, 77.83, True), "krishnagiri|tamilnadu": (12.52, 78.21, False), "kanyakumari|tamilnadu": (8.08, 77.55, False),
              "far|tamilnadu": (12.9, 78.1, True)}  # a namesake village near the farm, 500 km from Kanyakumari district
    monkeypatch.setattr(mandis, "locate", lambda names, state, district=None: next((places[k] for n in names if (k := f"{mandis._norm(n)}|{mandis._norm(state)}") in places), None))
    r = mandis.best("tomato", "karnataka", 13.0, 78.0)
    by = {m["market"]: m for m in r["markets"]}
    assert r["available"] and r["home_state"] == "Karnataka" and r["states"][:2] == ["Karnataka", "Tamil Nadu"]
    assert "Typo APMC" not in by and "Old APMC" not in by          # entry error and an old report are left out
    assert "Far APMC" not in by                                   # Kanyakumari is beyond the reach
    assert by["Kolar APMC"]["modal_price"] == 1100 and by["Kolar APMC"]["located"] == "town"  # two reports of one mandi become one row
    assert by["Kolar APMC"]["road_km"] == round(mandis.km(13.0, 78.0, 13.14, 78.13) * mandis.ROAD_FACTOR)
    assert by["Lost APMC"]["road_km"] is None and r["markets"][-1]["market"] == "Lost APMC"  # unknown distances last
    assert r["markets"][0]["road_km"] <= r["markets"][1]["road_km"]
    assert mandis.best("no_such_crop", "Karnataka", None, None) == dict(available=False, reason="no_mandi_series", crop="no_such_crop")
    nowhere = mandis.best("tomato", "Karnataka", None, None)
    assert nowhere["origin"] is False and all(m["road_km"] is None for m in nowhere["markets"])


def test_place_search_keeps_to_the_state(monkeypatch):
    from app.services import mandis

    class R:
        def raise_for_status(self): pass
        def json(self): return {"results": [dict(name="Kolar", admin1="Madhya Pradesh", latitude=23.1, longitude=77.4, feature_code="PPL", population=90000),
                                            dict(name="Kolar Hill", admin1="Karnataka", latitude=13.15, longitude=78.1, feature_code="MT"),
                                            dict(name="Kolar", admin1="Karnataka", latitude=13.14, longitude=78.13, feature_code="PPL", population=140000)]}
    monkeypatch.setattr(mandis, "_client", lambda: type("C", (), {"get": lambda self, *a, **k: R()})())
    assert mandis.geocode("Kolar", "Karnataka") == (13.14, 78.13, False)
    assert mandis.geocode("Kolar", "Kerala") is None


def test_place_search_prefers_the_mandis_district(monkeypatch):
    from app.services import mandis

    class R:
        def raise_for_status(self): pass
        def json(self): return {"results": [dict(name="Pudukottai", admin1="Tamil Nadu", admin2="Krishnagiri", latitude=12.6, longitude=78.0, feature_code="PPL", population=9000),
                                            dict(name="Pudukkottai", admin1="Tamil Nadu", admin2="Pudukkottai district", latitude=10.38, longitude=78.82, feature_code="PPLA2", population=8000)]}
    monkeypatch.setattr(mandis, "_client", lambda: type("C", (), {"get": lambda self, *a, **k: R()})())
    assert mandis.geocode("Pudukottai", "Tamil Nadu", "Pudukkottai") == (10.38, 78.82, True)
    assert mandis.geocode("Pudukottai", "Tamil Nadu") == (12.6, 78.0, False)
    assert mandis.geocode("Pudukottai", "Tamil Nadu", "Salem") == (12.6, 78.0, False)  # found, but not known to be in the district


def test_spelling_tolerant_place_names():
    from app.services import mandis
    assert mandis.skeleton("Virudhunagar") == mandis.skeleton("Virudunagar") and mandis.skeleton("Pudukkottai district") == mandis.skeleton("Pudukottai")
    assert mandis.skeleton("Chittor") == mandis.skeleton("Chittoor") and mandis.skeleton("Kolar") != mandis.skeleton("Mandya")
    assert mandis.spellings("Virudhunagar") == ["Virudhunagar", "Virudunagar"] and mandis.spellings("Kolar") == ["Kolar"]


def test_a_town_outside_its_district_is_not_trusted(monkeypatch):
    from datetime import date

    from app.services import mandis
    monkeypatch.setattr(mandis.market, "fetch", lambda c, s=None, d=None: [dict(market="Sathur(Uzhavar Sandhai )", district="Virudhunagar", state="Karnataka",
                                                                                 arrival_date=date(2026, 12, 21), modal_price=2000.0, min_price=None, max_price=None)] if s == "Karnataka" else [])
    # The place search finds a Sathur 60 km from the farm but in another district, and does not find the district itself.
    monkeypatch.setattr(mandis, "locate", lambda names, state, district=None: (13.2, 78.6, False) if district else None)
    m = mandis.best("tomato", "Karnataka", 13.137, 78.13)["markets"][0]
    assert m["road_km"] is None and m["located"] is None


# ---------------------------------------------------------------- chat helper
def test_chat_finds_diseases_named_in_any_language():
    from app.services import chat
    assert [e["id"] for e in chat.find_diseases("how to treat early blight in potato")] == ["potato__early_blight"]
    assert [e["id"] for e in chat.find_diseases("टमाटर में पछेती झुलसा का इलाज")] == ["tomato__late_blight"]
    assert [e["id"] for e in chat.find_diseases("ಟೊಮೆಟೊದಲ್ಲಿ ತಡವಾದ ಅಂಗಮಾರಿಗೆ ಏನು ಮಾಡಬೇಕು?")] == ["tomato__late_blight"]
    assert {e["id"] for e in chat.find_diseases("early blight")} == {"tomato__early_blight", "potato__early_blight"}  # no crop named: both
    assert chat.find_diseases("what is the price of onion today") == []
    assert chat.find_diseases("my tomato leaves have brown rings") == []  # a description goes to the model
    assert chat.crops_in("ನನ್ನ ಮೆಕ್ಕೆಜೋಳದ ಎಲೆಗಳು") == ["corn"]


def test_chat_prompt_forbids_doses_and_names_the_language():
    from app.services import chat
    p = chat.system_prompt("kn")
    assert "Kannada" in p and "Never name a pesticide" in p and p.startswith(chat.BASE_PROMPT)
    assert "Late blight" in chat.crop_notes(["tomato"]) and chat.crop_notes(["onion"]) == ""


# ---------------------------------------------------------------- alerts
def test_weather_alerts_take_the_first_day_over_each_limit():
    from app.services import alerts
    day = lambda d, rain=0.0, tmax=30.0, tmin=20.0: dict(day=d, rainfall_mm=rain, temp_max=tmax, temp_min=tmin)
    out = dict(alerts.weather_alerts([day("2026-12-23"), day("2026-12-24", rain=80.4, tmax=41.2), day("2026-12-25", rain=120.0, tmin=1.0)]))
    assert out == {"heavy_rain": dict(date="2026-12-24", value=80), "heat": dict(date="2026-12-24", value=41), "frost": dict(date="2026-12-25", value=1)}
    assert alerts.weather_alerts([day("2026-12-23", rain=64.0)]) == []  # below the IMD heavy-rain class


def test_satellite_helpers():
    from datetime import date
    import numpy as np
    from app.services import satellite as sat
    ring = [[76.8301, 12.5201], [76.8311, 12.5201], [76.8311, 12.5211], [76.8301, 12.5211], [76.8301, 12.5201]]
    assert sat.utm_epsg(76.83, 12.52) == 32643 and sat.utm_epsg(-70, -30) == 32719
    g = sat.grid(ring, 32643)
    assert g["x0"] % 10 == 0 and g["y1"] % 10 == 0 and 20 <= g["width"] <= 26
    m = sat.field_mask(g)
    assert 100 <= m.sum() <= 140  # about 1.2 ha of 10 m squares
    # one image per day: the clearer one
    it = lambda i, d, cc: {"id": i, "properties": {"datetime": f"{d}T05:00:00Z", "platform": "sentinel-2a", "eo:cloud_cover": cc}, "assets": {k: {"href": k} for k in (*sat.BANDS, "scl")}}  # noqa: E731
    p = sat.pick([it("S2A_43PGP_20261201_0_L2A", "2026-12-01", 50), it("S2A_43PGQ_20261201_0_L2A", "2026-12-01", 10), it("S2A_43PGP_20261121_0_L2A", "2026-11-21", 0)])
    assert [s["id"] for s in p] == ["S2A_43PGQ_20261201_0_L2A", "S2A_43PGP_20261121_0_L2A"]
    # passes repeat every 10 days per satellite track
    nxt = sat.next_passes([("sentinel-2a", date(2026, 12, 1)), ("sentinel-2b", date(2026, 12, 6))], date(2026, 12, 10))
    assert nxt[:3] == [{"date": "2026-12-11", "platform": "sentinel-2a"}, {"date": "2026-12-16", "platform": "sentinel-2b"}, {"date": "2026-12-21", "platform": "sentinel-2a"}]
    assert sat.next_passes([("sentinel-2a", date(2026, 1, 1))], date(2026, 12, 10)) == []  # too old to trust
    # trend: needs 3 clear readings over 10+ days; the estimate widens further ahead
    assert sat.trend([(date(2026, 12, 1), 0.5), (date(2026, 12, 5), 0.52)], date(2026, 12, 10)) is None
    tr = sat.trend([(date(2026, 11, 20), 0.70), (date(2026, 11, 30), 0.62), (date(2026, 12, 10), 0.55)], date(2026, 12, 10))
    assert tr["direction"] == "down" and tr["per_week"] < -0.02
    widths = [p["high"] - p["low"] for p in tr["projection"]]
    assert widths == sorted(widths) and tr["projection"][0]["date"] == "2026-12-10"
    # change map: share of the field better or worse
    a, b = np.full((4, 4), 0.5), np.full((4, 4), 0.5)
    b[:2] = 0.7
    b[3, 3] = np.nan
    ch = sat.change(a, b, np.ones((4, 4), bool))
    assert ch["pixels"] == 15 and ch["improved"] == round(8 / 15, 4) and ch["declined"] == 0
    # colours: low vigour red, high green; no reading striped grey
    rgb = sat.colourize(np.array([[-0.1, 0.9]]), *sat.NDVI_RANGE, sat.VIGOUR)
    assert rgb[0, 0, 0] > rgb[0, 0, 1] and rgb[0, 1, 1] > rgb[0, 1, 0]
    png = sat.render(np.zeros((g["height"], g["width"], 3), "uint8"), m, g, show=np.ones(m.shape, bool), context=np.zeros((g["height"], g["width"], 3), "uint8"))
    assert png[:4] == b"\x89PNG"
