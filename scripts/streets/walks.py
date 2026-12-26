"""Sidewalks only as wide as what lies beside the street allows.

    pip install numpy opencv-python-headless pillow scipy shapely triangle
    python3 scripts/streets/walks.py ortho_2018.png ortho_2021.png above16.png

Dry ground reflects the laser about as well as concrete does, so the first survey gave some streets walks of
3 to 5 m where there is a planted strip, and laid concrete over the beds of parking lots. This asks two aerial
photographs, a pixel a metre from the map's north-west corner: plants and soil have a color, concrete and
asphalt have next to none. `above16.png` is how high things stood above the ground in the 2018 scan, in
centimetres, on the same grid: trees and bushes mark a bed too narrow for its color to show. Outside downtown a
walk is only wide in front of a shop, a school or an office. It never makes one wider, and can be run again.
"""
import sys
from collections import Counter
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import median_filter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import OX, OZ, SEAM, SIDE, TILES, read, rings, write  # noqa: E402

BACK = np.array([0, 1, 1.5, 2, 2.75, 0, 0, 0])
WIDE = np.array([0, 1.25, 1.5, 1.75, 2.25, 3, 4, 5])
# As colorful as this is not concrete. Half of all lawns, beds and hillsides here have more than 0.2.
COLOR = 0.16
# A bed has bare patches and curbs in it.
BED = 0.11
# Or it is a little colorful, and something this many centimetres high grows on much of it.
TINGE, BUSH = 0.08, 25
LARGEST_BED = 1500
# An island smaller than this is all bed or all concrete.
ISLAND = 400
LEAST, USUAL = 2, 3
STEP = 0.6


def color(path):
    """How far each pixel is from gray, with single odd ones evened out."""
    im = np.asarray(Image.open(path).convert('RGB'))
    im = np.stack([median_filter(im[..., k], 3) for k in range(3)], -1).astype(np.float32)
    return (im.max(-1) - im.min(-1)) / np.maximum(im.max(-1), 1)


def outward(c):
    e = np.roll(c, -1, 0) - np.roll(c, 1, 0)
    return np.column_stack([e[:, 1], -e[:, 0]]) / np.maximum(np.hypot(*e.T), 1e-6)[:, None]


def look(photo, x, z):
    return photo[np.clip((z - OZ).astype(int), 0, photo.shape[0] - 1), np.clip((x - OX).astype(int), 0, photo.shape[1] - 1)]


def downtown(x, z):
    return (x > -150) & (x < 1150) & (np.abs(z + 440 + (x - 500) * 0.05) < 150)


def planted(c, size, photos, above):
    """Whether an island is a bed: small, with nothing built on it, and green or brown."""
    x0, z0 = c.min(0)
    wide, deep = np.ceil((c.max(0) - [x0, z0]) * 2).astype(int) + 1
    mask = np.zeros((deep, wide), np.uint8)
    cv2.fillPoly(mask, [np.round((c - [x0, z0]) * 2).astype(np.int32)], 255)
    core = cv2.erode(mask, np.ones((3, 3), np.uint8))
    j, i = np.nonzero(core if core.any() else mask)
    x, z = x0 + i / 2, z0 + j / 2
    if town.indoors(x, z).any():
        return False
    colors = np.array([look(p, x, z) for p in photos])
    if np.median(colors.min(0)) > BED:
        return True
    # On the smallest ones it may be a parked car that stands up.
    tall = look(above, x, z)
    return np.median(colors, 1).max() > TINGE and (tall > BUSH).mean() > 0.4 and (size > 12 or (tall > 400).mean() > 0.3)


def main(paths, heights):
    photos = [color(p) for p in paths]
    above = cv2.imread(heights, cv2.IMREAD_UNCHANGED)
    # Metres from each half metre of the map to the nearest building that is not a house.
    shop = cv2.distanceTransform(255 - town.walls(houses=False), cv2.DIST_L2, 5) * town.CELL
    was, now, beds = Counter(), Counter(), 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        i, j = map(int, path.stem.split('_'))
        t = read(path)
        v = t['v'] + [OX + i * SIDE, OZ + j * SIDE]
        flags = t['flags'].copy()
        for r in rings(t):
            c, f = v[r], flags[r]
            kind = f >> 5
            if not kind.any():
                continue
            was.update(kind[kind > 0].tolist())
            x, z = c.T
            size = (np.roll(x, 1) * z - x * np.roll(z, 1)).sum() / 2
            if -LARGEST_BED < size < 0 and not (f & SEAM).any() and planted(c, -size, photos, above):
                flags[r] = f & 31
                beds += 1
                continue
            if -ISLAND < size < 0:
                continue
            back, n = BACK[(f >> 2) & 7], outward(c)
            reach = back + WIDE[kind]
            paved = np.zeros(len(r))
            clear = np.ones(len(r), bool)
            for d in np.arange(STEP, reach.max() + 0.01, STEP):
                # A shadow or a parked car spoils one picture, so either will do.
                clear &= np.min([look(p, *(c + n * d).T) for p in photos], 0) < COLOR
                paved[clear] = d
            fits = np.clip(np.searchsorted(WIDE, paved - back + 0.3, side='right') - 1, LEAST, 7)
            far = shop[np.clip(((z - OZ) * 2).astype(int), 0, shop.shape[0] - 1), np.clip(((x - OX) * 2).astype(int), 0, shop.shape[1] - 1)]
            fits = np.where(downtown(x, z) | (far < reach + 2), fits, np.minimum(fits, USUAL))
            fits = np.where(kind > USUAL, np.minimum(fits, kind), kind)
            # Even along the street: each point goes with the middle one of its neighbors.
            k = np.arange(len(r))
            near = np.sort(np.stack([fits[(k + s) % len(r)] for s in range(-3, 4)]), 0)[3]
            new = np.where(kind > USUAL, np.clip(near, LEAST, kind), kind)
            now.update(new[kind > 0].tolist())
            flags[r] = (f & 31) | (new << 5)
        if (flags != t['flags']).any():
            t['flags'] = flags
            write(path, t)
    print(beds, 'islands are beds')
    print('width    points before, after')
    for k in range(1, 8):
        print(f'{WIDE[k]:5}  {was[k]:7} {now[k]:7}')


main(sys.argv[1:-1], sys.argv[-1])
