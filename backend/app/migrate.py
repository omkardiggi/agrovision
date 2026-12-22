"""Creates and updates the database tables from database/migrations. Runs when the API starts; by hand: python -m app.migrate"""
import logging
from pathlib import Path

import psycopg

from .config import ROOT, get_settings
from .errors import not_configured

log = logging.getLogger("agrovision.migrate")
FOLDER = ROOT / "database" / "migrations"
LOCK = 7_204_190  # any fixed number: two processes starting together apply each file once


def plain_url(url: str) -> str:
    return url.replace("postgresql+psycopg://", "postgresql://", 1)


def migrate(folder: Path = FOLDER) -> list[str]:
    """Applies the files not applied yet, each in its own transaction, in name order. Returns their names."""
    s = get_settings()
    if not s.database_url:
        raise not_configured("Database", "Set DATABASE_URL in backend/.env.")
    done: list[str] = []
    with psycopg.connect(plain_url(s.database_url.get_secret_value()), autocommit=True, connect_timeout=10) as c:
        c.execute("select pg_advisory_lock(%s)", (LOCK,))
        try:
            c.execute("create schema if not exists private")
            c.execute("create table if not exists private.applied_migrations (name text primary key, applied_at timestamptz not null default now())")
            seen = {r[0] for r in c.execute("select name from private.applied_migrations")}
            for f in sorted(folder.glob("*.sql")):
                if f.name in seen:
                    continue
                with c.transaction():
                    c.execute(f.read_text(encoding="utf-8"))
                    c.execute("insert into private.applied_migrations (name) values (%s)", (f.name,))
                done.append(f.name)
                log.info("migration applied", extra={"fields": {"file": f.name}})
        finally:
            c.execute("select pg_advisory_unlock(%s)", (LOCK,))
    return done


if __name__ == "__main__":
    print("\n".join(migrate()) or "The database is up to date.")
