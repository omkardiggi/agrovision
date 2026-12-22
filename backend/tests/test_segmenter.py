"""Which weights the segmentation model uses."""
import sys
from types import SimpleNamespace as NS

import numpy as np
import pytest

from agrovision_core.artifacts import Artifact
from agrovision_core.segmenter import Segmenter


def artifact(tmp_path, *names):
    return Artifact("segmentation", tmp_path, {"version": "t"}, ["background", "a"], dict(input_size=32, mean=[0, 0, 0], std=[1, 1, 1], work_long_side=32), dict(lesion_probability=0.5), weights={n: tmp_path / n for n in names})


def test_cpu_uses_onnx_and_does_not_import_transformers(tmp_path, monkeypatch):
    class Session:
        def __init__(self, path, providers):
            assert path.endswith("model.onnx")

        get_inputs = staticmethod(lambda: [NS(name="image")])
        get_outputs = staticmethod(lambda: [NS(shape=["n", 2, 8, 8])])
        run = staticmethod(lambda _, x: [np.stack([np.zeros((1, 8, 8)), np.full((1, 8, 8), 5.0)], 1)])
    monkeypatch.setitem(sys.modules, "onnxruntime", NS(InferenceSession=Session))
    monkeypatch.setitem(sys.modules, "transformers", None)  # importing it would fail
    out = Segmenter(artifact(tmp_path, "hf", "model.onnx"), "cpu").predict(np.zeros((32, 32, 3), np.uint8))
    assert out["lesion_mask"].all()


@pytest.mark.parametrize("device,names", [("cuda:0", ("hf", "model.onnx")), ("cpu", ("hf",))])
def test_gpu_or_missing_onnx_uses_the_pytorch_weights(tmp_path, monkeypatch, device, names):
    class Used(Exception):
        pass

    def load(path, **_):
        assert path.endswith("hf")
        raise Used
    monkeypatch.setitem(sys.modules, "torch", NS())
    monkeypatch.setitem(sys.modules, "transformers", NS(SegformerForSemanticSegmentation=NS(from_pretrained=load)))
    with pytest.raises(Used):
        Segmenter(artifact(tmp_path, *names), device)
