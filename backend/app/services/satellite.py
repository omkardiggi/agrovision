"""Sentinel-2 images of a farm: true colour, crop vigour (NDVI) and leaf water (NDMI), date by date.

Images come from the free Sentinel-2 L2A archive on AWS, found through the Earth Search catalogue (no account, no key).
Only the farm's own window of each 100 km image is read. Pixels are 10 m squares. Clouds and their shadows are
masked with the scene classification that comes with every image.
"""
from __future__ import annotations

import io
import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import httpx
import numpy as np
from PIL import Image, ImageDraw

from ..config import get_settings
from ..errors import UpstreamError

log = logging.getLogger("agrovision.satellite")

BANDS = ("red", "green", "blue", "nir", "swir16")
# scene classification: 4 vegetation, 5 bare soil, 6 water, 7 unclassified. Everything else is cloud, shadow, snow or no data.
CLEAR = (4, 5, 6, 7)
MARGIN_M = 60
MAX_SCENE_CLOUD = 70     # per cent of the whole 100 km image: above this the farm is almost never clear
CLEAR_ENOUGH = 0.3       # share of the farm that must be clear to compute the indices
REPEAT_DAYS = 10         # each Sentinel-2 satellite passes over the same place every 10 days
NDVI_RANGE = (-0.1, 0.9)
NDMI_RANGE = (-0.4, 0.6)
CHANGE_RANGE = 0.3
WEAK_DROP = 0.1          # NDVI this far below the field's median counts as a weak patch


