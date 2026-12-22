"""Photo quality checks that run before any model."""
from __future__ import annotations

import cv2
import numpy as np


def assess(image: np.ndarray) -> dict:
    h, w = image.shape[:2]
    g = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    s = 640 / max(h, w)
    n = cv2.resize(g, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else g
    sharp, bright, contrast = float(cv2.Laplacian(n, cv2.CV_64F).var()), float(n.mean()), float(n.std())
    clipped = float((n >= 250).mean())
    warn = []
    if min(h, w) < 224:
        warn.append("low_resolution")
    if sharp < 60:
        warn.append("blurry")
    if bright < 45:
        warn.append("too_dark")
    if bright > 215 or clipped > 0.35:
        warn.append("overexposed")
    if contrast < 18:
        warn.append("low_contrast")
    return dict(width=w, height=h, sharpness=round(sharp, 1), brightness=round(bright, 1), contrast=round(contrast, 1), warnings=warn, usable=min(h, w) >= 96 and contrast >= 5)
