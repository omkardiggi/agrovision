"""Alerts in the notification bell, from the weather forecast and from where disease was found.

Every few hours, for each farm with a growing crop:
- spread_risk:     a disease was found on this farm in the last 30 days and the next 3 days' weather favours it;
- risk_high:       the next 3 days' weather favours a disease of the crop (published rules of the knowledge base);
- nearby_disease:  a disease of the crop was found by another farmer within NEARBY_KM in the last 14 days (only the distance is shown);
- heavy_rain, heat, frost: weather that changes the work in the field, such as not spraying before heavy rain.
A dedupe key per farm, disease or day and period keeps the same alert from repeating.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import date

from ..config import get_settings
from ..db import rows, service_conn
from . import knowledge, risk, weather

log = logging.getLogger("agrovision.alerts")

HORIZON = 3                   # days ahead
RECENT_DAYS = 30              # a disease found on the farm this recently counts as present
NEARBY_KM, NEARBY_DAYS = 10, 14
# Display conventions of this application. Heavy rain follows the India Meteorological Department's "heavy rain" class (64.5 mm or more in a day).
HEAVY_RAIN_MM, HEAT_C, FROST_C = 64.5, 40.0, 2.0

FARMS = """select f.id, f.owner_id, f.name, st_x(st_centroid(b.geom)) as lon, st_y(st_centroid(b.geom)) as lat, c.crop
           from farms f join farm_boundaries b on b.farm_id = f.id and b.is_current
           join lateral (select crop from crop_cycles c where c.farm_id = f.id and c.status = 'active' order by c.planting_date desc limit 1) c on true"""


def _names(label: str) -> dict:
    """The disease name in each language, so that the website can show the alert in the reader's language."""
    e = knowledge.entry(label)
    if not e:
        return dict(disease_en=label.split("__")[-1].replace("_", " "))
    out = dict(disease_en=e["disease_name"])
    for lang, t in (e.get("translations") or {}).items():
        out[f"disease_{lang}"] = t["disease_name"]
    return out


def _bucket(days: int) -> int:
    """The same alert is sent at most once per period of this many days."""
    return date.today().toordinal() // days


def _notify(c, owner, kind: str, params: dict, link: str, key: str) -> bool:
    """True when the alert is new. The same dedupe key is ignored."""
    return bool(rows(c, "insert into notifications (owner_id, kind, params, link, dedupe_key) values (:o, :k, cast(:p as jsonb), :l, :d) on conflict (owner_id, dedupe_key) do nothing returning id",
                     o=str(owner), k=kind, p=json.dumps(params, default=str, ensure_ascii=False), l=link, d=key))


def weather_alerts(days: list[dict]) -> list[tuple[str, dict]]:
    """At most one alert of each kind: the first day in the horizon that reaches the limit."""
    out = []
    for kind, hit, value in (("heavy_rain", lambda d: d["rainfall_mm"] >= HEAVY_RAIN_MM, "rainfall_mm"),
                             ("heat", lambda d: d["temp_max"] >= HEAT_C, "temp_max"),
                             ("frost", lambda d: d["temp_min"] <= FROST_C, "temp_min")):
        d = next((d for d in days if hit(d)), None)
        if d:
            out.append((kind, dict(date=d["day"], value=round(d[value]))))
    return out


