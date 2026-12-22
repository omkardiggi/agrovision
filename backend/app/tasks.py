"""Background job handlers. They use the service role, so each one re-checks who owns the data it touches."""
from __future__ import annotations

import hashlib
import json
import logging
import tempfile
from pathlib import Path

import numpy as np
from agrovision_core.artifacts import ModelNotConfigured
from agrovision_core.pipeline import analyse, overlay
from agrovision_core.preprocess import decode

from .db import one, rows, run, service_conn
from .errors import AppError
from .jobs import handler
from .ml import registry
from .services import alerts
from .storage import get_storage

log = logging.getLogger("agrovision.tasks")
WORK_SIDE = 2560
MAX_FRAMES = 12


def _encode(rgb: np.ndarray, ext: str = ".jpg") -> bytes:
    import cv2
    return cv2.imencode(ext, rgb[..., ::-1] if rgb.shape[-1] == 3 else rgb[..., [2, 1, 0, 3]])[1].tobytes()


def notify(c, owner, kind: str, params: dict, link: str | None = None, key: str | None = None) -> None:
    run(c, "insert into notifications (owner_id, kind, params, link, dedupe_key) values (:o, :k, cast(:p as jsonb), :l, :d) on conflict (owner_id, dedupe_key) do nothing", o=str(owner), k=kind, p=json.dumps(params, default=str), l=link, d=key)


