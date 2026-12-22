"""One JSON object per log line."""
import json
import logging
import sys
import time

from .config import get_settings


class JsonFormatter(logging.Formatter):
    def format(self, r):
        d = {"time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(r.created)), "level": r.levelname, "logger": r.name, "message": r.getMessage()}
        d.update(getattr(r, "fields", {}))
        if r.exc_info:
            d["exception"] = self.formatException(r.exc_info)
        return json.dumps(d, default=str)


def setup_logging():
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(JsonFormatter())
    logging.basicConfig(level=get_settings().log_level, handlers=[h], force=True)
    logging.getLogger("uvicorn.access").disabled = True
    logging.getLogger("httpx").setLevel("WARNING")
