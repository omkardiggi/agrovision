"""Sliding-window rate limits kept in process memory. With several API instances, add a limit at the gateway as well."""
import threading
import time
from collections import defaultdict, deque

from .auth import User
from .errors import AppError

_hits: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def hit(key: str, limit: int, window: float = 60.0) -> None:
    now = time.monotonic()
    with _lock:
        if len(_hits) > 20000:
            for k in [k for k, q in _hits.items() if not q or now - q[-1] > 3600]:
                del _hits[k]
        q = _hits[key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            raise AppError(429, "rate_limited", "Too many requests. Please wait a moment.", {"retry_after_seconds": round(window - (now - q[0]), 1)})
        q.append(now)


def limit(name: str, per_minute: int, window: float = 60.0):
    """Dependency for expensive endpoints. Counts per signed-in user: many farmers can share one network address."""
    def dep(user: User):
        hit(f"{name}:{user}", per_minute, window)
    return dep
