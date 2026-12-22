"""Visible plant-tissue mask, used as the severity denominator.

The supplied datasets have no plant-tissue annotations, so this is a colour-seeded GrabCut and not a trained model.
Severity values derived from it are estimates and are labelled that way everywhere.
"""
from __future__ import annotations

import cv2
import numpy as np

METHOD = "colour-seeded GrabCut (untrained estimate)"


def plant_tissue_mask(image: np.ndarray, lesion_mask: np.ndarray | None = None, boxes: list | None = None, work: int = 480) -> np.ndarray:
    h, w = image.shape[:2]
    s = min(1.0, work / max(h, w))
    sz = (max(1, round(w * s)), max(1, round(h * s)))
    small = cv2.resize(image, sz, interpolation=cv2.INTER_AREA)
    hue, sat, val = cv2.split(cv2.cvtColor(small, cv2.COLOR_RGB2HSV))
    green = (hue >= 28) & (hue <= 95) & (sat >= 45) & (val >= 35)
    warm = (hue >= 8) & (hue < 28) & (sat >= 70) & (val >= 50)  # yellowed or browned tissue, but soil looks similar
    les = cv2.resize(lesion_mask.astype(np.uint8), sz, interpolation=cv2.INTER_NEAREST) > 0 if lesion_mask is not None else np.zeros(green.shape, bool)
    if (green | les).mean() < 0.02:
        return np.zeros((h, w), bool)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    near = cv2.dilate((green | les).astype(np.uint8), k, iterations=4) > 0
    gc = np.full(green.shape, cv2.GC_PR_BGD, np.uint8)
    gc[warm & near] = cv2.GC_PR_FGD
    if boxes:
        inside = np.zeros(green.shape, bool)
        for x1, y1, x2, y2 in boxes:
            inside[int(y1 * s):int(np.ceil(y2 * s)), int(x1 * s):int(np.ceil(x2 * s))] = True
        gc[inside & (sat >= 40)] = cv2.GC_PR_FGD
    gc[green] = cv2.GC_PR_FGD
    gc[cv2.erode(green.astype(np.uint8), k) > 0] = cv2.GC_FGD
    gc[(sat < 22) & ~les] = cv2.GC_BGD
    gc[les] = cv2.GC_FGD
    if (gc == cv2.GC_BGD).any() or (gc == cv2.GC_PR_BGD).any():
        try:
            cv2.setRNGSeed(0)
            cv2.grabCut(small, gc, None, np.zeros((1, 65)), np.zeros((1, 65)), 3, cv2.GC_INIT_WITH_MASK)
        except cv2.error:
            pass  # too few seeds for the colour model; the seeds themselves are used
    m = ((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD)).astype(np.uint8)
    m = cv2.morphologyEx(cv2.morphologyEx(m, cv2.MORPH_CLOSE, k), cv2.MORPH_OPEN, k)
    full = cv2.resize(m, (w, h), interpolation=cv2.INTER_NEAREST) > 0
    return full | lesion_mask.astype(bool) if lesion_mask is not None else full


def severity_percent(lesion: np.ndarray, tissue: np.ndarray, min_tissue_fraction: float = 0.03) -> float | None:
    """Infected visible plant pixels / total visible plant pixels x 100. None when too little plant tissue is visible."""
    t = np.asarray(tissue, bool)
    if t.mean() < min_tissue_fraction:
        return None
    return float(100.0 * (np.asarray(lesion, bool) & t).sum() / t.sum())
