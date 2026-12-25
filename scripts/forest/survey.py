"""Find every tree crown in the gridded laser scan.

    python3 survey.py <map data folder> <work folder>

Leaves let part of a laser pulse through and are green in the photographs. Roofs do neither. What is left
is split into crowns by flooding down from each high point. Writes crowns.npz and buildings.npy.
"""

import glob
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage as ndi
from skimage.segmentation import watershed

DATA, WORK = Path(sys.argv[1]), Path(sys.argv[2])
TILES = Path(__file__).resolve().parents[2] / "public/data/tiles/16"
WEST, NORTH, W, H = -2899.2, -2226.4, 5799, 4453
# Lowest height, highest height, and how far apart two treetops of that height stand.
APART = ((2, 5, 1.5), (5, 9, 2.5), (9, 14, 3.2), (14, 20, 4.0), (20, 90, 4.6))


def blur(a, sigma):
    return cv2.GaussianBlur(a, (0, 0), sigma)


def photo(year):
    a = cv2.imread(str(DATA / f"ortho_{year}.png"))
    return cv2.copyMakeBorder(a, 0, H - a.shape[0], 0, W - a.shape[1], cv2.BORDER_REPLICATE).astype(np.float32)


def greenness(a):
    b, g, r = a[..., 0], a[..., 1], a[..., 2]
    return blur((2 * g - r - b) / np.maximum(r + g + b, 30), 1.2)


def outlines():
    mask = np.zeros((H, W), np.uint8)
    rings = [d["p"] for d in json.load(open(DATA / "overture-buildings.json"))]
    for tile in glob.glob(str(TILES / "*/*.json")):
        rings += [row[6 if isinstance(row[3], str) else 3 :] for row in json.load(open(tile)).get("building", [])]
    for ring in rings:
        p = np.array(ring, float).reshape(-1, 2) - [WEST, NORTH]
        cv2.fillPoly(mask, [np.round(p * 8).astype(np.int32)], 1, shift=3)
    return mask


above = np.load(WORK / "above.npy")
hits = np.load(WORK / "hits.npy").astype(np.float32)
split = np.load(WORK / "split.npy").astype(np.float32)
new, old = photo(2021), photo(2018)
building = outlines()
np.save(WORK / "buildings.npy", building)

leafy = blur(split, 1.0) / np.maximum(blur(hits, 1.0), 0.01) * 1.6 + np.maximum(greenness(new), greenness(old)) * 3.0
tree = (above > 2.0) & (((building == 0) & (leafy > 0.42)) | ((building > 0) & (leafy > 0.95) & (above > 5)))
tree = cv2.morphologyEx(tree.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
patch, _ = ndi.label(tree)
tree &= np.bincount(patch.ravel())[patch] >= 5

canopy = cv2.medianBlur(np.where(tree > 0, above, 0).astype(np.float32), 3)
smooth = np.where(canopy > 9, blur(canopy, 1.9), blur(canopy, 1.1))
peak = np.zeros((H, W), bool)
for low, high, r in APART:
    q = int(np.ceil(r))
    y, x = np.mgrid[-q : q + 1, -q : q + 1]
    disc = (x * x + y * y <= r * r).astype(np.uint8)
    peak |= (smooth >= cv2.dilate(smooth, disc) - 1e-4) & (smooth >= low) & (smooth < high) & (tree > 0)
seeds, n = ndi.label(peak)
crown = watershed(-smooth, seeds, mask=(tree > 0) & (canopy > 1.5))

ids = np.arange(1, n + 1)
area = np.bincount(crown.ravel(), minlength=n + 1).astype(np.float32)[1:]
middle = np.array(ndi.center_of_mass(np.maximum(smooth, 0.01), crown, ids))
summit = np.array(ndi.center_of_mass(peak, seeds, ids))
trunk = middle * 0.6 + summit * 0.4
np.savez(
    WORK / "crowns.npz",
    x=trunk[:, 1] + WEST + 0.5,
    z=trunk[:, 0] + NORTH + 0.5,
    h=ndi.maximum(canopy, crown, ids),
    r=np.sqrt(area / np.pi),
    mean=ndi.mean(canopy, crown, ids),
    colour=np.stack([ndi.mean(new[..., c], crown, ids) for c in (2, 1, 0)], 1),
)
print(n, "crowns over", f"{tree.mean():.0%} of the map")
