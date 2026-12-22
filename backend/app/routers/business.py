"""Finance, market prices, knowledge base, dashboard, notifications and system status."""
from __future__ import annotations

import json
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from ..auth import Conn, User
from ..config import get_settings
from ..db import one, rows, run, service_conn, user_conn
from ..errors import AppError, not_found
from ..ml import registry, taxonomy
from ..ratelimit import limit
from ..services import finance, knowledge, mandis, market
from ..storage import sign
from .farms import Strict, get_farm

router = APIRouter()


# ------------------------------------------------------------------ finance
class ExpenseIn(Strict):
    crop_cycle_id: UUID | None = None
    category: Literal["seed", "fertilizer", "labour", "irrigation", "treatment", "other"]
    amount: float = Field(gt=0, le=1e10)
    spent_on: date
    notes: str | None = Field(None, max_length=500)


class YieldIn(Strict):
    crop_cycle_id: UUID | None = None
    crop: str = Field(min_length=1, max_length=60)
    harvested_on: date
    quantity_kg: float = Field(gt=0, le=1e10)
    price_per_kg: float | None = Field(None, ge=0, le=1e6)


class PlanSave(Strict):
    crop_cycle_id: UUID | None = None
    inputs: finance.PlanInput


def _ids(d: dict) -> dict:
    return {k: str(v) if isinstance(v, UUID) else v for k, v in d.items()}


@router.post("/finance/calculate", tags=["Finance"])
def calculate(body: finance.PlanInput, user: User):
    return finance.calculate(body)


@router.post("/farms/{farm_id}/finance/plans", status_code=201, tags=["Finance"])
def save_plan(farm_id: UUID, body: PlanSave, c: Conn):
    get_farm(c, farm_id)
    r = finance.calculate(body.inputs)
    return one(c, "insert into financial_plans (farm_id, crop_cycle_id, inputs, result) values (:f, cast(:cy as uuid), cast(:i as jsonb), cast(:r as jsonb)) returning *", f=str(farm_id), cy=body.crop_cycle_id and str(body.crop_cycle_id), i=body.inputs.model_dump_json(), r=json.dumps(r))


@router.get("/farms/{farm_id}/finance", tags=["Finance"])
def finance_summary(farm_id: UUID, c: Conn):
    """Recorded expenses and harvests, the latest plan, and totals per year."""
    get_farm(c, farm_id)
    f = str(farm_id)
    ex = rows(c, "select * from farm_expenses where farm_id = :f order by spent_on desc, created_at desc limit 500", f=f)
    tr = rows(c, "select id, description, applied_on, cost from treatments where farm_id = :f and cost > 0 order by applied_on desc limit 500", f=f)
    yi = rows(c, "select * from yield_records where farm_id = :f order by harvested_on desc limit 200", f=f)
    years: dict = {}
    for e in ex:
        years.setdefault(e["spent_on"].year, dict(revenue=0.0, expenses=0.0))["expenses"] += float(e["amount"])
    for t in tr:
        years.setdefault(t["applied_on"].year, dict(revenue=0.0, expenses=0.0))["expenses"] += float(t["cost"])
    for y in yi:
        years.setdefault(y["harvested_on"].year, dict(revenue=0.0, expenses=0.0))["revenue"] += float(y["quantity_kg"]) * float(y["price_per_kg"] or 0)
    by = {}
    for e in ex:
        by[e["category"]] = by.get(e["category"], 0) + float(e["amount"])
    if tr:
        by["treatment"] = by.get("treatment", 0) + sum(float(t["cost"]) for t in tr)
    return dict(expenses=ex, treatments=tr, yields=yi, latest_plan=one(c, "select * from financial_plans where farm_id = :f order by created_at desc limit 1", f=f), by_category=by,
                by_year=[dict(year=k, **v, profit=v["revenue"] - v["expenses"]) for k, v in sorted(years.items())],
                yield_prediction=dict(available=False, reason="Machine-learned yield prediction needs several seasons of yield, weather and soil records from many farms. It is not offered until such data exists."))


@router.post("/farms/{farm_id}/expenses", status_code=201, tags=["Finance"])
def add_expense(farm_id: UUID, body: ExpenseIn, c: Conn):
    get_farm(c, farm_id)
    return one(c, "insert into farm_expenses (farm_id, crop_cycle_id, category, amount, spent_on, notes) values (:f, cast(:crop_cycle_id as uuid), :category, :amount, :spent_on, :notes) returning *", f=str(farm_id), **_ids(body.model_dump()))


@router.post("/farms/{farm_id}/yields", status_code=201, tags=["Finance"])
def add_yield(farm_id: UUID, body: YieldIn, c: Conn):
    get_farm(c, farm_id)
    return one(c, "insert into yield_records (farm_id, crop_cycle_id, crop, harvested_on, quantity_kg, price_per_kg) values (:f, cast(:crop_cycle_id as uuid), :crop, :harvested_on, :quantity_kg, :price_per_kg) returning *", f=str(farm_id), **_ids(body.model_dump()))


