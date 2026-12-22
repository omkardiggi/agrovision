"""API against a real PostGIS database with the real migrations and row-level security."""
import json
import uuid

import jwt
import psycopg
import pytest
from conftest import BOUNDARY, SECRET, leaf_photo, token


def scan(farmer, n=1, **data):
    return farmer("POST", "/scans", files=[("files", (f"{i}.jpg", leaf_photo(seed=i), "image/jpeg")) for i in range(n)], data=data)


def run_jobs():
    from app.jobs import run_next
    k = 0
    while run_next():
        k += 1
    return k


def as_user(db, uid):
    """The way a farmer would reach the tables if they had a direct database connection."""
    c = psycopg.connect(db)
    c.execute("select set_config('request.jwt.claims', %s, false), set_config('search_path', 'public, extensions', false)", (json.dumps({"sub": str(uid)}),))
    c.execute("set role authenticated")
    return c


# ---------------------------------------------------------------- authentication
@pytest.mark.parametrize("path", ["/me", "/farms", "/scans", "/dashboard", "/notifications", "/knowledge", "/config-status"])
def test_private_endpoints_need_a_token(client, path):
    r = client.get("/api/v1" + path)
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"


def test_forged_tokens_are_rejected(client, farmer):
    uid = farmer.id
    assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {token(uid)}"}).status_code == 200
    bad = [token(uid, exp=1), token(uid, aud="other"), token(uid, ver=1), token(uuid.uuid4()), token("not-a-uuid"), token(uid)[:-4] + "AAAA",
           jwt.encode({"sub": str(uid), "ver": 0, "aud": "agrovision", "exp": 2**31}, SECRET, algorithm="HS256"),  # the media key, not the session key
           jwt.encode({"sub": str(uid), "ver": 0, "aud": "agrovision"}, None, algorithm="none")]
    for t in bad:
        assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {t}"}).status_code == 401


def _fresh_limits():
    from app.ratelimit import _hits
    _hits.clear()


def _aadhaar_token(client) -> tuple[str, dict]:
    """Verifies the first demo Aadhaar number that no account uses yet."""
    from app.services.aadhaar import records
    for n in records():
        r = client.post("/api/v1/auth/aadhaar/verify", json={"aadhaar": f"{n[:4]} {n[4:8]} {n[8:]}"})
        if r.status_code == 409:
            continue
        assert r.status_code == 200, r.text
        return r.json()["aadhaar_token"], {**r.json(), "number": n}
    raise AssertionError("every demo Aadhaar number is in use")


