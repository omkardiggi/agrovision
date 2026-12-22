"""Private file storage on the server's disk, and expiring signed links."""
import base64
import hashlib
import hmac
import time
from functools import lru_cache
from pathlib import Path, PurePosixPath

from .config import get_settings
from .errors import AppError, not_configured, not_found


def _safe(path: str) -> str:
    p = PurePosixPath(path)
    if p.is_absolute() or ".." in p.parts or "\\" in path or ":" in path or not p.parts:
        raise AppError(400, "invalid_path", "Invalid file path")
    return p.as_posix()


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root

    def put(self, path: str, data: bytes, content_type: str) -> None:
        f = self.root / _safe(path)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)

    def get(self, path: str) -> bytes:
        f = self.root / _safe(path)
        if not f.is_file():
            raise not_found("File")
        return f.read_bytes()

    def delete(self, paths: list[str]) -> None:
        for p in paths:
            (self.root / _safe(p)).unlink(missing_ok=True)


@lru_cache
def get_storage():
    return LocalStorage(get_settings().storage_dir)


def _key() -> bytes:
    s = get_settings()
    if not s.app_secret or len(s.app_secret.get_secret_value()) < 32:
        raise not_configured("Media links", "Set APP_SECRET in backend/.env to a random value with at least 32 characters.")
    return s.app_secret.get_secret_value().encode()


def sign(path: str | None, ttl: int = 3600) -> str | None:
    """Relative API link to a private file. The caller must already have checked access to the record that owns the file."""
    if not path:
        return None
    exp = (int(time.time()) // 900 + 1) * 900 + ttl  # stable for 15 minutes, so browsers can cache images
    b = base64.urlsafe_b64encode(f"{exp}:{_safe(path)}".encode()).decode().rstrip("=")
    return f"/api/v1/media/{b}.{hmac.new(_key(), b.encode(), hashlib.sha256).hexdigest()[:40]}"


def verify_token(token: str) -> str:
    b, _, sig = token.rpartition(".")
    if not b or not hmac.compare_digest(sig, hmac.new(_key(), b.encode(), hashlib.sha256).hexdigest()[:40]):
        raise AppError(403, "invalid_link", "This link is not valid")
    exp, _, path = base64.urlsafe_b64decode(b + "=" * (-len(b) % 4)).decode().partition(":")
    if int(exp) < time.time():
        raise AppError(403, "expired_link", "This link has expired. Reload the page.")
    return path
