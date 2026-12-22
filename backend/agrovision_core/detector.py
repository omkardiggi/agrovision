"""YOLO detector with sliced (SAHI-style) inference for small leaves in large photos."""
from __future__ import annotations

import numpy as np

from .artifacts import Artifact, ModelInvalid
from .preprocess import tile_starts


def iou_matrix(a: np.ndarray, b: np.ndarray, mode: str = "iou") -> np.ndarray:
    """Pairwise IoU, or IoS (intersection over the smaller box), for xyxy boxes."""
    a, b = np.asarray(a, float).reshape(-1, 4), np.asarray(b, float).reshape(-1, 4)
    lt, rb = np.maximum(a[:, None, :2], b[None, :, :2]), np.minimum(a[:, None, 2:], b[None, :, 2:])
    inter = np.clip(rb - lt, 0, None).prod(-1)
    aa, ab = (a[:, 2:] - a[:, :2]).prod(-1), (b[:, 2:] - b[:, :2]).prod(-1)
    den = np.minimum(aa[:, None], ab[None]) if mode == "ios" else aa[:, None] + ab[None] - inter
    return inter / np.maximum(den, 1e-9)


def merge_boxes(xyxy: np.ndarray, conf: np.ndarray, cls: np.ndarray, iou: float = 0.5, ios: float | None = None) -> np.ndarray:
    """Class-wise greedy NMS. Boxes of different classes never suppress each other. Returns kept indices.

    `ios` additionally drops same-class fragments mostly contained in a stronger box (objects cut by tile borders).
    """
    keep = []
    for c in np.unique(cls):
        order = np.nonzero(cls == c)[0]
        order = order[np.argsort(-conf[order], kind="stable")]
        while len(order):
            i, rest = order[0], order[1:]
            keep.append(int(i))
            if not len(rest):
                break
            drop = iou_matrix(xyxy[i], xyxy[rest])[0] > iou
            if ios is not None:
                drop |= iou_matrix(xyxy[i], xyxy[rest], "ios")[0] > ios
            order = rest[~drop]
    return np.array(sorted(keep, key=lambda k: -conf[k]), dtype=int)


class Detector:
    def __init__(self, art: Artifact, device: str = "cpu"):
        from ultralytics import YOLO
        self.art, self.device = art, device
        self.model = YOLO(str(next(art.weights[n] for n in ("best.pt", "best.onnx") if n in art.weights)), task="detect")
        self.imgsz = int(art.preprocessing["input_size"])
        self.overlap = float(art.preprocessing.get("tile_overlap", 0.2))
        self.conf, self.iou = float(art.thresholds["confidence"]), float(art.thresholds.get("iou", 0.5))
        self.per_class = art.thresholds.get("per_class", {})
        names = self.model.names
        if len(names) != len(art.classes) or [names[i] for i in range(len(names))] != list(art.classes):
            raise ModelInvalid("detection: class names inside the weights do not match classes.json")

    def _run(self, crops: list[np.ndarray], conf: float, iou: float):
        bgr = [np.ascontiguousarray(c[..., ::-1]) for c in crops]
        return [(r.boxes.xyxy.cpu().numpy(), r.boxes.conf.cpu().numpy(), r.boxes.cls.cpu().numpy().astype(int))
                for b in bgr for r in self.model.predict(b, imgsz=self.imgsz, conf=conf, iou=iou, device=self.device, verbose=False, max_det=300)]

    def predict(self, image: np.ndarray, conf: float | None = None, iou: float | None = None, tiled: bool | None = None) -> list[dict]:
        """`conf=None` applies the per-class validation thresholds. `tiled=True` also looks at overlapping slices.

        Slicing is off unless asked for. The training photos show whole leaves, so slices that cut through a leaf give false boxes: on 30 large
        test photos the share of correct boxes fell from 90% to 35%, while 83% instead of 77% of the leaves were found."""
        h, w = image.shape[:2]
        iou = self.iou if iou is None else iou
        floor = conf if conf is not None else min([self.conf, *self.per_class.values()])
        parts = [(0, 0, image)]
        if tiled:
            st = int(self.imgsz * (1 - self.overlap))
            parts += [(x, y, image[y:y + self.imgsz, x:x + self.imgsz]) for y in tile_starts(h, self.imgsz, st) for x in tile_starts(w, self.imgsz, st)]
        B, C, K = [], [], []
        for (x, y, _), (b, c, k) in zip(parts, self._run([p[2] for p in parts], floor, iou)):
            B.append(b + np.array([x, y, x, y], dtype=np.float32))
            C.append(c)
            K.append(k)
        B, C, K = np.concatenate(B), np.concatenate(C), np.concatenate(K)
        if conf is None and len(C):
            m = C >= np.array([self.per_class.get(self.art.classes[k], self.conf) for k in K])
            B, C, K = B[m], C[m], K[m]
        if not len(C):
            return []
        idx = merge_boxes(B, C, K, iou, ios=0.8 if tiled else None)
        return [dict(id=n, label=self.art.classes[K[i]], confidence=float(C[i]),
                     box=[float(np.clip(v, 0, lim)) for v, lim in zip(B[i], (w, h, w, h))]) for n, i in enumerate(idx)]
