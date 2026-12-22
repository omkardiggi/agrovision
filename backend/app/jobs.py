"""Background jobs stored in PostgreSQL. Jobs are claimed with SKIP LOCKED, so several workers can run side by side."""
import json
import logging
import threading

from sqlalchemy import Connection

from .db import one, run, service_conn
from .errors import AppError

log = logging.getLogger("agrovision.jobs")
HANDLERS: dict = {}
MAX_ATTEMPTS = 3
GAVE_UP = "The analysis stopped because of a server problem"
_wake = threading.Event()


def handler(kind: str):
    def deco(fn):
        HANDLERS[kind] = fn
        return fn
    return deco


def enqueue(c: Connection, owner: str, kind: str, payload: dict) -> str:
    jid = one(c, "insert into jobs (owner_id, kind, payload) values (:o, :k, cast(:p as jsonb)) returning id", o=owner, k=kind, p=json.dumps(payload))["id"]
    _wake.set()
    return str(jid)


def run_next() -> bool:
    """Runs one job. Returns False when the queue is empty. Jobs whose worker died are retried after 20 minutes, at most MAX_ATTEMPTS times in all."""
    with service_conn() as c:
        run(c, """with dead as (update jobs set status = 'failed', error = :e, finished_at = now()
                                where status = 'running' and started_at < now() - interval '20 minutes' and attempts >= :m returning payload)
                  update crop_scans set status = 'failed', error = :e where status in ('queued', 'processing') and id::text in (select payload->>'scan_id' from dead)""", m=MAX_ATTEMPTS, e=GAVE_UP)
        j = one(c, """update jobs set status = 'running', started_at = now(), attempts = attempts + 1 where id = (
                        select id from jobs where status = 'queued' or (status = 'running' and started_at < now() - interval '20 minutes' and attempts < :m)
                        order by created_at for update skip locked limit 1) returning *""", m=MAX_ATTEMPTS)
    if not j:
        return False
    err = None
    try:
        HANDLERS[j["kind"]](j)
    except AppError as e:
        err = e.message
        log.warning("job %s (%s) failed: %s", j["id"], j["kind"], e.message)
    except Exception as e:
        err = "Something went wrong while processing this task"
        log.exception("job %s (%s) crashed: %s", j["id"], j["kind"], type(e).__name__)
    with service_conn() as c:
        run(c, "update jobs set status = :s, error = :e, finished_at = now() where id = :i", s="failed" if err else "succeeded", e=err, i=j["id"])
    return True


class Worker(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="agrovision-worker")
        self.stop_flag = threading.Event()

    def run(self):
        while not self.stop_flag.is_set():
            try:
                busy = run_next()
            except Exception as e:
                log.error("worker cannot reach the queue: %s", type(e).__name__)
                busy = False
                self.stop_flag.wait(10)
            if not busy:
                _wake.wait(3)
                _wake.clear()

    def stop(self):
        self.stop_flag.set()
        _wake.set()
