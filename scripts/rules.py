"""Plain rules that the whole town has to keep, whatever the surveys say. Prints every place that breaks one.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/rules.py          # after any change to streets, paint, posts, poles or trees

Every thing in the town was measured by itself, and each may be right to half a metre while two of them together make
no sense. These are the things that anybody walking down the street would notice:

    1. Nothing stands on a street or in a lane of a parking lot: no post, pole, hydrant, bench or tree.
    2. Nothing stands in a wall.
    3. The wire that holds a pole up ends in bare ground, and hangs high enough over a street.
    4. A crosswalk goes from curb to curb, or to the next crosswalk or a path.
    5. A stop line lies across its own lane and no other, on the asphalt and in front of the crosswalk.
    6. Words and arrows lie on the asphalt, clear of crosswalks, stop lines and each other.
    7. Lane lines stop at a crosswalk, and do not break off for a metre or two anywhere else.
    8. Cars stop at the stop line of a light or a stop sign, or short of the crosswalk, and every sign on a street has traffic.

It ends with an error if a rule is broken in a place that is not in `KNOWN`.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely import LineString, Polygon, STRtree
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts/streets'), str(ROOT / 'scripts')]
import town  # noqa: E402
from aside import CURB, OFF, Rim, Traffic  # noqa: E402
from clear import TRUNK  # noqa: E402
from halts import Street, lanes, way  # noqa: E402
from medians import TILES  # noqa: E402
from patch import Tile  # noqa: E402
from ramps import Ramps  # noqa: E402

DATA = ROOT / 'public/data'
KNOWN = {
    (4, 2589.3, -929.2): 'an island beside the ramp, not drawn yet',
    (4, 2299.3, 951.5): 'a sidewalk that the game still paves over',
    (4, 2554.4, 1526.3): 'a sidewalk that the game still paves over',
    (4, 2794.6, -142.2): 'the island is larger in reality',
    (4, -1524.7, -1931.0): 'a sidewalk that the game still paves over',
    (4, 597.9, -852.8): 'a median of the ramp, not drawn yet',
    (4, 601.1, -853.2): 'a median of the ramp, not drawn yet',
    (4, 1258.1, -754.9): 'a walk that the game still paves over',
    (4, 1636.0, 490.2): 'the trail goes on from here',
    (4, 2182.8, 923.4): 'the end of a drive',
    (5, 1287.6, -600.4): 'the way into a lot runs beside it',
    (5, -856.1, -83.5): 'a drive joins the road right behind it',
    (7, 757.9, -226.1): 'the walkway beside 1st Street is not drawn yet',
    (7, 77.8, 1657.1): 'the asphalt goes on beside this line',
    (8, -198.7, -308.3): 'the way out of a lot, where no traffic runs',
}
"""Places that break a rule and are left alone: the rule, x and z, and why."""
LOW = 4.5
"""Metres over a street that a wire has to leave."""
EDGE = 0.15
"""Metres that anything may be over the edge of the asphalt: no survey is better than that."""
CHINK = 2.5
"""Metres. A shorter break in a painted line is none."""
SOLID = 0, 1, 2, 10
"""The styles of the lines that have no gaps of their own."""
FLAT = 0.64
"""The cosine between a lane and a stop line from which on the lane does not cross it but runs along it."""


class Town:
    """All that the rules look at."""

    def __init__(self):
        self.rim = Rim(0.1)
        roads, self.bars, self.lines, self.marks, self.walks, self.trails = [], [], [], [], [], []
        for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
            tile = Tile(path)
            if tile.rings:
                roads.append(tile.road())
            paint = tile.t['paint']
            for row in paint['lines']:
                line = LineString(np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + tile.org)
                (self.bars if row[0] & 15 == 5 else self.lines).append((row[0] & 15, line))
            for row in paint.get('crossings', []):
                q = np.cumsum(np.reshape(row[2:], (-1, 2)), 0) / 100 + tile.org
                self.walks.append((row[0] & 15, q[:len(q) // 2], q[len(q) // 2:]))
            for row in paint.get('trails', []):
                self.trails.append(LineString(np.cumsum(np.reshape(row[2:], (-1, 2)), 0) / 100 + tile.org))
            for code, x, z, heading, wide, long in paint['marks']:
                t = np.radians(heading)
                way, side = np.array([np.sin(t), -np.cos(t)]) * long / 200, np.array([np.cos(t), np.sin(t)]) * wide / 200
                at = np.array([x, z]) / 100 + tile.org
                self.marks.append((code & 31, Polygon([at + way + side, at + way - side, at - way - side, at - way + side])))
        self.roads, self.tree = roads, STRtree(roads)
        self.shapes = [Polygon(np.vstack([a, b[::-1]])).buffer(0) for _, a, b in self.walks]
        self.across = STRtree(self.shapes)
        self.paths = STRtree(self.trails)
        at, self.goes = (np.vstack(v) for v in zip(*lanes()))
        self.drives = cKDTree(at)
        self.traffic, self.ramps = Traffic(), Ramps()

    def out(self, x, z):
        """How far a place lies out on the asphalt of a street or lot, less than nothing beside it."""
        on = np.zeros(len(x), bool)
        on[self.tree.query(shapely.points(x, z), 'within')[0]] = True
        far = np.abs(self.rim.off(x, z))
        return np.where(on, far, -far)

    def beside(self, shape):
        """What of a shape lies on no asphalt."""
        near = [self.roads[k] for k in self.tree.query(shape.buffer(0.5))]
        return shape.difference(unary_union(near)) if near else shape


def standing(all_):
    """Rules 1 and 2."""
    posts, fixtures = (json.loads((DATA / f'{name}.json').read_text()) for name in ('posts', 'fixtures'))
    things = {name: np.array([row[:2] for row in posts[name]]) for name in ('signals', 'stops', 'corners', 'lamps', 'seats', 'pots', 'creeks')}
    things['poles'] = np.vstack([np.reshape(line, (-1, 3))[:, :2] for line in fixtures['lines']])
    things['hydrants'] = np.reshape(fixtures['hydrants'], (-1, 2))
    for name, at in things.items():
        at = at[(np.abs(at[:, 0]) < -town.WEST) & (np.abs(at[:, 1]) < -town.NORTH)]
        for p, out, w in zip(at, all_.out(*at.T), town.off_walls(*at.T)):
            # A lamp in the middle of a parking lot has a foot of its own, if nobody drives there.
            if out > EDGE and (out < 0.5 or name in OFF or all_.traffic.takes(*p)):
                yield 1, p, f'{name} {out:.1f} m out on the asphalt'
            if w < 0.05:
                yield 2, p, f'{name} in a wall'
    x, z, _, wide, kind = town.trees()
    trunk = np.minimum(TRUNK[kind >> 1] * wide, 0.7)
    some = trunk > 0
    x, z, trunk = x[some], z[some], trunk[some]
    near = town.off_street(x, z) < 1.5
    x, z, trunk = x[near], z[near], trunk[near]
    for u, v, out, t in zip(x, z, all_.out(x, z), trunk):
        if out > EDGE - min(t, 0.4) and all_.traffic.takes(u, v):
            yield 1, (u, v), f'a tree {out:.1f} m out on a street'


def held(all_):
    """Rule 3."""
    file = json.loads((DATA / 'fixtures.json').read_text())
    for line, end, x, z in file['stays']:
        px, pz, tall = np.reshape(file['lines'][line], (-1, 3))[-end]
        if all_.rim.off(x, z) < CURB:
            yield 3, (x, z), 'a stay ends on the asphalt'
        s = np.linspace(0, 1, 30)
        over = all_.rim.off(px + (x - px) * s, pz + (z - pz) * s) < 0
        if (over & ((tall - 0.7) * (1 - s) < LOW)).any():
            yield 3, (x, z), 'a stay hangs low over the asphalt'


def tips(line):
    """Both ends of a line, and the way it would go on from there."""
    for s, back in ((0, min(3, line.length)), (line.length, max(line.length - 3, 0))):
        a, b = (np.array(line.interpolate(v).coords[0]) for v in (s, back))
        yield a, (a - b) / np.hypot(*(a - b))


def painted(all_):
    """Rules 4 to 7."""
    for k, (_, a, b) in enumerate(all_.walks):
        for end in (0, -1):
            p = (a[end] + b[end]) / 2
            way = p - (a[-1 - end if end else -1] + b[-1 - end if end else -1]) / 2
            q = np.array([a[end], p, b[end]]) + way / np.hypot(*way) * 1.4
            on = (all_.rim.off(*q.T) < 0) | ~np.isnan(all_.ramps.at(q))
            meets = [j for j in all_.across.query(shapely.Point(p).buffer(2), 'intersects') if j != k]
            meets.extend(all_.paths.query(shapely.Point(p), 'dwithin', distance=2.5))
            if on.all() and not meets and (np.abs(p) + 3 < (-town.WEST, -town.NORTH)).all():
                yield 4, p, 'a crosswalk ends in the street'
    yellow = [line for kind, line in all_.lines if kind in (0, 10)]
    middle = STRtree(yellow)
    for _, bar in all_.bars:
        at = bar.centroid.coords[0]
        inside = sum(bar.intersection(all_.shapes[k].buffer(-0.1)).length for k in all_.across.query(bar))
        if inside > 0.3:
            yield 5, at, f'{inside:.1f} m of a stop line in a crosswalk'
        off = [p for g in shapely.get_parts(all_.beside(bar)) for p in [g] if g.length > 0.4 and np.isnan(all_.ramps.at(np.array(g.centroid.coords))).any()]
        if off:
            yield 5, at, f'{sum(g.length for g in off):.1f} m of a stop line beside the asphalt'
        for k in middle.query(bar, 'crosses'):
            s = bar.project(bar.intersection(yellow[k]).centroid)
            if min(s, bar.length - s) > 0.8:
                yield 5, at, 'a stop line across the oncoming lane'
        a, b = np.array(bar.coords)[[0, -1]]
        long = np.hypot(*(b - a))
        for k in all_.drives.query_ball_point(at, long / 2):
            v = all_.drives.data[k] - a
            t, s = v @ (b - a) / long, abs(v[0] * (b - a)[1] - v[1] * (b - a)[0]) / long
            if 0.3 < t < long - 0.3 and s < 0.55 and abs(all_.goes[k] @ (b - a)) > FLAT * long:
                yield 5, at, 'a stop line along a lane'
                break
    words = STRtree([shape for _, shape in all_.marks])
    bars = STRtree([bar for _, bar in all_.bars])
    for n, (code, shape) in enumerate(all_.marks):
        at = shape.centroid.coords[0]
        inner = shape.buffer(-0.15)
        if any(all_.shapes[k].intersection(inner).area > 0.1 for k in all_.across.query(inner)):
            yield 6, at, f'word {code} in a crosswalk'
        if len(bars.query(inner, 'intersects')):
            yield 6, at, f'word {code} under a stop line'
        if all_.beside(inner).area > 0.05 and np.isnan(all_.ramps.at(np.array([at]))).any():
            yield 6, at, f'word {code} beside the asphalt'
        if any(m > n and all_.marks[m][1].intersection(inner).area > 0.2 for m in words.query(inner)):
            yield 6, at, f'word {code} on another one'
    for kind, line in all_.lines:
        inside = sum(line.intersection(all_.shapes[k].buffer(-0.1)).length for k in all_.across.query(line))
        if inside > 0.4:
            yield 7, line.interpolate(0.5, normalized=True).coords[0], f'{inside:.1f} m of a line in a crosswalk'
    ends = [(kind in (0, 10), *end) for kind, line in all_.lines if kind in SOLID and line.length > 3 for end in tips(line)]
    at, goes = (np.array([end[k] for end in ends]) for k in (1, 2))
    every = STRtree([line for _, line in all_.lines])
    for i, j in cKDTree(at).query_pairs(CHINK):
        way = at[j] - at[i]
        far = np.hypot(*way)
        if far > 0.3 and ends[i][0] == ends[j][0] and goes[i] @ way > 0.96 * far and goes[j] @ way < -0.96 * far:
            gap = LineString([at[i], at[j]])
            closed = len(every.query(gap.centroid, 'dwithin', distance=0.25))
            if not closed and not any(len(tree.query(gap, 'dwithin', distance=0.3)) for tree in (all_.across, bars)):
                yield 7, gap.centroid.coords[0], f'{far:.1f} m missing in a line'


def halting(_):
    """Rule 8."""
    street, posts = Street(), json.loads((DATA / 'posts.json').read_text())
    lanes = {'signals': (-2, -1, 0, 1, 2), 'stops': (-1.5, -2.5, -3.5, -4.5, -5.5)}
    for name, across in lanes.items():
        for row in posts[name]:
            d = way(row[2])
            at = np.array(row[5:7] if name == 'signals' else row[:2], float) + (d * row[5] if name == 'stops' else 0)
            far = street.ahead(at, d, across)
            if far is not None and abs(far) > 0.5:
                yield 8, at, f'traffic stops {abs(far):.1f} m ' + ('past' if far < 0 else 'short of') + ' its line'
            if name == 'stops' and len(row) < 7 and row[3] >= 0:
                yield 8, at, 'a stop sign that nobody drives up to'


def main():
    all_, broken = Town(), 0
    for rule in (standing, held, painted, halting):
        for number, (x, z), what in rule(all_):
            why = next((w for (n, u, v), w in KNOWN.items() if n == number and np.hypot(x - u, z - v) < 1), None)
            broken += why is None
            print(f'  rule {number} at {x:.1f}, {z:.1f}: {what}' + (f' (known: {why})' if why else ''))
    print(len(all_.walks), 'crosswalks,', len(all_.bars), 'stop lines,', len(all_.marks), 'words and arrows looked at;', broken, 'places break a rule')
    sys.exit(broken > 0)


if __name__ == '__main__':
    main()
