"""The scan summary: the best guess, how fast the disease can spread, when to spray and what the crop sells for.

Everything here is either measured (model scores, affected area), published (weather rules in the knowledge base,
AGMARKNET prices, the forecast) or a display convention of this application, which is named as such.
"""
from __future__ import annotations

import statistics
from collections import defaultdict

from ..errors import AppError
from . import knowledge, market, risk, weather

# A display convention of this application: the score above which a disease counts as matched well or very well.
HIGH, GOOD = 0.75, 0.5
# Bands of visible affected area, also a display convention. They are not yield-loss classes.
STAGES = ((5.0, "early"), (15.0, "moderate"), (float("inf"), "severe"))
SPREAD = {"high": "fast", "moderate": "medium", "low": "slow"}
HA_PER_ACRE_INV = 2.4710538  # acres in one hectare

# Our crop names -> AGMARKNET commodity names, checked against the live data on 2026-12-21. Crops without a mandi series are left out.
COMMODITY = {
    "apple": "Apple", "banana": "Banana", "bean": "Beans", "bell_pepper": "Capsicum", "cabbage": "Cabbage", "carrot": "Carrot", "cauliflower": "Cauliflower",
    "corn": "Maize", "cucumber": "Cucumbar(Kheera)", "eggplant": "Brinjal", "garlic": "Garlic", "ginger": "Ginger(Green)", "grape": "Grapes", "plum": "Plum",
    "potato": "Potato", "rice": "Paddy(Common)", "soybean": "Soyabean", "squash": "Pumpkin", "strawberry": "Strawberry", "tobacco": "Tobacco", "tomato": "Tomato",
    "wheat": "Wheat", "zucchini": "Squash(Chappal Kadoo)",
}

# General spraying conditions, used to suggest times. The product label always comes first.
SPRAY = dict(first_hour=6, last_hour=18, max_wind_kmh=15.0, max_temp_c=32.0, dry_hours_after=4, min_hours=2)


def _level(score: float, confirmed: bool) -> str:
    """A disease that only one model points to is never shown as a strong match, whatever its score."""
    if confirmed and score >= HIGH:
        return "high"
    return "good" if score >= (GOOD if confirmed else 0.6) else "possible"


def best_guess(reports: list[dict | None], taxonomy: dict) -> dict | None:
    """One answer for the whole scan: a confirmed disease if there is one, otherwise the disease the models score highest.

    Each label keeps its single highest score from any model; scores are compared, never averaged."""
    classes = taxonomy["classes"]
    confirmed: dict[str, float] = {}
    score: dict[str, float] = defaultdict(float)
    for r in reports:
        if not r or r.get("status") != "completed":
            continue
        for d in r.get("diseases") or []:
            confirmed[d["label"]] = max(confirmed.get(d["label"], 0.0), float(d.get("reliability") or 0))
        for g in r.get("regions") or []:
            for lab, conf in ((g.get("detector_label"), g.get("detector_confidence")), (g.get("classifier_label"), g.get("classifier_confidence"))):
                if lab in classes and conf:
                    score[lab] = max(score[lab], float(conf))
        w = r.get("image_classification")
        if w and not w.get("out_of_distribution"):
            for k in w.get("top_k") or []:
                if k["label"] in classes:
                    score[k["label"]] = max(score[k["label"]], float(k["confidence"]))
    for lab, rel in confirmed.items():
        score[lab] = max(score[lab], rel)
    if not score:
        return None

    def item(lab: str) -> dict:
        c = classes[lab]
        return dict(label=lab, crop=c["crop"], name=c["display_name"], healthy=bool(c["healthy"]), confidence=round(score[lab], 3))

    if confirmed:
        top = max(confirmed, key=lambda k: (confirmed[k], score[k]))
    else:
        top = max(score, key=score.get)
        sick = max((k for k in score if not classes[k]["healthy"]), key=score.get, default=None)
        # A close call between healthy and a disease is shown as the disease, so that the farmer looks at the plant again.
        if classes[top]["healthy"] and sick and score[sick] >= GOOD and score[sick] >= score[top] - 0.1:
            top = sick
    others = sorted((k for k in score if k != top and not classes[k]["healthy"]), key=score.get, reverse=True)
    out = item(top) | dict(confirmed=top in confirmed, level=_level(score[top], top in confirmed))
    out["runner_up"] = item(others[0]) if others and score[others[0]] >= 0.05 else None
    return out


