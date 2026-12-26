"""Which trees wear lights in December: `strings` in public/data/fixtures.json, x and z of each in metres.

    pip install numpy opencv-python-headless
    python3 scripts/fixtures/strings.py        # after a change to the trees or the streets

White lights hang in the trees on the islands of Mt. Diablo Boulevard, from Dolores Drive to Brown Avenue, and in the
redwood in front of Diablo Foods. README.md says who wrote that down. The plaza has a lit tree too, but not which one,
so its tallest stands in for it.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from town import CELL, NORTH, PUBLIC, WEST, asphalt, roads, trees  # noqa: E402

REDWOOD = (45.1, -319.9)
PLAZA = (585, -426)


def line(name):
    return np.vstack([np.stack([r["p"][:-1], r["p"][1:]], 1) for r in roads() if r["n"] == name])


def away(pieces, x, z):
    """Metres from each place to the nearest of some straight pieces."""
    a, d = pieces[:, 0], pieces[:, 1] - pieces[:, 0]
    q = np.stack([x, z], 1)[:, None] - a
    t = np.clip((q * d).sum(2) / np.maximum((d * d).sum(1), 1e-6), 0, 1)
    return np.hypot(*np.moveaxis(q - d * t[:, :, None], 2, 0)).min(1)


def strings():
    import cv2

    x, z, tall, _, _ = trees()
    boulevard = line("Mount Diablo Boulevard")
    # Where the two side streets come out on it.
    west, east = (min((p for p in line(n).reshape(-1, 2)), key=lambda p: away(boulevard, *p[:, None])[0])[0] for n in ("Dolores Drive", "Brown Avenue"))
    keep = (x > west - 15) & (x < east + 15) & (away(boulevard, x, z) < 8)
    # An island is a patch with asphalt all the way round.
    _, patch, stats, _ = cv2.connectedComponentsWithStats((asphalt() == 0).astype(np.uint8), connectivity=4)
    small = stats[:, cv2.CC_STAT_AREA] * CELL**2 < 1500
    j, i = ((z - NORTH) / CELL).astype(int), ((x - WEST) / CELL).astype(int)
    on = np.zeros(len(x), bool)
    for dj, di in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
        at = patch[np.clip(j + dj, 0, patch.shape[0] - 1), np.clip(i + di, 0, patch.shape[1] - 1)]
        on |= (at > 0) & small[at]
    out = [(x[k], z[k]) for k in np.where(keep & on)[0]]
    out.append(min(zip(x, z), key=lambda p: np.hypot(p[0] - REDWOOD[0], p[1] - REDWOOD[1])))
    plaza = np.where(np.hypot(x - PLAZA[0], z - PLAZA[1]) < 24)[0]
    out.append((x[plaza[tall[plaza].argmax()]], z[plaza[tall[plaza].argmax()]]))
    return [round(float(v), 1) for p in sorted(out) for v in p]


if __name__ == "__main__":
    file = PUBLIC / "data/fixtures.json"
    held = json.loads(file.read_text())
    held["strings"] = strings()
    file.write_text(json.dumps(held, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(len(held["strings"]) // 2, "trees with lights")
