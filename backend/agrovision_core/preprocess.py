"""Image decoding, preprocessing and tiling shared between training and serving."""
from __future__ import annotations

import io

import numpy as np
from PIL import Image, ImageOps

MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
Image.MAX_IMAGE_PIXELS = 80_000_000
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}


class InvalidImage(ValueError):
    pass


def decode(data: bytes, max_side: int | None = None) -> np.ndarray:
    """Bytes -> upright RGB uint8 array. The format is taken from the content, not from the file name."""
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.format not in ALLOWED_FORMATS:
                raise InvalidImage(f"Unsupported image format: {im.format}")
            im.load()
            im = ImageOps.exif_transpose(im).convert("RGB")
    except InvalidImage:
        raise
    except Exception as e:
        raise InvalidImage("The file is not a readable image") from e
    if max_side and max(im.size) > max_side:
        im.thumbnail((max_side, max_side), Image.LANCZOS)
    return np.asarray(im)


def to_model_input(img: np.ndarray, size: int, mean=MEAN, std=STD) -> np.ndarray:
    """Resize the full image to size x size (no cropping, so no leaf area is lost) and normalise. Returns CHW float32."""
    a = np.asarray(Image.fromarray(img).resize((size, size), Image.BICUBIC), dtype=np.float32) / 255.0
    return ((a - np.asarray(mean, np.float32)) / np.asarray(std, np.float32)).transpose(2, 0, 1)


def crop_box(img: np.ndarray, xyxy, pad: float = 0.1) -> np.ndarray:
    h, w = img.shape[:2]
    x1, y1, x2, y2 = xyxy
    px, py = (x2 - x1) * pad, (y2 - y1) * pad
    a, b, c, d = int(max(0, x1 - px)), int(max(0, y1 - py)), int(min(w, np.ceil(x2 + px))), int(min(h, np.ceil(y2 + py)))
    return img[b:max(d, b + 1), a:max(c, a + 1)]


def tile_starts(length: int, tile: int, stride: int) -> list[int]:
    if length <= tile:
        return [0]
    s = list(range(0, length - tile, stride))
    return s + [length - tile]


def softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    x = x - x.max(axis=axis, keepdims=True)
    e = np.exp(x)
    return e / e.sum(axis=axis, keepdims=True)