def severity(reports: list[dict | None], label: str | None) -> dict:
    """The largest visible affected area across photos, for this disease where the model gives it per disease."""
    best = None
    for r in reports:
        seg = r and r.get("segmentation")
        if not seg:
            continue
        per = next((p.get("severity_percent") for p in seg.get("per_disease") or [] if p.get("label") == label), None)
        v = per if per is not None else seg.get("severity_percent")
        if v is not None:
            best = v if best is None else max(best, v)
    if best is None:
        return dict(percent=None, stage=None)
    return dict(percent=round(best, 1), stage=next(s for top, s in STAGES if best < top))


def spray_windows(hours: list[dict], rules: dict = SPRAY) -> dict:
    """Runs of daylight hours with light wind, no extreme heat and no rain in the hours that follow, so the spray can dry."""
    def ok(i: int) -> bool:
        h = hours[i]
        hour = int(h["time"][11:13])
        after = hours[i:i + rules["dry_hours_after"] + 1]
        return (rules["first_hour"] <= hour < rules["last_hour"] and h["wind_speed"] is not None and h["wind_speed"] <= rules["max_wind_kmh"]
                and h["temperature"] is not None and h["temperature"] <= rules["max_temp_c"] and len(after) > rules["dry_hours_after"]
                and all((x["rain_mm"] or 0) < 0.1 for x in after))
    windows, run_ = [], []
    for i in range(len(hours)):
        if ok(i) and (not run_ or hours[i]["time"][:10] == hours[run_[-1]]["time"][:10]):
            run_.append(i)
            continue
        if len(run_) >= rules["min_hours"]:
            windows.append(run_)
        run_ = [i] if ok(i) else []
    if len(run_) >= rules["min_hours"]:
        windows.append(run_)
    out = [dict(day=hours[w[0]]["time"][:10], start=hours[w[0]]["time"][11:16], end=f"{int(hours[w[-1]]['time'][11:13]) + 1:02d}:00", hours=len(w),
                max_wind_kmh=round(max(hours[i]["wind_speed"] for i in w), 1), max_temp_c=round(max(hours[i]["temperature"] for i in w), 1)) for w in windows]
    rain = next((h for h in hours if (h["rain_mm"] or 0) >= 0.5), None)
    return dict(windows=out[:6], next_rain=rain and dict(time=rain["time"], rain_mm=rain["rain_mm"]), rules=rules)


def prices(crop: str | None, state: str | None, district: str | None) -> dict:
    """Today's AGMARKNET modal prices for the crop: the farm's state first, all of India when the state has none today."""
    commodity = COMMODITY.get(crop or "")
    if not commodity:
        return dict(available=False, reason="no_mandi_series", crop=crop)
    try:
        recs, scope = (market.fetch(commodity, state), "state") if state else ([], "india")
        if not recs:
            recs, scope = market.fetch(commodity), "india"
    except AppError as e:
        return dict(available=False, reason=e.code, commodity=commodity, message=e.message)
    if not recs:
        return dict(available=False, reason="no_reports_today", commodity=commodity)
    day = max(r["arrival_date"] for r in recs)
    today = [r for r in recs if r["arrival_date"] == day]
    # Some mandis report obvious entry errors such as Rs 5 per quintal. Prices more than 5 times away from the middle price are left out.
    mid = statistics.median(r["modal_price"] for r in today)
    today = [r for r in today if mid / 5 <= r["modal_price"] <= mid * 5]
    near = sorted(today, key=lambda r: (not district or r["district"].lower() != district.lower(), not state or r["state"].lower() != state.lower(), abs(r["modal_price"] - mid)))
    modal = [r["modal_price"] for r in today]
    return dict(available=True, commodity=commodity, scope=scope, state=state if scope == "state" else None, arrival_date=day, unit="INR per quintal (100 kg)",
                median_modal=round(statistics.median(modal)), low_modal=round(min(modal)), high_modal=round(max(modal)), markets=len(today),
                nearby=[dict(market=r["market"], district=r["district"], state=r["state"], modal_price=r["modal_price"], min_price=r["min_price"], max_price=r["max_price"]) for r in near[:5]],
                source=market.SOURCE)


