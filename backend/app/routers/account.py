"""Registration, sign-in and password change."""
import json
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy.exc import IntegrityError

from ..auth import User, check_strength, hash_password, issue, normal_email, password_matches
from ..config import get_settings
from ..db import one, service_conn
from ..errors import AppError
from ..ratelimit import hit
from ..services import aadhaar
from .farms import Strict

router = APIRouter(prefix="/auth", tags=["Account"])


class RegisterIn(Strict):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    full_name: str | None = Field(None, max_length=120)
    language: Literal["en", "hi", "kn"] = "en"
    aadhaar_token: str | None = Field(None, max_length=2000)


class AadhaarIn(Strict):
    aadhaar: str = Field(max_length=20)


class AadhaarLinkIn(Strict):
    aadhaar_token: str = Field(max_length=2000)


class LoginIn(Strict):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class PasswordIn(Strict):
    current_password: str = Field(max_length=200)
    new_password: str = Field(max_length=200)


def _guard(request: Request, name: str, email: str) -> None:
    """Slows down password guessing: per network address, and per account from anywhere."""
    hit(f"{name}:{request.client.host if request.client else 'unknown'}", 10)
    hit(f"{name}-account:{email}", 20, 900)


def _session(user_id, email: str, version: int) -> dict:
    return dict(access_token=issue(str(user_id), version), token_type="bearer", user=dict(id=str(user_id), email=email))


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request):
    email = normal_email(body.email)
    _guard(request, "register", email)
    check_strength(body.password)
    if not body.aadhaar_token and get_settings().aadhaar_required:
        raise AppError(422, "aadhaar_required", "Please verify your Aadhaar number first")
    card = aadhaar.verified(body.aadhaar_token) if body.aadhaar_token else None
    name = (body.full_name or "").strip() or (card["name"] if card else None) or None
    meta = json.dumps(dict(full_name=name, language=body.language))
    try:
        with service_conn() as c:
            # one transaction: an account is never created without its Aadhaar link
            with c.begin_nested():
                u = one(c, "insert into auth.users (email, password_hash, raw_user_meta_data) values (:e, :h, cast(:m as jsonb)) returning id, token_version",
                        e=email, h=hash_password(body.password), m=meta)
            if body.aadhaar_token:
                aadhaar.link(c, u["id"], body.aadhaar_token)
    except IntegrityError as e:
        raise AppError(409, "email_taken", "An account with this email already exists. Please sign in.") from e
    return _session(u["id"], email, u["token_version"])


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/aadhaar/verify")
def aadhaar_verify(body: AadhaarIn, request: Request):
    hit(f"aadhaar-verify:{_client(request)}", 30)
    out, h = aadhaar.verify(body.aadhaar)
    with service_conn() as c:
        if one(c, "select 1 as x from auth.aadhaar_links where number_hmac = :h", h=h):
            raise AppError(409, "aadhaar_in_use", "This Aadhaar number is already linked to another account")
    return out


@router.get("/aadhaar")
def aadhaar_status(user: User):
    with service_conn() as c:
        return aadhaar.status(c, user)


@router.post("/aadhaar/link")
def aadhaar_link(body: AadhaarLinkIn, user: User):
    """For accounts made before the Aadhaar check existed."""
    hit(f"aadhaar-link:{user}", 10)
    with service_conn() as c:
        if one(c, "select 1 as x from auth.aadhaar_links where user_id = :u", u=user):
            raise AppError(409, "aadhaar_already_linked", "This account already has a verified Aadhaar number")
        aadhaar.link(c, user, body.aadhaar_token)
        return aadhaar.status(c, user)


@router.post("/login")
def login(body: LoginIn, request: Request):
    email = normal_email(body.email)
    _guard(request, "login", email)
    with service_conn() as c:
        u = one(c, "select id, password_hash, token_version from auth.users where email = :e", e=email)
    if not password_matches(body.password, u["password_hash"] if u else None):
        raise AppError(401, "invalid_credentials", "Wrong email or password")
    return _session(u["id"], email, u["token_version"])


@router.post("/password")
def change_password(body: PasswordIn, request: Request, user: User):
    """Signs out every other device: their sessions carry the old version number."""
    hit(f"password:{user}", 5)
    check_strength(body.new_password)
    with service_conn() as c:
        u = one(c, "select email, password_hash from auth.users where id = :id", id=user)
        if not u or not password_matches(body.current_password, u["password_hash"]):
            raise AppError(403, "wrong_password", "The current password is not correct")
        v = one(c, "update auth.users set password_hash = :h, token_version = token_version + 1, updated_at = now() where id = :id returning token_version",
                h=hash_password(body.new_password), id=user)["token_version"]
    return _session(user, u["email"], v)
