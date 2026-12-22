"""Crop scans: upload, results, overlays, Grad-CAM and PDF reports."""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Annotated
from uuid import UUID

from agrovision_core.fusion import possible_diseases
from agrovision_core.preprocess import InvalidImage, decode
from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile

from ..auth import Conn, User
from ..config import get_settings
from ..db import one, rows, run
from ..errors import AppError, not_found
from ..jobs import enqueue
from ..ml import registry, require_scan_models, taxonomy
from ..ratelimit import limit
from ..services import knowledge, reports, scan_plan
from ..storage import get_storage, sign, verify_token
from .farms import get_farm

router = APIRouter(tags=["Crop scans"])
EXT = {b"\xff\xd8\xff": ("jpg", "image/jpeg"), b"\x89PNG": ("png", "image/png"), b"RIFF": ("webp", "image/webp")}
VIDEO = {"video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov"}


def _kind(data: bytes) -> tuple[str, str]:
    return next((v for k, v in EXT.items() if data.startswith(k)), ("bin", "application/octet-stream"))


def _read(f: UploadFile, max_mb: int) -> bytes:
    data = f.file.read(max_mb * 2**20 + 1)
    if len(data) > max_mb * 2**20:
        raise AppError(413, "file_too_large", f"{f.filename}: the limit is {max_mb} MB")
    if not data:
        raise AppError(422, "empty_file", f"{f.filename}: the file is empty")
    return data


@router.post("/scans", status_code=202, dependencies=[Depends(limit("scan", 10))])
def create_scan(c: Conn, user: User, files: Annotated[list[UploadFile], File()], farm_id: Annotated[UUID | None, Form()] = None, crop_cycle_id: Annotated[UUID | None, Form()] = None,
                lat: Annotated[float | None, Form(ge=-90, le=90)] = None, lon: Annotated[float | None, Form(ge=-180, le=180)] = None,
                stated_crop: Annotated[str | None, Form(max_length=60)] = None, confidence: Annotated[float | None, Form(ge=0.05, le=0.95)] = None, iou: Annotated[float | None, Form(ge=0.1, le=0.9)] = None,
                tiled: Annotated[bool | None, Form()] = None):
    """Stores the photos (or one video) and queues the analysis. Poll GET /scans/{id} for the result.

    Answers 503 `model_not_configured` when no trained model is installed. Nothing is stored in that case.
    """
    require_scan_models()
    s = get_settings()
    if farm_id:
        get_farm(c, farm_id)
    elif crop_cycle_id:
        raise AppError(422, "farm_required", "Choose a farm when you link a crop")
    if (lat is None) != (lon is None):
        raise AppError(422, "location_incomplete", "Send both latitude and longitude")
    if stated_crop and stated_crop not in {x["crop"] for x in taxonomy()["classes"].values()}:
        stated_crop = None  # a crop the models do not know cannot be used as a cross-check
    video = len(files) == 1 and (files[0].content_type or "") in VIDEO
    if len(files) > s.max_images_per_scan:
        raise AppError(422, "too_many_files", f"Up to {s.max_images_per_scan} images can be scanned together")
    sid, st, items = str(uuid.uuid4()), get_storage(), []
    if video:
        data = _read(files[0], s.max_video_mb)
        if not (data[4:8] == b"ftyp" or data[:4] == b"\x1a\x45\xdf\xa3"):
            raise AppError(422, "invalid_video", "The file is not an MP4, MOV or WEBM video")
        items.append((0, f"scans/{user}/{sid}/video.{VIDEO[files[0].content_type]}", data, files[0].content_type, None))
    else:
        for i, f in enumerate(files):
            data = _read(f, s.max_image_mb)
            try:
                a = decode(data)
            except InvalidImage as e:
                raise AppError(422, "invalid_image", f"{f.filename}: {e}. Use JPG, PNG or WEBP.") from e
            ext, ct = _kind(data)
            items.append((i, f"scans/{user}/{sid}/{i}_original.{ext}", data, ct, a.shape))
    run(c, """insert into crop_scans (id, owner_id, farm_id, crop_cycle_id, location, stated_crop, media_kind, options, captured_at)
              values (:id, :u, cast(:f as uuid), cast(:cy as uuid), case when cast(:lon as float8) is null then null else st_setsrid(st_makepoint(:lon, :lat), 4326) end, :crop, :mk, cast(:o as jsonb), :t)""",
        id=sid, u=user, f=farm_id and str(farm_id), cy=crop_cycle_id and str(crop_cycle_id), lon=lon, lat=lat, crop=stated_crop,
        mk="video" if video else "image", o=json.dumps(dict(confidence=confidence, iou=iou, tiled=tiled)), t=datetime.now(timezone.utc))
    for i, path, data, ct, shp in items:
        st.put(path, data, ct)
        if not video:
            run(c, "insert into scan_images (scan_id, position, original_path, width, height, sha256) values (:s, :p, :o, :w, :h, :d)", s=sid, p=i, o=path, w=shp[1], h=shp[0], d=hashlib.sha256(data).hexdigest())
    enqueue(c, user, "scan", dict(scan_id=sid, video_path=items[0][1] if video else None))
    return dict(id=sid, status="queued")


def _image(i: dict) -> dict:
    return dict(id=i["id"], position=i["position"], status=i["status"], error=i["error"], width=i["width"], height=i["height"], frame_time_s=i["frame_time_s"], original_url=sign(i["original_path"]),
                annotated_url=sign(i["annotated_path"]), mask_url=sign(i["mask_path"]), report=i["report"])


