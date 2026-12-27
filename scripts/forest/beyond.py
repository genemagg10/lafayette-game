"""Finds the woods around the map on the aerial photographs, out to a mile past its edge.

    pip install numpy opencv-python-headless pymupdf pyproj rasterio pillow
    python3 scripts/forest/beyond.py <US Topo folder> <work folder>

Both folders are those of scripts/land/far.py. The laser scan ends with the map, and out there nobody climbs a
tree, so a photograph is enough. The town itself teaches how a crown looks from above: there the scan has found every
tree. Then each eleven metres of ground either has a tree or not. Further out, where trees are small in the
picture, one tree stands for four and is as wide as they are together. The game picks each tree's shape and size from
the town's own, and moves it about a little.

Writes public/assets/forest/beyond.lft: squares of 66 m, each with the tone of its leaves, a bit for each of its 36
places and a bit for each of its 9 wide ones.
"""

import gzip
import json
import struct
import sys
from pathlib import Path

import cv2
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path += [str(SCRIPTS), str(SCRIPTS / "land")]
import far  # noqa: E402
import town  # noqa: E402

PIXEL = 2.0
CELL = 66.0
FINE, WIDE = 6, 3
# How far past the edge there is a tree for every tree, and how far one for four.
NEAR, OUT = 380.0, 1700.0
HALF = np.array([-town.WEST, -town.NORTH])
# This share of a place under leaves makes it a tree.
SHARE = {FINE: 0.45, WIDE: 0.35}
STREET = {"motorway": 11, "motorway_link": 8, "primary": 9, "secondary": 9, "tertiary": 7, "residential": 6}
FILE = town.PUBLIC / "assets/forest"


def photo(corner, size):
    """The four sheets around the town as one picture in linear light, from a corner of the map."""
    x, z = (corner[k] + (np.arange(size[k]) + 0.5) * PIXEL for k in (0, 1))
    out = np.zeros((size[1], size[0], 3), np.uint8)
    far.FINE = PIXEL
    for row, names in enumerate((("Briones_Valley", "Walnut_Creek"), ("Oakland_East", "Las_Trampas_Ridge"))):
        for col, name in enumerate(names):
            part = far.sheet(name, col, row)
            # The sheets have a thin white rim.
            part[:3], part[-3:], part[:, :3], part[:, -3:] = part[3], part[-4], part[:, 3:4], part[:, -4:-3]
            west = (far.SHEET_WEST + col * far.SHEET_DEGREES - far.LON) * far.M_LON
            north = -(far.SHEET_NORTH - row * far.SHEET_DEGREES - far.LAT) * far.M_LAT
            u = np.floor((x - west) / (far.SHEET_DEGREES * far.M_LON) * part.shape[1]).astype(int)
            v = np.floor((z - north) / (far.SHEET_DEGREES * far.M_LAT) * part.shape[0]).astype(int)
            a, b = (u >= 0) & (u < part.shape[1]), (v >= 0) & (v < part.shape[0])
            out[np.ix_(b, a)] = part[np.ix_(v[b], u[a])]
    return far.LINEAR[out]


def hints(image):
    """What tells leaves from grass and roofs: how light a place is, its hue, how light it is around it."""
    soft = cv2.GaussianBlur(image, (0, 0), 1.2)
    light = soft @ np.array([0.3, 0.59, 0.11], np.float32)
    a, b = np.log(light + 0.004), np.log(cv2.GaussianBlur(light, (0, 0), 4) + 0.004)
    green, blue = (np.log((soft[..., c + 1] + 0.004) / (soft[..., c] + 0.004)) for c in (0, 1))
    first = [a, green, blue, b]
    return np.stack([*first, *(f * f for f in first), a * green, a * blue, green * blue], -1)


def learned(seen, leaves, inside):
    """How likely each place is under leaves, from places where that is known."""
    pick = np.random.default_rng(1).choice(int(inside.sum()), 300000, False)
    x, y = seen[inside][pick], leaves[inside][pick]
    middle, spread = x.mean(0), x.std(0)
    x = np.c_[(x - middle) / spread, np.ones(len(x))]
    w = np.zeros(x.shape[1])
    for _ in range(12):
        p = 1 / (1 + np.exp(-x @ w))
        w += np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + np.eye(len(w)) * 1e-3, x.T @ (y - p))
    return 1 / (1 + np.exp(-((seen - middle) / spread @ w[:-1] + w[-1])))


