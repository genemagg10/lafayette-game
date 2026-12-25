"""Bake the road surface: stones in tar for close up, and a map of cracks, patches and stains.

    python3 scripts/land/asphalt.py <out folder>

Writes asphalt.png (2.4 m square, repeats) and wear.webp (24 m square, repeats; red = sealed
cracks, green = patches, blue = stains). Turn the first into public/assets/land/asphalt.ktx2 with
`basisu -ktx2 -q 128 -comp_level 1 -mipmap`.
"""
import sys

import cv2
import numpy as np
from scipy.spatial import cKDTree

OUT = sys.argv[1]
rng = np.random.default_rng(11)


def soft_noise(size, cells, octaves=4, seed=0):
    """Repeating noise, about 0 on average and 1 wide."""
    r = np.random.default_rng(seed)
    total = np.zeros((size, size), np.float32)
    for k in range(octaves):
        n = cells * 2**k
        if n > size:
            break
        grid = r.standard_normal((n, n)).astype(np.float32)
        wrap = np.pad(grid, 2, mode="wrap")
        big = cv2.resize(wrap, None, fx=size / n, fy=size / n, interpolation=cv2.INTER_CUBIC)
        edge = int(2 * size / n)
        total += big[edge : edge + size, edge : edge + size] * 0.55**k
    return total / total.std()


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def stones(size=1024, metres=2.4, stone=0.0085):
    """Each stone keeps its own grey, and the tar between them is darker."""
    side = int(metres / stone)
    cell = size / side
    gx, gy = np.meshgrid(np.arange(side), np.arange(side))
    pts = (np.stack([gx, gy], -1).reshape(-1, 2) + 0.5 + rng.uniform(-0.46, 0.46, (side * side, 2))) * cell
    tree = cKDTree(pts % size, boxsize=size)
    py, px = np.mgrid[0:size, 0:size]
    near, which = tree.query(np.stack([px, py], -1).reshape(-1, 2) + 0.5, k=2, workers=-1)
    gap = (near[:, 1] - near[:, 0]).reshape(size, size)
    grey = rng.normal(0, 1, side * side).astype(np.float32)
    # A few pale and a few nearly black stones are what makes asphalt read as asphalt.
    grey[rng.random(side * side) < 0.05] += 2.1
    grey[rng.random(side * side) < 0.05] -= 1.5
    tone = grey[which[:, 0]].reshape(size, size)
    tar = np.clip(gap / (cell * 0.55), 0, 1)
    broad = soft_noise(size, 6, 4, 5)
    level = 0.155 * (1 + 0.17 * tone) * (0.70 + 0.30 * tar) * (1 + 0.05 * broad)
    warm = np.stack([1.0 + 0.018 * tone, np.ones_like(tone), 0.965 - 0.02 * tone], -1)
    return level[..., None] * warm


def cracks(size=1024, metres=24.0):
    """Cracks that wander across the road, sealed with tar, as crews leave them."""
    px = size / metres
    big = np.zeros((size * 3, size * 3), np.uint8)
    for _ in range(22):
        x, y = rng.uniform(size, 2 * size, 2)
        heading = rng.choice([0, np.pi / 2]) + rng.normal(0, 0.25)
        wide = rng.uniform(0.018, 0.045) * px
        line = [(x, y)]
        for _ in range(int(rng.uniform(3, 18) * px / 6)):
            # It jerks from stone to stone, and still runs along or across the road.
            heading += rng.normal(0, 0.05)
            step = heading + rng.normal(0, 0.55)
            x += np.cos(step) * 6
            y += np.sin(step) * 6
            line.append((x, y))
        pts = np.round(np.array(line) * 16).astype(np.int32)
        for ox in (-size, 0, size):
            for oy in (-size, 0, size):
                cv2.polylines(big, [pts + np.array([ox, oy]) * 16], False, 255, 2 if wide > 1.6 else 1, cv2.LINE_AA, 4)
    return cv2.GaussianBlur(big[size : 2 * size, size : 2 * size], (0, 0), 0.45)


def patches(size=1024, metres=24.0):
    """Squared-off repairs over trenches: 0.5 is untouched, above is paler and below is fresher."""
    px = size / metres
    out = np.full((size, size), 128, np.uint8)
    for k in range(9):
        w, h = rng.uniform(0.9, 2.2) * px, rng.uniform(2, 11) * px
        if k % 2:
            w, h = h, w
        x, y = rng.uniform(0, size, 2)
        tone = int(rng.choice([72, 84, 160, 170]))
        for ox in (-size, 0, size):
            for oy in (-size, 0, size):
                a = (int(x + ox), int(y + oy))
                cv2.rectangle(out, a, (int(a[0] + w), int(a[1] + h)), tone, -1)
    return cv2.GaussianBlur(out, (0, 0), 0.8)


def main():
    flat = stones()
    cv2.imwrite(f"{OUT}/asphalt.png", (to_srgb(flat) * 255 + 0.5).astype(np.uint8)[..., ::-1])
    print("asphalt mean", (flat.reshape(-1, 3).mean(0)).round(4))
    stain = np.clip(0.5 + 0.17 * soft_noise(1024, 5, 6, 9), 0, 1)
    wear = np.dstack([cracks(), patches(), (stain * 255).astype(np.uint8)])
    cv2.imwrite(f"{OUT}/wear.webp", wear[..., ::-1], [cv2.IMWRITE_WEBP_QUALITY, 82])


main()
