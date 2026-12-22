"""Where to sell: today's AGMARKNET prices at the mandis around a farm, with an estimate of the road distance to each.

Prices are the mandis' own reports. Distances are estimates: the straight line between the farm and the mandi town,
found in the Open-Meteo place search, times a usual detour factor for Indian roads. The farmer can correct any distance."""
from __future__ import annotations

import math
import re
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed, wait
from datetime import timedelta

import httpx

from ..db import one, run, service_conn
from ..errors import AppError, UpstreamError
from . import market

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
ROAD_FACTOR = 1.3      # road km per straight-line km, a common rule of thumb for rural India
MAX_KM = 450.0         # straight-line km; farther mandis are not worth the trip for a farmer's load
FRESH_DAYS = 6         # reports older than this, counted from the newest report, are left out
LOOKUP_SECONDS = 25.0  # time allowed for new place lookups in one request; the rest are looked up next time
RECHECK = timedelta(days=30)
TOWN_FROM_DISTRICT_KM = 90.0  # a mandi town found farther than this from its district centre is a namesake elsewhere

# Crops the scanner knows, plus crops Karnataka farmers commonly sell. Names are AGMARKNET's own.
COMMODITY = {
    "tomato": "Tomato", "onion": "Onion", "potato": "Potato", "green_chilli": "Green Chilli", "dry_chilli": "Dry Chillies", "bell_pepper": "Capsicum",
    "eggplant": "Brinjal", "okra": "Bhindi(Ladies Finger)", "bean": "Beans", "cabbage": "Cabbage", "cauliflower": "Cauliflower", "carrot": "Carrot",
    "beetroot": "Beetroot", "cucumber": "Cucumbar(Kheera)", "squash": "Pumpkin", "zucchini": "Squash(Chappal Kadoo)", "bitter_gourd": "Bitter gourd",
    "bottle_gourd": "Bottle gourd", "drumstick": "Drumstick", "garlic": "Garlic", "ginger": "Ginger(Green)", "coriander": "Coriander(Leaves)",
    "banana": "Banana", "mango": "Mango", "grape": "Grapes", "pomegranate": "Pomegranate", "papaya": "Papaya", "lemon": "Lemon", "guava": "Guava", "sapota": "Chikoos(Sapota)", "sweet_potato": "Sweet Potato", "apple": "Apple",
    "strawberry": "Strawberry", "plum": "Plum", "coconut": "Coconut", "tender_coconut": "Tender Coconut", "arecanut": "Arecanut(Betelnut/Supari)",
    "rice": "Paddy(Common)", "ragi": "Ragi(Finger Millet)", "jowar": "Jowar(Sorghum)", "corn": "Maize", "wheat": "Wheat", "bengal_gram": "Bengal Gram(Gram)(Whole)", "green_gram": "Green Gram(Moong)(Whole)", "groundnut": "Groundnut",
    "soybean": "Soyabean", "cotton": "Cotton", "turmeric": "Turmeric", "tobacco": "Tobacco",
}

