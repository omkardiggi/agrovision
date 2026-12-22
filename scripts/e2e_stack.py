"""Runs the AgroVision API with a PostGIS database on this computer, for the browser tests and for trying the app.

    docker run -d --name agrovision-test-db -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=test postgis/postgis:17-3.5
    python scripts/e2e_stack.py [--models models] [--keep]

API: http://localhost:8100   (accounts at /api/v1/auth/...)
Without --keep the database `agrovision_e2e` and the uploaded photos are wiped on every start (the browser tests need that).
With --keep the database `agrovision_local` and the photos in storage/ stay between starts. Stop with Ctrl+C.
"""
import argparse
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]
API = 8100
ADMIN = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:test@127.0.0.1:55432/postgres")
SITE = os.environ.get("E2E_SITE", "http://localhost:3100")


def main(models: str | None, keep: bool) -> None:
    name = "agrovision_local" if keep else "agrovision_e2e"
    db = ADMIN.rsplit("/", 1)[0] + "/" + name
    with psycopg.connect(ADMIN, autocommit=True) as c:
        exists = c.execute("select 1 from pg_database where datname = %s", (name,)).fetchone()
        if exists and not keep:
            c.execute(f"drop database {name} with (force)")
        if not exists or not keep:
            c.execute(f"create database {name} template template0")
    tmp = Path(tempfile.mkdtemp(prefix="agrovision-e2e-"))
    storage = ROOT / "storage" if keep else tmp / "storage"
    env = {**os.environ, "DATABASE_URL": db, "ALLOWED_ORIGINS": SITE, "STORAGE_DIR": str(storage), "RATE_LIMIT_PER_MINUTE": "5000",
           # a fixed secret keeps people signed in when the stack restarts with --keep
           "APP_SECRET": "local-only-secret-" + ("keep" if keep else "e2e") + "-with-more-than-32-characters",
           "MODELS_DIR": str(Path(models).resolve()) if models else str(tmp / "no-models"), "ALLOW_SMOKE_MODELS": "true" if models else "false", "SATELLITE_PROVIDER": "earth_search"}
    api = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(API)], cwd=ROOT / "backend", env=env)
    print(f"READY API http://localhost:{API}, database {name}", flush=True)
    try:
        api.wait()
    finally:
        api.terminate()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--models")
    p.add_argument("--keep", action="store_true", help="keep accounts, farms and photos between starts")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    a = p.parse_args()
    main(a.models, a.keep)
