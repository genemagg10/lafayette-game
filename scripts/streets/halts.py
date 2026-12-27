"""Where traffic stops for a light or a stop sign: at the stop line, or short of the crosswalk where there is none.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/halts.py        # after everything that moves paint, a post or a sign

A post says that a car has to stop, the paint in front of it says where. The post was measured by itself and stands
where there was room for it, which may be beside the middle of the crosswalk, so cars that stopped level with it
stopped on the feet of whoever crosses. This looks along the lanes beside every post for the stop line, then for a
crosswalk, and writes the place into posts.json: a light has the middle of its line, a sign how many metres farther
on the line is. With neither painted a car stops beside the sign, as people do.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import LineString, Point, Polygon, STRtree

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[1])]
from medians import OX, OZ, SIDE, TILES, read  # noqa: E402

POSTS = Path(__file__).resolve().parents[2] / "public/data/posts.json"
BAR = 5
SHORT = 1.2
"""How far in front of a crosswalk a car stops that has no line to stop at."""
BACK, ON = 8, 9
"""How far behind and past the post its line may lie."""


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


class Street:
    """The paint, to be asked where a car has to stop."""

    def __init__(self):
        self.bars, walks = paint()
        self.shapes, self.ways = [w[0] for w in walks], [w[1] for w in walks]
        self.lines, self.across = STRtree(self.bars), STRtree(self.shapes)

    def ahead(self, at, way, lanes):
        """How far past `at` a car stops that drives `way` in one of the lanes, so many metres to the right, or None."""
        side = np.array([-way[1], way[0]])
        found, near = [], []
        for off in lanes:
            p = at + side * off
            line = LineString([p - way * BACK, p + way * ON])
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
        near = [s for s in near if 1 - BACK < s < ON - 3]
        return min(near) - SHORT if near else None


def way(heading):
    t = np.radians(heading)
    return np.array([np.sin(t), -np.cos(t)])


def main():
    street, posts = Street(), json.loads(POSTS.read_text())
    moved, signs = 0, 0
    for row in posts["signals"]:
        at, d = np.array(row[5:7], float), way(row[2])
        far = street.ahead(at, d, (-2, -1, 0, 1, 2))
        if far is not None and abs(far) > 0.3:
            moved += 1
            row[5:7] = [round(float(v), 1) for v in at + d * far]
    for row in posts["stops"]:
        far = street.ahead(np.array(row[:2], float), way(row[2]), (-1.5, -2.5, -3.5, -4.5, -5.5))
        row[5:] = [round(far, 1) if far is not None else 0]
        signs += far is not None
    POSTS.write_text(json.dumps(posts, separators=(",", ":"), ensure_ascii=False))
    print(f"{moved} of {len(posts['signals'])} lights stop their traffic elsewhere, {signs} of {len(posts['stops'])} signs have a line or a crosswalk")


if __name__ == "__main__":
    main()
