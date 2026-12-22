"""Process-wide model registry and taxonomy."""
import json
import logging
import threading
import time
from functools import lru_cache

import numpy as np

from agrovision_core.pipeline import ModelRegistry

from .config import get_settings
from .errors import AppError

log = logging.getLogger("agrovision.models")


@lru_cache
def taxonomy() -> dict:
    return json.loads(get_settings().taxonomy_path.read_text(encoding="utf-8"))


@lru_cache
def registry() -> ModelRegistry:
    s = get_settings()
    return ModelRegistry(s.models_dir, taxonomy(), s.inference_device, s.allow_smoke_models,
                         segmentation=dict(work_side=s.segmentation_work_side, overlap=s.segmentation_tile_overlap))


def warm_up() -> None:
    """Loads the installed models in the background, so that the first scan after a start does not wait for them."""
    def load():
        for t, st in registry().status().items():
            if st["state"] == "available" and t != "fusion":
                t0 = time.perf_counter()
                try:
                    m = registry().get(t)
                    # One run on a blank photo: the first real run of a model is several times slower (14 s instead of 2.6 s for the detector)
                    blank = np.full((480, 640, 3), 120, np.uint8)
                    try:
                        m.predict([blank]) if t == "classification" else m.predict(blank)
                    except Exception as e:  # warming up is optional
                        log.warning("model %s warm-up run failed: %s", t, type(e).__name__)
                    log.info("model %s ready in %.1f s", t, time.perf_counter() - t0)
                except Exception as e:  # the status endpoint shows the reason
                    log.error("model %s could not be loaded: %s", t, e)
    threading.Thread(target=load, daemon=True, name="agrovision-models").start()


def require_scan_models() -> None:
    st = registry().status()
    if not any(st[t]["state"] in ("available", "loaded") for t in ("detection", "classification")):
        raise AppError(503, "model_not_configured", "No trained disease model is installed yet. Place the model files in the models folder.",
                       {t: dict(state=v["state"], message=v.get("message")) for t, v in st.items()})


def label_name(label: str) -> str:
    c = taxonomy()["classes"].get(label)
    return f"{c['display_name']} ({c['crop'].replace('_', ' ')})" if c else label
