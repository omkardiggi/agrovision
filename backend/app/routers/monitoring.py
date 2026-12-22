"""Weather and disease risk for a farm."""
from __future__ import annotations

import json
from typing import Annotated, Literal
from uuid import UUID

import numpy as np
from fastapi import APIRouter, Query
from pyproj import Transformer
from shapely import transform as shp_transform
from shapely.geometry import mapping, shape

from ..auth import Conn
from ..db import one, rows, run
from ..errors import not_found
from ..services import knowledge, risk, weather
from .farms import get_farm

router = APIRouter(tags=["Farm monitoring"])


@router.get("/jobs/{job_id}")
def job(job_id: UUID, c: Conn):
    j = one(c, "select id, kind, status, error, created_at, finished_at from jobs where id = :i", i=str(job_id))
    if not j:
        raise not_found("Task")
    return j


# ------------------------------------------------------------------ weather
def farm_weather(c, f: dict) -> dict:
    w = weather.daily(f["lat"], f["lon"])
    for d in w["days"]:
        run(c, """insert into weather_observations (farm_id, day, kind, provider, temp_min, temp_max, temp_mean, humidity_mean, humid_hours, rainfall_mm, wind_speed_max, wind_direction)
                  values (:f, :day, :kind, :pr, :temp_min, :temp_max, :temp_mean, :humidity_mean, :humid_hours, :rainfall_mm, :wind_speed_max, :wind_direction)
                  on conflict (farm_id, day) do update set kind = excluded.kind, temp_min = excluded.temp_min, temp_max = excluded.temp_max, temp_mean = excluded.temp_mean, humidity_mean = excluded.humidity_mean,
                    humid_hours = excluded.humid_hours, rainfall_mm = excluded.rainfall_mm, wind_speed_max = excluded.wind_speed_max, wind_direction = excluded.wind_direction, fetched_at = now()
                  where weather_observations.fetched_at < now() - interval '30 minutes'""", f=str(f["id"]), pr=w["provider"], **d)
    return w


@router.get("/farms/{farm_id}/weather")
def get_weather(farm_id: UUID, c: Conn):
    return farm_weather(c, get_farm(c, farm_id))


# ------------------------------------------------------------------ risk
def scan_points(c, farm_id, days: int = 60) -> list[dict]:
    """One row per located scan. A scan counts as diseased when at least one settled disease was found."""
    return rows(c, """select s.id, s.captured_at, st_x(s.location) as lon, st_y(s.location) as lat, coalesce(array_agg(distinct d.label) filter (where not d.healthy and d.status <> 'uncertain'), '{}') as diseases,
                        count(d.id) filter (where d.healthy and d.status <> 'uncertain') as healthy, count(d.id) filter (where d.status = 'uncertain') as uncertain
                      from crop_scans s join scan_images i on i.scan_id = s.id left join disease_detections d on d.image_id = i.id
                      where s.farm_id = :f and s.status = 'completed' and s.location is not null and s.captured_at > now() - make_interval(days => :d) group by s.id order by s.captured_at desc""", f=str(farm_id), d=days)


@router.get("/farms/{farm_id}/risk")
def farm_risk(farm_id: UUID, c: Conn):
    """Weather suitability per disease for 3, 7 and 14 days. This is not the probability of infection."""
    f = get_farm(c, farm_id)
    cyc = f["active_cycle"]
    if not cyc:
        return dict(available=False, reason="no_active_crop")
    entries = knowledge.for_crop(cyc["crop"])
    if not entries:
        return dict(available=False, reason="crop_not_in_knowledge_base", crop=cyc["crop"])
    w = farm_weather(c, f)
    ahead = [d for d in w["days"] if d["day"] >= w["today"]]
    hist = rows(c, """select distinct d.label, s.captured_at from crop_scans s join scan_images i on i.scan_id = s.id join disease_detections d on d.image_id = i.id
                      where s.farm_id = :f and not d.healthy and d.status <> 'uncertain' and s.captured_at > now() - interval '365 days'""", f=str(farm_id))
    tr = rows(c, "select label, description, applied_on from treatments where farm_id = :f order by applied_on desc limit 50", f=str(farm_id))
    out = []
    for e in entries:
        h = {}
        for n in risk.HORIZONS:
            h[n] = a = risk.assess(e.get("weather_rule"), ahead, n)
            run(c, """insert into disease_risk_assessments (farm_id, label, horizon_days, suitability, details) values (:f, :l, :h, :s, cast(:d as jsonb))
                      on conflict (farm_id, label, horizon_days, assessed_on) do update set suitability = excluded.suitability, details = excluded.details""", f=str(farm_id), l=e["id"], h=n, s=a["suitability"], d=json.dumps(a))
        out.append(dict(label=e["id"], name=e["disease_name"], transmission=e["transmission"], horizons=h, context=risk.context(e["id"], hist, tr, cyc), sources=e["sources"]))
    seen = one(c, "select count(distinct s.captured_at::date) as d, count(distinct extract(year from s.captured_at)) as y from crop_scans s where s.farm_id = :f and s.status = 'completed'", f=str(farm_id))
    return dict(available=True, crop=cyc["crop"], assessed_on=w["today"], diseases=out, thresholds=dict(high=risk.HIGH, moderate=risk.MODERATE), ml_forecast=risk.ml_forecast_status(seen["d"], seen["y"]))


@router.get("/farms/{farm_id}/risk/map")
def risk_map(farm_id: UUID, c: Conn, label: Annotated[str | None, Query(max_length=80)] = None, days: Annotated[int, Query(ge=7, le=180)] = 60):
    """Ground observations and, when there are enough of them, an interpolated surface with its uncertainty."""
    f = get_farm(c, farm_id)
    pts = [p for p in scan_points(c, farm_id, days) if p["diseases"] or p["healthy"]]  # scans with only uncertain results are not evidence
    epsg = risk.utm_epsg(f["lon"], f["lat"])
    fwd, inv = Transformer.from_crs(4326, epsg, always_xy=True).transform, Transformer.from_crs(epsg, 4326, always_xy=True).transform
    xy = np.array([fwd(p["lon"], p["lat"]) for p in pts]).reshape(-1, 2)
    v = np.array([float(label in p["diseases"] if label else bool(p["diseases"])) for p in pts])
    s = risk.idw_surface(xy, v, shp_transform(shape(f["boundary"]), fwd, interleaved=False))
    if s["available"]:
        h = s["cell_size_m"] / 2
        s["cells"] = dict(type="FeatureCollection", features=[dict(type="Feature", properties=dict(value=q["value"], uncertainty=q["uncertainty"]), geometry=dict(type="Polygon", coordinates=[[list(inv(q["x"] + a * h, q["y"] + b * h)) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))]])) for q in s["cells"]])
    return dict(observations=scan_points(c, farm_id, days), surface=s, boundary=mapping(shape(f["boundary"])))


HorizonDays = Literal[3, 7, 14]
