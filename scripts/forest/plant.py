"""Pack the surveyed crowns into trees.lft, five bytes a tree, sorted into 64 m squares.

    python3 plant.py <work folder>
"""

import gzip
import struct
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import roads  # noqa: E402

WORK = Path(sys.argv[1])
GAME = Path(__file__).resolve().parents[2] / "public"
WEST, NORTH, W, H = -2899.2, -2226.4, 5799, 4453
SQUARE = 64
STEP = 0.25
TINTS = 16

survey = np.load(WORK / "crowns.npz")
x, z, h, r, mean = (survey[k].astype(float) for k in ("x", "z", "h", "r", "mean"))
colour = survey["colour"].astype(float)
above = np.load(WORK / "above.npy", mmap_mode="r")
building = np.load(WORK / "buildings.npy")
rnd = np.random.default_rng(3)


def keep(rows):
    global x, z, h, r, mean, colour
    x, z, h, r, mean, colour = (a[rows] for a in (x, z, h, r, mean, colour))


def at(v, start, size):
    return np.clip((v - start).astype(int), 0, size - 1)


keep(np.isfinite(x + z + h + r + mean + colour.sum(1)) & (h > 2.4) & (r > 0.8))

# A crown far wider than it is tall is several trees that touch.
many = np.ceil((r / np.maximum(4.6, 0.60 * h)) ** 2 * 0.92).astype(int)
parts = []
for i in np.where(many > 1)[0]:
    k = min(5, many[i])
    turn = rnd.uniform(0, 6.28)
    for j in range(k):
        px = x[i] + np.cos(turn + j / k * 6.283) * r[i] * 0.5
        pz = z[i] + np.sin(turn + j / k * 6.283) * r[i] * 0.5
        row, col = int(pz - NORTH), int(px - WEST)
        if not (1 <= row < H - 2 and 1 <= col < W - 2):
            continue
        tall = float(np.nanpercentile(above[row - 1 : row + 3, col - 1 : col + 3], 80))
        parts.append((px, pz, np.clip(tall, h[i] * 0.62, h[i]), r[i] / np.sqrt(k) * 1.12, mean[i], *colour[i]))
parts = np.array(parts)
keep(many <= 1)
x, z, h, r, mean = (np.concatenate([a, parts[:, k]]) for k, a in enumerate((x, z, h, r, mean)))
colour = np.concatenate([colour, parts[:, 5:8]])

# Trunks stand beside roads and walls, not in them.
taken = cv2.dilate(building, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
for road in roads():
    if road["over"]:
        continue
    p = road["p"] - [WEST, NORTH]
    wide = max(1, int(round(road["w"] + (0.6 if road["path"] else 1.6))))
    cv2.polylines(taken, [np.round(p * 8).astype(np.int32)], False, 1, wide, cv2.LINE_8, 3)
gap, (free_z, free_x) = ndi.distance_transform_edt(taken, return_indices=True)
cell = at(z, NORTH, H), at(x, WEST, W)
push = gap[cell]
x = np.where(push > 0, free_x[cell] + WEST + 0.5, x)
z = np.where(push > 0, free_z[cell] + NORTH + 0.5, z)
inside = (x > WEST + 2) & (z > NORTH + 2) & (x < WEST + W - 3) & (z < NORTH + H - 4)
keep((push < np.maximum(3.2, r * 1.25)) & inside)

# Small stems lost under a bigger crown are not worth drawing.
near = cKDTree(np.stack([x, z], 1)).query_ball_point(np.stack([x, z], 1), 3.2)
hidden = [
    h[i] < 5 and any(h[j] > h[i] * 1.8 and np.hypot(x[i] - x[j], z[i] - z[j]) < r[j] * 0.7 for j in n)
    for i, n in enumerate(near)
]
keep(~np.array(hidden))

# What kind of tree it is, from its shape and where it stands.
wild = ndi.distance_transform_edt(1 - building)[at(z, NORTH, H), at(x, WEST, W)] > 55
full = mean / h
slim = h / r
toss = rnd.random(len(x))
light = colour @ [0.3, 0.59, 0.11]
dark = light / np.median(light)
conifer = (h > 11) & (((full < 0.655) & (slim > 2.7)) | (slim > 4.0)) & ~(wild & (slim < 3.6))
# The redwood in front of Diablo Foods, which the scan takes for something rounder.
conifer |= np.hypot(x - 45.1, z + 319.9) < 1.5
shrub = h < 3.7
tall = ~conifer & ~shrub & (h >= 14.5) & (slim > 1.95)
oak = ~conifer & ~shrub & ~tall & (wild | (slim < 1.95) | ((dark < 0.86) & (h > 7) & (toss < 0.6)))
street = ~(conifer | shrub | tall | oak)
kind = np.select([oak, street, tall, conifer, shrub], [0, 1, 2, 3, 4])
other = (rnd.random(len(x)) < 0.5).astype(int)
other[kind == 3] = (slim[kind == 3] < 3.4).astype(int)
model = kind * 2 + other

# Each crown's colour in the photograph, against the middle of its own kind, brought down to a few tints.
hue = colour / np.maximum(light[:, None], 1)
tint = np.empty_like(hue)
for k in range(5):
    m = kind == k
    glow = np.clip((light[m] / np.median(light[m])) ** 0.62, 0.66, 1.42)
    tint[m] = (hue[m] / np.median(hue[m], 0)) ** 0.85 * glow[:, None]
tint = np.clip(tint, 0.55, 1.6).astype(np.float32)
cv2.setRNGSeed(2)
until = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 40, 1e-4)
_, shade, palette = cv2.kmeans(tint, TINTS, None, until, 2, cv2.KMEANS_PP_CENTERS)
shade = shade.ravel()

col, row = ((x - WEST) // SQUARE).astype(int), ((z - NORTH) // SQUARE).astype(int)
cols, rows = -(-W // SQUARE), -(-H // SQUARE)
square = row * cols + col
order = np.lexsort((h, model, square))
x, z, h, r, model, shade, square, col, row = (a[order] for a in (x, z, h, r, model, shade, square, col, row))


def byte(a):
    return np.clip(np.round(a), 0, 255).astype(np.uint8).tobytes()


raw = b"".join(
    (
        struct.pack("<4sIHHff", b"LFTP", len(x), cols, rows, SQUARE, STEP),
        byte(palette * 128),
        np.bincount(square, minlength=cols * rows).astype("<u2").tobytes(),
        byte((x - WEST - col * SQUARE) / STEP),
        byte((z - NORTH - row * SQUARE) / STEP),
        byte(h / 0.2),
        byte(r / 0.08),
        byte(model * TINTS + shade),
    )
)
(GAME / "assets/forest/trees.lft").write_bytes(gzip.compress(raw, 9, mtime=0))
names = ("oak", "street", "tall", "conifer", "shrub")
print(len(x), "trees:", {name: f"{(model // 2 == i).mean():.0%}" for i, name in enumerate(names)})
