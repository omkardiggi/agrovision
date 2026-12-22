"""Combines detector and classifier evidence per leaf region.

Confidence scores of different models are never averaged. Each model's chance of being *correct* is estimated by a
small logistic rule fitted on held-out validation regions (notebook 06). Without a fitted rule file a conservative
default applies: agreement is accepted, disagreement is always reported as uncertain.
"""
from __future__ import annotations

import math
from collections import defaultdict

# Confidence counts separately for agreement and contradiction: a confident second model supports the first or speaks against it.
RULE_FEATURES = ("intercept", "logit_det_conf", "logit_cls_conf", "agree", "agree_x_logit_det_conf", "agree_x_logit_cls_conf", "cls_prob_of_det_label")


def _logit(p: float) -> float:
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def features(det: dict, cls: dict, class_names: list[str]) -> list[float]:
    p = float(cls["probabilities"][class_names.index(det["label"])]) if det["label"] in class_names else 0.0
    d, c, agree = _logit(det["confidence"]), _logit(cls["confidence"]), float(det["label"] == cls["label"])
    return [1.0, d, c, agree, agree * d, agree * c, p]


def _prob(weights: list[float], x: list[float]) -> float:
    return 1 / (1 + math.exp(-max(-30.0, min(30.0, sum(a * b for a, b in zip(weights, x))))))


def _reaches(p: float, cut: float | None) -> bool:
    """`None` means that validation found no safe cut-off for this case."""
    return cut is not None and p >= cut


def fuse_region(det: dict, cls: dict | None, class_names: list[str], rules: dict | None) -> dict:
    """-> label, status (agreed | resolved | single_model | uncertain), reliability (validated probability or None), candidates."""
    d, c = det["label"], cls["label"] if cls else None
    base = dict(label=d, reliability=None, candidates=[d], detector_confidence=det["confidence"], classifier_label=c, classifier_confidence=cls["confidence"] if cls else None)
    if cls is None:
        return {**base, "status": "single_model", "reason": "classifier_unavailable"}
    if d not in class_names:
        return {**base, "status": "single_model", "reason": "class_not_covered_by_classifier"}
    if cls["out_of_distribution"]:
        return {**base, "status": "uncertain", "reason": "region_unlike_training_data"}
    cand = [d] if d == c else [d, c]
    if rules is None:
        if d == c:
            return {**base, "status": "agreed", "reason": "models_agree_unvalidated"}
        return {**base, "status": "uncertain", "reason": "models_disagree", "candidates": cand}
    x = features(det, cls, class_names)
    pd = _prob(rules["detector_correct"], x)
    if d == c:
        ok = _reaches(pd, rules["min_reliability_agree"])
        return {**base, "status": "agreed" if ok else "uncertain", "reason": "models_agree" if ok else "low_reliability", "reliability": pd}
    pc = _prob(rules["classifier_correct"], x)
    label, p = (d, pd) if pd >= pc else (c, pc)
    ok = _reaches(p, rules["min_reliability_disagree"])
    return {**base, "label": label, "candidates": cand, "reliability": p, "status": "resolved" if ok else "uncertain", "reason": "validated_rule" if ok else "models_disagree"}


def same_disease(region: dict, taxonomy: dict, stated_crop: str | None = None, whole: dict | None = None) -> dict:
    """Detector and classifier name the same disease and differ only in the crop, e.g. early blight of potato or of tomato.

    The crop is then taken from what the farmer stated, or else from a confident classification of the whole photo that
    names one of the two. Returns the fields to update, or {} when the crop cannot be settled that way."""
    cands = region.get("candidates") or []
    if region.get("status") != "uncertain" or region.get("reason") != "models_disagree" or len(cands) != 2:
        return {}
    a, b = (taxonomy["classes"][c] for c in cands)
    if a["disease"] != b["disease"]:
        return {}
    crops = {a["crop"]: cands[0], b["crop"]: cands[1]}
    if stated_crop in crops:
        return dict(label=crops[stated_crop], status="agreed", reason="same_disease_crop_from_stated_crop", reliability=None)
    if whole and not whole.get("uncertain") and whole.get("label") in cands:
        return dict(label=whole["label"], status="agreed", reason="same_disease_crop_from_whole_photo", reliability=None)
    return {}


def possible_diseases(report: dict, taxonomy: dict, limit: int = 3) -> list[dict]:
    """Diseases the models point to without confirming them, so the farmer can compare and look again.

    Only used when no disease is confirmed. The whole-photo classification counts only when no leaf area was settled,
    so that it cannot contradict leaves both models called healthy."""
    if report.get("diseases") or report.get("status") != "completed":
        return []
    votes: dict[str, float] = defaultdict(float)
    regions = report.get("regions") or []
    for r in regions:
        if r["status"] == "uncertain":
            for c in r.get("candidates") or []:
                votes[c] += 1
    w = report.get("image_classification")
    if w and not w.get("out_of_distribution") and not any(r["status"] != "uncertain" for r in regions):
        votes[w["label"]] += 1 + w["confidence"]
    out = []
    for label in sorted(votes, key=lambda k: -votes[k]):
        t = taxonomy["classes"].get(label)
        if t and not t["healthy"]:
            out.append(dict(label=label, crop=t["crop"], name=t["display_name"]))
    return out[:limit]


def summarise_regions(regions: list[dict], taxonomy: dict) -> list[dict]:
    """One independent entry per disease. Regions without a settled label are counted separately by the caller."""
    by = defaultdict(list)
    for r in regions:
        if r["status"] != "uncertain":
            by[r["label"]].append(r)
    out = []
    for label, rs in by.items():
        t = taxonomy["classes"][label]
        if t["healthy"]:
            continue
        rel = [r["reliability"] for r in rs if r["reliability"] is not None]
        out.append(dict(label=label, crop=t["crop"], name=t["display_name"], region_count=len(rs), region_ids=[r["id"] for r in rs],
                        best_detection_confidence=max(r["detector_confidence"] for r in rs), reliability=max(rel) if rel else None,
                        agreement="both_models" if any(r["status"] == "agreed" for r in rs) else "validated_rule" if any(r["status"] == "resolved" for r in rs) else "detector_only"))
    return sorted(out, key=lambda r: (-r["region_count"], -r["best_detection_confidence"]))