def video_frames(data: bytes) -> list[tuple[float, np.ndarray]]:
    """Evenly spaced frames; within each interval the sharpest candidate wins."""
    import cv2
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "v"
        f.write_bytes(data)
        cap = cv2.VideoCapture(str(f))
        try:
            fps, n = cap.get(cv2.CAP_PROP_FPS) or 25, int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            if n <= 0 or not cap.isOpened():
                raise AppError(422, "invalid_video", "The video cannot be read")
            if n / fps > 120:
                raise AppError(422, "video_too_long", "Videos can be up to 2 minutes long")
            k, out = int(np.clip(n / fps / 2, 1, MAX_FRAMES)), []
            for i in range(k):
                best = None
                for j in (0.3, 0.5, 0.7):
                    p = int((i + j) * n / k)
                    cap.set(cv2.CAP_PROP_POS_FRAMES, p)
                    ok, fr = cap.read()
                    if ok:
                        s = cv2.Laplacian(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var()
                        if best is None or s > best[0]:
                            best = (s, p / fps, fr[..., ::-1].copy())
                if best:
                    out.append(best[1:])
            return out
        finally:
            cap.release()


def _store_result(c, scan: dict, img_id: str, prefix: str, image: np.ndarray, rep: dict, arr: dict) -> None:
    st, ann, mask = get_storage(), None, None
    if rep["status"] == "completed":
        ann = f"{prefix}_annotated.jpg"
        st.put(ann, _encode(overlay(image, rep, arr)), "image/jpeg")
        if "lesion_mask" in arr:
            mask = f"{prefix}_mask.png"
            m = arr["lesion_mask"]
            st.put(mask, _encode(np.dstack([np.full(m.shape, v, np.uint8) for v in (220, 38, 38)] + [m.astype(np.uint8) * 255]), ".png"), "image/png")
    rep = json.loads(json.dumps(rep, default=lambda o: o.item() if isinstance(o, np.generic) else str(o)))
    run(c, "update scan_images set status = :s, report = cast(:r as jsonb), annotated_path = :a, mask_path = :m, width = :w, height = :h where id = :i", s=rep["status"], r=json.dumps(rep), a=ann, m=mask, w=image.shape[1], h=image.shape[0], i=img_id)
    run(c, "delete from disease_detections where image_id = :i", i=img_id)
    run(c, "delete from segmentation_results where image_id = :i", i=img_id)
    for r in rep["regions"]:
        run(c, """insert into disease_detections (image_id, region_number, label, crop, healthy, status, box, detector_confidence, classifier_confidence, reliability, candidates)
                  values (:i, :n, :l, :cr, :h, :s, cast(:b as real[]), :dc, :cc, :rel, cast(:ca as text[]))""", i=img_id, n=r["id"] + 1, l=r["label"], cr=r["crop"], h=r["healthy"], s=r["status"], b=r["box"], dc=r["detector_confidence"],
            cc=r["classifier_confidence"], rel=r["reliability"], ca=r["candidates"])
    w = rep["image_classification"]
    if w and not rep["regions"]:
        run(c, "insert into disease_detections (image_id, label, crop, healthy, status, classifier_confidence, candidates) values (:i, :l, :cr, :h, :s, :cc, cast(:ca as text[]))", i=img_id, l=w["label"], cr=w["crop"], h=w["healthy"],
            s="uncertain" if w["uncertain"] else "single_model", cc=w["confidence"], ca=[t["label"] for t in w["top_k"]])
    if s := rep["segmentation"]:
        run(c, "insert into segmentation_results (image_id, severity_percent, lesion_pixels, plant_pixels, tissue_method, per_disease) values (:i, :s, :l, :p, :t, cast(:d as jsonb))", i=img_id, s=s["severity_percent"], l=s["lesion_pixels"],
            p=s["plant_pixels"], t=s["tissue_method"], d=json.dumps(s["per_disease"]))


@handler("scan")
def run_scan(job: dict) -> None:
    sid = job["payload"]["scan_id"]
    with service_conn() as c:
        scan = one(c, "select * from crop_scans where id = :i and owner_id = :o", i=sid, o=str(job["owner_id"]))
        if not scan:
            return  # deleted in the meantime
        run(c, "update crop_scans set status = 'processing' where id = :i", i=sid)
    st, reg, opt = get_storage(), registry(), scan["options"]
    base = f"scans/{scan['owner_id']}/{sid}"
    try:
        if job["payload"].get("video_path"):
            if not job["payload"]["video_path"].startswith(base + "/"):
                raise AppError(403, "forbidden", "This video belongs to another scan")
            frames = video_frames(st.get(job["payload"]["video_path"]))
            with service_conn() as c:
                for i, (t, f) in enumerate(frames):
                    data = _encode(f)
                    st.put(f"{base}/{i}_original.jpg", data, "image/jpeg")
                    run(c, "insert into scan_images (scan_id, position, original_path, width, height, sha256, frame_time_s) values (:s, :p, :o, :w, :h, :d, :t) on conflict (scan_id, position) do nothing", s=sid, p=i, o=f"{base}/{i}_original.jpg",
                        w=f.shape[1], h=f.shape[0], d=hashlib.sha256(data).hexdigest(), t=t)
        with service_conn() as c:
            images = rows(c, "select id, position, original_path from scan_images where scan_id = :i and status = 'queued' order by position", i=sid)
        versions = {}
        for im in images:
            a = decode(st.get(im["original_path"]), WORK_SIDE)
            try:
                rep, arr = analyse(a, reg, opt.get("confidence"), opt.get("iou"), opt.get("tiled"), scan["stated_crop"])
            except ModelNotConfigured as e:
                raise AppError(503, "model_not_configured", str(e)) from e
            versions |= rep["models"]
            with service_conn() as c:
                _store_result(c, scan, str(im["id"]), f"{base}/{im['position']}", a, rep, arr)
        with service_conn() as c:
            run(c, "update crop_scans set status = 'completed', model_versions = cast(:v as jsonb), error = null where id = :i", v=json.dumps(versions), i=sid)
            found = rows(c, "select distinct d.label from disease_detections d join scan_images i on i.id = d.image_id where i.scan_id = :i and not d.healthy and d.status <> 'uncertain'", i=sid)
            notify(c, scan["owner_id"], "scan_disease_found" if found else "scan_completed", dict(labels=[f["label"] for f in found]), f"/scan?id={sid}", f"scan:{sid}")
        if found and scan.get("farm_id"):
            alerts.check_owner_farm(str(scan["farm_id"]))  # a spread alert should not wait for the next check
    except Exception as e:
        with service_conn() as c:
            run(c, "update crop_scans set status = 'failed', error = :e where id = :i", e=e.message if isinstance(e, AppError) else "The analysis stopped because of a server problem", i=sid)
            notify(c, scan["owner_id"], "scan_failed", {}, f"/scan?id={sid}", f"scan-failed:{sid}")
        raise


# ------------------------------------------------------------------ satellite images
SAT_MAX_SCENES = 250  # cloudy dates are only recorded, not read, so a year (about 150 dates) fits in one search


def _sat_store(c, f: dict, s: dict, r: dict | None, g: dict, mask: np.ndarray) -> None:
    """One date of one field: the observation, its index statistics and its pictures."""
    from .services import satellite as sat
    details = dict(platform=s["platform"], grid=g, field_pixels=int(mask.sum()), v=sat.IMAGE_VERSION)
    stats = {}
    status, vf = ("cloud_covered", None) if r is None else (r["status"], r["valid_fraction"])
    if r is not None and "ndvi" in r:
        st = get_storage()
        pre = f"satellite/{f['id']}/{str(f['boundary_id'])[:8]}/{s['id']}"
        imgs = {"true_colour": sat.overlay(sat.true_colour(r["bands"])),
                "ndvi": sat.overlay(sat.colourize(r["ndvi"], *sat.NDVI_RANGE, sat.VIGOUR), mask, np.isfinite(r["ndvi"])),
                "ndmi": sat.overlay(sat.colourize(r["ndmi"], *sat.NDMI_RANGE, sat.WATER), mask, np.isfinite(r["ndmi"]))}
        for k, data in imgs.items():
            st.put(f"{pre}/{k}.png", data, "image/png")
        st.put(f"{pre}/ndvi.npy", sat.npy(r["ndvi"]), "application/octet-stream")
        details.update(images={k: f"{pre}/{k}.png" for k in imgs}, ndvi_npy=f"{pre}/ndvi.npy", weak=sat.weak_patch(r["ndvi"], mask, g))
        for name in ("ndvi", "ndmi"):
            v = sat.stats(r[name], mask)
            if v:
                stats[name] = v
        if not stats:
            status = "cloud_covered"
    o = one(c, """insert into satellite_observations (farm_id, boundary_id, provider, scene_id, acquired_at, scene_cloud_cover, valid_fraction, status, asset_prefix, corners, details)
                  values (:f, :b, 'earth_search', :sid, :at, :cc, :vf, :st, :pre, cast(:corners as jsonb), cast(:d as jsonb))
                  on conflict (boundary_id, scene_id) do nothing returning id""",
              f=f["id"], b=f["boundary_id"], sid=s["id"], at=s["when"], cc=s["cloud"], vf=vf, st=status,
              pre=details.get("ndvi_npy", "").rsplit("/", 1)[0] or None, corners=json.dumps(sat.corners(g)), d=json.dumps(details))
    if o:
        for name, v in stats.items():
            run(c, "insert into vegetation_index_stats (observation_id, index_name, mean, median, p10, p90, std, valid_pixels) values (:o, :n, :mean, :median, :p10, :p90, :std, :valid_pixels)",
                o=o["id"], n=name, **v)


@handler("satellite_sync")
def satellite_sync(job: dict) -> None:
    """Adds every Sentinel-2 date of the past year not yet stored for the farm's current boundary, newest first,
    so the page fills in while the job runs."""
    from concurrent.futures import ThreadPoolExecutor
    from datetime import date, timedelta

    from .config import get_settings
    from .services import satellite as sat
    fid = job["payload"]["farm_id"]
    with service_conn() as c:
        f = one(c, """select f.id, f.owner_id, b.id as boundary_id, st_asgeojson(b.geom)::json as geom,
                             st_x(st_centroid(b.geom)) as lon, st_y(st_centroid(b.geom)) as lat
                      from farms f join farm_boundaries b on b.farm_id = f.id and b.is_current where f.id = :f""", f=fid)
    if not f or str(f["owner_id"]) != str(job["owner_id"]):
        raise AppError(404, "not_found", "Farm was not found")
    ring = f["geom"]["coordinates"][0]
    g = sat.grid(ring, sat.utm_epsg(f["lon"], f["lat"]))
    mask = sat.field_mask(g)
    bbox = [min(p[0] for p in ring), min(p[1] for p in ring), max(p[0] for p in ring), max(p[1] for p in ring)]
    today = date.today()
    scenes = sat.pick(sat.search(bbox, today - timedelta(days=get_settings().satellite_history_days), today))
    with service_conn() as c:
        # dates stored with an older kind of picture are read again
        run(c, "delete from satellite_observations where boundary_id = :b and coalesce((details->>'v')::int, 1) < :v", b=f["boundary_id"], v=sat.IMAGE_VERSION)
        done = {r["scene_id"] for r in rows(c, "select scene_id from satellite_observations where boundary_id = :b", b=f["boundary_id"])}
    todo = [s for s in scenes if s["id"] not in done][:SAT_MAX_SCENES]
    log.info("satellite sync of farm %s: %d new dates of %d", fid, len(todo), len(scenes))

    def one_scene(s: dict) -> None:
        try:
            r = None if (s["cloud"] or 0) > sat.MAX_SCENE_CLOUD else sat.read_scene(s, g, mask)
        except Exception as e:  # one unreadable image must not stop the rest; it is tried again next time
            log.warning("satellite image %s could not be read: %s", s["id"], type(e).__name__)
            return
        with service_conn() as c:
            _sat_store(c, f, s, r, g, mask)

    with ThreadPoolExecutor(3) as ex:
        list(ex.map(one_scene, todo))
