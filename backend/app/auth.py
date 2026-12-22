"""Email and password accounts. Passwords are kept only as scrypt hashes; the API signs its own session tokens with APP_SECRET."""
import base64
import hashlib
import hmac
import re
import secrets
import time
import uuid
from typing import Annotated

import jwt
from fastapi import Depends, Request
from sqlalchemy import Connection

from .config import Settings, get_settings
from .db import one, service_conn, user_conn
from .errors import AppError, not_configured

SESSION_DAYS = 30
AUDIENCE = "agrovision"
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# scrypt with 16 MB of memory per hash: slow to guess, still quick enough for a sign-in
N, R, P = 2**14, 8, 1
_b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731


def normal_email(e: str) -> str:
    e = e.strip().lower()
    if not (3 <= len(e) <= 254 and EMAIL.match(e)):
        raise AppError(422, "invalid_email", "Please enter a valid email address")
    return e


def check_strength(p: str) -> None:
    """The same rule as the website: 8 to 72 characters with at least one letter and one digit."""
    if not (8 <= len(p) <= 72 and re.search(r"[^\W\d_]", p) and re.search(r"\d", p)):
        raise AppError(422, "weak_password", "Use 8 to 72 characters with at least one letter and one number")


def hash_password(p: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(p.encode(), salt=salt, n=N, r=R, p=P, dklen=32)
    return f"scrypt${N}${R}${P}${_b64(salt)}${_b64(h)}"


def password_matches(p: str, stored: str | None) -> bool:
    """Takes the same time whether or not the account exists, so the answer does not reveal which emails are registered."""
    try:
        _, n, r, pp, salt, h = (stored or "").split("$")
        n, r, pp, salt, h = int(n), int(r), int(pp), base64.b64decode(salt), base64.b64decode(h)
    except ValueError:
        n, r, pp, salt, h = N, R, P, b"\0" * 16, b""
    got = hashlib.scrypt(p.encode(), salt=salt, n=n, r=r, p=pp, dklen=32)
    return bool(h) and hmac.compare_digest(got, h)


def _key(s: Settings) -> bytes:
    if not s.app_secret:
        raise not_configured("Authentication", "Set APP_SECRET in backend/.env.")
    # a key of its own, so session tokens and media links can never be swapped for each other
    return hmac.new(s.app_secret.get_secret_value().encode(), b"agrovision-session", hashlib.sha256).digest()


def issue(user_id: str, version: int, s: Settings | None = None) -> str:
    now = int(time.time())
    return jwt.encode({"sub": str(user_id), "ver": version, "aud": AUDIENCE, "iat": now, "exp": now + SESSION_DAYS * 86400}, _key(s or get_settings()), algorithm="HS256")


def verify(token: str, s: Settings) -> dict:
    key = _key(s)
    bad = AppError(401, "unauthorized", "Your session is not valid. Please sign in again.")
    try:
        c = jwt.decode(token, key, algorithms=["HS256"], audience=AUDIENCE, leeway=10, options={"require": ["exp", "sub", "ver"]})
        uuid.UUID(c["sub"])
    except (jwt.PyJWTError, ValueError) as e:
        raise bad from e
    # The account must still exist, and the password must not have changed since this session began.
    with service_conn() as conn:
        u = one(conn, "select token_version from auth.users where id = :id", id=c["sub"])
    if not u or u["token_version"] != c["ver"]:
        raise bad
    return c


def current_user(request: Request) -> str:
    h = request.headers.get("authorization", "")
    if not h.lower().startswith("bearer "):
        raise AppError(401, "unauthorized", "Please sign in")
    uid = verify(h[7:].strip(), get_settings())["sub"]
    request.state.user_id = uid
    return uid


User = Annotated[str, Depends(current_user)]


def _conn(user: User):
    with user_conn(user) as c:
        yield c


# scope="function": the transaction commits before the response is sent, so clients never read stale data
Conn = Annotated[Connection, Depends(_conn, scope="function")]
