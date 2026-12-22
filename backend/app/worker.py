"""Standalone worker:  python -m app.worker   (scan jobs and the weather and disease alerts)"""
import signal

from . import tasks  # noqa: F401  registers the job handlers
from .config import get_settings
from .jobs import Worker
from .logs import setup_logging
from .ml import warm_up
from .services.alerts import AlertChecker

if __name__ == "__main__":
    setup_logging()
    w = Worker()
    a = AlertChecker() if get_settings().alert_check_hours > 0 else None
    warm_up()
    if a:
        a.start()
    for s in (signal.SIGINT, signal.SIGTERM):
        signal.signal(s, lambda *_: (w.stop(), a and a.stop()))
    w.run()
