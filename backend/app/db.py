"""Database access. Requests run as the `authenticated` role with the caller's id, so row-level security applies to the API too."""
from contextlib import contextmanager
from functools import lru_cache
import json

from sqlalchemy import Connection, create_engine, text

from .config import get_settings
from .errors import not_configured


@lru_cache
def engine():
    s = get_settings()
    if not s.database_url:
        raise not_configured("Database", "Set DATABASE_URL in backend/.env.")
    url = s.database_url.get_secret_value()
    for p in ("postgresql://", "postgres://"):
        if url.startswith(p):
            url = "postgresql+psycopg://" + url[len(p):]
    # prepare_threshold=None keeps psycopg compatible with transaction poolers such as PgBouncer
    return create_engine(url, pool_pre_ping=True, pool_size=8, max_overflow=8, connect_args={"prepare_threshold": None, "connect_timeout": 10})


@contextmanager
def user_conn(user_id: str):
    with engine().begin() as c:
        c.execute(text("select set_config('search_path', 'public, extensions', true), set_config('request.jwt.claims', :j, true), set_config('request.jwt.claim.sub', :u, true)"),
                  {"j": json.dumps({"sub": user_id, "role": "authenticated"}), "u": user_id})
        c.execute(text("set local role authenticated"))
        yield c


@contextmanager
def service_conn():
    """Bypasses row-level security. For the worker and shared reference data only."""
    with engine().begin() as c:
        c.execute(text("select set_config('search_path', 'public, extensions', true)"))
        yield c


def rows(c: Connection, sql: str, **p) -> list[dict]:
    return [dict(r) for r in c.execute(text(sql), p).mappings()]


def one(c: Connection, sql: str, **p) -> dict | None:
    r = c.execute(text(sql), p).mappings().first()
    return dict(r) if r else None


def run(c: Connection, sql: str, **p) -> int:
    return c.execute(text(sql), p).rowcount
