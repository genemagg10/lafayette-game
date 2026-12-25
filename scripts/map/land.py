"""Paint the paper the in-game map is drawn on: hills in soft light, the woods, lawns and fields. No streets or names.

    pip install numpy scipy opencv-python-headless pillow
    python3 scripts/map/land.py <out folder>

Everything comes from files the game already has, so the map agrees with the town: the 3 m ground, the surveyed
trees, the kinds of ground and the houses. Writes land.webp, 2.5 m to a pixel over the whole map.
"""

import gzip
import json
import struct
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import PUBLIC, Ground, roads  # noqa: E402

OUT = Path(sys.argv[1])
WEST, NORTH, WIDE, DEEP = -2899.2, -2226.4, 5798.4, 4452.8
# Painted at twice the final size, so edges come out smooth.
CELL = 1.25
W, H = round(WIDE / CELL), round(DEEP / CELL)


def rgb(code):
    return np.array([int(code[i : i + 2], 16) for i in (1, 3, 5)], np.float32)


TOWN, HILL, WOOD, LAWN, CROWN = (rgb(c) for c in ("#f3f4ee", "#eeebd3", "#cfe3bf", "#cfe8bd", "#b6d5a4"))


def unpack(name):
    return gzip.decompress((PUBLIC / name).read_bytes())


def trees():
    """x, z and radius of every surveyed crown, from trees.lft."""
    raw = unpack("assets/forest/trees.lft")
    _, n, cols, rows, square, step = struct.unpack("<4sIHHff", raw[:20])
    at = 20 + 16 * 3 if len(raw) - 20 - cols * rows * 2 - n * 5 == 48 else len(raw) - n * 5 - cols * rows * 2
    count = np.frombuffer(raw, "<u2", cols * rows, at)
    bytes_ = np.frombuffer(raw, np.uint8, n * 5, at + cols * rows * 2).reshape(5, n).astype(np.float32)
    square_of = np.repeat(np.arange(cols * rows), count)
    x = WEST + (square_of % cols) * square + bytes_[0] * step
    z = NORTH + (square_of // cols) * square + bytes_[1] * step
    return x, z, bytes_[3] * 0.08


def spots(x, z, r, scale=1.0):
    mask = np.zeros((H, W), np.uint8)
    for a, b, c in zip((x - WEST) / CELL, (z - NORTH) / CELL, r * scale / CELL):
        cv2.circle(mask, (round(a * 16), round(b * 16)), max(8, round(c * 16)), 255, -1, cv2.LINE_AA, 4)
    return mask.astype(np.float32) / 255


def soft(a, metres):
    return cv2.GaussianBlur(a, (0, 0), metres / CELL)


def step(a, low, high):
    t = np.clip((a - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def light():
    """Sun from the north-west, low and gentle, on ground smoothed enough that lots and streets do not show."""
    ground = Ground().heights
    ground = cv2.GaussianBlur(ground, (0, 0), 3.2)
    dz, dx = np.gradient(ground, 3.0)
    normal = np.dstack([-dx * 1.7, -dz * 1.7, np.ones_like(dx)])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    sun = np.array([-0.52, -0.52, 0.68])
    shade = normal @ (sun / np.linalg.norm(sun))
    flat = 0.68 / np.linalg.norm(sun)
    return cv2.resize((shade - flat).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)


def lawns():
    raw = unpack("assets/land/cover.lft")
    cols, rows = struct.unpack("<HH", raw[4:8])
    kind = np.frombuffer(raw, np.uint8, cols * rows, 8).reshape(rows, cols)
    return cv2.resize((kind == 2).astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR)


def built():
    """How built-up a place is: houses, shops and streets, blurred into neighbourhoods."""
    mask = np.zeros((H, W), np.float32)
    houses = json.loads((PUBLIC / "data/homes.json").read_text())
    shops = json.loads((PUBLIC / "data/shops.json").read_text())
    at = [(h[0], h[1]) for h in houses] + [(s["x"], s["z"]) for s in shops]
    for x, z in at:
        cv2.circle(mask, (round((x - WEST) / CELL), round((z - NORTH) / CELL)), round(26 / CELL), 1, -1)
    for road in roads():
        if not road["path"]:
            cv2.polylines(mask, [np.round((road["p"] - [WEST, NORTH]) / CELL).astype(np.int32)], False, 1, round(28 / CELL))
    return step(soft(mask, 16), 0.25, 0.8)


x, z, r = trees()
crowns = spots(x, z, r)
wood = step(soft(crowns, 22), 0.34, 0.72)
town = built()
lawn = step(soft(lawns(), 7), 0.35, 0.75) * (1 - wood)

paper = HILL + (TOWN - HILL) * town[..., None]
paper += (WOOD - paper) * (wood * (1 - town * 0.45))[..., None]
paper += (LAWN - paper) * (lawn * (0.55 - town * 0.2))[..., None]
paper += (CROWN - paper) * (crowns * (0.55 - town * 0.3))[..., None]
shade = light()
paper *= (1 + np.where(shade > 0, shade * 0.16, shade * 0.42) * (1 - town * 0.35))[..., None]

picture = Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8)).resize((W // 2, H // 2), Image.LANCZOS)
picture.save(OUT / "land.webp", quality=78, method=6)
print(picture.size, (OUT / "land.webp").stat().st_size // 1024, "KB", len(x), "trees")
