"""End-to-end crop scan: quality -> plant tissue -> detection -> classification -> segmentation -> fusion -> severity."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import numpy as np

from . import fusion, quality, tissue
from .artifacts import TASKS, ModelInvalid, ModelNotConfigured, load_artifact
from .preprocess import crop_box

MIN_PLANT_FRACTION = 0.04


class ModelRegistry:
    """Loads each model once, on first use. A missing or invalid model is reported and never substituted."""

    def __init__(self, models_dir, taxonomy: dict, device: str = "cpu", allow_smoke: bool = False, segmentation: dict | None = None):
        self.dir, self.taxonomy, self.device, self.allow_smoke = Path(models_dir), taxonomy, device, allow_smoke
        self.options = {"segmentation": segmentation or {}}  # e.g. work_side, overlap for a faster Segmenter
        self._cache: dict = {}
        self._errors: dict[str, str] = {}
        self._lock = threading.Lock()

    def get(self, task: str):
        with self._lock:
            if task in self._cache:
                return self._cache[task]
            art = load_artifact(self.dir, task, self.taxonomy, self.allow_smoke)
            try:
                if task == "classification":
                    from .classifier import Classifier as Cls
                elif task == "detection":
                    from .detector import Detector as Cls
                else:
                    from .segmenter import Segmenter as Cls
                self._cache[task] = Cls(art, self.device, **self.options.get(task, {}))
            except ModelInvalid as e:
                self._errors[task] = str(e)
                raise
            except Exception as e:
                self._errors[task] = f"{task}: the weights could not be loaded ({type(e).__name__}: {e})"[:400]
                raise ModelInvalid(self._errors[task]) from e
            self._errors.pop(task, None)
            return self._cache[task]

    def rules(self) -> dict | None:
        f = self.dir / "fusion" / "fusion_rules.json"
        if not f.exists():
            return None
        r = json.loads(f.read_text(encoding="utf-8"))
        if r.get("features") != list(fusion.RULE_FEATURES):  # written by another version of the code
            return None
        return None if r.get("smoke") and not self.allow_smoke else r

    def status(self) -> dict:
        out = {}
        for t in TASKS:
            try:
                a = load_artifact(self.dir, t, self.taxonomy, self.allow_smoke)
            except ModelNotConfigured as e:
                out[t] = dict(state="not_configured", message=str(e))
                continue
            except ModelInvalid as e:
                out[t] = dict(state="invalid", message=str(e))
                continue
            if t in self._errors:
                out[t] = dict(state="invalid", message=self._errors[t])
            else:
                out[t] = dict(state="loaded" if t in self._cache else "available", version=a.version, architecture=a.metadata["architecture"],
                              trained_at=a.metadata.get("trained_at"), classes=[c for c in a.classes if c != "background"], evaluation=a.evaluation)
        out["fusion"] = dict(state="available" if self.rules() else "not_configured", message=None if self.rules() else "No validated fusion rules are installed. Model disagreements are reported as uncertain.")
        return out

    def supported_classes(self) -> dict[str, list[str]]:
        return {t: s["classes"] for t, s in self.status().items() if "classes" in s}


def analyse(image: np.ndarray, reg: ModelRegistry, conf: float | None = None, iou: float | None = None, tiled: bool | None = None, stated_crop: str | None = None) -> tuple[dict, dict]:
    """Returns (JSON-serialisable report, arrays to store: lesion_mask, class_map, tissue_mask).

    Raises ModelNotConfigured when neither the detector nor the classifier is usable.
    """
    t0, tax, timings = time.perf_counter(), reg.taxonomy, {}
    q = quality.assess(image)
    rep = dict(quality=q, models={}, unavailable={}, warnings=list(q["warnings"]), regions=[], diseases=[], uncertain_regions=0, healthy_regions=0,
               image_classification=None, segmentation=None, status="completed")
    if not q["usable"]:
        return {**rep, "status": "rejected", "rejection_reason": "image_quality"}, {}

    models = {}
    for t in TASKS:
        try:
            models[t] = reg.get(t)
            rep["models"][t] = models[t].art.version
        except (ModelNotConfigured, ModelInvalid) as e:
            rep["unavailable"][t] = str(e)
    if "detection" not in models and "classification" not in models:
        raise ModelNotConfigured(" ".join(rep["unavailable"].values()))

    def timed(name, fn):
        s = time.perf_counter()
        r = fn()
        timings[name] = round((time.perf_counter() - s) * 1000)
        return r

    plant = tissue.plant_tissue_mask(image)
    rep["plant_tissue_fraction"] = round(float(plant.mean()), 4)
    dets = timed("detection", lambda: models["detection"].predict(image, conf, iou, tiled)) if "detection" in models else []
    clf = models.get("classification")
    whole = timed("classification", lambda: clf.predict([image]))[0] if clf else None
    if not dets and (plant.mean() < MIN_PLANT_FRACTION or (whole and whole["out_of_distribution"] and "detection" in models)):
        return {**rep, "status": "rejected", "rejection_reason": "no_crop_found", "timings_ms": timings}, {}

    names = clf.art.classes if clf else []
    crops = timed("region_classification", lambda: clf.predict([crop_box(image, d["box"]) for d in dets])) if clf and dets else [None] * len(dets)
    rules = reg.rules()
    for d, c in zip(dets, crops):
        r = {"id": d["id"], "box": [round(v, 1) for v in d["box"]], "detector_label": d["label"], **fusion.fuse_region(d, c, names, rules)}
        r.update(fusion.same_disease(r, tax, stated_crop, whole))
        t = tax["classes"][r["label"]]
        if stated_crop and t["crop"] != stated_crop and r["status"] != "uncertain":
            r.update(status="uncertain", reason="conflicts_with_stated_crop")
        r.update(crop=t["crop"], name=t["display_name"], healthy=t["healthy"], classifier_top_k=c["top_k"] if c else None)
        rep["regions"].append(r)
    rep["diseases"] = fusion.summarise_regions(rep["regions"], tax)
    rep["uncertain_regions"] = sum(r["status"] == "uncertain" for r in rep["regions"])
    rep["healthy_regions"] = sum(r["status"] != "uncertain" and r["healthy"] for r in rep["regions"])

    if whole:
        t = tax["classes"][whole["label"]]
        unsure = whole["uncertain"] or bool(stated_crop and t["crop"] != stated_crop)
        rep["image_classification"] = dict(top_k=whole["top_k"], label=whole["label"], crop=t["crop"], name=t["display_name"], healthy=t["healthy"], confidence=whole["confidence"],
                                           uncertain=unsure, out_of_distribution=whole["out_of_distribution"], ood_score=whole["ood_score"])
        if not dets and not unsure and not t["healthy"]:  # close-up of one leaf that the detector did not box
            rep["diseases"] = [dict(label=whole["label"], crop=t["crop"], name=t["display_name"], region_count=0, region_ids=[], best_detection_confidence=None, reliability=None, agreement="classifier_only")]

    arrays = {}
    seg = models.get("segmentation")
    if seg:
        s = timed("segmentation", lambda: seg.predict(image))
        healthy_only = bool(rep["regions"]) and rep["healthy_regions"] == len(rep["regions"])
        lesion = s["lesion_mask"]
        tis = tissue.plant_tissue_mask(image, lesion, [d["box"] for d in dets])
        sev = tissue.severity_percent(lesion, tis)
        per = []
        found = {d["label"] for d in rep["diseases"]}
        for k in np.unique(s["class_map"]):
            lab = seg.art.classes[k]
            if k and lab in seg.specific and lab in found:
                per.append(dict(label=lab, name=tax["classes"][lab]["display_name"], severity_percent=tissue.severity_percent(s["class_map"] == k, tis)))
        for r in rep["regions"]:
            x1, y1, x2, y2 = (int(v) for v in r["box"])
            r["visible_affected_percent"] = tissue.severity_percent(lesion[y1:y2 + 1, x1:x2 + 1], tis[y1:y2 + 1, x1:x2 + 1])
        rep["segmentation"] = dict(severity_percent=sev, lesion_pixels=int((lesion & tis).sum()), plant_pixels=int(tis.sum()), tissue_method=tissue.METHOD, per_disease=per,
                                   per_disease_available=bool(per), disagrees_with_healthy=bool(healthy_only and sev is not None and sev > 5))
        if rep["segmentation"]["disagrees_with_healthy"]:
            rep["warnings"].append("segmentation_conflicts_with_healthy_result")
        arrays = dict(lesion_mask=lesion, class_map=s["class_map"], tissue_mask=tis)

    if rep["uncertain_regions"] or (whole and rep["image_classification"]["uncertain"] and not rep["diseases"]):
        rep["warnings"].append("needs_more_images_or_expert")
    rep["possible"] = fusion.possible_diseases(rep, tax)
    rep["fusion_validated"] = rules is not None
    rep["timings_ms"] = {**timings, "total": round((time.perf_counter() - t0) * 1000)}
    return rep, arrays


def overlay(image: np.ndarray, report: dict, arrays: dict, boxes: bool = True, mask: bool = True, opacity: float = 0.45) -> np.ndarray:
    """Annotated copy for reports. The web UI draws its own interactive layers."""
    import cv2
    out = image.copy()
    if mask and "lesion_mask" in arrays:
        m = arrays["lesion_mask"]
        out[m] = (out[m] * (1 - opacity) + np.array([220, 38, 38]) * opacity).astype(np.uint8)
    if boxes:
        t = max(2, round(max(image.shape[:2]) / 400))
        fs = max(0.45, max(image.shape[:2]) / 1600)
        for r in report["regions"]:
            x1, y1, x2, y2 = (int(v) for v in r["box"])
            col = (217, 119, 6) if r["status"] == "uncertain" else (5, 150, 105) if r["healthy"] else (190, 18, 60)
            cv2.rectangle(out, (x1, y1), (x2, y2), col, t)
            txt = f"{r['id'] + 1}. {r['name']}{' ?' if r['status'] == 'uncertain' else ''} {r['detector_confidence']:.0%}"
            (tw, th), _ = cv2.getTextSize(txt, cv2.FONT_HERSHEY_SIMPLEX, fs, max(1, t // 2))
            yy = max(y1, th + 8)
            cv2.rectangle(out, (x1, yy - th - 8), (x1 + tw + 8, yy), col, -1)
            cv2.putText(out, txt, (x1 + 4, yy - 5), cv2.FONT_HERSHEY_SIMPLEX, fs, (255, 255, 255), max(1, t // 2), cv2.LINE_AA)
    return out
