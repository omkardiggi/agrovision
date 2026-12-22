"""Fixtures. Everything artificial (users, images, stub models) lives here and never in the application."""
import io
import os
import sys
import tempfile
import time
import uuid
from pathlib import Path

import jwt
import numpy as np
import psycopg
import pytest
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
SECRET = "test-only-secret-with-more-than-32-characters"
ADMIN_URL = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:test@127.0.0.1:55432/postgres")
DB = "agrovision_test"
TMP = Path(tempfile.mkdtemp(prefix="agrovision-tests-"))

# Set before the application reads its settings. Empty values hide anything a developer has in backend/.env.
os.environ.update(DATABASE_URL=ADMIN_URL.rsplit("/", 1)[0] + "/" + DB, APP_SECRET=SECRET, STORAGE_DIR=str(TMP / "storage"),
                  MODELS_DIR=str(TMP / "models"), RUN_WORKER="false", RATE_LIMIT_PER_MINUTE="100000", SATELLITE_PROVIDER="earth_search", ALLOW_SMOKE_MODELS="false")
from app.config import Settings, get_settings  # noqa: E402

Settings.model_config["env_file"] = None
get_settings.cache_clear()


def _db_available() -> bool:
    try:
        psycopg.connect(ADMIN_URL, connect_timeout=3).close()
        return True
    except psycopg.OperationalError:
        return False


@pytest.fixture(scope="session")
def database():
    if not _db_available():
        pytest.skip("No test database. Start one: docker run -d -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=test postgis/postgis:17-3.5")
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"drop database if exists {DB} with (force)")
        c.execute(f"create database {DB} template template0")
    from app.migrate import migrate
    assert migrate()[0] == "20261219000000_accounts.sql"
    assert migrate() == []  # a second start changes nothing
    yield os.environ["DATABASE_URL"]


@pytest.fixture(scope="session")
def client(database):
    from app.main import create_app
    from fastapi.testclient import TestClient
    with TestClient(create_app(), raise_server_exceptions=False) as c:
        yield c


def token(uid, **kw):
    """A session token as /auth/login issues it, with any claim replaced."""
    from app.auth import AUDIENCE, _key
    now = int(time.time())
    return jwt.encode({"sub": str(uid), "ver": 0, "aud": AUDIENCE, "iat": now, "exp": now + 600, **kw}, _key(get_settings()), algorithm="HS256")


class Farmer:
    def __init__(self, client, db):
        self.id, self.c, self.db = uuid.uuid4(), client, db
        with psycopg.connect(db, autocommit=True) as c:
            c.execute("insert into auth.users (id, email, password_hash, raw_user_meta_data) values (%s, %s, 'none', '{\"full_name\": \"Test Farmer\", \"language\": \"kn\"}')", (self.id, f"{self.id}@example.test"))
        self.h = {"Authorization": f"Bearer {token(self.id)}"}

    def __call__(self, method, path, **kw):
        return self.c.request(method, "/api/v1" + path, headers=self.h, **kw)

    def ok(self, method, path, **kw):
        r = self(method, path, **kw)
        assert r.status_code < 300, f"{method} {path}: {r.status_code} {r.text}"
        return r.json() if r.content else None


@pytest.fixture
def farmer(client, database):
    return Farmer(client, database)


@pytest.fixture
def other(client, database):
    return Farmer(client, database)


# About 400 x 300 m of farmland near Mandya, Karnataka
BOUNDARY = {"type": "Polygon", "coordinates": [[[76.8950, 12.5200], [76.8987, 12.5200], [76.8987, 12.5227], [76.8950, 12.5227], [76.8950, 12.5200]]]}


@pytest.fixture
def farm(farmer):
    return farmer.ok("POST", "/farms", json={"name": "North field", "district": "Mandya", "state": "Karnataka", "boundary": BOUNDARY})


def leaf_photo(size=(640, 480), seed=0, fmt="JPEG") -> bytes:
    rng = np.random.default_rng(seed)
    im = Image.fromarray(rng.integers(90, 140, (size[1], size[0], 3), dtype=np.uint8) // 3 * 2 + np.uint8([40, 30, 20]))
    d = ImageDraw.Draw(im)
    for _ in range(6):
        x, y = int(rng.integers(40, size[0] - 240)), int(rng.integers(40, size[1] - 180))
        d.ellipse((x, y, x + 220, y + 150), fill=(40 + int(rng.integers(30)), 140 + int(rng.integers(40)), 45))
        d.ellipse((x + 80, y + 50, x + 120, y + 85), fill=(110, 70, 30))
    b = io.BytesIO()
    im.save(b, fmt)
    return b.getvalue()


class _Art:
    def __init__(self, task, classes):
        self.version, self.classes, self.metadata, self.evaluation = f"stub-{task}", classes, {"architecture": "stub"}, None


class StubDetector:
    art = _Art("detection", ["tomato__early_blight", "tomato__late_blight"])

    def predict(self, image, conf=None, iou=None, tiled=None):
        return [dict(id=0, box=[60.0, 60.0, 260.0, 220.0], label="tomato__early_blight", confidence=0.83), dict(id=1, box=[300.0, 120.0, 520.0, 300.0], label="tomato__late_blight", confidence=0.61)]


class StubClassifier:
    """Agrees on the first region and disagrees on the second one."""
    art = _Art("classification", ["tomato__early_blight", "tomato__late_blight"])

    def predict(self, images):
        out = []
        for _ in images:
            p = [0.9, 0.1]
            out.append(dict(probabilities=p, label="tomato__early_blight", confidence=0.9, uncertain=False, out_of_distribution=False, ood_score=0.1, top_k=[dict(label=k, confidence=v) for k, v in zip(self.art.classes, p)]))
        return out

    def gradcam(self, image, label):
        return np.linspace(0, 1, image.shape[0] * image.shape[1]).reshape(image.shape[:2])


class StubSegmenter:
    art = _Art("segmentation", ["background", "tomato__early_blight"])
    specific = {"tomato__early_blight"}

    def predict(self, image):
        m = np.zeros(image.shape[:2], np.int64)
        m[100:140, 100:160] = 1
        return dict(class_map=m, lesion_mask=m > 0)


@pytest.fixture
def stub_models(monkeypatch):
    """Replaces the trained networks only. Upload, queue, fusion, severity, storage, database and report code are the real ones."""
    from agrovision_core.artifacts import ModelNotConfigured
    from app import ml
    parts = {"detection": StubDetector(), "classification": StubClassifier(), "segmentation": StubSegmenter()}

    def get(task):
        if task not in parts:
            raise ModelNotConfigured(f"No {task} model is installed.")
        return parts[task]
    reg = ml.registry()
    monkeypatch.setattr(reg, "get", get)
    monkeypatch.setattr(reg, "status", lambda: {t: (dict(state="loaded", version=m.art.version, architecture="stub", trained_at=None, classes=[c for c in m.art.classes if c != "background"], evaluation=None)) for t, m in parts.items()}
                        | {t: dict(state="not_configured", message="missing") for t in ("detection", "classification", "segmentation") if t not in parts})
    return parts