def test_register_sign_in_and_change_password(client):
    _fresh_limits()
    email = f"Farmer-{uuid.uuid4().hex[:8]}@Example.test"
    post = lambda p, **j: client.post("/api/v1/auth/" + p, **j)  # noqa: E731
    tok, card = _aadhaar_token(client)
    r = post("register", json={"email": email, "password": "short1", "full_name": "Ravi", "aadhaar_token": tok})
    assert r.status_code == 422 and r.json()["error"]["code"] == "weak_password"
    assert post("register", json={"email": "no-at-sign", "password": "Strong123"}).json()["error"]["code"] == "invalid_email"
    r = post("register", json={"email": email, "password": "Strong123", "full_name": "Ravi", "language": "kn"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "aadhaar_required"
    r = post("register", json={"email": email, "password": "Strong123", "full_name": "Ravi", "language": "kn", "aadhaar_token": tok})
    assert r.status_code == 201
    first = {"Authorization": "Bearer " + r.json()["access_token"]}
    assert client.get("/api/v1/me", headers=first).json()["full_name"] == "Ravi"
    assert client.get("/api/v1/me", headers=first).json()["preferred_language"] == "kn"
    assert client.get("/api/v1/me", headers=first).json()["aadhaar"]["last4"] == card["number"][-4:]
    tok2, _ = _aadhaar_token(client)
    assert post("register", json={"email": email.lower(), "password": "Other1234", "aadhaar_token": tok2}).status_code == 409
    # wrong password and unknown account give the same answer
    for e, p in ((email, "Wrong1234"), ("nobody@example.test", "Strong123")):
        r = post("login", json={"email": e, "password": p})
        assert r.status_code == 401 and r.json()["error"] == {"code": "invalid_credentials", "message": "Wrong email or password", "details": None}
    r = post("login", json={"email": "  " + email.upper(), "password": "Strong123"})
    assert r.status_code == 200
    second = {"Authorization": "Bearer " + r.json()["access_token"]}
    assert post("password", json={"current_password": "Wrong1234", "new_password": "Newer1234"}, headers=second).status_code == 403
    r = post("password", json={"current_password": "Strong123", "new_password": "Newer1234"}, headers=second)
    assert r.status_code == 200
    # every earlier session ends, the one returned by the change works
    assert client.get("/api/v1/me", headers=first).status_code == 401
    assert client.get("/api/v1/me", headers=second).status_code == 401
    assert client.get("/api/v1/me", headers={"Authorization": "Bearer " + r.json()["access_token"]}).status_code == 200
    assert post("login", json={"email": email, "password": "Strong123"}).status_code == 401
    assert post("login", json={"email": email, "password": "Newer1234"}).status_code == 200
    _fresh_limits()


def test_aadhaar_check(client, farmer, other):
    from app.services.aadhaar import records, verhoeff_ok
    _fresh_limits()
    nums = list(records())
    # no number in the demo list can be a real Aadhaar number
    assert len(nums) >= 50 and not any(verhoeff_ok(n) for n in nums) and all(len(n) == 12 and n[0] not in "01" for n in nums)
    assert verhoeff_ok("234123412346") is True
    ver = lambda n: client.post("/api/v1/auth/aadhaar/verify", json={"aadhaar": n})  # noqa: E731
    for bad in ("1234 5678 9012", "2345 6789 01", "abcd efgh ijkl"):
        assert ver(bad).json()["error"]["code"] == "aadhaar_invalid"
    tok, card = _aadhaar_token(client)
    assert card["name"] and card["district"] and card["last4"] == card["number"][-4:]
    # a number outside the list is accepted too, without a name
    r = ver("6123 4567 8901").json()
    assert r["last4"] == "8901" and r["name"] is None and r["aadhaar_token"]
    assert client.post("/api/v1/auth/aadhaar/link", json={"aadhaar_token": tok[:-3] + "abc"}, headers=farmer.h).json()["error"]["code"] == "aadhaar_bad_ref"
    # an account made before the check links its Aadhaar later, once
    h = farmer.h
    assert client.get("/api/v1/auth/aadhaar", headers=h).json()["verified"] is False
    r = client.post("/api/v1/auth/aadhaar/link", json={"aadhaar_token": tok}, headers=h)
    assert r.status_code == 200 and r.json()["verified"] and r.json()["last4"] == card["number"][-4:]
    assert client.post("/api/v1/auth/aadhaar/link", json={"aadhaar_token": tok}, headers=h).status_code == 409
    # now taken: verifying again or linking to another account says so
    assert ver(card["number"]).json()["error"]["code"] == "aadhaar_in_use"
    assert client.post("/api/v1/auth/aadhaar/link", json={"aadhaar_token": tok}, headers=other.h).json()["error"]["code"] == "aadhaar_in_use"
    r = client.post("/api/v1/auth/aadhaar/link", json={"aadhaar_token": ver("6123 4567 8901").json()["aadhaar_token"]}, headers=other.h)
    assert r.status_code == 200 and r.json()["name"] is None
    # the full number is not stored anywhere
    from app.db import rows, service_conn
    with service_conn() as c:
        stored = str(rows(c, "select * from auth.aadhaar_links"))
    assert card["number"] not in stored and "612345678901" not in stored
    _fresh_limits()


def test_password_guessing_is_slowed_down(client):
    _fresh_limits()
    codes = [client.post("/api/v1/auth/login", json={"email": "guess@example.test", "password": f"Guess{i}abc"}).status_code for i in range(11)]
    assert codes[:10] == [401] * 10 and codes[10] == 429
    _fresh_limits()


def test_passwords_are_stored_as_salted_hashes(database):
    from app.auth import hash_password, password_matches
    a, b = hash_password("Strong123"), hash_password("Strong123")
    assert a != b and "Strong123" not in a and a.startswith("scrypt$")
    assert password_matches("Strong123", a) and not password_matches("Strong124", a)
    assert not password_matches("anything1", None) and not password_matches("anything1", "none")


def test_profile_comes_from_the_signup(farmer):
    p = farmer.ok("GET", "/me")
    assert p["full_name"] == "Test Farmer" and p["preferred_language"] == "kn"
    assert farmer.ok("PUT", "/me", json={"full_name": "New name", "preferred_language": "hi"})["preferred_language"] == "hi"


# ---------------------------------------------------------------- farms
def test_farm_lifecycle(farmer, farm):
    assert farm["area_m2"] == pytest.approx(402 * 299, rel=0.02)
    f2 = farmer.ok("PUT", f"/farms/{farm['id']}", json={"name": "Renamed"})
    assert f2["name"] == "Renamed" and len(farmer.ok("GET", "/farms")) == 1
    c = farmer.ok("POST", f"/farms/{farm['id']}/cycles", json={"crop": "tomato", "planting_date": "2026-10-01"})
    assert farmer.ok("GET", f"/farms/{farm['id']}")["active_cycle"]["id"] == c["id"]
    farmer.ok("DELETE", f"/farms/{farm['id']}")
    assert farmer("GET", f"/farms/{farm['id']}").status_code == 404


def test_new_boundary_keeps_the_old_one(farmer, farm, database):
    b = json.loads(json.dumps(BOUNDARY))
    b["coordinates"][0][1][0] = b["coordinates"][0][2][0] = 76.8970
    f = farmer.ok("PUT", f"/farms/{farm['id']}/boundary", json=b)
    assert f["area_m2"] < farm["area_m2"] and f["boundary_id"] != farm["boundary_id"]
    with psycopg.connect(database) as c:
        assert c.execute("select count(*) from farm_boundaries where farm_id = %s", (farm["id"],)).fetchone()[0] == 2


@pytest.mark.parametrize("coords,word", [
    ([[76.0, 12.0], [76.01, 12.01], [76.01, 12.0], [76.0, 12.01], [76.0, 12.0]], "crosses"),
    ([[76.0, 12.0], [76.01, 12.01], [76.0, 12.0]], "corners"),
    ([[760.0, 12.0], [761, 12.0], [761, 13.0], [760.0, 12.0]], "longitude")])
def test_bad_boundaries(farmer, coords, word):
    r = farmer("POST", "/farms", json={"name": "x", "boundary": {"type": "Polygon", "coordinates": [coords]}})
    assert r.status_code == 422 and word in r.text


def test_farm_size_limits(farmer):
    tiny = [[76.0, 12.0], [76.00001, 12.0], [76.00001, 12.00001], [76.0, 12.0]]
    assert farmer("POST", "/farms", json={"name": "x", "boundary": {"type": "Polygon", "coordinates": [tiny]}}).json()["error"]["code"] == "boundary_area"


# ---------------------------------------------------------------- isolation between farmers
def test_other_farmers_see_nothing(farmer, other, farm, stub_models):
    sid = scan(farmer, farm_id=farm["id"]).json()["id"]
    run_jobs()
    e = farmer.ok("POST", f"/farms/{farm['id']}/expenses", json={"category": "seed", "amount": 100, "spent_on": "2026-06-01"})
    f = f"/farms/{farm['id']}"
    for m, p, kw in [("GET", f, {}), ("PUT", f, dict(json={"name": "stolen"})), ("DELETE", f, {}), ("GET", f + "/cycles", {}), ("GET", f + "/finance", {}),
                     ("GET", f + "/risk", {}), ("GET", f + "/weather", {}), ("DELETE", f + f"/expenses/{e['id']}", {}), ("POST", f + "/expenses", dict(json={"category": "seed", "amount": 1, "spent_on": "2026-06-01"})),
                     ("GET", f"/scans/{sid}", {}), ("DELETE", f"/scans/{sid}", {}), ("GET", f"/scans/{sid}/report.pdf", {})]:
        assert other(m, p, **kw).status_code == 404, (m, p)
    assert other.ok("GET", "/farms") == [] and other.ok("GET", "/scans") == [] and other.ok("GET", "/notifications")["items"] == []
    assert scan(other, farm_id=farm["id"]).status_code == 404
    assert farmer.ok("GET", f)["name"] == "North field"


def test_direct_database_access_is_isolated(farmer, other, farm, database, stub_models):
    sid = scan(farmer, farm_id=farm["id"]).json()["id"]
    run_jobs()
    tables = ["profiles", "farms", "farm_boundaries", "crop_scans", "scan_images", "disease_detections", "segmentation_results", "jobs", "notifications"]
    with as_user(database, farmer.id) as c:
        assert all(c.execute(f"select count(*) from {t}").fetchone()[0] >= 1 for t in tables)
    with as_user(database, other.id) as c:
        assert {t: c.execute(f"select count(*) from {t}").fetchone()[0] for t in tables} == {t: int(t == "profiles") for t in tables}
        assert c.execute("update farms set name = 'stolen'").rowcount == 0 and c.execute("delete from crop_scans").rowcount == 0
    denied = [("insert into farms (owner_id, name) values (%s, 'x')", (farmer.id,)),
              ("insert into farm_expenses (farm_id, category, amount, spent_on) values (%s, 'seed', 1, now())", (farm["id"],)),
              ("insert into satellite_observations (farm_id, boundary_id, provider, scene_id, acquired_at, status, asset_prefix) values (%s, %s, 'cdse', 'x', now(), 'ok', 'scans')", (farm["id"], farm["boundary_id"])),
              ("insert into disease_knowledge (id, crop, disease_name, content, sources, region, reviewed_on) values ('x', 'x', 'x', '{}', '[1]', 'x', now())", ()),
              ("update profiles set id = %s", (farmer.id,)), ("select * from auth.users", ()), ("insert into jobs (owner_id, kind) values (%s, 'scan')", (farmer.id,)), ("update jobs set status = 'queued'", ())]
    for q, p in denied:
        with as_user(database, other.id) as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute(q, p)
    with psycopg.connect(database) as c:
        victim = c.execute("select original_path from scan_images where scan_id = %s", (sid,)).fetchone()[0]
    with as_user(database, other.id) as c:  # own scan, but pointing at somebody else's photo
        mine = c.execute("insert into crop_scans (owner_id) values (%s) returning id", (other.id,)).fetchone()[0]
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("insert into scan_images (scan_id, original_path, sha256) values (%s, %s, 'x')", (mine, victim))


def test_anonymous_role_reads_nothing(database):
    with psycopg.connect(database) as c:
        c.execute("set role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select * from public.farms")


def test_links_between_farms_are_refused(farmer, farm):
    f2 = farmer.ok("POST", "/farms", json={"name": "Second", "boundary": BOUNDARY})
    c2 = farmer.ok("POST", f"/farms/{f2['id']}/cycles", json={"crop": "tomato", "planting_date": "2026-10-01"})
    assert farmer("POST", f"/farms/{farm['id']}/expenses", json={"category": "seed", "amount": 1, "spent_on": "2026-06-01", "crop_cycle_id": c2["id"]}).status_code == 409


def test_queue_limit_holds_without_the_api(farmer, database):
    with as_user(database, farmer.id) as c, pytest.raises(psycopg.errors.ConfigurationLimitExceeded):
        for _ in range(21):
            c.execute("insert into jobs (owner_id, kind) values (%s, 'scan')", (farmer.id,))


# ---------------------------------------------------------------- scans
def test_scan_without_models_says_so_and_stores_nothing(farmer):
    r = scan(farmer)
    assert r.status_code == 503 and r.json()["error"]["code"] == "model_not_configured"
    assert farmer.ok("GET", "/scans") == []


def test_models_status_without_models(client):
    s = client.get("/api/v1/models").json()
    assert all(s[t]["state"] == "not_configured" for t in ("detection", "classification", "segmentation"))
    assert client.get("/api/v1/supported").json() == {"configured": False, "crops": []}


def test_full_scan(client, farmer, farm, stub_models):
    r = scan(farmer, 2, farm_id=farm["id"], lat=12.521, lon=76.896, stated_crop="tomato")
    assert r.status_code == 202
    sid = r.json()["id"]
    assert farmer.ok("GET", f"/scans/{sid}")["status"] == "queued"
    assert run_jobs() == 1
    s = farmer.ok("GET", f"/scans/{sid}")
    assert s["status"] == "completed" and len(s["images"]) == 2 and s["lat"] == pytest.approx(12.521)
    rep = s["images"][0]["report"]
    assert [x["status"] for x in rep["regions"]] == ["agreed", "uncertain"] and rep["uncertain_regions"] == 1
    assert [d["label"] for d in rep["diseases"]] == ["tomato__early_blight"]
    g = rep["segmentation"]
    assert g["severity_percent"] == pytest.approx(100 * g["lesion_pixels"] / g["plant_pixels"]) and g["plant_pixels"] < 640 * 480
    assert s["knowledge"]["tomato__early_blight"]["sources"]
    im = s["images"][0]
    for k in ("original_url", "annotated_url", "mask_url"):
        m = client.get(im[k])
        assert m.status_code == 200 and m.headers["content-type"].startswith("image/") and "private" in m.headers["cache-control"]
    pdf = farmer("GET", f"/scans/{sid}/report.pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF") and len(pdf.content) > 20000
    cam = farmer("GET", f"/scans/{sid}/images/{im['id']}/gradcam", params={"label": "tomato__early_blight"})
    assert cam.status_code == 200 and cam.headers["content-type"] == "image/jpeg"
    n = farmer.ok("GET", "/notifications")
    assert n["unread"] == 1 and n["items"][0]["kind"] == "scan_disease_found"
    farmer.ok("POST", "/notifications/read")
    assert farmer.ok("GET", "/notifications")["unread"] == 0
    d = farmer.ok("GET", "/dashboard")
    assert d["recent_scans"][0]["diseases"] == ["tomato__early_blight"] and d["recent_scans"][0]["max_severity"] > 0
    assert d["stats"]["scans_total"] == 1 and d["stats"]["scans_30d"] == 1 and d["stats"]["diseased_30d"] == 1 and d["stats"]["healthy_30d"] == 0
    assert d["stats"]["top_diseases"] == [dict(label="tomato__early_blight", scans=1)]
    assert d["farms"][0]["scan_count"] == 1 and d["farms"][0]["last_scan_diseases"] == ["tomato__early_blight"]
    farmer.ok("DELETE", f"/scans/{sid}")
    assert client.get(im["original_url"]).status_code == 404  # the file is gone too


def test_scan_plan(farmer, farm, stub_models, monkeypatch):
    from datetime import date

    from app.services import market, weather
    sid = scan(farmer, farm_id=farm["id"], lat=12.521, lon=76.896, stated_crop="tomato").json()["id"]
    assert farmer("GET", f"/scans/{sid}/plan").json()["error"]["code"] == "scan_not_finished"
    run_jobs()
    real = dict(daily=weather.daily, hours_ahead=weather.hours_ahead, fetch=market.fetch)
    days = [dict(day=f"2026-12-{d}", kind="historical" if d < 19 else "forecast", temp_min=15.0, temp_max=26.0, temp_mean=20.0, humidity_mean=90.0, humid_hours=10.0, rainfall_mm=2.0, wind_speed_max=5.0, wind_direction=90.0) for d in range(10, 29)]
    monkeypatch.setattr(weather, "daily", lambda *_: dict(provider="open-meteo", today="2026-12-19", days=days, timezone="Asia/Kolkata", current=dict(temperature=22.0, humidity=80, wind_speed=6.0)))
    monkeypatch.setattr(weather, "hours_ahead", lambda *_: dict(hours=[dict(time=f"2026-12-20T{h:02d}:00", temperature=24.0, humidity=70, rain_mm=0.0, wind_speed=7.0) for h in range(24)]))
    monkeypatch.setattr(market, "fetch", lambda c, s=None, d=None: [dict(market="Mandya APMC", district="Mandya", state="Karnataka", arrival_date=date(2026, 12, 19), modal_price=1500.0, min_price=1000.0, max_price=2000.0)])
    p = farmer.ok("GET", f"/scans/{sid}/plan")
    assert p["verdict"]["label"] == "tomato__early_blight" and p["verdict"]["confirmed"] and p["verdict"]["level"] in ("high", "good", "possible")
    assert p["spread"]["speed"] == "fast" and p["recent"]["favourable_days"] == 7 and p["urgency"] == dict(level="act_now", check_again_days=2)
    assert p["spray"]["windows"][0]["start"] == "06:00" and p["market"]["median_modal"] == 1500 and p["market"]["state"] == "Karnataka"
    assert p["farm"]["usual_yield_q_per_acre"] is None
    farmer.ok("POST", f"/farms/{farm['id']}/finance/plans", json={"inputs": {"area_ha": 1, "yield_kg_per_ha": 24710.538, "price_per_kg": 20}})
    p = farmer.ok("GET", f"/scans/{sid}/plan")
    assert p["farm"]["usual_yield_q_per_acre"] == 100.0  # 24,710 kg per hectare is 100 quintals per acre
    assert p["farm"]["area_ha"] > 0 and p["location"] == "scan" and 5 <= p["calculator"]["starting_loss_percent"] <= 60
    import httpx

    def down(self, request):
        raise httpx.ConnectError("no route", request=request)
    for k, v in real.items():
        monkeypatch.setattr(market if k == "fetch" else weather, k, v)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", down)
    p = farmer.ok("GET", f"/scans/{sid}/plan")  # the summary still comes, with the outside parts marked as missing
    assert p["verdict"]["label"] == "tomato__early_blight" and p["spread"] is None and "weather_error" in p and p["market"]["available"] is False


def test_stated_crop_conflict_is_uncertain(farmer, stub_models):
    sid = scan(farmer, stated_crop="potato").json()["id"]
    run_jobs()
    rep = farmer.ok("GET", f"/scans/{sid}")["images"][0]["report"]
    assert {x["status"] for x in rep["regions"]} == {"uncertain"} and rep["diseases"] == []


def test_detector_only(farmer, stub_models):
    del stub_models["classification"], stub_models["segmentation"]
    sid = scan(farmer).json()["id"]
    run_jobs()
    rep = farmer.ok("GET", f"/scans/{sid}")["images"][0]["report"]
    assert rep["segmentation"] is None and set(rep["unavailable"]) == {"classification", "segmentation"} and {x["status"] for x in rep["regions"]} == {"single_model"}


def test_upload_validation(farmer, stub_models):
    def up(name, data, ct="image/jpeg"):
        return farmer("POST", "/scans", files=[("files", (name, data, ct))])
    assert up("a.jpg", b"MZ executable").json()["error"]["code"] == "invalid_image"
    assert up("a.jpg", b"").json()["error"]["code"] == "empty_file"
    assert up("a.jpg", b"\xff\xd8\xff" + b"0" * (15 * 2**20 + 10)).status_code == 413
    assert up("a.mp4", b"not a video", "video/mp4").json()["error"]["code"] == "invalid_video"
    assert scan(farmer, 11).json()["error"]["code"] == "too_many_files"
    assert scan(farmer, lat=12.0).json()["error"]["code"] == "location_incomplete"


def test_video_scan(farmer, stub_models, tmp_path):
    import cv2
    import numpy as np
    f = str(tmp_path / "v.mp4")
    w = cv2.VideoWriter(f, cv2.VideoWriter_fourcc(*"mp4v"), 10, (640, 480))
    for i in range(60):
        w.write(cv2.imdecode(np.frombuffer(leaf_photo(seed=i // 20), np.uint8), 1))
    w.release()
    r = farmer("POST", "/scans", files=[("files", ("v.mp4", open(f, "rb").read(), "video/mp4"))])
    assert r.status_code == 202, r.text
    run_jobs()
    s = farmer.ok("GET", f"/scans/{r.json()['id']}")
    assert s["status"] == "completed" and len(s["images"]) == 3 and s["images"][1]["frame_time_s"] > s["images"][0]["frame_time_s"]


def test_a_job_that_keeps_killing_its_worker_is_given_up(farmer, stub_models):
    sid = scan(farmer).json()["id"]
    with psycopg.connect(farmer.db, autocommit=True) as c:
        c.execute("update jobs set status = 'running', attempts = 3, started_at = now() - interval '1 hour' where payload->>'scan_id' = %s", (sid,))
        c.execute("update crop_scans set status = 'processing' where id = %s", (sid,))
    assert run_jobs() == 0
    s = farmer.ok("GET", f"/scans/{sid}")
    assert s["status"] == "failed" and "server problem" in s["error"]


def test_media_links_cannot_be_forged(client):
    from app.storage import sign
    good = sign("scans/a/b.jpg")
    assert client.get(good[:-3] + "000").status_code == 403
    assert client.get(sign("scans/a/b.jpg", ttl=-5000)).json()["error"]["code"] == "expired_link"
    with pytest.raises(Exception):
        sign("../../backend/.env")


def test_cached_media_is_kept_apart_for_img_and_map(client):
    from app.storage import get_storage, sign
    get_storage().put("maps/t/x.png", b"\x89PNG\r\n\x1a\n" + b"0" * 32, "image/png")
    u, site = sign("maps/t/x.png"), "http://localhost:3000"
    plain, cors = client.get(u), client.get(u, headers={"Origin": site})
    assert plain.status_code == 200 and "origin" in plain.headers["vary"].lower() and "origin" in cors.headers["vary"].lower()
    assert cors.headers["access-control-allow-origin"] == site


# ---------------------------------------------------------------- finance, risk
def test_risk_map_needs_enough_located_scans(farmer, farm, stub_models):
    sid = scan(farmer, farm_id=farm["id"], lat=12.521, lon=76.896).json()["id"]
    assert farmer.ok("GET", f"/scans/{sid}")["lat"] == pytest.approx(12.521)
    run_jobs()
    m = farmer.ok("GET", f"/farms/{farm['id']}/risk/map")
    assert len(m["observations"]) == 1 and m["surface"]["available"] is False and m["surface"]["reason"] == "not_enough_observations"


def test_finance_records(farmer, farm):
    f = f"/farms/{farm['id']}"
    farmer.ok("POST", f + "/expenses", json={"category": "seed", "amount": 1000, "spent_on": "2026-06-01"})
    farmer.ok("POST", f + "/treatments", json={"description": "Copper spray", "applied_on": "2026-07-01", "cost": 500})
    farmer.ok("POST", f + "/yields", json={"crop": "tomato", "harvested_on": "2026-09-01", "quantity_kg": 200, "price_per_kg": 20})
    farmer.ok("POST", f + "/finance/plans", json={"inputs": {"area_ha": 1, "yield_kg_per_ha": 1000, "price_per_kg": 20}})
    s = farmer.ok("GET", f + "/finance")
    assert s["by_year"] == [dict(year=2026, revenue=4000, expenses=1500, profit=2500)] and s["by_category"] == {"seed": 1000, "treatment": 500}
    assert s["latest_plan"]["result"]["expected"]["revenue"] == 20000 and s["yield_prediction"]["available"] is False
    assert farmer("POST", f + "/expenses", json={"category": "seed", "amount": -5, "spent_on": "2026-06-01"}).status_code == 422


def test_risk_with_fixed_weather(farmer, farm, monkeypatch):
    from app.services import weather
    f = f"/farms/{farm['id']}"
    assert farmer.ok("GET", f + "/risk")["reason"] == "no_active_crop"
    farmer.ok("POST", f + "/cycles", json={"crop": "Tomato", "planting_date": "2026-10-01"})
    days = [dict(day=f"2026-12-{d}", kind="forecast", temp_min=15.0, temp_max=26.0, temp_mean=20.0, humidity_mean=90.0, humid_hours=10.0, rainfall_mm=2.0, wind_speed_max=5.0, wind_direction=90.0) for d in range(19, 29)]
    monkeypatch.setattr(weather, "daily", lambda *_: dict(provider="open-meteo", today="2026-12-19", days=days, timezone="Asia/Kolkata", current={}))
    r = farmer.ok("GET", f + "/risk")
    late = next(d for d in r["diseases"] if d["label"] == "tomato__late_blight")["horizons"]
    assert late["7"]["suitability"] == "high" and late["14"]["reason"] == "forecast_too_short" and r["ml_forecast"]["available"] is False
    mite = next(d for d in r["diseases"] if d["label"] == "tomato__two_spotted_spider_mite") if any(d["label"] == "tomato__two_spotted_spider_mite" for d in r["diseases"]) else None
    assert mite is None or mite["horizons"]["7"]["suitability"] in ("unavailable", "low")


def test_outages_of_outside_services_are_reported_and_do_not_spread(farmer, farm, monkeypatch):
    """Every outgoing connection fails. The farmer gets a reason, never invented data, and the other pages go on working."""
    import httpx

    def down(self, request):
        raise httpx.ConnectError("no route", request=request)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", down)
    f = f"/farms/{farm['id']}"
    farmer.ok("POST", f + "/cycles", json={"crop": "Tomato", "planting_date": "2026-10-01"})
    for u in (f + "/weather", f + "/risk"):
        r = farmer("GET", u)
        assert r.status_code == 502 and "no route" not in r.text, (u, r.status_code, r.text)
    assert farmer("GET", "/dashboard").status_code == 200


def test_optional_services_explain_what_is_missing(farmer):
    r = farmer("GET", "/market-prices", params={"commodity": "Tomato"})
    assert r.status_code == 503 and "DATA_GOV_IN_API_KEY" in r.json()["error"]["message"]
    assert farmer("GET", "/knowledge/no_such_disease").json()["error"]["code"] == "no_verified_information"
    assert SECRET not in farmer("GET", "/config-status").text


def test_best_mandi(farmer, farm, other, monkeypatch):
    from datetime import date

    from app.services import mandis
    assert farmer.ok("GET", "/markets/best", params={"crop": "tomato", "farm_id": farm["id"]}) == dict(available=False, reason="not_configured", commodity="Tomato",
                                                                                                       message=farmer.ok("GET", "/markets/best", params={"crop": "tomato", "farm_id": farm["id"]})["message"])
    seen = []
    monkeypatch.setattr(mandis.market, "fetch", lambda c, s=None, d=None: [dict(market="Mandya APMC", district="Mandya", state="Karnataka", arrival_date=date(2026, 12, 21), modal_price=1500.0, min_price=1000.0, max_price=2000.0)] if s == "Karnataka" else [])
    monkeypatch.setattr(mandis, "locate", lambda names, state, district=None: seen.append(names) or (12.52, 76.90, True))
    r = farmer.ok("GET", "/markets/best", params={"crop": "Tomato", "farm_id": farm["id"]})
    assert r["available"] and r["origin"] and r["markets"][0]["road_km"] <= 2 and r["markets"][0]["modal_price"] == 1500  # the farm is in Mandya
    assert any("Mandya" in n for n in seen)
    assert {"crop": "ragi", "commodity": "Ragi(Finger Millet)"} in farmer.ok("GET", "/markets/crops")
    assert other("GET", "/markets/best", params={"crop": "tomato", "farm_id": farm["id"]}).status_code == 404  # another farmer's farm stays hidden
    assert farmer.ok("GET", "/markets/best", params={"crop": "tomato", "state": "Karnataka"})["origin"] is False


def test_openapi_and_health(client):
    d = client.get("/openapi.json").json()
    assert len(d["paths"]) > 35 and client.get("/api/v1/health/ready").json() == {"status": "ready"}


def test_rate_limit():
    from app.errors import AppError
    from app.ratelimit import hit
    for _ in range(3):
        hit("t", 3)
    with pytest.raises(AppError) as e:
        hit("t", 3)
    assert e.value.status == 429


def _found(db, owner, lon, lat, label, farm_id=None):
    """A completed scan in which both models agreed on `label`, as the worker stores it."""
    with psycopg.connect(db, autocommit=True) as c:
        sid = c.execute("insert into crop_scans (owner_id, farm_id, location, status) values (%s, %s, extensions.st_setsrid(extensions.st_point(%s, %s), 4326), 'completed') returning id", (owner, farm_id, lon, lat)).fetchone()[0]
        iid = c.execute("insert into scan_images (scan_id, original_path, sha256, status) values (%s, 'x.jpg', 'x', 'completed') returning id", (sid,)).fetchone()[0]
        c.execute("insert into disease_detections (image_id, label, crop, status) values (%s, %s, %s, 'agreed')", (iid, label, label.split("__")[0]))


def test_weather_and_disease_alerts(farmer, other, farm, database, monkeypatch):
    from app.services import alerts, weather
    f = f"/farms/{farm['id']}"
    farmer.ok("POST", f + "/cycles", json={"crop": "Tomato", "planting_date": "2026-10-01"})
    days = [dict(day=f"2026-12-{d}", kind="forecast", temp_min=15.0, temp_max=26.0, temp_mean=20.0, humidity_mean=90.0, humid_hours=10.0, rainfall_mm=80.0 if d == 20 else 2.0, wind_speed_max=5.0, wind_direction=90.0) for d in range(19, 29)]
    monkeypatch.setattr(weather, "daily", lambda *_: dict(provider="open-meteo", today="2026-12-19", days=days, timezone="Asia/Kolkata", current={}))
    _found(database, farmer.id, 76.8960, 12.5210, "tomato__late_blight", farm["id"])        # on this farm
    _found(database, other.id, 76.9400, 12.5600, "tomato__septoria_leaf_spot")            # another farmer, about 6.5 km away
    _found(database, other.id, 77.5000, 13.0000, "tomato__bacterial_spot")                # far away
    alerts.check_owner_farm(farm["id"])
    notes = {n["kind"]: n for n in farmer.ok("GET", "/notifications")["items"]}
    assert notes["spread_risk"]["params"]["disease_en"] == "Late blight" and notes["spread_risk"]["params"]["disease_kn"] and notes["spread_risk"]["link"] == "/risk"
    assert notes["heavy_rain"]["params"]["date"] == "2026-12-20" and notes["heavy_rain"]["params"]["value"] == 80
    assert notes["nearby_disease"]["params"]["disease_en"] == "Septoria leaf spot" and 5 <= notes["nearby_disease"]["params"]["km"] <= 8
    assert "frost" not in notes and "heat" not in notes
    risky = [n for n in farmer.ok("GET", "/notifications")["items"] if n["kind"] == "risk_high"]
    assert all(n["params"]["disease_en"] != "Late blight" for n in risky)  # already announced as spreading
    count = farmer.ok("GET", "/notifications")["unread"]
    alerts.check_owner_farm(farm["id"])
    assert farmer.ok("GET", "/notifications")["unread"] == count  # nothing is sent twice
    assert all(n["kind"] != "nearby_disease" for n in other.ok("GET", "/notifications")["items"])  # the other farmer has no farm


def test_chat_answers_from_the_library_without_signing_in(client):
    r = client.post("/api/v1/chat", json={"message": "How do I treat late blight in tomato?", "lang": "hi"})
    first = json.loads(r.text.splitlines()[0])
    assert r.status_code == 200 and first["type"] == "knowledge" and first["entries"][0]["id"] == "tomato__late_blight" and first["entries"][0]["translations"]["hi"]
    assert client.post("/api/v1/chat", json={"message": "", "lang": "en"}).status_code == 422
    assert client.post("/api/v1/chat", json={"message": "hi", "lang": "fr"}).status_code == 422


def test_chat_reports_a_missing_model_server(client, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "chat_ai_url", "http://127.0.0.1:9")  # nothing listens here
    r = client.post("/api/v1/chat", json={"message": "When should I sow ragi?", "lang": "kn"})
    assert [json.loads(l) for l in r.text.splitlines()] == [{"type": "error", "code": "ai_offline"}]


def _fake_sky(monkeypatch, days: list[tuple[str, float, bool]]):
    """Sentinel-2 without the internet: one image per (day, field NDVI, clear?)."""
    import numpy as np
    from app.services import satellite as sat
    items = [{"id": f"S2B_43PGP_{d.replace('-', '')}_0_L2A", "properties": {"datetime": f"{d}T05:20:00Z", "platform": "sentinel-2b", "eo:cloud_cover": 5 if ok else 40,
              "earthsearch:boa_offset_applied": True},
              "assets": {k: {"href": f"{d}/{k}", "raster:bands": [{"scale": 0.0001, "offset": -0.1}] if k != "scl" else [{}]} for k in (*sat.BANDS, "scl")}}
             for d, _, ok in days]
    monkeypatch.setattr(sat, "search", lambda *a, **k: sorted(items, key=lambda i: i["properties"]["datetime"], reverse=True))
    look = {d: (v, ok) for d, v, ok in days}

    def read(asset, g, offset=True):
        d, band = asset["href"].split("/")
        v, ok = look[d]
        shape = (g["height"], g["width"])
        if band == "scl":
            return np.full(shape, 4 if ok else 9, dtype="uint8")
        # a weaker strip on the west side of the field
        red = np.full(shape, 0.05, dtype="float32")
        nir = np.full(shape, red[0, 0] * (1 + v) / (1 - v), dtype="float32")
        nir[:, : g["width"] // 3] *= 0.6
        return {"red": red, "nir": nir, "green": red * 1.4, "blue": red, "swir16": nir * 0.7}[band]
    monkeypatch.setattr(sat, "_read", read)


def test_satellite_history_trend_and_compare(farmer, farm, other, monkeypatch):
    from datetime import date, timedelta
    t = date.today()
    days = [((t - timedelta(days=n)).isoformat(), v, ok) for n, v, ok in ((30, 0.45, True), (25, 0.5, True), (20, 0.0, False), (15, 0.55, True), (5, 0.62, True))]
    _fake_sky(monkeypatch, days)
    fid = farm["id"]
    s = farmer.ok("GET", f"/farms/{fid}/satellite")
    assert s["observations"] == [] and s["job"] is None and s["trend"] is None
    r = farmer.ok("POST", f"/farms/{fid}/satellite/refresh")
    assert farmer.ok("POST", f"/farms/{fid}/satellite/refresh")["job_id"] == r["job_id"]  # already waiting: the same search
    assert other("POST", f"/farms/{fid}/satellite/refresh").status_code == 404
    run_jobs()
    s = farmer.ok("GET", f"/farms/{fid}/satellite")
    obs = s["observations"]
    assert [o["date"] for o in obs] == sorted((d for d, _, _ in days), reverse=True)
    cloudy = next(o for o in obs if o["status"] == "cloud_covered")
    assert cloudy["ndvi"] is None and cloudy["images"] == {}
    clear = [o for o in obs if o["status"] == "ok"]
    assert len(clear) == 4 and all(set(o["images"]) == {"true_colour", "ndvi", "ndmi"} for o in clear)
    from io import BytesIO
    from PIL import Image
    img = Image.open(BytesIO(farmer.c.get(clear[0]["images"]["ndvi"]).content))
    # one pixel per 10 m square, see-through outside the field, placed on the map by its four corners
    assert img.mode == "RGBA" and img.getpixel((0, 0))[3] == 0 and img.getpixel((img.width // 2, img.height // 2))[3] == 255
    assert len(clear[0]["corners"]) == 4 and all(76.89 < lon < 76.90 and 12.51 < lat < 12.53 for lon, lat in clear[0]["corners"])
    assert 0.5 < clear[0]["ndvi"]["median"] < 0.65 and clear[0]["ndvi"]["p10"] < clear[0]["ndvi"]["median"]
    assert 0.2 < clear[0]["weak"]["share"] < 0.5 and clear[0]["weak"]["lon"] < 76.8960  # the weak strip is on the west side
    tr = s["trend"]
    assert tr["direction"] == "up" and tr["per_week"] > 0 and len(tr["projection"]) == 4 and tr["projection"][-1]["low"] <= tr["projection"][-1]["ndvi"] <= tr["projection"][-1]["high"]
    assert s["next_passes"] and all(p["date"] > t.isoformat() for p in s["next_passes"])
    # a second search adds nothing new
    farmer.ok("POST", f"/farms/{fid}/satellite/refresh")
    run_jobs()
    assert len(farmer.ok("GET", f"/farms/{fid}/satellite")["observations"]) == len(days)
    # the newest date against the oldest: vigour went up across the field
    c = farmer.ok("GET", f"/farms/{fid}/satellite/compare?a={clear[-1]['id']}&b={clear[0]['id']}")
    assert c["days_apart"] == 25 and c["improved"] > 0.9 and c["mean"] > 0 and c["pixels"] > 0 and c["image"]
    assert "improved_at" in c and "declined_at" not in c and 12.51 < c["improved_at"]["lat"] < 12.53
    assert farmer("GET", f"/farms/{fid}/satellite/compare?a={cloudy['id']}&b={clear[0]['id']}").json()["error"]["code"] == "no_reading"
    assert other("GET", f"/farms/{fid}/satellite/compare?a={clear[-1]['id']}&b={clear[0]['id']}").status_code == 404
    assert other("GET", f"/farms/{fid}/satellite").status_code == 404
