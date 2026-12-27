"""Let the creeks run downhill, in beds of their own.

    pip install numpy scipy opencv-python-headless
    python3 scripts/streets/creeks.py

The ground is known every three metres, and a creek is hardly wider. Under thick trees the laser saw no ground at
all. So the beds were filled in here and there, and the water lay under them. This lets the water of each creek only
ever fall on its way downstream, and digs the ground out below it. Streets, trails and houses keep the ground that
they stand on: under them the creek is in a pipe, and is left out. Run again, it finds hardly anything left to do.
"""
import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town

DEEP = 0.25
"""Metres from the water down to the bed."""
BANK = 0.8
"""How steeply the ground rises from the bed."""
HALF = 2.2
"""Half the width of the bed. No spot in the middle of it is farther from all places of the grid."""
MOST = 6
"""Metres of ground that are ever dug away."""
WALL, ROUND, NARROW, STEEP = (727, -357.5), 8, 1.7, 2.2
"""Behind a downtown lot the creek runs between walls: the place, the metres around it, and what goes for HALF and BANK there."""
LEAST = 8
"""Metres of open water that are worth keeping."""


def even(p, step=1.0):
    """Points along a creek, a step apart, as x, z, height and width."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))]
    t = np.linspace(0, s[-1], max(2, round(s[-1] / step) + 1))
    return np.stack([np.interp(t, s, p[:, k]) for k in range(4)], 1)


def downhill(p, ground):
    """The same with a surface that never rises. Points off the map are dropped."""
    p = p[(np.abs(p[:, 0]) < town.WIDE / 2 - 2) & (np.abs(p[:, 1]) < town.DEEP / 2 - 2)]
    if len(p) > 1:
        p[:, 2] = np.minimum.accumulate(np.minimum(p[:, 2], ground.at(p[:, 0], p[:, 1]) + 0.3))
    return p


def dig(ground, lines):
    """Lower the ground under the creeks. Gives back how many places of the grid that changed, and the most by which."""
    x = ground.west + np.arange(ground.cols) * ground.wide / (ground.cols - 1)
    z = ground.north + np.arange(ground.rows) * ground.deep / (ground.rows - 1)
    water = np.concatenate(lines)
    tree = cKDTree(water[:, :2])
    grid = np.stack(np.meshgrid(x, z), -1).reshape(-1, 2)
    far, k = tree.query(grid, distance_upper_bound=6)
    near = np.flatnonzero(np.isfinite(far))
    far, k, spot = far[near], k[near], grid[near]
    wall = np.hypot(*(spot - WALL).T) < ROUND
    bed = water[k, 2] - DEEP + np.maximum(0, far - np.where(wall, NARROW, HALF)) * np.where(wall, STEEP, BANK)
    now = ground.heights.reshape(-1)[near]
    free = (now > bed) & (now - bed < MOST)
    ring = [town.indoors(spot[:, 0] + a, spot[:, 1] + b) for a in (-2.5, 0, 2.5) for b in (-2.5, 0, 2.5)]
    free &= (town.off_street(*spot.T) > 3.2) & ~np.any(ring, 0)
    # Some driveways and all dirt trails have no asphalt.
    for row in town.roads():
        if not row["over"]:
            line = even(np.pad(row["p"], ((0, 0), (0, 2))))[:, :2]
            free &= cKDTree(line).query(spot, distance_upper_bound=row["w"] / 2 + 2.5)[0] == np.inf
    ground.heights.reshape(-1)[near[free]] = bed[free]
    return int(free.sum()), float((now - bed)[free].max(initial=0))


def pieces(p, ground):
    """The parts of a creek that lie open to the sky."""
    under = ground.at(p[:, 0], p[:, 1]) > p[:, 2] + 0.12
    cuts = np.flatnonzero(np.diff(np.r_[True, under, True].astype(int)))
    return [p[a:b] for a, b in cuts.reshape(-1, 2) if b - a >= LEAST]


def pack(ground):
    """Write the heights back into height.lft, and leave the rest of it as it is."""
    path = town.PUBLIC / "assets/land/height.lft"
    raw = bytearray(gzip.decompress(path.read_bytes()))
    low, step = struct.unpack("<2f", raw[28:36])
    a = np.round((ground.heights - low) / step).astype(np.int32)
    steps = np.diff(np.diff(a, axis=0, prepend=0), axis=1, prepend=0)
    folded = ((steps << 1) ^ (steps >> 31)).astype(np.uint32)
    count = ground.cols * ground.rows
    raw[40 : 40 + count] = (folded & 255).astype(np.uint8).tobytes()
    raw[40 + count : 40 + count * 2] = (folded >> 8).astype(np.uint8).tobytes()
    path.write_bytes(gzip.compress(bytes(raw), 9, mtime=0))


def main():
    path = town.PUBLIC / "data/water.json"
    data = json.loads(path.read_text())
    ground = town.Ground()
    rows = [(row["n"], downhill(even(np.array(row["p"]).reshape(-1, 4)), ground)) for row in data["creeks"]]
    rows = [(name, p) for name, p in rows if len(p) >= LEAST]
    before = np.concatenate([ground.at(p[:, 0], p[:, 1]) - p[:, 2] for _, p in rows])
    count, most = dig(ground, [p for _, p in rows])
    out = []
    for name, p in rows:
        for part in pieces(p, ground):
            keep = np.unique(np.r_[np.arange(0, len(part), 4), len(part) - 1])
            out.append({"n": "Reliez Creek" if name == "Relieze Creek" else name, "p": [round(float(v), d) for q in part[keep] for v, d in zip(q, (1, 1, 2, 1))]})
    print("under the ground before", f"{(before > 0.12).mean():.0%}", "of", len(before), "m; dug", count, "places, up to", round(most, 2), "m;", len(rows), "creeks ->", len(out), "pieces")
    data["creeks"] = out
    pack(ground)
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    main()