@router.delete("/farms/{farm_id}/{kind}/{rid}", status_code=204, tags=["Finance"])
def delete_record(farm_id: UUID, kind: Literal["expenses", "yields"], rid: UUID, c: Conn):
    table = {"expenses": "farm_expenses", "yields": "yield_records"}[kind]
    if not run(c, f"delete from {table} where id = :i and farm_id = :f", i=str(rid), f=str(farm_id)):
        raise not_found("Record")


@router.get("/market-prices", tags=["Finance"], dependencies=[Depends(limit("market", 20))])
def market_prices(user: User, commodity: Annotated[str, Query(min_length=2, max_length=60)], state: Annotated[str | None, Query(max_length=60)] = None, district: Annotated[str | None, Query(max_length=60)] = None):
    """AGMARKNET mandi prices published on data.gov.in. The API returns the current reporting day."""
    recs = market.fetch(commodity, state, district)
    with service_conn() as s:
        for r in recs:
            run(s, """insert into market_prices (commodity, variety, state, district, market, arrival_date, min_price, max_price, modal_price, source)
                      values (:commodity, :variety, :state, :district, :market, :arrival_date, :min_price, :max_price, :modal_price, :source)
                      on conflict (commodity, variety, state, district, market, arrival_date) do update set min_price = excluded.min_price, max_price = excluded.max_price, modal_price = excluded.modal_price, fetched_at = now()""", **r)
    return dict(records=recs, unit="INR per quintal (100 kg)", source=market.SOURCE)


# ------------------------------------------------------------------ knowledge
@router.get("/markets/crops", tags=["Finance"])
def mandi_crops(user: User):
    """Crops the best-mandi page can compare, with their AGMARKNET names."""
    return [dict(crop=k, commodity=v) for k, v in mandis.COMMODITY.items()]


@router.get("/markets/best", tags=["Finance"], dependencies=[Depends(limit("best_mandi", 15))])
def best_mandi(user: User, crop: Annotated[str, Query(min_length=2, max_length=40)], farm_id: UUID | None = None,
               lat: Annotated[float | None, Query(ge=-90, le=90)] = None, lon: Annotated[float | None, Query(ge=-180, le=180)] = None,
               state: Annotated[str | None, Query(max_length=60)] = None):
    """Today's prices at the mandis around the farm (or the given point) with estimated road distances, nearest first.
    Transport and commission are worked out in the browser from the farmer's own rates."""
    if farm_id:
        # Short connection: the place lookups below can take a while and need no database transaction of the user.
        with user_conn(user) as c:
            f = get_farm(c, farm_id)
        if lat is None or lon is None:
            lat, lon = f["lat"], f["lon"]
        state = state or f["state"]
    if (lat is None) != (lon is None):
        lat = lon = None
    return mandis.best(crop.strip().lower(), state, lat, lon)


@router.get("/knowledge", tags=["Knowledge"])
def list_knowledge(user: User, crop: str | None = None):
    return knowledge.for_crop(crop) if crop else knowledge.all_entries()


@router.get("/knowledge/{label}", tags=["Knowledge"])
def read_knowledge(label: str, user: User):
    e = knowledge.entry(label)
    if not e:
        raise AppError(404, "no_verified_information", "There is no source-checked information for this disease yet. Please ask your local Krishi Vigyan Kendra or agriculture officer.")
    return e


