"""Open-Meteo weather, aggregated from hourly values to local days."""
from __future__ import annotations

import math
import threading
import time
from collections import defaultdict

import httpx

from ..config import get_settings
from ..errors import UpstreamError

HOURLY = "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m"
HUMID = 90.0  # relative humidity used as a stand-in for leaf wetness
_cache: dict = {}
_lock = threading.Lock()


def _get(url: str, params: dict, ttl: int = 1800) -> dict:
    key = (url, tuple(sorted(params.items())))
    with _lock:
        if key in _cache and _cache[key][0] > time.time():
            return _cache[key][1]
    k = get_settings().weather_api_key
    try:
        r = httpx.get(url, params={**params, **({"apikey": k.get_secret_value()} if k else {})}, timeout=20)
        r.raise_for_status()
        d = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise UpstreamError("The weather service", "Try again later.") from e
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[key] = (time.time() + ttl, d)
    return d


def _mean(v):
    v = [x for x in v if x is not None]
    return sum(v) / len(v) if v else None


def _wind_direction(dirs, speeds) -> float | None:
    """Speed-weighted circular mean. A plain average of 350 and 10 degrees would wrongly give 180."""
    p = [(d, s) for d, s in zip(dirs, speeds) if d is not None and s is not None]
    x, y = sum(s * math.cos(math.radians(d)) for d, s in p), sum(s * math.sin(math.radians(d)) for d, s in p)
    return round(math.degrees(math.atan2(y, x)) % 360, 1) if p and (abs(x) > 1e-9 or abs(y) > 1e-9) else None


def aggregate(h: dict, today: str) -> list[dict]:
    """Hourly arrays -> one row per day. Days with fewer than 20 hours of data are left out rather than extrapolated."""
    days = defaultdict(list)
    for i, t in enumerate(h["time"]):
        days[t[:10]].append(i)
    out = []
    for d in sorted(days):
        T, H, R, W, D = ([h[k][i] for i in days[d]] for k in HOURLY.split(","))
        t, rh = [x for x in T if x is not None], [x for x in H if x is not None]
        if len(t) < 20 or len(rh) < 20:
            continue
        out.append(dict(day=d, kind="historical" if d < today else "forecast", temp_min=min(t), temp_max=max(t), temp_mean=round(_mean(t), 1), humidity_mean=round(_mean(rh), 1), humid_hours=float(sum(x >= HUMID for x in rh)),
                        rainfall_mm=round(sum(x for x in R if x is not None), 1), wind_speed_max=max((x for x in W if x is not None), default=None), wind_direction=_wind_direction(D, W)))
    return out


def daily(lat: float, lon: float) -> dict:
    """Current weather, the past 14 days and up to 15 forecast days."""
    s = get_settings()
    d = _get(s.weather_base_url + "/forecast", dict(latitude=round(lat, 3), longitude=round(lon, 3), hourly=HOURLY, current=HOURLY, past_days=14, forecast_days=16, timezone="auto"))
    today = d["current"]["time"][:10]
    c = d["current"]
    return dict(provider="open-meteo", today=today, days=aggregate(d["hourly"], today), timezone=d["timezone"],
                current=dict(time=c["time"], temperature=c["temperature_2m"], humidity=c["relative_humidity_2m"], rainfall_mm=c["precipitation"], wind_speed=c["wind_speed_10m"], wind_direction=c["wind_direction_10m"]))


def history(lat: float, lon: float, start: str, end: str) -> list[dict]:
    d = _get(get_settings().weather_archive_url + "/archive", dict(latitude=round(lat, 3), longitude=round(lon, 3), hourly=HOURLY, start_date=start, end_date=end, timezone="auto"), 86400)
    return aggregate(d["hourly"], "9999")


def geocode(q: str, lang: str) -> list[dict]:
    d = _get(get_settings().geocoding_url + "/search", dict(name=q, count=8, language=lang if lang in ("en", "hi") else "en", format="json"), 86400)
    return [dict(name=r["name"], region=", ".join(x for x in (r.get("admin2"), r.get("admin1"), r.get("country")) if x), lat=r["latitude"], lon=r["longitude"]) for r in d.get("results", [])]


def hours_ahead(lat: float, lon: float, hours: int = 72) -> dict:
    """Hourly forecast from the current local hour on. Uses the same request as daily(), so it is served from the same cache."""
    s = get_settings()
    d = _get(s.weather_base_url + "/forecast", dict(latitude=round(lat, 3), longitude=round(lon, 3), hourly=HOURLY, current=HOURLY, past_days=14, forecast_days=16, timezone="auto"))
    h, now = d["hourly"], d["current"]["time"][:13]
    start = next((i for i, t in enumerate(h["time"]) if t[:13] >= now), len(h["time"]))
    out = [dict(time=h["time"][i], temperature=h["temperature_2m"][i], humidity=h["relative_humidity_2m"][i], rain_mm=h["precipitation"][i], wind_speed=h["wind_speed_10m"][i])
           for i in range(start, min(start + hours, len(h["time"])))]
    return dict(timezone=d["timezone"], now=d["current"]["time"], hours=out)