def crowns(corner, size, trees):
    x, z, _, wide, _ = trees
    out = np.zeros(size[::-1], np.uint8)
    for a, b, r in zip((x - corner[0]) / PIXEL * 8, (z - corner[1]) / PIXEL * 8, wide / PIXEL * 8):
        cv2.circle(out, (round(a), round(b)), max(1, round(r)), 1, -1, shift=3)
    return out


def streets(corner, size):
    """Room for the roads that go on past the edge."""
    out = np.zeros(size[::-1], np.uint8)
    for row in json.loads((town.PUBLIC / "data/roads.json").read_text()):
        if row["t"] in STREET:
            line = np.cumsum(np.array(row["p"], float).reshape(-1, 2), 0) / 10
            cv2.polylines(out, [np.round((line - corner) / PIXEL * 8).astype(np.int32)], False, 1, round((row["w"] + STREET[row["t"]]) / PIXEL), shift=3)
    return out


def main():
    cols, rows = (int(2 * np.ceil((h + OUT) / CELL)) for h in HALF)
    corner = -np.array([cols, rows]) * CELL / 2
    size = [int(n * CELL / PIXEL) for n in (cols, rows)]
    image = photo(corner, size)
    trees = town.trees()
    x, z = (corner[k] + (np.arange(size[k]) + 0.5) * PIXEL for k in (0, 1))
    past = np.hypot(np.maximum(np.abs(x) - HALF[0], 0)[None], np.maximum(np.abs(z) - HALF[1], 0)[:, None])
    inside = (np.abs(x) < HALF[0] - 20)[None] & (np.abs(z) < HALF[1] - 20)[:, None]
    leaves = learned(hints(image), crowns(corner, size, trees).astype(np.float32), inside)
    woods = ((leaves > 0.5) & (streets(corner, size) == 0) & (past > 1)).astype(np.float32)
    print(f"{(leaves[inside] > 0.5).mean():.0%} of the town under leaves, {(leaves[past > 1] > 0.5).mean():.0%} around it")

    def places(n):
        share = cv2.resize(woods, (cols * n, rows * n), interpolation=cv2.INTER_AREA) > SHARE[n]
        away = cv2.resize(past.astype(np.float32), (cols * n, rows * n), interpolation=cv2.INTER_AREA)
        return share & ((away < NEAR) if n == FINE else (away >= NEAR) & (away < OUT))

    # Each tone of the town's trees, as the photograph shows it on average.
    raw = gzip.decompress((FILE / "trees.lft").read_bytes())
    count, wide, deep = struct.unpack("<IHH", raw[4:12])
    tone = np.frombuffer(raw, np.uint8)[68 + wide * deep * 2 + count * 4 :] & 15
    u, v = (np.clip(((trees[k] - corner[k]) / PIXEL).astype(int), 0, size[k] - 1) for k in (0, 1))
    soft = cv2.GaussianBlur(image, (0, 0), 1.5)[v, u]
    tones = np.log(np.stack([np.median(soft[tone == t], 0) for t in range(16)]) + 0.004)
    dark = (woods * (past > 1))[..., None]
    mean = cv2.resize(image * dark, (cols, rows), interpolation=cv2.INTER_AREA) / np.maximum(cv2.resize(dark, (cols, rows), interpolation=cv2.INTER_AREA), 1e-3)[..., None]
    nearest = ((np.log(mean + 0.004)[:, :, None] - tones) ** 2).sum(-1).argmin(-1).astype(np.uint8)

    def bits(on, n):
        square = on.reshape(rows, n, cols, n).transpose(0, 2, 1, 3).reshape(rows * cols, n * n)
        return np.packbits(square, 1, "little").tobytes()

    fine, thin = places(FINE), places(WIDE)
    head = struct.pack("<4sHHfff", b"LFTB", cols, rows, *corner, CELL)
    packed = gzip.compress(head + nearest.tobytes() + bits(fine, FINE) + bits(thin, WIDE), 9, mtime=0)
    (FILE / "beyond.lft").write_bytes(packed)
    print(f"{fine.sum()} trees within {NEAR:.0f} m of the edge and {thin.sum()} wide ones past them, in {len(packed)} bytes")


if __name__ == "__main__":
    main()
