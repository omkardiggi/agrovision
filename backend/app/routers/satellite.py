"""Sentinel-2 images of a farm: dates, pictures, the vigour trend with a short estimate ahead, and two dates compared."""
from datetime import date
from uuid import UUID

import numpy as np
from fastapi import APIRouter

from ..auth import Conn, User
from ..db import one, rows
from ..errors import AppError, not_found
from ..jobs import enqueue
from ..ratelimit import hit
from ..services import satellite as sat
from ..storage import get_storage, sign
from .farms import get_farm

router = APIRouter(tags=["Satellite"])

OBS = """select o.id, o.scene_id, o.acquired_at, o.scene_cloud_cover, o.valid_fraction, o.status, o.details, o.corners,
                (select jsonb_object_agg(v.index_name, jsonb_build_object('mean', v.mean, 'median', v.median, 'p10', v.p10, 'p90', v.p90, 'std', v.std, 'valid_pixels', v.valid_pixels))
                 from vegetation_index_stats v where v.observation_id = o.id) as stats
         from satellite_observations o join farm_boundaries b on b.id = o.boundary_id and b.is_current
         where o.farm_id = :f"""


def _job(c, farm_id: str) -> dict | None:
    return one(c, """select id, status, error, created_at, finished_at from jobs
                     where kind = 'satellite_sync' and payload->>'farm_id' = :f order by created_at desc limit 1""", f=farm_id)


def _out(o: dict) -> dict:
    d = o["details"] or {}
    s = o["stats"] or {}
    return dict(id=str(o["id"]), date=o["acquired_at"].date().isoformat(), acquired_at=o["acquired_at"], platform=d.get("platform"),
                status=o["status"], clear=o["valid_fraction"], scene_cloud=o["scene_cloud_cover"],
                ndvi=s.get("ndvi"), ndmi=s.get("ndmi"), weak=d.get("weak"),
                images={k: sign(p) for k, p in (d.get("images") or {}).items()}, corners=o["corners"])


@router.get("/farms/{farm_id}/satellite")
def satellite(farm_id: UUID, c: Conn, user: User):
    f = get_farm(c, farm_id)
    obs = rows(c, OBS + " order by o.acquired_at desc", f=str(farm_id))
    job = _job(c, str(farm_id))
    if any(((o["details"] or {}).get("v") or 1) < sat.IMAGE_VERSION for o in obs) and not (job and job["status"] in ("queued", "running")):
        # pictures made by an older version: redo them in the background
        enqueue(c, user, "satellite_sync", dict(farm_id=str(farm_id)))
        job = _job(c, str(farm_id))
    today = date.today()
    clear = [(o["acquired_at"].date(), o["stats"]["ndvi"]["mean"]) for o in obs
             if o["stats"] and "ndvi" in o["stats"] and (o["valid_fraction"] or 0) >= 0.5]
    seen = [((o["details"] or {}).get("platform") or "sentinel-2", o["acquired_at"].date()) for o in obs]
    return dict(farm_id=str(f["id"]), observations=[_out(o) for o in obs if ((o["details"] or {}).get("v") or 1) >= sat.IMAGE_VERSION], job=job,
                trend=sat.trend(clear, today), next_passes=sat.next_passes(seen, today),
                source=dict(name="Copernicus Sentinel-2 L2A", catalogue="Earth Search (Element 84)", pixel_m=10,
                            ndvi_range=sat.NDVI_RANGE, ndmi_range=sat.NDMI_RANGE, change_range=sat.CHANGE_RANGE))


@router.post("/farms/{farm_id}/satellite/refresh", status_code=202)
def refresh(farm_id: UUID, c: Conn, user: User):
    """Looks for new images in the background. While one search runs, asking again returns that one."""
    get_farm(c, farm_id)
    j = _job(c, str(farm_id))
    if j and j["status"] in ("queued", "running"):
        return dict(job_id=str(j["id"]), status=j["status"])
    hit(f"satellite:{user}", 6, 600)
    return dict(job_id=enqueue(c, user, "satellite_sync", dict(farm_id=str(farm_id))), status="queued")


@router.get("/farms/{farm_id}/satellite/compare")
def compare(farm_id: UUID, a: UUID, b: UUID, c: Conn):
    """Crop vigour on date b minus date a, pixel by pixel, over the parts of the field that were clear on both dates."""
    get_farm(c, farm_id)
    got = {str(o["id"]): o for o in rows(c, OBS + " and o.id in (:a, :b)", f=str(farm_id), a=str(a), b=str(b))}
    if str(a) not in got or str(b) not in got:
        raise not_found("Satellite image")
    oa, ob = got[str(a)], got[str(b)]
    if oa["acquired_at"] > ob["acquired_at"]:
        oa, ob = ob, oa
    da, db = oa["details"] or {}, ob["details"] or {}
    if not da.get("ndvi_npy") or not db.get("ndvi_npy"):
        raise AppError(422, "no_reading", "One of these dates was too cloudy to compare")
    g = db["grid"]
    if da.get("grid") != g:
        raise AppError(422, "different_grid", "These two images cover the field differently and cannot be compared")
    st = get_storage()
    mask = sat.field_mask(g)
    ch = sat.change(sat.load_npy(st.get(da["ndvi_npy"])), sat.load_npy(st.get(db["ndvi_npy"])), mask, g)
    diff = ch.pop("diff")
    path = f"satellite/{farm_id}/compare/v{sat.IMAGE_VERSION}_{oa['id']}_{ob['id']}.png"
    try:
        st.get(path)
    except AppError:
        st.put(path, sat.overlay(sat.colourize(diff, -sat.CHANGE_RANGE, sat.CHANGE_RANGE, sat.CHANGE), mask, np.isfinite(diff)), "image/png")
    return dict(a=_out(oa), b=_out(ob), days_apart=(ob["acquired_at"].date() - oa["acquired_at"].date()).days, image=sign(path), corners=ob["corners"], **ch)
