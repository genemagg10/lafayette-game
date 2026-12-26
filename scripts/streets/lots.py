"""Puts lamps in the parking lots of public/data/posts.json: x, z, heading in degrees, and 3 for one head or 4 for two.

    pip install numpy opencv-python-headless
    python3 scripts/streets/lots.py            # safe to run again

Neither the open map nor the scan has them. These stand where such lamps usually do, at the heads of the rows of
stalls, about 25 metres apart and away from the street lamps.
"""

import gzip
import json
import math
import re
import struct
import sys
from pathlib import Path

import numpy as np

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import NORTH, PUBLIC, TILE, WEST, indoors, off_street, trees  # noqa: E402

APART = 25
STALLS = 6  # fewer than this is somebody's driveway


def rows():
    """Every row of stalls: its first line from the curb, the way into the lot, the step to the next line, and which are there."""
    for file in sorted((PUBLIC / "assets/streets").glob("*_*.lft")):
        i, j = map(int, re.findall(r"\d+", file.stem))
        raw = gzip.decompress(file.read_bytes())
        n, rims, faces, loops = struct.unpack_from("<HHIH", raw, 4)
        for x, z, dx, dz, sx, sz, lines in json.loads(raw[16 + loops * 2 + n * 7 + rims + faces * 6 :])["stalls"]:
            yield np.array([WEST + i * TILE + x / 100, NORTH + j * TILE + z / 100]), np.array([dx, dz]) / math.hypot(dx, dz), np.array([sx, sz]) / 1000, lines


def main():
    file = PUBLIC / "data/posts.json"
    held = json.loads(file.read_text())
    lamps = [row for row in held["lamps"] if row[3] < 3]
    x, z, tall, _, _ = trees()
    trunks = np.stack([x, z], 1)[tall > 3]
    out = []
    for first, way, step, lines in sorted(rows(), key=lambda row: -len(row[3])):
        if len(lines) < STALLS:
            continue
        long = math.hypot(*step)
        # From the third line on, one for every so many.
        for k in range(2, len(lines) - 1, max(4, round(APART / long))):
            spot = first + step * k - way * 0.45
            if min(math.dist(spot, lamp[:2]) for lamp in lamps + out) < APART - 2 or np.hypot(*(trunks - spot).T).min() < 2:
                continue
            around = [spot + (a, b) for a in (-1, 0, 1) for b in (-1, 0, 1)]
            if any(indoors(*p) for p in around):
                continue
            two = off_street(*(spot - way * 4)) < 0
            out.append([round(float(spot[0]), 1), round(float(spot[1]), 1), round(math.degrees(math.atan2(way[0], -way[1]))) % 360, 4 if two else 3])
    held["lamps"] = lamps + out
    file.write_text(json.dumps(held, separators=(",", ":"), ensure_ascii=False))
    print(len(lamps), "street lamps,", len(out), "in parking lots,", sum(row[3] == 4 for row in out), "of them with two heads")


if __name__ == "__main__":
    main()
