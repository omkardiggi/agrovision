"""Model artifact contract and validation.

models/<task>/
  metadata.json       task, architecture, version, trained_at, training_complete, smoke
  classes.json        ordered list of canonical class ids (index = model output index)
  preprocessing.json  input size, normalisation, tiling
  thresholds.json     validation-derived thresholds
  evaluation.json     measured metrics (optional, reported as missing when absent)
  + weights           classification: model.onnx and/or model.pt | detection: best.pt or best.onnx | segmentation: hf/ (GPU) and/or model.onnx (CPU)
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

TASKS = ("classification", "detection", "segmentation")
WEIGHTS = {"classification": ("model.onnx", "model.pt"), "detection": ("best.pt", "best.onnx"), "segmentation": ("hf", "model.onnx")}
REQUIRED = ("metadata.json", "classes.json", "preprocessing.json", "thresholds.json")


class ModelNotConfigured(RuntimeError):
    """No artifact has been installed for this task."""


class ModelInvalid(RuntimeError):
    """An artifact exists but is incomplete or incompatible."""


@dataclass
class Artifact:
    task: str
    path: Path
    metadata: dict
    classes: list[str]
    preprocessing: dict
    thresholds: dict
    evaluation: dict | None = None
    weights: dict[str, Path] = field(default_factory=dict)

    @property
    def version(self) -> str:
        return str(self.metadata["version"])


def load_artifact(models_dir, task: str, taxonomy: dict, allow_smoke: bool = False) -> Artifact:
    d = Path(models_dir) / task
    weights = {n: d / n for n in WEIGHTS[task] if (d / n).exists()}
    if not weights:
        raise ModelNotConfigured(f"No {task} model is installed. Place the model files in {d.as_posix()}/")
    missing = [f for f in REQUIRED if not (d / f).exists()]
    if missing:
        raise ModelInvalid(f"{task} weights were found, but these files are missing: {', '.join(missing)}")
    try:
        meta, classes, pre, thr = (json.loads((d / f).read_text(encoding="utf-8")) for f in REQUIRED)
        ev = json.loads((d / "evaluation.json").read_text(encoding="utf-8")) if (d / "evaluation.json").exists() else None
    except ValueError as e:
        raise ModelInvalid(f"{task}: a JSON file is malformed ({e})") from e
    if meta.get("task") != task:
        raise ModelInvalid(f"{task}: metadata.json declares task '{meta.get('task')}'")
    if not meta.get("version") or not meta.get("architecture"):
        raise ModelInvalid(f"{task}: metadata.json needs 'version' and 'architecture'")
    if meta.get("smoke") and not allow_smoke:
        raise ModelInvalid(f"{task}: this artifact comes from a smoke run (code check only) and must not be used for predictions")
    unknown = [c for c in classes if c != "background" and c not in taxonomy["classes"]]
    if unknown:
        raise ModelInvalid(f"{task}: classes not in the canonical taxonomy: {unknown[:5]}")
    if len(set(classes)) != len(classes) or not classes:
        raise ModelInvalid(f"{task}: classes.json is empty or has duplicates")
    if task == "segmentation" and classes[0] != "background":
        raise ModelInvalid("segmentation: class 0 must be 'background'")
    return Artifact(task, d, meta, classes, pre, thr, ev, weights)
