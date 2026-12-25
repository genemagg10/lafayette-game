"""Leaf sprays for the crown cards: many photographed twigs laid over each other, back to front.

    python3 leaves.py <ez-tree textures> <work folder>

Writes leaves.png: eight sprays, 512 pixels square, in two rows of four.
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from raster import linear, srgb

LUMA = np.array([0.2126, 0.7152, 0.0722])
BIG, CELL = 1024, 512


def twig(path):
    a = np.asarray(Image.open(path).convert("RGBA")).astype(np.float32) / 255
    ys, xs = np.where(a[..., 3] > 0.3)
    a = a[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1].copy()
    a[..., :3] *= a[..., 3:]
    k = 440 / a.shape[0]
    a = cv2.resize(a, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    a[..., :3] /= np.maximum(a[..., 3:], 1e-3)
    return a


def tone(a, light, hue, full=1.0, own=1.0):
    """Bring a twig to a set brightness and colour, keeping its own light and shade."""
    c = linear(a[..., :3])
    lum = (c * LUMA).sum(-1, keepdims=True)
    w = a[..., 3:]
    hue = np.array(hue, np.float32)
    hue = hue / (hue * LUMA).sum()
    cast = c / np.maximum(lum, 1e-4)
    tint = ((1 - own) + own * cast / ((cast * w).sum((0, 1)) / w.sum())) * hue
    out = (lum / ((lum * w).sum() / w.sum()) * light) * ((1 - full) + full * tint)
    return np.concatenate([np.clip(out, 0, 1), w], -1)


def spray(twigs, seed, count, size, shape=(0.36, 0.36), radial=0.8, sag=0.0):
    """Lay twigs down from the back to the front, each a little brighter than the last, tips pointing out."""
    rnd = np.random.default_rng(seed)
    out = np.zeros((BIG, BIG, 4), np.float32)
    for i in range(count):
        t = i / max(1, count - 1)
        p = twigs[rnd.integers(len(twigs))]
        turn = rnd.uniform(0, 2 * np.pi)
        r = np.sqrt(rnd.uniform(0, 1)) * (1.0 - 0.25 * t)
        x = BIG / 2 + np.cos(turn) * r * shape[0] * BIG
        y = BIG / 2 + np.sin(turn) * r * shape[1] * BIG + sag * BIG * r * r * 0.2
        tall = size * BIG * rnd.uniform(0.75, 1.2)
        box = max(4, int(tall * p.shape[1] / p.shape[0])), int(tall)
        im = (np.concatenate([srgb(p[..., :3]), p[..., 3:]], -1) * 255).astype(np.uint8)
        im = Image.fromarray(im, "RGBA").resize(box, Image.LANCZOS)
        face = np.degrees(np.arctan2(-np.sin(turn), np.cos(turn))) - 90
        im = im.rotate(face * radial + rnd.uniform(-70, 70) * (1.1 - radial * 0.5), expand=True, resample=Image.BICUBIC)
        q = np.asarray(im).astype(np.float32) / 255
        c = linear(q[..., :3]) * (0.38 + 0.77 * t**0.8) * rnd.uniform(0.82, 1.18)
        c = c * (1 + rnd.uniform(-1, 1, 3) * np.array([0.10, 0.05, 0.10]))
        left, top = int(x - q.shape[1] / 2), int(y - q.shape[0] / 2)
        x0, y0 = max(0, left), max(0, top)
        x1, y1 = min(BIG, left + q.shape[1]), min(BIG, top + q.shape[0])
        if x1 <= x0 or y1 <= y0:
            continue
        part = slice(y0 - top, y1 - top), slice(x0 - left, x1 - left)
        a = q[part][..., 3:]
        under = out[y0:y1, x0:x1]
        # A soft dark edge where one twig lies over another.
        under[..., :3] = c[part] * a + under[..., :3] * (1 - a) * (1 - 0.10 * a)
        under[..., 3:] = a + under[..., 3:] * (1 - a)
    return out


def finish(a):
    """Crop, halve, sharpen the cut-out, and carry colour outwards so a blurred copy has no halo."""
    ys, xs = np.where(a[..., 3] > 0.25)
    pad = 6
    a = a[max(0, ys.min() - pad) : ys.max() + pad, max(0, xs.min() - pad) : xs.max() + pad]
    a = cv2.resize(a, (BIG, BIG), interpolation=cv2.INTER_AREA)
    a = a.reshape(CELL, 2, CELL, 2, 4).mean((1, 3))
    rgb = a[..., :3] / np.maximum(a[..., 3:], 1e-3)
    cut = np.clip((a[..., 3:] - 0.18) / 0.62, 0, 1)
    seen = cut[..., 0] > 0.05
    known, colour, out = seen.astype(np.float32), (rgb * seen[..., None]).astype(np.float32), rgb.copy()
    for sigma in (2, 4, 8, 16, 32, 64):
        k = cv2.GaussianBlur(known, (0, 0), sigma)[..., None]
        near = cv2.GaussianBlur(colour, (0, 0), sigma) / np.maximum(k, 1e-5)
        hole = (known < 0.5)[..., None] & (k > 0.02)
        out = np.where(hole & ~seen[..., None], near, out)
        known = np.where(hole[..., 0], 1, known)
        colour = np.where(hole, near, colour)
    return np.concatenate([srgb(out), cut], -1)


def cell(job):
    twigs, seed, count, size, more = job
    return finish(spray(twigs, seed, count, size, **more))


if __name__ == "__main__":
    ash, aspen, oak, pine = (twig(Path(sys.argv[1]) / f"{name}.png") for name in ("ash", "aspen", "oak", "pine"))
    live = [tone(ash, 0.10, (0.70, 1.0, 0.36), 0.95), tone(ash, 0.085, (0.80, 1.0, 0.42), 0.9)]
    street = [tone(aspen, 0.13, (0.62, 1.0, 0.26), 0.85, 0.35), tone(aspen, 0.115, (0.72, 1.0, 0.30), 0.8, 0.3)]
    valley = [tone(oak, 0.125, (0.66, 1.0, 0.28), 0.9)]
    gum = [tone(ash, 0.115, (0.74, 1.0, 0.52), 0.8), live[1]]
    needles = [tone(pine, 0.075, (0.62, 1.0, 0.44), 0.9)]
    jobs = [
        (live, 1, 150, 0.17, dict(shape=(0.40, 0.35))),
        (live, 2, 130, 0.18, dict(shape=(0.36, 0.40))),
        (street, 3, 85, 0.23, dict(shape=(0.38, 0.36))),
        (street, 4, 80, 0.24, dict(shape=(0.35, 0.39))),
        (valley, 5, 75, 0.24, dict(shape=(0.39, 0.36))),
        (gum, 6, 95, 0.21, dict(shape=(0.35, 0.38), sag=0.3)),
        (needles, 7, 46, 0.34, dict(shape=(0.36, 0.33))),
        (needles, 8, 40, 0.36, dict(shape=(0.40, 0.24), radial=0.95)),
    ]
    with ProcessPoolExecutor(4) as pool:
        cells = list(pool.map(cell, jobs))
    sheet = np.concatenate([np.concatenate(cells[:4], 1), np.concatenate(cells[4:], 1)], 0)
    Image.fromarray((sheet * 255 + 0.5).astype(np.uint8), "RGBA").save(Path(sys.argv[2]) / "leaves.png")
