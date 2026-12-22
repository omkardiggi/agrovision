"""Aadhaar check at sign-up. Numbers in the demo list (backend/demo_data) also bring the farmer's name and address.

There is no link to UIDAI. The full number is never stored: a keyed hash finds an existing link, and the last 4 digits are shown back.
"""
import csv
import hashlib
import hmac
import time
from functools import lru_cache

import jwt

from ..config import get_settings
from ..errors import AppError, not_configured

VERIFIED_SECONDS = 1800

_D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
      [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
      [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]]
_P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
      [9, 4, 5, 3, 1, 2, 7, 6, 8, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]]


def verhoeff_ok(n: str) -> bool:
    """True for numbers with a correct Verhoeff check digit, as every real Aadhaar number has."""
    c = 0
    for i, d in enumerate(reversed(n)):
        c = _D[c][_P[i % 8][int(d)]]
    return c == 0


def normal(raw: str) -> str:
    n = "".join(ch for ch in raw if not ch.isspace() and ch != "-")
    if len(n) != 12 or not n.isdigit() or n[0] in "01":
        raise AppError(422, "aadhaar_invalid", "An Aadhaar number has 12 digits and does not start with 0 or 1")
    return n


def _secret() -> bytes:
    s = get_settings().app_secret
    if not s:
        raise not_configured("Aadhaar check", "Set APP_SECRET in backend/.env.")
    return s.get_secret_value().encode()


def _key(purpose: str) -> bytes:
    return hmac.new(_secret(), f"agrovision-aadhaar-{purpose}".encode(), hashlib.sha256).digest()


def number_hash(n: str) -> str:
    return hmac.new(_key("number"), n.encode(), hashlib.sha256).hexdigest()


@lru_cache
def _records(path: str) -> dict[str, dict]:
    with open(path, encoding="utf-8", newline="") as f:
        return {r["aadhaar_number"]: r for r in csv.DictReader(f)}


def records() -> dict[str, dict]:
    p = get_settings().aadhaar_demo_csv
    if not p.is_file():
        raise not_configured("Aadhaar check", f"The demo Aadhaar file is missing: {p.name}")
    return _records(str(p))


def _public(n: str, r: dict | None) -> dict:
    r = r or {}
    return dict(last4=n[-4:], name=r.get("name"), gender=r.get("gender"), date_of_birth=r.get("date_of_birth"), district=r.get("district"), state=r.get("state"))


def _sign(claims: dict, purpose: str, seconds: int) -> str:
    return jwt.encode({**claims, "exp": int(time.time()) + seconds}, _key(purpose), algorithm="HS256")


def _read(token: str, purpose: str, expired: str) -> dict:
    try:
        return jwt.decode(token, _key(purpose), algorithms=["HS256"], options={"require": ["exp"]})
    except jwt.ExpiredSignatureError as e:
        raise AppError(410, "aadhaar_expired", expired) from e
    except jwt.PyJWTError as e:
        raise AppError(422, "aadhaar_bad_ref", "Please start the Aadhaar check again") from e


def verify(raw: str) -> tuple[dict, str]:
    """Checks the number's form and returns its details (when it is in the demo list) with a token that sign-up or linking
    accepts for 30 minutes, and the number's hash."""
    n = normal(raw)
    return dict(**_public(n, records().get(n)), aadhaar_token=_sign({"n": n, "v": 1}, "verified", VERIFIED_SECONDS)), number_hash(n)


def verified(token: str) -> dict:
    """The record behind a token from verify(), with the hash used to store the link."""
    n = _read(token, "verified", "The Aadhaar check has expired. Please verify again.")["n"]
    return dict(**_public(n, records().get(n)), number_hmac=number_hash(n))


def link(c, user_id: str, token: str) -> dict:
    """Links a checked Aadhaar to an account, inside the caller's transaction. One number, one account."""
    from sqlalchemy.exc import IntegrityError

    from ..db import one
    v = verified(token)
    try:
        with c.begin_nested():
            one(c, """insert into auth.aadhaar_links (user_id, number_hmac, last4, name, gender, date_of_birth, district, state)
                      values (:u, :h, :l4, :name, :g, cast(:dob as date), :d, :s) returning user_id""",
                u=user_id, h=v["number_hmac"], l4=v["last4"], name=v["name"], g=v["gender"], dob=v["date_of_birth"], d=v["district"], s=v["state"])
    except IntegrityError as e:
        raise AppError(409, "aadhaar_in_use", "This Aadhaar number is already linked to another account") from e
    return v


def status(c, user_id: str) -> dict:
    from ..db import one
    r = one(c, "select last4, name, verified_at from auth.aadhaar_links where user_id = :u", u=user_id)
    return dict(verified=bool(r), last4=r["last4"] if r else None, name=r["name"] if r else None, verified_at=r["verified_at"] if r else None)
