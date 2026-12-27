"""Plain rules that the whole town has to keep, whatever the surveys say. Prints every place that breaks one.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/rules.py          # after any change to streets, paint, posts, poles or trees

Every thing in the town was measured by itself, and each may be right to half a metre while two of them together make
no sense. These are the things that anybody walking down the street would notice:

    1. Nothing stands on a street or in a lane of a parking lot: no post, pole, hydrant, bench or tree.
    2. Nothing stands in a wall.
    3. The wire that holds a pole up ends in bare ground, and hangs high enough over a street.
    4. A crosswalk goes from curb to curb, or to the next crosswalk.
    5. A stop line lies on one side of a street, on the asphalt and in front of the crosswalk.
    6. Words and arrows lie on the asphalt, clear of crosswalks, stop lines and each other.
    7. Lane lines stop at a crosswalk.

It ends with an error if a rule is broken in a place that is not in `KNOWN`.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import LineString, Polygon, STRtree
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts/streets'), str(ROOT / 'scripts')]
import town  # noqa: E402
from aside import CURB, OFF, POSTS, Rim, Traffic  # noqa: E402
from clear import TRUNK  # noqa: E402
from medians import TILES  # noqa: E402
from patch import Tile  # noqa: E402
from ramps import Ramps  # noqa: E402

DATA = ROOT / 'public/data'
KNOWN = {}
"""Places that look wrong by the rules and are right: the rule, x and z, and why."""
LOW = 4.5
"""Metres over a street that a wire has to leave."""


class Town:
    """All that the rules look at."""

    def __init__(self):
        self.rim = Rim(0.1)
        roads, self.bars, self.lines, self.marks, self.walks = [], [], [], [], []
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
            for code, x, z, heading, wide, long in paint['marks']:
                t = np.radians(heading)
                way, side = np.array([np.sin(t), -np.cos(t)]) * long / 200, np.array([np.cos(t), np.sin(t)]) * wide / 200
                at = np.array([x, z]) / 100 + tile.org
                self.marks.append((code & 31, Polygon([at + way + side, at + way - side, at - way - side, at - way + side])))
        self.roads, self.tree = roads, STRtree(roads)
        self.shapes = [Polygon(np.vstack([a, b[::-1]])).buffer(0) for _, a, b in self.walks]
        self.across = STRtree(self.shapes)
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
    thick = {**POSTS, 'poles': POSTS['lines']}
    for name, at in things.items():
        at = at[(np.abs(at[:, 0]) < -town.WEST) & (np.abs(at[:, 1]) < -town.NORTH)]
        for p, out, w in zip(at, all_.out(*at.T), town.off_walls(*at.T)):
            # A lamp in the middle of a parking lot has a foot of its own, if nobody drives there.
            if out > 0.1 - thick[name] and (out < 0.5 or name in OFF or all_.traffic.takes(*p)):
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
        if out > 0.15 - min(t, 0.4) and all_.traffic.takes(u, v):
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


def painted(all_):
    """Rules 4 to 7."""
    for k, (_, a, b) in enumerate(all_.walks):
        for end in (0, -1):
            p = (a[end] + b[end]) / 2
            way = p - (a[-1 - end if end else -1] + b[-1 - end if end else -1]) / 2
            q = np.array([a[end], p, b[end]]) + way / np.hypot(*way) * 1.4
            on = (all_.rim.off(*q.T) < 0) | ~np.isnan(all_.ramps.at(q))
            next_ = [j for j in all_.across.query(shapely.Point(p).buffer(0.8), 'intersects') if j != k]
            if on.all() and not next_ and (np.abs(p) + 3 < (-town.WEST, -town.NORTH)).all():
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


def main():
    all_, broken = Town(), 0
    for rule in (standing, held, painted):
        for number, (x, z), what in rule(all_):
            why = next((w for (n, u, v), w in KNOWN.items() if n == number and np.hypot(x - u, z - v) < 1), None)
            broken += why is None
            print(f'  rule {number} at {x:.1f}, {z:.1f}: {what}' + (f' (known: {why})' if why else ''))
    print(len(all_.walks), 'crosswalks,', len(all_.bars), 'stop lines,', len(all_.marks), 'words and arrows looked at;', broken, 'places break a rule')
    sys.exit(broken > 0)


if __name__ == '__main__':
    main()