# AGMARKNET state names and the states that share a border with them
NEIGHBOURS = {
    "Karnataka": ["Tamil Nadu", "Andhra Pradesh", "Telangana", "Maharashtra", "Kerala", "Goa"],
    "Tamil Nadu": ["Karnataka", "Kerala", "Andhra Pradesh", "Pondicherry"],
    "Kerala": ["Karnataka", "Tamil Nadu", "Pondicherry"],
    "Andhra Pradesh": ["Telangana", "Karnataka", "Tamil Nadu", "Odisha", "Chattisgarh"],
    "Telangana": ["Andhra Pradesh", "Karnataka", "Maharashtra", "Chattisgarh"],
    "Maharashtra": ["Karnataka", "Telangana", "Goa", "Gujarat", "Madhya Pradesh", "Chattisgarh"],
    "Goa": ["Karnataka", "Maharashtra"],
    "Gujarat": ["Maharashtra", "Rajasthan", "Madhya Pradesh"],
    "Madhya Pradesh": ["Maharashtra", "Gujarat", "Rajasthan", "Uttar Pradesh", "Chattisgarh"],
    "Rajasthan": ["Gujarat", "Madhya Pradesh", "Uttar Pradesh", "Haryana", "Punjab"],
    "Uttar Pradesh": ["Madhya Pradesh", "Rajasthan", "Haryana", "Uttrakhand", "Bihar", "NCT of Delhi"],
    "Punjab": ["Haryana", "Rajasthan", "Himachal Pradesh"],
    "Haryana": ["Punjab", "Rajasthan", "Uttar Pradesh", "NCT of Delhi", "Himachal Pradesh"],
    "Bihar": ["Uttar Pradesh", "Jharkhand", "West Bengal"],
    "West Bengal": ["Bihar", "Jharkhand", "Odisha"],
    "Odisha": ["West Bengal", "Jharkhand", "Chattisgarh", "Andhra Pradesh"],
    "Chattisgarh": ["Madhya Pradesh", "Maharashtra", "Telangana", "Andhra Pradesh", "Odisha", "Jharkhand", "Uttar Pradesh"],
    "Jharkhand": ["Bihar", "West Bengal", "Odisha", "Chattisgarh", "Uttar Pradesh"],
}
_ALIAS = {"orissa": "odisha", "chhattisgarh": "chattisgarh", "uttarakhand": "uttrakhand", "puducherry": "pondicherry", "nctofdelhi": "delhi"}
# Words in mandi names that are not part of the town's name
_NOISE = re.compile(r"\b(apmc|amc|rmc|rbz|market\s*yard|market|yard|sub[- ]?yard(\s+of)?|h/q|f&v|uzhavar\s+sandhai|rythu\s+bazar|rm|vfpck|grain|veg(etable)?s?)\b", re.I)

_mem: dict[str, tuple[float, float, bool] | None] = {}
_lock = threading.Lock()
_http: httpx.Client | None = None


def _client() -> httpx.Client:
    """One kept-alive connection pool: opening a new secure connection for every place costs seconds."""
    global _http
    with _lock:
        if _http is None:
            _http = httpx.Client(timeout=12, limits=httpx.Limits(max_connections=4, max_keepalive_connections=4), headers={"User-Agent": "AgroVision/1.0"})
        return _http


def _norm(s: str | None) -> str:
    k = re.sub(r"[^a-z]", "", (s or "").lower())
    return _ALIAS.get(k, k)


def skeleton(s: str | None) -> str:
    """Spelling-tolerant form of an Indian place name: Virudhunagar = Virudunagar, Pudukkottai = Pudukottai, Chittor = Chittoor."""
    k = re.sub(r"[^a-z]", "", re.sub(r"\bdistrict\b", "", (s or "").lower()))
    k = re.sub(r"([bcdgjkpst])h", r"\1", k)
    return re.sub(r"(.)\1+", r"\1", k)[:6]


def spellings(name: str) -> list[str]:
    """The name as written, then without the 'h' of dh, th, bh... which the place search often spells without."""
    plain = re.sub(r"([bcdgjkpstBCDGJKPST])h", r"\1", name)
    return [name] if plain == name else [name, plain]


