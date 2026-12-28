"""Where traffic stops for a light or a stop sign: at the stop line, or short of the crosswalk where there is none.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/halts.py        # after everything that moves paint, a post or a sign

A post says that a car has to stop, the paint in front of it says where. The post was measured by itself and stands
where there was room for it, which may be beside the middle of the crosswalk, so cars that stopped level with it
stopped on the feet of whoever crosses. This looks along the lanes beside every post for the stop line, then for a
crosswalk, and writes the place into posts.json: a light has the middle of its line, a sign how many metres farther
on the line is, and how far to its left each lane that has to stop there. With neither painted a car stops beside the
sign, as people do.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely import LineString, Point, Polygon, STRtree

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[1])]
import town  # noqa: E402
from clear import along, guess  # noqa: E402
from medians import OX, OZ, SIDE, TILES, read  # noqa: E402

POSTS = Path(__file__).resolve().parents[2] / "public/data/posts.json"
BAR = 5
SHORT = 1.2
"""How far in front of a crosswalk a car stops that has no line to stop at."""
BACK, ON = 8, 9
"""How far behind and past the post its line may lie."""
FAR = 20
"""And how far past a light, whose place may come from a line that is gone."""
WITH = 0.75
"""The cosine between a lane and the way of a sign's traffic from which on the lane may be meant."""
REACH = 14
"""Metres to the left of a sign within which its lane is looked for."""
LANE = 4.6
"""Lanes no farther apart than this are lanes of one street."""
CLEAR = 1.8
"""Without paint a car stops where its nose stays this far from the lanes that cross its own."""


def paint():
    """Every stop line, and every crosswalk as its outline and the way people walk on it."""
    bars, walks = [], []
    for path in sorted(TILES.glob("[0-9]*_[0-9]*.lft")):
        tile = read(path)
        org = np.array([OX, OZ]) + np.array([int(v) for v in path.stem.split("_")]) * SIDE
        for row in tile["paint"]["lines"]:
            if row[0] & 15 == BAR:
                bars.append(LineString(np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + org))
        for row in tile["paint"].get("crossings", []):
            q = np.cumsum(np.reshape(row[2:], (-1, 2)), 0) / 100 + org
            a, b = q[:len(q) // 2], q[len(q) // 2:]
            walks.append((Polygon(np.vstack([a, b[::-1]])).buffer(0), (a[-1] - a[0]) / np.hypot(*(a[-1] - a[0]))))
    return bars, walks


def lanes():
    """A place every metre on each lane that the traffic drives, and the way it goes there."""
    for row in town.roads():
        if row["path"] or len(row["p"]) < 2 or along(row["p"])[0] < 12:
            continue
        length, at = along(row["p"])
        ways = 2 if row.get("o") else 4
        offs = np.array(row["l"], float).reshape(ways, -1) / 10 if "l" in row else np.repeat(np.array(guess(row), float)[:, None], 2, 1)
        d = np.append(np.arange(offs.shape[1] - 1) * 10.0, length)
        s = np.arange(0, length, 1.0)
        spot, right = at(s)
        for way_, off in enumerate(offs):
            side = 1 if way_ < 2 else -1
            yield spot + right * (np.interp(s, d, off) * side)[:, None], np.column_stack([right[:, 1], -right[:, 0]]) * side


class Lanes:
    """The lanes of the traffic, to be asked which of them a sign speaks to."""

    def __init__(self):
        at, self.goes = (np.vstack(v) for v in zip(*lanes()))
        self.tree = cKDTree(at)

    def left(self, at, way):
        """How many metres to the left of a sign the lanes of its traffic are, from the nearest on."""
        near = np.array(self.tree.query_ball_point(at, REACH), int)
        near = near[self.goes[near] @ way > WITH]
        off = self.tree.data[near] - at
        fit = (np.abs(off @ way) < 0.8) & (off @ [way[1], -way[0]] > -1)
        out, last = [], None
        for left, k in sorted(zip(off[fit] @ [way[1], -way[0]], near[fit])):
            if last is None or 1.6 < left - out[-1] < LANE and self.goes[k] @ self.goes[last] > 0.97:
                out.append(float(left))
                last = k
        return out

    def short(self, at, way):
        """How far past a sign without paint its traffic stops, short of the street ahead, and how far to the left its lanes are."""
        for back in np.arange(0, BACK, 0.5):
            left = self.left(at - way * (back + 1.5), way)
            if left:
                nose = at - way * back + np.array([way[1], -way[0]]) * left[0]
                if all(abs(self.goes[k] @ way) > 0.7 for k in self.tree.query_ball_point(nose, CLEAR)):
                    return -back, left
        return 0, []


class Street:
    """The paint, to be asked where a car has to stop."""

    def __init__(self):
        self.bars, walks = paint()
        self.shapes, self.ways = [w[0] for w in walks], [w[1] for w in walks]
        self.lines, self.across = STRtree(self.bars), STRtree(self.shapes)

    def ahead(self, at, way, lanes, on=ON):
        """How far past `at` a car stops that drives `way` in one of the lanes, so many metres to the right, or None."""
        side = np.array([-way[1], way[0]])
        found, near = [], []
        for off in lanes:
            p = at + side * off
            line = LineString([p - way * BACK, p + way * on])
            for k in self.lines.query(line, "intersects"):
                a, b = np.array(self.bars[k].coords)[[0, -1]]
                if abs((b - a) @ way) < 0.7 * np.hypot(*(b - a)):
                    found.append(line.project(line.intersection(self.bars[k]).centroid) - BACK)
            for k in self.across.query(line, "intersects"):
                if abs(self.ways[k] @ way) < 0.7:
                    inside = shapely.get_coordinates(line.intersection(self.shapes[k]))
                    near.append(min(line.project(Point(c)) for c in inside) - BACK)
        if found:
            first = min(found, key=abs)
            return float(np.mean([s for s in found if abs(s - first) < 1.5]))
        near = [s for s in near if 1 - BACK < s < on - 3]
        return min(near) - SHORT if near else None


def way(heading):
    t = np.radians(heading)
    return np.array([np.sin(t), -np.cos(t)])


def main():
    street, cars, posts = Street(), Lanes(), json.loads(POSTS.read_text())
    moved, signs, alone = 0, 0, 0
    for row in posts["signals"]:
        at, d = np.array(row[5:7], float), way(row[2])
        far = street.ahead(at, d, (-2, -1, 0, 1, 2))
        if far is None:
            far = street.ahead(at, d, (-2, -1, 0, 1, 2), FAR)
        if far is not None and abs(far) > 0.3:
            moved += 1
            row[5:7] = [round(float(v), 1) for v in at + d * far]
    for row in posts["stops"]:
        at, d = np.array(row[:2], float), way(row[2])
        far = street.ahead(at, d, (-1.5, -2.5, -3.5, -4.5, -5.5))
        signs += far is not None
        # Beside the line itself a lane may have begun to turn.
        far, left = cars.short(at, d) if far is None else (far, cars.left(at + d * (far - 1.5), d))
        row[5:] = [round(float(far), 1) + 0.0, *(round(v, 1) for v in left)]
        alone += not left
    POSTS.write_text(json.dumps(posts, separators=(",", ":"), ensure_ascii=False))
    print(f"{moved} of {len(posts['signals'])} lights stop their traffic elsewhere, {signs} of {len(posts['stops'])} signs have a line or a crosswalk, {alone} have no traffic")


if __name__ == "__main__":
    main()
