"""SegFormer lesion segmentation with overlapping-window inference."""
from __future__ import annotations

import numpy as np

from .artifacts import Artifact, ModelInvalid
from .preprocess import softmax, tile_starts


def sliding_probabilities(forward, image: np.ndarray, n_classes: int, size: int, overlap: float, mean, std, down: int = 4) -> np.ndarray:
    """Averages softmax over overlapping windows, accumulated at the model's native 1/`down` output stride.

    `forward(batch NCHW float32) -> logits NC(h/down)(w/down)`. Returns C x H/down x W/down.
    """
    h, w = image.shape[:2]
    H, W = (max(size, -(-v // down) * down) for v in (h, w))
    x = (image.astype(np.float32) / 255 - np.asarray(mean, np.float32)) / np.asarray(std, np.float32)
    x = np.pad(x, ((0, H - h), (0, W - w), (0, 0)), mode="reflect" if H - h < h and W - w < w else "edge").transpose(2, 0, 1)
    st = max(down, int(size * (1 - overlap)) // down * down)
    acc = np.zeros((n_classes, H // down, W // down), np.float32)
    cnt = np.zeros((H // down, W // down), np.float32)
    for y in tile_starts(H, size, st):
        for xx in tile_starts(W, size, st):
            p = softmax(forward(x[None, :, y:y + size, xx:xx + size])[0], axis=0)
            a, b, s = y // down, xx // down, size // down
            acc[:, a:a + s, b:b + s] += p
            cnt[a:a + s, b:b + s] += 1
    return (acc / cnt)[:, :-(-h // down), :-(-w // down)]


class Segmenter:
    def __init__(self, art: Artifact, device: str = "cpu", work_side: int | None = None, overlap: float | None = None):
        """work_side and overlap replace the trained values to save time: fewer, smaller tiles. Without them the model runs as it was evaluated."""
        self.art, self.device = art, device
        p = art.preprocessing
        self.size = int(p["input_size"])
        self.overlap = float(p.get("tile_overlap", 0.25)) if overlap is None else float(overlap)
        self.work_side = int(p.get("work_long_side", 1024)) if work_side is None else int(work_side)
        self.mean, self.std = p["mean"], p["std"]
        self.lesion_thr = float(art.thresholds["lesion_probability"])
        self.specific = set(art.thresholds.get("disease_specific_classes", []))
        # On a CPU the ONNX export gives the same result and starts in seconds; importing transformers can take minutes.
        if "hf" in art.weights and not (device == "cpu" and "model.onnx" in art.weights):
            import torch
            from transformers import SegformerForSemanticSegmentation
            self._m = SegformerForSemanticSegmentation.from_pretrained(str(art.weights["hf"]), local_files_only=True).eval().to(device)
            n = self._m.config.num_labels

            def fwd(x):
                with torch.inference_mode():
                    return self._m(pixel_values=torch.from_numpy(x).to(device)).logits.float().cpu().numpy()
        else:
            import onnxruntime as ort
            s = ort.InferenceSession(str(art.weights["model.onnx"]), providers=["CPUExecutionProvider"])
            n = s.get_outputs()[0].shape[1]

            def fwd(x):
                return s.run(None, {s.get_inputs()[0].name: x})[0]
        if isinstance(n, int) and n != len(art.classes):
            raise ModelInvalid(f"segmentation: the model has {n} outputs but classes.json lists {len(art.classes)}")
        self._fwd = fwd

    def predict(self, image: np.ndarray) -> dict:
        """Returns lesion_prob (H x W), lesion_mask (bool) and class_map (disease index at each lesion pixel, 0 elsewhere)."""
        import cv2
        h, w = image.shape[:2]
        sc = self.work_side / max(h, w)
        work = image if abs(sc - 1) < 0.02 else cv2.resize(image, (max(1, round(w * sc)), max(1, round(h * sc))), interpolation=cv2.INTER_AREA if sc < 1 else cv2.INTER_LINEAR)
        p = sliding_probabilities(self._fwd, work, len(self.art.classes), self.size, self.overlap, self.mean, self.std)
        lesion = np.clip(cv2.resize(1.0 - p[0], (w, h), interpolation=cv2.INTER_LINEAR), 0, 1)
        mask = lesion >= self.lesion_thr
        cls = cv2.resize((1 + p[1:].argmax(0)).astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST)
        return dict(lesion_prob=lesion, lesion_mask=mask, class_map=np.where(mask, cls, 0).astype(np.uint8))
