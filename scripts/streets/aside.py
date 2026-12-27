"""Moves whatever stands in a gutter or on a curb to the ground behind it.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/aside.py           # after clear.py; safe to run again

Trees, signs, lamps, poles and hydrants were found one by one, each to about half a metre, and the edges of the
streets were laid later. So a trunk could end up with one foot in the gutter. Each steps to the nearest place where
all of it is behind the curb and out of the walls, a metre and a half away at most. On an island too narrow for that
it goes to the middle. What stands well out on the asphalt of a parking lot stays there.
"""
import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from clear import DATA, TREES, TRUNK, Way, ways  # noqa: E402
from medians import OX, OZ, SEAM, SIDE, TILES, read, rings  # noqa: E402

CURB = 0.17
"""Metres from the edge of the asphalt to the back of the curb."""
FAR = 1.5
DEEP = -0.5
"""Further out on the asphalt than this, something is meant to stand there."""
# What a post takes up around its middle.
POSTS = {"signals": 0.3, "stops": 0.2, "corners": 0.2, "lamps": 0.3, "creeks": 0.2, "lines": 0.25, "hydrants": 0.25}


class Rim:
    """The edge of all asphalt, as points a few centimetres apart that know on which side the asphalt is."""

    def __init__(self, apart=0.15):
        places, inward = [], []
        for path in sorted(TILES.glob("[0-9]*_[0-9]*.lft")):
            tile = read(path)
            corner = np.array([o + int(n) * SIDE for o, n in zip((OX, OZ), path.stem.split("_"))])
            for ring in rings(tile):
                a, seam = tile["v"][ring] + corner, tile["flags"][ring] & SEAM > 0
                d = np.roll(a, -1, 0) - a
                long = np.hypot(*d.T)
                real = (long > 1e-6) & ~(seam & np.roll(seam, -1))
                a, d, long = a[real], d[real], long[real]
                n = np.ceil(long / apart).astype(int)
                k = np.repeat(np.arange(len(n)), n)
                t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n) + 0.5) / n[k]
                places.append(a[k] + d[k] * t[:, None])
                inward.append((np.stack([-d[:, 1], d[:, 0]], 1) / long[:, None])[k])
        self.inward = np.concatenate(inward)
        self.tree = cKDTree(np.concatenate(places))

    def off(self, x, z):
        """Metres from the edge of the asphalt, less than nothing on it."""
        q = np.stack([np.ravel(x), np.ravel(z)], 1)
        far, k = self.tree.query(q)
        on = ((q - self.tree.data[k]) * self.inward[k]).sum(1) > 0
        return np.where(on, -far, far).reshape(np.shape(x))


class Mover:
    def __init__(self, rim, way):
        self.rim, self.way = rim, way
        steps = np.arange(-6, 7) * 0.25
        u, v = np.meshgrid(steps, steps)
        near = np.hypot(u, v) <= FAR
        order = np.argsort(np.hypot(u, v)[near], kind="stable")
        self.steps = np.stack([u[near], v[near]], 1)[order]

    def __call__(self, x, z, off, thick, snap=lambda u, v: (u, v), tall=True):
        """Where something `thick` metres from its middle to its side should stand instead, or nothing."""
        u, v = snap(x + self.steps[:, 0], z + self.steps[:, 1])
        there = self.rim.off(u, v)
        # As far from walls and wheels as it has to be, or at least no nearer than it is.
        walls, room = town.off_walls(u, v), self.way.room(u, v)
        ok = (walls > min(thick + 0.2, walls[0])) & (room >= min(thick, room[0])) & ~self.way.shut(u, v, tall) & ~town.indoors(u, v)
        good = np.where(ok & (there >= CURB + thick))[0]
        if len(good):
            return u[good[0]], v[good[0]]
        best = int(np.argmax(np.where(ok & (np.hypot(*self.steps.T) < 0.8), there, -np.inf)))
        return (u[best], v[best]) if there[best] > off + 0.1 else None


def move_trees(move):
    raw = bytearray(gzip.decompress(TREES.read_bytes()))
    count, cols, rows, square, step = struct.unpack("<IHHff", raw[4:20])
    at = 20 + 48 + cols * rows * 2
    each = np.frombuffer(raw, "<u2", cols * rows, 20 + 48)
    kept = np.frombuffer(bytes(raw[at:]), np.uint8).reshape(5, count).copy()
    home = np.repeat(np.arange(cols * rows), each)
    west, north = town.WEST + home % cols * square, town.NORTH + home // cols * square
    x, z = west + kept[0] * step, north + kept[1] * step
    thick = np.minimum(TRUNK[kept[4] >> 5] * kept[3] * 0.08 * 1.2, 0.8)
    off = np.where(town.off_street(x, z) < 1.6, move.rim.off(x, z), 9)
    moved = 0
    for i in np.where((thick > 0) & (off < CURB + thick - 0.05) & (off > DEEP))[0]:
        # It stays in its own square of the forest, or every tree after it would get another shape.
        snap = lambda u, v: tuple(c[i] + np.clip(np.round((p - c[i]) / step), 0, 255) * step for p, c in ((u, west), (v, north)))  # noqa: B023, E731
        spot = move(x[i], z[i], off[i], thick[i], snap)
        if spot:
            kept[0, i], kept[1, i] = round((spot[0] - west[i]) / step), round((spot[1] - north[i]) / step)
            moved += 1
    TREES.write_bytes(gzip.compress(bytes(raw[:at]) + kept.tobytes(), 9, mtime=0))
    print(moved, "trees stepped out of the gutter")


def move_posts(move):
    for name, lists in {"posts": ("signals", "stops", "corners", "lamps", "creeks"), "fixtures": ("lines", "hydrants")}.items():
        file = DATA / f"{name}.json"
        text = file.read_text()
        held = json.loads(text)
        for what in lists:
            stride = {"lines": 3, "hydrants": 2}.get(what)
            thick, moved = POSTS[what], 0
            for item in held[what] if isinstance(held[what][0], list) else [held[what]]:
                for k in range(0, len(item), stride) if stride else [0]:
                    x, z = item[k : k + 2]
                    if abs(x) > -town.WEST or abs(z) > -town.NORTH or town.off_street(x, z) > 1.6:
                        continue
                    off = float(move.rim.off(x, z))
                    if not DEEP < off < CURB + thick - 0.05:
                        continue
                    spot = move(x, z, off, thick, tall=what not in ("stops", "corners", "hydrants", "creeks"))
                    if not spot:
                        continue
                    if what == "signals":
                        # The arm still ends over the same lane.
                        turn = np.radians(item[2])
                        item[3] = round(max(3.0, item[3] - (x - spot[0]) * np.cos(turn) - (z - spot[1]) * np.sin(turn)), 1)
                    item[k], item[k + 1] = round(float(spot[0]), 1), round(float(spot[1]), 1)
                    moved += 1
            print(moved, what, "stepped out of the gutter")
        file.write_text(json.dumps(held, separators=(",", ":"), ensure_ascii=False) + "\n" * text.endswith("\n"))


def main():
    rows = json.loads((DATA / "roads.json").read_text())
    lines = [np.cumsum(np.array(row["p"], float).reshape(-1, 2), 0) / 10 for row in rows]
    move = Mover(Rim(), Way(*ways(list(zip(rows, lines)))))
    move_trees(move)
    move_posts(move)


if __name__ == "__main__":
    main()
