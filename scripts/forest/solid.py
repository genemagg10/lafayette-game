"""Takes out the trees that never were: solar roofs, a bridge, and the signs over Highway 24.

    pip install numpy scipy laspy[lazrs] pillow
    python3 scripts/forest/solid.py <map data>     # two minutes; safe to run again

`survey.py` took whatever stands alone above the ground for a crown. But a tree lets part of each pulse
through to what is under it, and its top is rough. What is as flat as a board and lets hardly anything
through is a roof or an awning. What the scan itself files under bridges is a bridge: the freeway over
Pleasant Hill Road had fourteen trees growing up through its lanes. And whatever stands where
`src/game/guides.ts` has a sign over the lanes is that sign. `<map data>` holds `lidar/ground16.png`,
the ground at 1 m.
"""

import math
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gaps  # noqa: E402
import points  # noqa: E402

BLOCK = 1000
BRIDGE = 17
"""The scan's own class for bridge decks."""
FLAT = 0.1
"""Metres nine out of ten hits stay within of one plane."""
AIRY = 0.12
"""Share of the hits that had something else under them, or over them."""
TRIMMED = [((152.8, -656.9), (152.2, -658.8), 5), ((-1640.4, -423.2), (-1640.6, -425.2), 4), ((329.8, -610.7), (330.9, -609.1), 4.7)]
"""Two have grown over a sign for Acalanes Road and one stands on a ramp: where it is, then where it goes and how wide it is there."""


def measure(job):
    """For each tree in one block: how many hits its crown has, how airy and how flat it is, and how much of it is a bridge."""
    x0, z0, trees, ground = job
    p = points.fetch(x0 - 3, z0 - 3, x0 + BLOCK + 3, z0 + BLOCK + 3)
    row, col = (p[:, 1] - gaps.OZ).astype(int).clip(0, ground.shape[0] - 1), (p[:, 0] - gaps.OX).astype(int).clip(0, ground.shape[1] - 1)
    high = p[:, 2] - ground[row, col]
    high -= np.median(high[p[:, 3] == 2])
    up = (high > 1) & (p[:, 3] != 7) & (p[:, 3] != 18)
    p, high = p[up], high[up]
    index = cKDTree(p[:, :2])
    out = np.zeros((len(trees), 4))
    for k, (x, z, tall, wide) in enumerate(trees):
        near = np.array(index.query_ball_point((x, z), min(max(wide, 1), 2)), int)
        near = near[high[near] > max(1, 0.4 * tall)]
        if len(near) < 10:
            continue
        q, h = p[near], high[near]
        plane = np.column_stack([q[:, 0] - x, q[:, 1] - z, np.ones(len(q))])
        rest = h - plane @ np.linalg.lstsq(plane, h, rcond=None)[0]
        out[k] = len(near), (q[:, 6] > 1).mean(), np.percentile(np.abs(rest), 90), (q[:, 3] == BRIDGE).mean()
    return out


def signs(at):
    """Which trees stand where a sign hangs over the lanes."""
    text = (gaps.ROOT / 'src/game/guides.ts').read_text()
    found = np.zeros(len(at), bool)
    for row in re.findall(r'\{ x: ([-\d.]+), z: ([-\d.]+), way: ([-\d.]+), left: ([-\d.]+), right: ([-\d.]+)', text):
        x, z, way, left, right = map(float, row)
        ahead = np.array([math.sin(math.radians(way)), -math.cos(math.radians(way))])
        along, aside = (at - (x, z)) @ ahead, (at - (x, z)) @ (-ahead[1], ahead[0])
        found |= (abs(along - 0.5) < 2) & (aside > left - 0.5) & (aside < right + 0.5)
    return found


def main(data):
    trees, head = gaps.load()
    at = np.column_stack([trees['x'], trees['z']])
    tall, wide = trees['tall'] * gaps.TALL, trees['wide'] * gaps.WIDE
    ground = np.asarray(Image.open(data / 'lidar/ground16.png')).astype(np.float32) / 100
    block = np.floor((at - (gaps.OX, gaps.OZ)) / BLOCK).astype(int)
    seen = np.zeros((len(at), 4))
    with ProcessPoolExecutor(3) as pool:
        corners = np.unique(block, axis=0)
        inside = [np.where((block == corner).all(1))[0] for corner in corners]
        jobs = [(*(corner * BLOCK + (gaps.OX, gaps.OZ)), np.column_stack([at, tall, wide])[k], ground) for corner, k in zip(corners, inside)]
        for k, got in zip(inside, pool.map(measure, jobs)):
            seen[k] = got
    hits, airy, rest, bridge = seen.T
    roof = (hits > 0) & (airy <= AIRY) & (rest < FLAT) & (tall > 2.4)
    fake = {'roofs': roof, 'bridges': bridge >= 0.4, 'signs': signs(at)}
    for name, which in fake.items():
        print(name, int(which.sum()), [(round(float(x)), round(float(z))) for x, z in at[which]])
    for old, new, reach in TRIMMED:
        away = np.hypot(*(at - old).T)
        k = away.argmin()
        if away[k] < 1:
            (trees['x'][k], trees['z'][k]), trees['wide'][k] = new, round(reach / gaps.WIDE)
    keep = ~np.logical_or.reduce(list(fake.values()))
    gaps.save({key: value[keep] for key, value in trees.items()}, head)
    print('trees', len(keep), '->', int(keep.sum()))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