def _starting_loss(stage: str | None, spread: str | None) -> int:
    """A starting value for the spray calculator, which the farmer is asked to change. Not a yield-loss model."""
    base = {"early": 10, "moderate": 20, "severe": 35}.get(stage or "", 10)
    return max(5, min(60, base + {"fast": 10, "slow": -5}.get(spread or "", 0)))


def urgency(guess: dict | None, stage: str | None, spread: str | None) -> dict:
    """What to do first and when to look again. A display convention built from the stage and the weather."""
    if not guess or guess["healthy"]:
        return dict(level="none", check_again_days=7)
    if stage == "severe" or spread == "fast":
        return dict(level="act_now", check_again_days=2)
    if stage == "moderate" or spread == "medium":
        return dict(level="this_week", check_again_days=4)
    return dict(level="watch", check_again_days=7)


def build(scan: dict, farm: dict | None, taxonomy: dict) -> dict:
    reports = [i["report"] for i in scan["images"]]
    guess = best_guess(reports, taxonomy)
    label = guess and not guess["healthy"] and guess["label"]
    sev = severity(reports, label or None)
    entry = label and knowledge.entry(label)
    lat, lon, where = (scan["lat"], scan["lon"], "scan") if scan.get("lat") is not None else ((farm["lat"], farm["lon"], "farm") if farm else (None, None, None))

    out = dict(verdict=guess, severity=sev, location=where, weather=None, spread=None, recent=None, spray=None)
    if lat is not None:
        try:
            w = weather.daily(lat, lon)
            ahead = [d for d in w["days"] if d["day"] >= w["today"]]
            past = [d for d in w["days"] if d["day"] < w["today"]][-7:]
            rule = entry and entry.get("weather_rule")
            if label:
                out["spread"] = risk.assess(rule, ahead, 7) | dict(speed=None)
                out["spread"]["speed"] = SPREAD.get(out["spread"]["suitability"])
                out["recent"] = risk.assess(rule, past, 7) if len(past) >= 7 else dict(suitability="unavailable", reason="no_recent_weather")
            nxt = ahead[:3]
            out["weather"] = w["current"] | dict(rain_next_3_days_mm=round(sum(d["rainfall_mm"] for d in nxt), 1), humid_hours_today=ahead[0]["humid_hours"] if ahead else None)
            out["spray"] = spray_windows(weather.hours_ahead(lat, lon)["hours"])
        except AppError as e:
            out["weather_error"] = e.message

    speed = out["spread"] and out["spread"].get("speed")
    crop = (farm and farm.get("active_cycle") and farm["active_cycle"]["crop"]) or (guess and guess["crop"]) or scan.get("stated_crop")
    out["urgency"] = urgency(guess, sev["stage"], speed)
    out["market"] = prices(crop, farm and farm.get("state"), farm and farm.get("district"))
    out["farm"] = farm and dict(name=farm["name"], area_ha=round(farm["area_m2"] / 10000, 3) if farm.get("area_m2") else None, state=farm.get("state"), district=farm.get("district"),
                               usual_yield_q_per_acre=round(farm["usual_yield_kg_per_ha"] / 100 / HA_PER_ACRE_INV, 1) if farm.get("usual_yield_kg_per_ha") else None)
    out["crop"] = crop
    out["calculator"] = dict(starting_loss_percent=_starting_loss(sev["stage"], speed), starting_effectiveness_percent=70,
                             note="Both percentages are starting values for you to change. They are not measured from the photos.")
    return out
