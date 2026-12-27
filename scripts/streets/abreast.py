"""Puts the traffic side by side where a street is painted with two lanes one way.

    pip install numpy scipy shapely
    python3 scripts/streets/abreast.py        # after marks.py, before clear.py

The lanes in `roads.json` were first measured from the asphalt. On most of Pleasant Hill Road and on parts of
Mt. Diablo Boulevard that gave one file of cars in the middle, right on the dashes between the two lanes. Every
ten metres this looks across the street for the paint on either side: where dashes part two lanes of an ordinary
width, the left and the right file each go to the middle of theirs. Between such places the files keep their
distance over a junction, and further off they come back to where they were. Ramps and slip roads of one lane stay as
they are. Only `l` changes, so the list of walked streets stays good. Run again, it changes next to nothing.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import STRtree
from shapely.geometry import LineString

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import OX, OZ, SIDE, TILES, read  # noqa: E402

FILE = Path(__file__).resolve().parents[2] / 'public/data/roads.json'
DASHES, YELLOW, CURB = 3, (0, 4, 10), -1
LANE = (2.55, 4.9)
"""As wide as a lane is. With parked cars along the curb it looks wider."""
REACH = 15
ASIDE = 6
"""The two files together move no further than this."""
JUNCTION = 4
"""In tens of metres: over a gap in the paint of up to this length the files stay side by side."""
TURN = 1.3
"""The most a file moves aside in ten metres."""


def paint():
    """The lines along the streets, on the map: their styles and their pieces."""
    kinds, ways = [], []
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        i, j = map(int, path.stem.split('_'))
        for row in read(path)['paint']['lines']:
            if row[0] & 15 in (0, 1, 2, 3, 4, 10):
                kinds.append(row[0] & 15)
                ways.append(LineString(np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + [OX + i * SIDE, OZ + j * SIDE]))
    return kinds, ways


class Across:
    """What lies across a street at one place."""

    def __init__(self):
        self.kinds, self.ways = paint()
        self.tree, self.asphalt = STRtree(self.ways), town.asphalt()

    def paved(self, p):
        j, i = int((p[1] - town.NORTH) / town.CELL), int((p[0] - town.WEST) / town.CELL)
        return 0 <= j < self.asphalt.shape[0] and 0 <= i < self.asphalt.shape[1] and self.asphalt[j, i] > 0

    def edge(self, p, way, far):
        """How far the asphalt goes on from here."""
        for d in np.arange(0, far, 0.25):
            if not self.paved(p + way * d):
                return d
        return far

    def lines(self, p, right, near, far):
        """Lines and curbs from `near` to `far` right of a point, from left to right."""
        ray, found = LineString([p + right * near, p + right * far]), []
        for k in self.tree.query(ray, predicate='intersects'):
            at = ray.intersection(self.ways[k])
            found += [(float((np.array([g.x, g.y]) - p) @ right), self.kinds[k]) for g in getattr(at, 'geoms', [at]) if g.geom_type == 'Point']
        found = sorted(found)
        return [f for n, f in enumerate(found) if not n or f[0] - found[n - 1][0] > 0.3]


def pair(across, p, right, own, near, far):
    """The middle of the left and of the right lane, metres right of `p`, or nothing. `own` is where the traffic is now."""
    if not across.paved(p + right * own):
        return None
    lo, hi = own - across.edge(p + right * own, -right, own - near), own + across.edge(p + right * own, right, far - own)
    found = [(lo, CURB)] + [f for f in across.lines(p, right, near, far) if lo + 0.3 < f[0] < hi - 0.3] + [(hi, CURB)]
    best = None
    for n in range(1, len(found) - 1):
        (a, _), (d, kind), (b, last) = found[n - 1], found[n], found[n + 1]
        # With a yellow line on their right those lanes belong to the traffic that comes the other way.
        if kind != DASHES or any(k in YELLOW for _, k in found[n + 1:]):
            continue
        # A lane beside parked cars is as wide as the one next to it.
        b = min(b, d + max(3.4, d - a)) if last == CURB and b - d > 4.2 else b
        if LANE[0] < d - a < LANE[1] and LANE[0] < b - d < LANE[1]:
            lanes = ((a + d) / 2, (d + b) / 2)
            off = abs(sum(lanes) / 2 - own)
            if off < ASIDE and (best is None or off < best[0]):
                best = (off, lanes)
    return best and best[1]


def file(old, new, known):
    """One file of cars along a street: in its lane where that is known and over short gaps, from there back to its old line."""
    out, held, at = np.where(known, new, old), known.copy(), np.nonzero(known)[0]
    for a, b in zip(at, at[1:]):
        if b - a <= JUNCTION:
            out[a:b + 1] = np.linspace(out[a], out[b], b - a + 1)
            held[a:b + 1] = True
    at = np.nonzero(held)[0]
    for i in np.nonzero(~held)[0]:
        k = at[np.argmin(np.abs(at - i))]
        move = out[k] - old[k]
        out[i] = old[i] + np.sign(move) * max(0, abs(move) - TURN * (abs(int(k) - i) - 1))
    return out


def settle(roads, across):
    """Moves the files of every street once, and tells which streets that changed."""
    changed = {}
    for number, road in enumerate(roads):
        if 'l' not in road:
            continue
        p = np.cumsum(np.array(road['p'], float).reshape(-1, 2), 0) / 10
        run = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        kinds = 2 if road.get('o') else 4
        lanes = np.array(road['l'], float).reshape(kinds, -1) / 10
        if not road['n'] and kinds == 2 and (lanes[0] == lanes[1]).all():
            continue  # A ramp or a slip road is one lane, however many there are beside it.
        n, after = lanes.shape[1], lanes.copy()
        s = np.minimum(np.arange(n) * 10.0, run[-1])
        here, ahead, behind = (np.c_[np.interp(d, run, p[:, 0]), np.interp(d, run, p[:, 1])] for d in (s, np.minimum(s + 4, run[-1]), np.maximum(s - 4, 0)))
        way = (ahead - behind) / np.maximum(np.hypot(*(ahead - behind).T), 1e-6)[:, None]
        for q in range(0, kinds, 2):
            sign = 1 if q == 0 else -1
            new, known = np.zeros((2, n)), np.zeros(n, bool)
            for i in range(n):
                middle = (lanes[0, i] - lanes[2, i]) / 2 * sign if kinds == 4 else -REACH
                found = pair(across, here[i], np.array([-way[i, 1], way[i, 0]]) * sign, lanes[q:q + 2, i].mean(), middle, REACH)
                if found:
                    new[:, i], known[i] = found, True
            if known.sum() > 1:
                for k in (0, 1):
                    after[q + k] = file(lanes[q + k], new[k], known)
        far = np.abs(after - lanes)
        if far.max() > 0.25:
            road['l'] = [int(np.floor(v * 10 + 0.5)) for v in after.reshape(-1)]
            changed[number] = 10 * int((far.max(0) > 0.25).sum()), far.max()
    return changed


def main():
    roads, across = json.loads(FILE.read_text()), Across()
    total = {}
    # A file that moved can find another pair of lanes nearer.
    for _ in range(6):
        changed = settle(roads, across)
        if not changed:
            break
        for number, (long, far) in changed.items():
            before = total.get(number, (0, 0))
            total[number] = max(before[0], long), max(before[1], far)
    for number, (long, far) in total.items():
        print(f"{roads[number]['n'] or 'no name'}: {long} m, up to {far:.1f} m aside")
    FILE.write_text(json.dumps(roads, separators=(',', ':')))
    print(len(total), 'stretches,', sum(long for long, _ in total.values()), 'm')


if __name__ == '__main__':
    main()