def check_farm(c, f: dict) -> int:
    """Sends the alerts for one farm. Returns how many new ones were sent."""
    sent = 0
    entries = knowledge.for_crop(f["crop"])
    w = weather.daily(f["lat"], f["lon"])
    ahead = [d for d in w["days"] if d["day"] >= w["today"]][:HORIZON]
    base = dict(farm=f["name"], crop=knowledge.crop_key(f["crop"]))
    fid = str(f["id"])

    for kind, p in weather_alerts(ahead):
        sent += _notify(c, f["owner_id"], kind, {**base, **p}, "/dashboard", f"{kind}:{fid}:{p['date']}")

    found = {r["label"]: r["last"] for r in rows(c, """select d.label, max(s.captured_at)::date as last from crop_scans s join scan_images i on i.scan_id = s.id join disease_detections d on d.image_id = i.id
                                                     where s.farm_id = :f and not d.healthy and d.status <> 'uncertain' and s.captured_at > now() - make_interval(days => :n) group by d.label""", f=fid, n=RECENT_DAYS)}
    for e in entries:
        a = risk.assess(e.get("weather_rule"), ahead, HORIZON)
        if a["suitability"] == "unavailable":
            continue
        p = {**base, **_names(e["id"]), "favourable": a["favourable_days"], "days": a["total_days"]}
        if e["id"] in found and a["suitability"] in ("high", "moderate"):
            sent += _notify(c, f["owner_id"], "spread_risk", {**p, "found_on": found[e["id"]]}, "/risk", f"spread:{fid}:{e['id']}:{_bucket(3)}")
        elif a["suitability"] == "high":
            sent += _notify(c, f["owner_id"], "risk_high", p, "/risk", f"risk:{fid}:{e['id']}:{_bucket(3)}")

    near = rows(c, """select d.label, count(distinct s.id) as scans, min(st_distance(coalesce(s.location, st_centroid(b.geom))::geography, st_setsrid(st_point(:lon, :lat), 4326)::geography)) / 1000 as km
                      from crop_scans s join scan_images i on i.scan_id = s.id join disease_detections d on d.image_id = i.id
                      left join farm_boundaries b on b.farm_id = s.farm_id and b.is_current
                      where s.owner_id <> :o and not d.healthy and d.status in ('agreed', 'resolved') and d.label = any(:labels)
                        and s.captured_at > now() - make_interval(days => :n) and coalesce(s.location, st_centroid(b.geom)) is not null
                        and st_dwithin(coalesce(s.location, st_centroid(b.geom))::geography, st_setsrid(st_point(:lon, :lat), 4326)::geography, :m)
                      group by d.label""",
                lon=f["lon"], lat=f["lat"], o=str(f["owner_id"]), labels=[e["id"] for e in entries], n=NEARBY_DAYS, m=NEARBY_KM * 1000)
    for r in near:
        if r["label"] in found:
            continue  # already on this farm: the spread alert says more
        sent += _notify(c, f["owner_id"], "nearby_disease", {**base, **_names(r["label"]), "km": max(1, round(r["km"])), "scans": r["scans"]}, "/risk", f"nearby:{fid}:{r['label']}:{_bucket(7)}")
    return sent


def check_all() -> int:
    """One pass over every farm with a growing crop. A farm whose weather cannot be loaded is skipped until the next pass."""
    with service_conn() as c:
        farms = rows(c, FARMS)
    sent = 0
    for f in farms:
        try:
            with service_conn() as c:
                sent += check_farm(c, f)
        except Exception as e:
            log.warning("alerts for farm %s skipped: %s: %s", f["id"], type(e).__name__, str(e).splitlines()[0] if str(e) else "")
    log.info("alert check done", extra={"fields": {"farms": len(farms), "sent": sent}})
    return sent


def check_owner_farm(farm_id: str) -> None:
    """Right after a scan found disease on a farm, so that the spread alert does not wait for the next pass."""
    try:
        with service_conn() as c:
            for f in rows(c, FARMS + " where f.id = :i", i=farm_id):
                check_farm(c, f)
    except Exception as e:
        log.warning("alerts for farm %s skipped: %s", farm_id, type(e).__name__)


class AlertChecker(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="agrovision-alerts")
        self.stop_flag = threading.Event()

    def run(self):
        if self.stop_flag.wait(30):  # let the API finish starting
            return
        while True:
            try:
                check_all()
            except Exception as e:
                log.error("alert check failed: %s", type(e).__name__)
            if self.stop_flag.wait(get_settings().alert_check_hours * 3600):
                return

    def stop(self):
        self.stop_flag.set()