SCAN = """select s.id, s.farm_id, f.name as farm_name, s.crop_cycle_id, st_x(s.location) as lon, st_y(s.location) as lat, s.stated_crop, s.media_kind, s.status, s.error, s.model_versions, s.options,
                 s.captured_at, s.created_at from crop_scans s left join farms f on f.id = s.farm_id"""


def load_scan(c, scan_id) -> dict:
    s = one(c, SCAN + " where s.id = :i", i=str(scan_id))
    if not s:
        raise not_found("Scan")
    s["images"] = [_image(i) for i in rows(c, "select * from scan_images where scan_id = :i order by position", i=str(scan_id))]
    for i in s["images"]:
        if i["report"] and "possible" not in i["report"]:  # scans saved before possible diseases were reported
            i["report"]["possible"] = possible_diseases(i["report"], taxonomy())
    labels = sorted({d["label"] for i in s["images"] if i["report"] for d in i["report"].get("diseases", []) + i["report"].get("possible", [])})
    s["knowledge"] = {k: e for k in labels if (e := knowledge.entry(k))}
    s["knowledge_missing"] = [k for k in labels if k not in s["knowledge"]]
    return s


@router.get("/scans")
def list_scans(c: Conn, farm_id: UUID | None = None, limit: Annotated[int, Query(ge=1, le=100)] = 30, offset: Annotated[int, Query(ge=0)] = 0):
    r = rows(c, SCAN + """ where (cast(:f as uuid) is null or s.farm_id = cast(:f as uuid)) order by s.created_at desc limit :l offset :o""", f=farm_id and str(farm_id), l=limit, o=offset)
    if not r:
        return []
    ids = [str(x["id"]) for x in r]
    imgs = rows(c, "select scan_id, position, original_path, report from scan_images where scan_id = any(cast(:i as uuid[])) order by position", i=ids)
    for s in r:
        own = [i for i in imgs if i["scan_id"] == s["id"]]
        s["image_count"] = len(own)
        s["thumbnail_url"] = sign(own[0]["original_path"]) if own else None
        s["diseases"] = sorted({d["label"] for i in own if i["report"] for d in i["report"].get("diseases", [])})
    return r


@router.get("/scans/{scan_id}")
def read_scan(scan_id: UUID, c: Conn):
    return load_scan(c, scan_id)


@router.get("/scans/{scan_id}/plan", dependencies=[Depends(limit("plan", 30))])
def read_plan(scan_id: UUID, c: Conn):
    """Summary of a scan: best guess, spread speed from the forecast, spray times and today's mandi prices."""
    s = load_scan(c, scan_id)
    if s["status"] != "completed":
        raise AppError(409, "scan_not_finished", "The scan has not finished yet")
    farm = get_farm(c, s["farm_id"]) if s["farm_id"] else None
    if farm:  # the harvest the farmer entered last on the Yield & Profit page, used to fill in the calculator
        p = one(c, "select (inputs ->> 'yield_kg_per_ha')::float8 as y from financial_plans where farm_id = :f order by created_at desc limit 1", f=str(farm["id"]))
        farm = {**farm, "usual_yield_kg_per_ha": p and p["y"]}
    return scan_plan.build(s, farm, taxonomy())


@router.delete("/scans/{scan_id}", status_code=204)
def delete_scan(scan_id: UUID, c: Conn):
    paths = [p for i in rows(c, "select original_path, annotated_path, mask_path from scan_images where scan_id = :i", i=str(scan_id)) for p in i.values() if p]
    if not run(c, "delete from crop_scans where id = :i", i=str(scan_id)):
        raise not_found("Scan")
    get_storage().delete(paths)


@router.get("/scans/{scan_id}/report.pdf", dependencies=[Depends(limit("pdf", 20))])
def report_pdf(scan_id: UUID, c: Conn):
    """Built only from stored inference results."""
    s = load_scan(c, scan_id)
    if s["status"] != "completed":
        raise AppError(409, "not_ready", "The report is available once the scan is complete")
    paths = {i["position"]: i["annotated_path"] or i["original_path"] for i in rows(c, "select position, original_path, annotated_path from scan_images where scan_id = :i", i=str(scan_id))}
    st = get_storage()
    pdf = reports.build(s, {k: st.get(p) for k, p in paths.items()}, taxonomy())
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="agrovision-scan-{str(scan_id)[:8]}.pdf"'})


@router.get("/scans/{scan_id}/images/{image_id}/gradcam", dependencies=[Depends(limit("gradcam", 10))])
def gradcam(scan_id: UUID, image_id: UUID, label: str, c: Conn):
    """Shows which areas influenced the classifier. It does not mark diseased tissue."""
    import cv2
    i = one(c, "select original_path from scan_images where id = :i and scan_id = :s", i=str(image_id), s=str(scan_id))
    if not i:
        raise not_found("Image")
    clf = registry().get("classification")
    if label not in clf.art.classes:
        raise AppError(422, "unknown_label", "The classifier does not know this class")
    im = decode(get_storage().get(i["original_path"]), 1280)
    heat = cv2.applyColorMap((clf.gradcam(im, label) * 255).astype("uint8"), cv2.COLORMAP_VIRIDIS)
    _, png = cv2.imencode(".jpg", cv2.addWeighted(im[..., ::-1], 0.55, heat, 0.45, 0))
    return Response(png.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})


@router.get("/media/{token}", tags=["System"])
def media(token: str):
    """Private files through links that expire. Links are only issued after a row-level security check."""
    path = verify_token(token)
    data = get_storage().get(path)
    # Vary: without it the browser reuses a copy loaded by a plain <img>, which has no CORS headers, and then refuses it to the map
    return Response(data, media_type=_kind(data)[1], headers={"Cache-Control": "private, max-age=900", "Vary": "Origin", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'"})
