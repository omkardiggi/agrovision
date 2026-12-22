"""Inference core: fusion, severity, artifact checks, image decoding."""
import json

import numpy as np
import pytest
from agrovision_core import artifacts, fusion, quality, tissue
from agrovision_core.preprocess import InvalidImage, decode
from conftest import leaf_photo

NAMES = ["a", "b"]


def cls(label, conf, ood=False):
    p = [conf, 1 - conf] if label == "a" else [1 - conf, conf]
    return dict(label=label, confidence=conf, probabilities=p, out_of_distribution=ood)


def test_agreement_is_accepted_and_scores_stay_separate():
    r = fusion.fuse_region(dict(label="a", confidence=0.6), cls("a", 0.9), NAMES, None)
    assert r["status"] == "agreed" and r["detector_confidence"] == 0.6 and r["classifier_confidence"] == 0.9 and r["reliability"] is None


def test_disagreement_without_validated_rules_is_uncertain():
    r = fusion.fuse_region(dict(label="a", confidence=0.99), cls("b", 0.55), NAMES, None)
    assert r["status"] == "uncertain" and r["candidates"] == ["a", "b"]


def test_unlike_training_data_is_uncertain_even_when_models_agree():
    assert fusion.fuse_region(dict(label="a", confidence=0.9), cls("a", 0.99, ood=True), NAMES, None)["status"] == "uncertain"


def test_validated_rule_decides_only_above_the_threshold():
    rules = dict(detector_correct=[-3, 0, 0, 0, 0, 0, 0], classifier_correct=[2, 0, 0, 0, 0, 0, 0], min_reliability_agree=0.8, min_reliability_disagree=0.8)
    r = fusion.fuse_region(dict(label="a", confidence=0.9), cls("b", 0.9), NAMES, rules)
    assert r["status"] == "resolved" and r["label"] == "b" and r["reliability"] == pytest.approx(0.88, abs=0.01)
    assert fusion.fuse_region(dict(label="a", confidence=0.9), cls("b", 0.9), NAMES, {**rules, "min_reliability_disagree": 0.95})["status"] == "uncertain"
    assert fusion.fuse_region(dict(label="a", confidence=0.9), cls("b", 0.9), NAMES, {**rules, "min_reliability_disagree": None})["status"] == "uncertain"


TAX = {"classes": {"potato__early_blight": dict(crop="potato", disease="early_blight", display_name="Early blight", healthy=False),
                   "tomato__early_blight": dict(crop="tomato", disease="early_blight", display_name="Early blight", healthy=False),
                   "tomato__late_blight": dict(crop="tomato", disease="late_blight", display_name="Late blight", healthy=False),
                   "tomato__healthy": dict(crop="tomato", disease="healthy", display_name="Healthy", healthy=True)}}
SPLIT = dict(status="uncertain", reason="models_disagree", label="potato__early_blight", candidates=["potato__early_blight", "tomato__early_blight"])


def test_same_disease_on_two_crops_takes_the_crop_from_a_confident_whole_photo():
    r = fusion.same_disease(SPLIT, TAX, whole=dict(label="tomato__early_blight", uncertain=False))
    assert r == dict(label="tomato__early_blight", status="agreed", reason="same_disease_crop_from_whole_photo", reliability=None)
    assert fusion.same_disease(SPLIT, TAX, stated_crop="potato", whole=dict(label="tomato__early_blight", uncertain=False))["label"] == "potato__early_blight"


def test_same_disease_stays_uncertain_without_a_crop_or_with_another_disease():
    assert fusion.same_disease(SPLIT, TAX, whole=dict(label="tomato__early_blight", uncertain=True)) == {}
    assert fusion.same_disease(SPLIT, TAX, whole=dict(label="tomato__late_blight", uncertain=False)) == {}
    other = {**SPLIT, "candidates": ["tomato__early_blight", "tomato__late_blight"]}
    assert fusion.same_disease(other, TAX, whole=dict(label="tomato__early_blight", uncertain=False)) == {}
    assert fusion.same_disease({**SPLIT, "reason": "region_unlike_training_data"}, TAX, whole=dict(label="tomato__early_blight", uncertain=False)) == {}


def test_possible_diseases_only_when_nothing_is_confirmed():
    rep = dict(status="completed", diseases=[], regions=[dict(SPLIT)], image_classification=dict(label="tomato__early_blight", confidence=0.86, out_of_distribution=False))
    assert [d["label"] for d in fusion.possible_diseases(rep, TAX)] == ["tomato__early_blight", "potato__early_blight"]
    assert fusion.possible_diseases({**rep, "diseases": [dict(label="tomato__early_blight")]}, TAX) == []
    healthy_leaf = dict(status="agreed", label="tomato__healthy", candidates=["tomato__healthy"])
    assert fusion.possible_diseases({**rep, "regions": [healthy_leaf]}, TAX) == []  # the whole photo must not contradict a settled leaf


def test_severity_uses_plant_pixels_not_the_whole_image():
    plant, lesion = np.zeros((100, 100), bool), np.zeros((100, 100), bool)
    plant[:50, :40] = True          # 2000 plant pixels
    lesion[:10, :20] = True         # 200 of them
    lesion[90:, 90:] = True         # 100 pixels outside the plant must not count
    assert tissue.severity_percent(lesion, plant) == pytest.approx(10.0)
    assert tissue.severity_percent(lesion, np.zeros((100, 100), bool)) is None


def test_tissue_mask_separates_leaf_from_grey_background():
    im = np.full((300, 300, 3), 128, np.uint8)
    im[80:220, 80:220] = (45, 150, 50)
    m = tissue.plant_tissue_mask(im)
    assert m[90:210, 90:210].mean() > 0.98 and m[:60].mean() < 0.02
    assert tissue.plant_tissue_mask(np.full((300, 300, 3), 128, np.uint8)).sum() == 0


def test_quality_flags():
    q = quality.assess(np.full((400, 400, 3), 10, np.uint8))
    assert not q["usable"] and "too_dark" in q["warnings"]


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_decode_formats(fmt):
    assert decode(leaf_photo(fmt=fmt)).shape == (480, 640, 3)


@pytest.mark.parametrize("data", [b"not an image", b"\xff\xd8\xff" + b"0" * 50, b"GIF89a" + b"0" * 50])
def test_decode_rejects_bad_files(data):
    with pytest.raises(InvalidImage):
        decode(data)


def test_missing_and_incomplete_models_are_reported(tmp_path):
    tax = {"classes": {}}
    with pytest.raises(artifacts.ModelNotConfigured):
        artifacts.load_artifact(tmp_path, "detection", tax)
    (tmp_path / "detection").mkdir()
    (tmp_path / "detection" / "best.pt").write_bytes(b"x")
    with pytest.raises(artifacts.ModelInvalid, match="metadata.json"):
        artifacts.load_artifact(tmp_path, "detection", tax)


def test_smoke_artifacts_are_refused(tmp_path):
    d = tmp_path / "detection"
    d.mkdir()
    (d / "best.pt").write_bytes(b"x")
    for n, v in (("metadata", dict(task="detection", architecture="yolo11m", version="1", smoke=True, training_complete=True)), ("classes", ["tomato__early_blight"]), ("preprocessing", {}), ("thresholds", {})):
        (d / f"{n}.json").write_text(json.dumps(v))
    with pytest.raises(artifacts.ModelInvalid, match="(?i)smoke|test"):
        artifacts.load_artifact(tmp_path, "detection", {"classes": {"tomato__early_blight": {}}})
