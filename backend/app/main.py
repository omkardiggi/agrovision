"""AgroVision API. Interactive documentation: /docs"""
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import errors, tasks  # noqa: F401  tasks registers the job handlers
from .config import get_settings
from .db import run, service_conn
from .jobs import Worker
from .logs import setup_logging
from .ml import registry, warm_up
from .ratelimit import hit
from .migrate import migrate
from .routers import account, business, chat, farms, monitoring, satellite, scans
from .services import chat as chat_service, knowledge
from .services.alerts import AlertChecker

log = logging.getLogger("agrovision.api")


def _sync_reference_data() -> None:
    """Updates the tables, then copies the knowledge file and the installed model versions into the database. The API also starts without a database."""
    try:
        migrate()
        with service_conn() as c:
            n = knowledge.sync(c)
            for task, s in registry().status().items():
                if "version" in s:
                    run(c, "insert into model_versions (task, version, architecture, metadata, evaluation) values (:t, :v, :a, cast(:m as jsonb), cast(:e as jsonb)) on conflict (task, version) do nothing",
                        t=task, v=s["version"], a=s["architecture"], m=json.dumps(dict(trained_at=s["trained_at"], classes=s["classes"])), e=json.dumps(s["evaluation"]) if s["evaluation"] else None)
        log.info("reference data synchronised", extra={"fields": {"knowledge_entries": n}})
    except errors.AppError as e:
        log.warning("%s", e.message)
    except Exception as e:
        log.error("reference data not synchronised: %s: %s", type(e).__name__, str(e).splitlines()[0])


@asynccontextmanager
async def lifespan(_: FastAPI):
    setup_logging()
    s = get_settings()
    _sync_reference_data()
    for t, st in registry().status().items():
        log.info("model %s: %s", t, st["state"])
    w = Worker() if s.run_worker and s.database_url else None
    a = AlertChecker() if w and s.alert_check_hours > 0 else None
    if w:
        warm_up()
        w.start()
    chat_service.warm_up()
    if a:
        a.start()
    yield
    if a:
        a.stop()
    if w:
        w.stop()
        w.join(5)


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="AgroVision AI API", version="1.0.0", lifespan=lifespan, description="Crop scans, disease summaries, spray planning, disease risk and farm finance. Every farm endpoint needs the access token from /auth/login and returns only the caller's own records.")

    @app.middleware("http")
    async def observe(request: Request, call_next):
        t0, rid = time.perf_counter(), uuid.uuid4().hex[:12]
        if request.method != "OPTIONS" and "/health" not in request.url.path:
            try:
                hit(f"all:{request.client.host if request.client else 'unknown'}", s.rate_limit_per_minute if "/media/" not in request.url.path else s.rate_limit_per_minute * 5)
            except errors.AppError as e:
                return JSONResponse(errors.body(e.code, e.message, e.details), e.status, headers={"Retry-After": "60"})
        r = await call_next(request)
        r.headers["X-Request-ID"] = rid
        r.headers.setdefault("X-Content-Type-Options", "nosniff")
        r.headers.setdefault("Referrer-Policy", "no-referrer")
        if request.url.path.startswith("/api/") and "cache-control" not in r.headers:
            r.headers["Cache-Control"] = "no-store"
        path = "/api/v1/media/*" if "/media/" in request.url.path else request.url.path  # signed links never reach the log
        log.info("request", extra={"fields": {"request_id": rid, "method": request.method, "path": path, "status": r.status_code, "ms": round((time.perf_counter() - t0) * 1000), "user": getattr(request.state, "user_id", None)}})
        return r

    app.add_middleware(CORSMiddleware, allow_origins=s.origins, allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type"], expose_headers=["X-Request-ID", "Content-Disposition"], max_age=600)
    errors.install(app)
    for r in (account, farms, scans, monitoring, business, chat, satellite):
        app.include_router(r.router, prefix="/api/v1")
    return app


app = create_app()