# ------------------------------------------------------------------ geometry
def utm_epsg(lon: float, lat: float) -> int:
    return (32600 if lat >= 0 else 32700) + int((lon + 180) // 6) + 1


def grid(ring: list[list[float]], epsg: int) -> dict:
    """A 10 m grid around the field, lined up with the Sentinel-2 pixels (their corners lie on multiples of 10 m)."""
    from pyproj import Transformer
    tr = Transformer.from_crs("EPSG:4326", f"EPSG:{epsg}", always_xy=True)
    xs, ys = tr.transform([p[0] for p in ring], [p[1] for p in ring])
    x0 = math.floor((min(xs) - MARGIN_M) / 10) * 10
    y0 = math.floor((min(ys) - MARGIN_M) / 10) * 10
    x1 = math.ceil((max(xs) + MARGIN_M) / 10) * 10
    y1 = math.ceil((max(ys) + MARGIN_M) / 10) * 10
    return dict(epsg=epsg, x0=x0, y1=y1, width=int((x1 - x0) // 10), height=int((y1 - y0) // 10),
                ring=[[(x - x0) / 10, (y1 - y) / 10] for x, y in zip(xs, ys)])


def field_mask(g: dict) -> np.ndarray:
    """True for pixels whose centre lies inside the field."""
    from shapely import contains_xy
    from shapely.geometry import Polygon
    poly = Polygon(g["ring"])
    yy, xx = np.mgrid[0:g["height"], 0:g["width"]]
    m = contains_xy(poly, xx + 0.5, yy + 0.5)
    if m.sum() < 4:  # a very small field: any pixel it touches
        m = contains_xy(poly.buffer(0.71), xx + 0.5, yy + 0.5)
    return m


def corners(g: dict) -> list[list[float]]:
    from pyproj import Transformer
    tr = Transformer.from_crs(f"EPSG:{g['epsg']}", "EPSG:4326", always_xy=True)
    x0, y1, x1, y0 = g["x0"], g["y1"], g["x0"] + g["width"] * 10, g["y1"] - g["height"] * 10
    return [list(map(lambda v: round(v, 7), tr.transform(x, y))) for x, y in ((x0, y1), (x1, y1), (x1, y0), (x0, y0))]


def pixel_lonlat(g: dict, col: float, row: float) -> tuple[float, float]:
    from pyproj import Transformer
    tr = Transformer.from_crs(f"EPSG:{g['epsg']}", "EPSG:4326", always_xy=True)
    lon, lat = tr.transform(g["x0"] + (col + 0.5) * 10, g["y1"] - (row + 0.5) * 10)
    return round(lat, 6), round(lon, 6)


# ------------------------------------------------------------------ catalogue
def search(bbox: list[float], start: date, end: date) -> list[dict]:
    """All Sentinel-2 L2A images over the box, newest first."""
    url = get_settings().stac_url
    body = {"collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z",
            "limit": 100, "sortby": [{"field": "properties.datetime", "direction": "desc"}],
            "fields": {"include": ["id", "properties.datetime", "properties.platform", "properties.eo:cloud_cover", "properties.earthsearch:boa_offset_applied", "assets"]}}
    out: list[dict] = []
    try:
        with httpx.Client(timeout=60) as h:
            for _ in range(10):
                r = h.post(url, json=body)
                r.raise_for_status()
                j = r.json()
                out += j.get("features", [])
                nxt = next((ln for ln in j.get("links", []) if ln.get("rel") == "next"), None)
                if not nxt or not j.get("features"):
                    break
                body = {**body, **(nxt.get("body") or {})}
    except (httpx.HTTPError, ValueError) as e:
        raise UpstreamError("The Sentinel-2 image catalogue", "Please try again later.") from e
    return out


def scene(it: dict) -> dict:
    p = it["properties"]
    return dict(id=it["id"], day=date.fromisoformat(p["datetime"][:10]), when=p["datetime"], platform=p.get("platform") or "sentinel-2",
                cloud=p.get("eo:cloud_cover"), offset_applied=bool(p.get("earthsearch:boa_offset_applied")), assets={k: it["assets"][k] for k in (*BANDS, "scl") if k in it.get("assets", {})})


def pick(items: list[dict]) -> list[dict]:
    """One image per day: where two tiles or two processings cover the farm on the same day, the clearer, newer one."""
    best: dict[date, dict] = {}
    for s in map(scene, items):
        if len(s["assets"]) < len(BANDS) + 1:
            continue
        o = best.get(s["day"])
        if o is None or ((s["cloud"] or 0), -int(s["id"].rsplit("_", 2)[-2] or 0)) < ((o["cloud"] or 0), -int(o["id"].rsplit("_", 2)[-2] or 0)):
            best[s["day"]] = s
    return sorted(best.values(), key=lambda s: s["day"], reverse=True)


def next_passes(days_seen: list[tuple[str, date]], today: date, ahead: int = 30) -> list[dict]:
    """Expected dates of the next images: each satellite's track repeats every 10 days."""
    recent = {(p, d.toordinal() % REPEAT_DAYS) for p, d in days_seen if (today - d).days <= 45}
    out = []
    for i in range(1, ahead + 1):
        d = today + timedelta(days=i)
        for p in sorted({p for p, k in recent if k == d.toordinal() % REPEAT_DAYS}):
            out.append(dict(date=d.isoformat(), platform=p))
    return out


# ------------------------------------------------------------------ reading pixels
def _read(asset: dict, g: dict, offset: bool = True) -> np.ndarray:
    """The farm's window of one band, on the farm's 10 m grid. 20 m bands are repeated into 10 m squares."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.vrt import WarpedVRT
    from rasterio.windows import from_bounds
    H, W = g["height"], g["width"]
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", AWS_NO_SIGN_REQUEST="YES", GDAL_HTTP_MAX_RETRY="3", GDAL_HTTP_RETRY_DELAY="1",
                      CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_MULTIPLEX="YES", GDAL_HTTP_VERSION="2"):
        with rasterio.open(asset["href"]) as ds:
            if ds.crs and ds.crs.to_epsg() == g["epsg"]:
                win = from_bounds(g["x0"], g["y1"] - H * 10, g["x0"] + W * 10, g["y1"], ds.transform)
                a = ds.read(1, window=win, out_shape=(H, W), boundless=True, fill_value=0, resampling=Resampling.nearest)
            else:  # an image from the next UTM zone: warp it onto the farm's grid
                with WarpedVRT(ds, crs=f"EPSG:{g['epsg']}", transform=from_origin(g["x0"], g["y1"], 10, 10), width=W, height=H,
                               resampling=Resampling.nearest, nodata=0) as v:
                    a = v.read(1)
    rb = (asset.get("raster:bands") or [{}])[0]
    if "scale" in rb:
        # Earth Search has already applied the offset of processing baseline 04.00+ when it says so ("boa_offset_applied")
        a = np.where(a == 0, np.nan, a * rb["scale"] + (rb.get("offset", 0) if offset else 0)).astype("float32")
    return a


def read_scene(s: dict, g: dict, mask: np.ndarray) -> dict:
    """Reads the cloud mask first; the other bands only if enough of the field is clear."""
    scl = _read(s["assets"]["scl"], g).astype("uint8")
    inside = int(mask.sum())
    have = mask & (scl > 0)
    clear = mask & np.isin(scl, CLEAR)
    out = dict(valid_fraction=float(clear.sum() / inside) if inside else 0.0, field_pixels=inside, clear=clear)
    if have.sum() < inside * 0.5:
        return {**out, "status": "no_data"}
    if out["valid_fraction"] < CLEAR_ENOUGH:
        return {**out, "status": "cloud_covered"}
    with ThreadPoolExecutor(len(BANDS)) as ex:
        b = dict(zip(BANDS, ex.map(lambda k: _read(s["assets"][k], g, not s.get("offset_applied")), BANDS)))
    ok = np.isin(scl, CLEAR) & np.isfinite(b["red"]) & np.isfinite(b["nir"])
    with np.errstate(divide="ignore", invalid="ignore"):
        ndvi = np.where(ok, (b["nir"] - b["red"]) / (b["nir"] + b["red"]), np.nan).astype("float32")
        ndmi = np.where(ok & np.isfinite(b["swir16"]), (b["nir"] - b["swir16"]) / (b["nir"] + b["swir16"]), np.nan).astype("float32")
    return {**out, "status": "ok" if out["valid_fraction"] >= 0.9 else "partly_cloudy", "bands": b, "ndvi": ndvi, "ndmi": ndmi, "sky_ok": ok}


def stats(a: np.ndarray, where: np.ndarray) -> dict | None:
    v = a[where & np.isfinite(a)]
    if v.size == 0:
        return None
    return dict(mean=float(v.mean()), median=float(np.median(v)), p10=float(np.percentile(v, 10)), p90=float(np.percentile(v, 90)), std=float(v.std()), valid_pixels=int(v.size))


def weak_patch(ndvi: np.ndarray, mask: np.ndarray, g: dict) -> dict | None:
    """Share of the field clearly below its own median, and where the weakest patch is (to walk to and scan a leaf)."""
    inside = mask & np.isfinite(ndvi)
    if inside.sum() < 9:
        return None
    med = float(np.median(ndvi[inside]))
    weak = inside & (ndvi < med - WEAK_DROP)
    share = float(weak.sum() / inside.sum())
    if not weak.any():
        return dict(share=0.0)
    # the 3 x 3 neighbourhood with the lowest average, so one odd pixel does not decide
    f = np.where(inside, ndvi, np.nan)
    p = np.pad(f, 1, constant_values=np.nan)
    stack = np.stack([p[r:r + f.shape[0], c:c + f.shape[1]] for r in range(3) for c in range(3)])
    n = np.isfinite(stack).sum(axis=0)
    avg = np.divide(np.nansum(stack, axis=0), n, out=np.full(f.shape, np.inf), where=n > 0)
    avg = np.where(weak, avg, np.inf)
    row, col = np.unravel_index(int(np.argmin(avg)), avg.shape)
    lat, lon = pixel_lonlat(g, col, row)
    return dict(share=round(share, 4), lat=lat, lon=lon)


# ------------------------------------------------------------------ pictures
# colour stops (value 0..1 -> RGB). Vigour and water are one hue, light to dark, so "more" always reads darker;
# change is two hues around a grey middle: red worse, green better.
VIGOUR = [(0.0, (247, 244, 222)), (0.35, (200, 224, 160)), (0.7, (91, 163, 83)), (1.0, (0, 79, 42))]
WATER = [(0.0, (246, 239, 225)), (0.35, (190, 214, 230)), (0.7, (88, 145, 196)), (1.0, (8, 56, 120))]
CHANGE = [(0.0, (165, 15, 21)), (0.3, (232, 132, 108)), (0.5, (222, 222, 222)), (0.7, (120, 190, 112)), (1.0, (0, 100, 40))]


def colourize(a: np.ndarray, lo: float, hi: float, stops: list) -> np.ndarray:
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    xs = [s[0] for s in stops]
    rgb = np.stack([np.interp(t, xs, [s[1][i] for s in stops]) for i in range(3)], axis=-1)
    return np.nan_to_num(rgb).astype("uint8")


def true_colour(b: dict) -> np.ndarray:
    rgb = np.stack([b["red"], b["green"], b["blue"]], axis=-1)
    rgb = np.clip(np.nan_to_num(rgb) * 4.0, 0, 1) ** (1 / 1.5)
    return (rgb * 255).astype("uint8")


def render(rgb: np.ndarray, mask: np.ndarray, g: dict, show: np.ndarray | None = None, context: np.ndarray | None = None) -> bytes:
    """Upscales without smoothing, so each 10 m square stays visible. Outside the field the picture fades to the true-colour view;
    pixels without a reading (cloud) are grey and striped. The field outline is drawn in white."""
    h, w = mask.shape
    k = max(1, min(24, round(480 / max(h, w))))
    out = rgb.astype("float32")
    if show is not None:
        hatch = ((np.add.outer(np.arange(h), np.arange(w)) % 2) == 0)
        grey = np.where(hatch[..., None], 205, 175)
        out = np.where(show[..., None], out, grey)
    if context is not None:
        out = np.where(mask[..., None], out, context.astype("float32") * 0.55 + 255 * 0.12)
    img = Image.fromarray(out.clip(0, 255).astype("uint8"), "RGB").resize((w * k, h * k), Image.NEAREST)
    d = ImageDraw.Draw(img)
    pts = [(x * k, y * k) for x, y in g["ring"]]
    d.line(pts + [pts[0]], fill=(0, 0, 0), width=4, joint="curve")
    d.line(pts + [pts[0]], fill=(255, 255, 255), width=2, joint="curve")
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def overlay(rgb: np.ndarray, mask: np.ndarray | None = None, show: np.ndarray | None = None) -> bytes:
    """A see-through PNG at the real size, one pixel per 10 m square, for laying on the aerial map at the image's corners.
    With a mask only the field is painted; field squares without a reading (cloud) are grey and striped."""
    h, w = rgb.shape[:2]
    a = np.full((h, w), 255, dtype="uint8")
    out = rgb.astype("uint8").copy()
    if show is not None:
        hatch = (np.add.outer(np.arange(h), np.arange(w)) % 2) == 0
        out = np.where(show[..., None], out, np.where(hatch[..., None], 205, 165).astype("uint8"))
    if mask is not None:
        a = np.where(mask, 255, 0).astype("uint8")
    buf = io.BytesIO()
    Image.fromarray(np.dstack([out, a]), "RGBA").save(buf, "PNG", optimize=True)
    return buf.getvalue()


IMAGE_VERSION = 2  # 2: see-through overlays for the aerial map


def npy(a: np.ndarray) -> bytes:
    buf = io.BytesIO()
    np.save(buf, a.astype("float32"), allow_pickle=False)
    return buf.getvalue()


def load_npy(data: bytes) -> np.ndarray:
    return np.load(io.BytesIO(data), allow_pickle=False)


# ------------------------------------------------------------------ trend
def trend(points: list[tuple[date, float]], today: date) -> dict | None:
    """Straight-line fit through the clear readings of the last 60 days, carried 7, 14 and 21 days past the last one.
    An estimate only: rain, spraying or harvest change the real course."""
    pts = sorted(p for p in points if (today - p[0]).days <= 60)
    if len(pts) < 3 or (pts[-1][0] - pts[0][0]).days < 10:
        return None
    x = np.array([(d - pts[-1][0]).days for d, _ in pts], dtype=float)
    y = np.array([v for _, v in pts], dtype=float)
    slope, icpt = np.polyfit(x, y, 1)
    spread = float(np.sqrt(np.mean((y - (slope * x + icpt)) ** 2)))
    last = pts[-1][0]
    proj = [dict(date=(last + timedelta(days=n)).isoformat(), ndvi=round(float(np.clip(icpt + slope * n, -0.2, 1)), 3),
                 low=round(float(np.clip(icpt + slope * n - 1.5 * spread - 0.01 * n / 7, -0.2, 1)), 3),
                 high=round(float(np.clip(icpt + slope * n + 1.5 * spread + 0.01 * n / 7, -0.2, 1)), 3)) for n in (0, 7, 14, 21)]
    per_week = float(slope * 7)
    return dict(per_week=round(per_week, 3), direction="up" if per_week > 0.02 else "down" if per_week < -0.02 else "steady",
                points_used=len(pts), since=pts[0][0].isoformat(), projection=proj)


def change(a: np.ndarray, b: np.ndarray, mask: np.ndarray, g: dict | None = None) -> dict:
    """Pixel-by-pixel change over the squares clear on both dates, the share better, worse and the same,
    and (with the grid) the middle point of the squares that got worse and of those that got better."""
    both = mask & np.isfinite(a) & np.isfinite(b)
    d = np.where(both, b - a, np.nan)
    n = int(both.sum())
    if n == 0:
        return dict(pixels=0, diff=d)
    v = d[both]
    out = dict(pixels=n, diff=d, mean=round(float(v.mean()), 3), improved=round(float((v > 0.05).mean()), 4),
               declined=round(float((v < -0.05).mean()), 4), same=round(float((np.abs(v) <= 0.05).mean()), 4))
    if g is not None:
        for key, sel in (("declined_at", both & (d < -0.05)), ("improved_at", both & (d > 0.05))):
            if sel.sum() >= max(2, 0.05 * n):
                rr, cc = np.nonzero(sel)
                lat, lon = pixel_lonlat(g, float(cc.mean()), float(rr.mean()))
                out[key] = dict(lat=lat, lon=lon)
    return out


def utcnow() -> datetime:
    return datetime.now(timezone.utc)