# ------------------------------------------------------------------ dashboard and notifications
@router.get("/dashboard", tags=["Dashboard"])
def dashboard(c: Conn, user: User):
    farms = rows(c, """select f.id, f.name, f.village, f.district, b.area_m2, st_x(st_centroid(b.geom)) as lon, st_y(st_centroid(b.geom)) as lat,
                              k.crop, k.variety, k.planting_date, k.expected_harvest_date, k.growth_stage,
                              ls.captured_at as last_scan_at, ls.diseases as last_scan_diseases,
                              (select count(*) from crop_scans x where x.farm_id = f.id) as scan_count
                       from farms f join farm_boundaries b on b.farm_id = f.id and b.is_current
                       left join lateral (select crop, variety, planting_date, expected_harvest_date, growth_stage from crop_cycles k where k.farm_id = f.id and k.status = 'active' order by planting_date desc limit 1) k on true
                       left join lateral (select s.captured_at, (select coalesce(jsonb_agg(distinct d.label), '[]') from scan_images i join disease_detections d on d.image_id = i.id
                                                                 where i.scan_id = s.id and not d.healthy and d.status <> 'uncertain') as diseases
                                          from crop_scans s where s.farm_id = f.id and s.status = 'completed' order by s.captured_at desc limit 1) ls on true
                       order by f.created_at""")
    # Scans of the last 90 days with their confirmed diseases, for the numbers at the top of the dashboard
    recent = rows(c, """select s.captured_at >= now() - interval '30 days' as last30, s.captured_at >= date_trunc('month', now()) as this_month,
                               (select coalesce(jsonb_agg(distinct d.label), '[]') from scan_images i join disease_detections d on d.image_id = i.id
                                where i.scan_id = s.id and not d.healthy and d.status <> 'uncertain') as diseases
                        from crop_scans s where s.status = 'completed' and s.captured_at >= now() - interval '90 days'""")
    counts: dict[str, int] = {}
    for r in recent:
        for label in r["diseases"]:
            counts[label] = counts.get(label, 0) + 1
    total = one(c, "select count(*) as n from crop_scans")["n"]
    stats = dict(scans_total=total, scans_month=sum(r["this_month"] for r in recent), scans_30d=sum(r["last30"] for r in recent),
                 healthy_30d=sum(r["last30"] and not r["diseases"] for r in recent), diseased_30d=sum(r["last30"] and bool(r["diseases"]) for r in recent),
                 top_diseases=[dict(label=k, scans=v) for k, v in sorted(counts.items(), key=lambda x: -x[1])[:4]])
    scans = rows(c, """select s.id, s.farm_id, f.name as farm_name, s.status, s.captured_at, (select original_path from scan_images i where i.scan_id = s.id order by position limit 1) as thumb,
                         (select coalesce(jsonb_agg(distinct d.label), '[]') from scan_images i join disease_detections d on d.image_id = i.id where i.scan_id = s.id and not d.healthy and d.status <> 'uncertain') as diseases,
                         (select max(g.severity_percent) from scan_images i join segmentation_results g on g.image_id = i.id where i.scan_id = s.id) as max_severity
                       from crop_scans s left join farms f on f.id = s.farm_id order by s.created_at desc limit 5""")
    for s in scans:
        s["thumbnail_url"] = sign(s.pop("thumb"))
    fin = one(c, """select (select coalesce(sum(amount), 0) from farm_expenses where spent_on >= date_trunc('year', now())) + (select coalesce(sum(cost), 0) from treatments where applied_on >= date_trunc('year', now())) as expenses,
                      (select coalesce(sum(quantity_kg * price_per_kg), 0) from yield_records where harvested_on >= date_trunc('year', now())) as revenue,
                      (select count(*) from farm_expenses) + (select count(*) from yield_records) + (select count(*) from treatments where cost > 0) as records""")
    return dict(farms=farms, recent_scans=scans, stats=stats, finance=dict(expenses=float(fin["expenses"]), revenue=float(fin["revenue"]), has_records=fin["records"] > 0),
                alerts=rows(c, "select * from notifications where read_at is null order by created_at desc limit 5"), models={t: s["state"] for t, s in registry().status().items()})


@router.get("/notifications", tags=["Notifications"])
def notifications(c: Conn, limit: Annotated[int, Query(ge=1, le=100)] = 30):
    return dict(items=rows(c, "select * from notifications order by created_at desc limit :l", l=limit), unread=one(c, "select count(*) as n from notifications where read_at is null")["n"])


@router.post("/notifications/read", status_code=204, tags=["Notifications"])
def mark_read(c: Conn, id: UUID | None = None):
    run(c, "update notifications set read_at = now() where read_at is null and (cast(:i as uuid) is null or id = cast(:i as uuid))", i=id and str(id))


# ------------------------------------------------------------------ system
@router.get("/health", tags=["System"])
def health():
    """Liveness: the process answers."""
    return dict(status="ok")


@router.get("/health/ready", tags=["System"])
def ready():
    """Readiness: the database answers."""
    with service_conn() as c:
        one(c, "select postgis_version()")
    return dict(status="ready")


@router.get("/models", tags=["System"])
def models():
    """Public status of every model: not_configured, invalid, available or loaded, with measured evaluation results."""
    return registry().status()


@router.get("/supported", tags=["System"])
def supported():
    """Crops and diseases the installed models really cover. Empty when no model is installed."""
    t, out = taxonomy()["classes"], {}
    for task, labels in registry().supported_classes().items():
        for lab in labels:
            k = t[lab]
            out.setdefault(k["crop"], {}).setdefault(lab, dict(label=lab, name=k["display_name"], healthy=k["healthy"], tasks=[]))["tasks"].append(task)
    return dict(configured=bool(out), crops=[dict(crop=k, classes=list(v.values())) for k, v in sorted(out.items())])


@router.get("/config-status", tags=["System"])
def config_status(user: User):
    """Which optional services are set up. Never contains any secret."""
    s = get_settings()
    return dict(weather="open-meteo", market_prices=bool(s.data_gov_in_api_key), storage="local")
