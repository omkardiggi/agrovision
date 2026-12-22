"""AGMARKNET daily mandi prices through the open data API of the Government of India (data.gov.in)."""
from __future__ import annotations

import threading
import time
from datetime import datetime

import httpx

from ..config import get_settings
from ..errors import UpstreamError, not_configured

URL = "https://api.data.gov.in/resource/"
SOURCE = "AGMARKNET via data.gov.in (Government Open Data License - India)"
_cache: dict = {}
PAGES = 4
_lock = threading.Lock()


def _num(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse(raw: dict) -> dict | None:
    """One API record -> our schema. Records without a date, market or modal price are dropped, never completed by guessing."""
    r = {k.lower(): v for k, v in raw.items()}
    try:
        day = datetime.strptime(str(r.get("arrival_date")), "%d/%m/%Y").date()
    except ValueError:
        return None
    modal = _num(r.get("modal_price"))
    if not modal or modal <= 0 or not r.get("market"):
        return None
    return dict(commodity=r.get("commodity") or "", variety=r.get("variety") or "", state=r.get("state") or "", district=r.get("district") or "", market=r["market"], arrival_date=day,
                min_price=_num(r.get("min_price")), max_price=_num(r.get("max_price")), modal_price=modal, source=SOURCE)


def fetch(commodity: str, state: str | None = None, district: str | None = None) -> list[dict]:
    s = get_settings()
    if not s.data_gov_in_api_key:
        raise not_configured("Market prices", "Create a free API key on data.gov.in and set DATA_GOV_IN_API_KEY in backend/.env. You can still enter a price by hand.")
    want = {"commodity": commodity.strip().title(), "state": state and state.strip().title(), "district": district and district.strip().title()}
    key = tuple(want.values())
    with _lock:
        if key in _cache and _cache[key][0] > time.time():
            return _cache[key][1]
    params = {"api-key": s.data_gov_in_api_key.get_secret_value(), "format": "json", "limit": 500, "filters[commodity]": want["commodity"]}
    if want["state"]:
        params["filters[state.keyword]"] = want["state"]
    if want["district"]:
        params["filters[district]"] = want["district"]
    try:
        # data.gov.in leaves requests that call themselves "python-httpx" unanswered, so the app gives its own name
        raw = []
        for page in range(PAGES):  # one page holds 500 records; a big state can report more in a day
            r = httpx.get(URL + s.data_gov_in_resource, params=params | {"offset": page * 500}, timeout=30, headers={"User-Agent": "AgroVision/1.0"})
            r.raise_for_status()
            got = r.json().get("records", [])
            raw += got
            if len(got) < 500:
                break
    except (httpx.HTTPError, ValueError, AttributeError) as e:
        raise UpstreamError("The market price service", "You can enter a price by hand.") from e
    # The filters are checked again here, because the service ignores filter names it does not know.
    out = [p for x in raw if (p := parse(x)) and all(not v or p[k].lower() == v.lower() for k, v in want.items())]
    out.sort(key=lambda p: (p["arrival_date"], p["market"]), reverse=True)
    with _lock:
        if len(_cache) > 300:
            _cache.clear()
        _cache[key] = (time.time() + 3600, out)
    return out
