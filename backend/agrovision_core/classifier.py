"""EfficientNet classifier with temperature-scaled confidence and feature-distance out-of-distribution rejection."""
from __future__ import annotations

import numpy as np

from .artifacts import Artifact, ModelInvalid
from .preprocess import softmax, to_model_input


def build_torch_model(architecture: str, n_classes: int, pretrained: bool = False, drop_rate: float = 0.3):
    import timm
    return timm.create_model(architecture, pretrained=pretrained, num_classes=n_classes, drop_rate=drop_rate)


def forward_with_features(model, x):
    """Returns (logits, pooled penultimate features)."""
    f = model.forward_head(model.forward_features(x), pre_logits=True)
    return model.get_classifier()(f), f


class Classifier:
    def __init__(self, art: Artifact, device: str = "cpu"):
        self.art, self.device = art, device
        self.size = int(art.preprocessing["input_size"])
        self.mean, self.std = art.preprocessing["mean"], art.preprocessing["std"]
        self.temperature = float(art.thresholds["temperature"])
        self.min_conf = float(art.thresholds["min_confidence"])
        self.per_class = art.thresholds.get("per_class", {})
        self.ood = None
        if (art.path / "ood.npz").exists():
            with np.load(art.path / "ood.npz") as z:
                self.ood = {k: z[k] for k in z.files}
        self._torch = self._ort = None
        if "model.onnx" in art.weights:
            import onnxruntime as ort
            prov = ["CUDAExecutionProvider", "CPUExecutionProvider"] if device.startswith("cuda") else ["CPUExecutionProvider"]
            self._ort = ort.InferenceSession(str(art.weights["model.onnx"]), providers=[p for p in prov if p in ort.get_available_providers()])
            n = self._ort.get_outputs()[0].shape[-1]
            if isinstance(n, int) and n != len(art.classes):
                raise ModelInvalid(f"classification: the model has {n} outputs but classes.json lists {len(art.classes)}")
        else:
            self._load_torch()

    def _load_torch(self):
        if self._torch is None:
            import torch
            m = build_torch_model(self.art.metadata["architecture"], len(self.art.classes))
            m.load_state_dict(torch.load(self.art.weights["model.pt"], map_location="cpu", weights_only=True))
            self._torch = m.eval().to(self.device)
        return self._torch

    def raw(self, images: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
        x = np.stack([to_model_input(i, self.size, self.mean, self.std) for i in images])
        if self._ort:
            lo, fe = [], []
            for s in range(0, len(x), 8):
                a, b = self._ort.run(None, {self._ort.get_inputs()[0].name: x[s:s + 8]})
                lo.append(a)
                fe.append(b)
            return np.concatenate(lo), np.concatenate(fe)
        import torch
        with torch.inference_mode():
            a, b = forward_with_features(self._load_torch(), torch.from_numpy(x).to(self.device))
        return a.cpu().numpy(), b.cpu().numpy()

    def ood_distance(self, feats: np.ndarray) -> np.ndarray | None:
        """Smallest whitened distance to any training-class centre, relative to the validation threshold (1.0 = at threshold)."""
        if self.ood is None:
            return None
        z = (feats - self.ood["center"]) @ self.ood["projection"]
        d = ((z[:, None] - self.ood["class_means"][None]) ** 2).sum(-1)
        return np.sqrt(d.min(1)) / float(self.ood["threshold"])

    def predict(self, images: list[np.ndarray], top_k: int = 3) -> list[dict]:
        if not images:
            return []
        logits, feats = self.raw(images)
        p = softmax(logits / self.temperature)
        dist = self.ood_distance(feats)
        out = []
        for i, row in enumerate(p):
            order = np.argsort(-row)[:top_k]
            best = self.art.classes[order[0]]
            ood = bool(dist is not None and dist[i] > 1.0)
            out.append(dict(top_k=[dict(label=self.art.classes[j], confidence=float(row[j])) for j in order], label=best, confidence=float(row[order[0]]),
                            probabilities=row, ood_score=None if dist is None else float(dist[i]), out_of_distribution=ood,
                            uncertain=bool(ood or row[order[0]] < max(self.min_conf, self.per_class.get(best, 0.0)))))
        return out

    def gradcam(self, image: np.ndarray, label: str) -> np.ndarray:
        """Attention heat map in [0, 1] at image size. An explanation aid, never a lesion mask."""
        if "model.pt" not in self.art.weights:
            raise ModelInvalid("Grad-CAM needs the PyTorch weights (model.pt)")
        import cv2
        import torch
        m = self._load_torch()
        x = torch.from_numpy(to_model_input(image, self.size, self.mean, self.std))[None].to(self.device)
        with torch.enable_grad():
            fmap = m.forward_features(x)
            fmap.retain_grad()
            m.forward_head(fmap)[0, self.art.classes.index(label)].backward()
        cam = torch.relu((fmap.grad.mean((2, 3), keepdim=True) * fmap).sum(1))[0].detach().cpu().numpy()
        m.zero_grad(set_to_none=True)
        cam = cam / cam.max() if cam.max() > 0 else cam
        return cv2.resize(cam, (image.shape[1], image.shape[0]), interpolation=cv2.INTER_LINEAR)