def km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km."""
    p1, p2, dl = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371.0 * 2 * math.asin(min(1.0, math.sqrt(a)))


def names_to_try(market_name: str) -> list[str]:
    """'Binny Mill (F&V), Bangalore' -> ['Binny Mill', 'Bangalore']; 'Mysore (Bandipalya)' -> ['Mysore', 'Bandipalya']."""
    inside = re.findall(r"\(([^)]*)\)", market_name)
    outside = re.sub(r"\([^)]*\)", ",", market_name)
    out: list[str] = []
    for part in re.split(r"[,/]", outside) + inside:
        p = re.sub(r"\s+", " ", _NOISE.sub(" ", part)).strip(" .-")
        if len(p) >= 3 and p.lower() not in (x.lower() for x in out):
            out.append(p)
    return out


def district_names(district: str) -> list[str]:
    d = re.sub(r"\s+(district|rural|urban|south|north|east|west)$", "", (district or "").strip(), flags=re.I)
    return [x for x in dict.fromkeys([district.strip(), d]) if len(x) >= 3]


def geocode(name: str, state: str, district: str | None = None) -> tuple[float, float, bool] | None:
    """The best place of that name inside the state: in the mandi's own district first, then towns, the largest first.
    The third value says whether the place lies in that district."""
    for attempt in (1, 2):
        try:
            r = _client().get(GEOCODE_URL, params=dict(name=name, count=10, countryCode="IN", language="en", format="json"))
            r.raise_for_status()
            found = r.json().get("results") or []
            break
        except (httpx.HTTPError, ValueError) as e:
            if attempt == 2:
                raise UpstreamError("The place search", "Distances can be typed in by hand.") from e
    here = [x for x in found if _norm(x.get("admin1")) == _norm(state)]
    if not here:
        return None
    want = skeleton(district) if district else ""
    inside = lambda x: bool(want) and skeleton(x.get("admin2")) == want  # noqa: E731
    here.sort(key=lambda x: (not inside(x), not str(x.get("feature_code", "")).startswith("PPL"), -(x.get("population") or 0)))
    return float(here[0]["latitude"]), float(here[0]["longitude"]), inside(here[0])


def _cached(query: str, look) -> tuple[float, float, bool] | None:
    """Memory first, then the database, then the place search. Places not found are remembered for a month."""
    with _lock:
        if query in _mem:
            return _mem[query]
    hit = None
    try:
        with service_conn() as c:
            hit = one(c, "select found, lat, lon, in_district from private.place_coords where query = :q and (found or checked_at > now() - :age)", q=query, age=RECHECK)
    except Exception:  # noqa: BLE001 - the database is only a cache here
        hit = None
    if hit:
        val = (hit["lat"], hit["lon"], hit["in_district"]) if hit["found"] else None
    else:
        val = look()
        try:
            with service_conn() as c:
                run(c, """insert into private.place_coords (query, found, lat, lon, in_district) values (:q, :f, :la, :lo, :d)
                          on conflict (query) do update set found = excluded.found, lat = excluded.lat, lon = excluded.lon, in_district = excluded.in_district, checked_at = now()""",
                    q=query, f=val is not None, la=val and val[0], lo=val and val[1], d=bool(val and val[2]))
        except Exception:  # noqa: BLE001
            pass
    with _lock:
        if len(_mem) > 5000:
            _mem.clear()
        _mem[query] = val
    return val


def locate(names: list[str], state: str, district: str | None = None) -> tuple[float, float, bool] | None:
    for n in (v for name in names for v in spellings(name)):
        if (p := _cached(f"{_norm(n)}|{_norm(district)}|{_norm(state)}" if district else f"{_norm(n)}|{_norm(state)}", lambda n=n: geocode(n, state, district))):
            return p
    return None


def _latest(recs: list[dict]) -> list[dict]:
    """One row per mandi from its newest report. Old reports and obvious entry errors are left out."""
    if not recs:
        return []
    newest = max(r["arrival_date"] for r in recs)
    recs = [r for r in recs if r["arrival_date"] >= newest - timedelta(days=FRESH_DAYS)]
    mid = statistics.median(r["modal_price"] for r in recs)
    recs = [r for r in recs if mid / 5 <= r["modal_price"] <= mid * 5]
    groups: dict[tuple, list[dict]] = {}
    for r in recs:
        groups.setdefault((r["state"], r["district"], r["market"].strip()), []).append(r)
    out = []
    for (state, district, name), g in groups.items():
        day = max(r["arrival_date"] for r in g)
        g = [r for r in g if r["arrival_date"] == day]
        lows = [r["min_price"] for r in g if r.get("min_price")]
        highs = [r["max_price"] for r in g if r.get("max_price")]
        out.append(dict(market=name, district=district, state=state, arrival_date=day, days_old=(newest - day).days,
                        modal_price=round(statistics.median(r["modal_price"] for r in g)), min_price=round(min(lows)) if lows else None,
                        max_price=round(max(highs)) if highs else None, varieties=sorted({r.get("variety") or "" for r in g} - {""})[:4]))
    return out


def best(crop: str, state: str | None, lat: float | None, lon: float | None) -> dict:
    commodity = COMMODITY.get(crop)
    if not commodity:
        return dict(available=False, reason="no_mandi_series", crop=crop)
    home = next((s for s in NEIGHBOURS if _norm(s) == _norm(state)), None) or (state or "Karnataka").strip().title()
    states = [home] + NEIGHBOURS.get(home, [])

    recs, failed, err = [], 0, None
    with ThreadPoolExecutor(4) as ex:
        for f in [ex.submit(market.fetch, commodity, s) for s in states]:
            try:
                recs += f.result()
            except AppError as e:
                failed, err = failed + 1, e
    if failed == len(states) and err:
        return dict(available=False, reason=err.code, commodity=commodity, message=err.message)
    rows = _latest(recs)
    if not rows:
        return dict(available=False, reason="no_reports_today", commodity=commodity, states=states)

    origin = lat is not None and lon is not None
    if origin:
        # Districts first: they are few, and they rule out mandis that are clearly too far before each mandi town is looked up.
        started, ex = time.monotonic(), ThreadPoolExecutor(4)
        try:
            dkeys = {(r["district"], r["state"]) for r in rows}
            dfut = {ex.submit(locate, district_names(d), s): (d, s) for d, s in dkeys}
            done, _ = wait(dfut, timeout=LOOKUP_SECONDS)
            dpos = {dfut[f]: f.result() for f in done if not f.exception()}
            keep = []
            for r in rows:
                p = dpos.get((r["district"], r["state"]))
                if p and km(lat, lon, *p[:2]) > MAX_KM + 80:
                    continue
                r["district_pos"] = p
                keep.append(r)
            rows = keep
            left = max(1.0, LOOKUP_SECONDS - (time.monotonic() - started))
            mfut = {ex.submit(locate, names_to_try(r["market"]), r["state"], r["district"]): i for i, r in enumerate(rows)}
            try:
                for f in as_completed(mfut, timeout=left):
                    if not f.exception():
                        rows[mfut[f]]["market_pos"] = f.result()
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
        out = []
        for r in rows:
            town, dist = r.get("market_pos"), r.get("district_pos")
            # A town is trusted when it lies in the mandi's district or near its centre. Otherwise it may be a village of the same name.
            if town and not (km(*town[:2], *dist[:2]) <= TOWN_FROM_DISTRICT_KM if dist else town[2]):
                town = None
            p, how = (town[:2], "town") if town else (dist and dist[:2], "district")
            r.pop("market_pos", None), r.pop("district_pos", None)
            if p:
                straight = km(lat, lon, *p)
                if straight > MAX_KM:
                    continue
                r |= dict(lat=round(p[0], 4), lon=round(p[1], 4), located=how, road_km=round(straight * ROAD_FACTOR))
            else:
                r |= dict(lat=None, lon=None, located=None, road_km=None)
            out.append(r)
        rows = out
    else:
        for r in rows:
            r |= dict(lat=None, lon=None, located=None, road_km=None)

    rows.sort(key=lambda r: (r["road_km"] is None, r["road_km"] or 0, -r["modal_price"]))
    modal = [r["modal_price"] for r in rows] or [0]
    return dict(available=True, crop=crop, commodity=commodity, home_state=home, states=states, states_failed=failed, origin=origin,
                newest=max((r["arrival_date"] for r in rows), default=None), unit="INR per quintal (100 kg)", markets=rows,
                median_modal=round(statistics.median(modal)), low_modal=min(modal), high_modal=max(modal), road_factor=ROAD_FACTOR, max_km=MAX_KM,
                source=market.SOURCE, places="Open-Meteo place search (GeoNames data, CC BY 4.0)")
