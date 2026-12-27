"""Lays every crosswalk of the town from curb to curb.

    pip install numpy scipy shapely triangle opencv-python-headless
    python3 scripts/streets/crosswalks.py     # after everything that moves a curb, before drape.py

`crosswalks.json` is the one list of them all, read off the brightness of the laser scan: the style (6 two white
lines, 7 a ladder, 8 brick; 16 more for the yellow ones by a school), half the width in centimetres, a rung every so
many decimetres, then the middle from end to end.

Plain rules bring them to where people can walk on. Each side of a crosswalk goes on to the edge of the asphalt by
itself, so it meets a round corner too, and stops at the gutter, as crews do. An island in the way divides it in two.
Where two meet at a corner, the inner lines stop at each other and the outer ones go on to the curb; a ladder or a band
of brick stops at the one it meets, and the bricks fill the corner behind them up to the curb. The curb is let down where
one lands on it: those places go into the file as well.
Lane lines stop at a crosswalk, and lines along its sides, which the first survey took for lane lines, go.
It prints every end that finds no curb, to be looked at, and can be run again. A band of brick has no white lines along
its sides, except where a number stands in place of the rungs.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import STRtree, contains_xy, get_coordinates, points
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from marks import BAR, DASHED, pieces, points_of as places_of, row_of  # noqa: E402
from medians import CURB, OX, OZ, SEAM, SIDE, TILES, read, rings, write  # noqa: E402
from patch import WIDE, area, parts  # noqa: E402
from ramps import Ramps  # noqa: E402
from scipy.spatial import cKDTree  # noqa: E402

LIST = Path(__file__).with_suffix('.json')
RAILS, LADDER, BRICK = 6, 7, 8
STEP = 0.04
BACK, FAR = 3.5, 3.0
"""How far before and beyond the end in the list an end is looked for, in metres."""
PAN = 0.46
"""The gutter along a curb, with the seam beside it. Paint stops there."""
SLIT = 0.35
"""A gap in the asphalt shorter than this is a seam, and no curb."""
LEAN = 3.2
"""One side may reach this much farther than the other."""
ISLAND, REST = 0.5, 1.2
"""An island this long in the middle of a crosswalk divides it, if there is this much of it on either side."""
PAST = 2.2
"""A crosswalk that goes on this far on both sides of an end is not met at a corner."""
FILL, LANE, LAP = 4.5, 0.9, 0.03
"""Bricks go on for at most this far behind the end of a band, in strips of this width, which overlap a little."""
OPEN = 1 / 3
"""Where the street goes on behind more than this much of an end, the bricks end there too."""
CHINK = 0.3
"""An opening between bricks narrower than twice this is closed."""
LANDING = 2.5
"""From the middle of an end to the curb that is let down for it."""
DEEP = 1.8
"""An island narrower than this has no room for a ramp on either side."""
OVER = 1.0
"""A crosswalk that goes on this far on the next tile is cut in two at the border."""
CLEAR, ALONG, OWN, STUB = 0.3, 0.6, 3, 1
"""Lines end this far before a crosswalk. One that runs this close to its side for this many metres is its own. What is left and shorter goes."""


def points_of(row):
    return np.reshape(row[3:], (-1, 2)).astype(float)


def right(d):
    return np.array([-d[1], d[0]])


class Asphalt:
    """Where the asphalt of the streets and of the freeway's ramps ends, and where there is a curb."""

    def __init__(self, apart=0.1):
        places, inward, curb, slab = [], [], [], []
        for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
            tile = read(path)
            corner = np.array([o + int(n) * SIDE for o, n in zip((OX, OZ), path.stem.split('_'))])
            for ring in rings(tile):
                a, flags = tile['v'][ring] + corner, tile['flags'][ring]
                d, both = np.roll(a, -1, 0) - a, flags & np.roll(flags, -1)
                long = np.hypot(*d.T)
                real = (long > 1e-6) & (both & SEAM == 0)
                a, d, long, both = a[real], d[real], long[real], both[real]
                n = np.ceil(long / apart).astype(int)
                k = np.repeat(np.arange(len(n)), n)
                t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n) + 0.5) / n[k]
                places.append(a[k] + d[k] * t[:, None])
                inward.append((np.stack([-d[:, 1], d[:, 0]], 1) / long[:, None])[k])
                curb.append(both[k] & CURB > 0)
                slab.append(np.full(len(k), area(tile['v'][ring]) < 0 and (flags >> 5 == len(WIDE) - 1).all()))
        self.inward, self.curb = np.concatenate(inward), np.concatenate(curb)
        self.slab = np.concatenate(slab)
        """The edges of islands that are of concrete all over. Their curb stays up all around."""
        self.tree, self.ramps = cKDTree(np.concatenate(places)), Ramps()

    def off(self, p):
        """Metres from the edge, less than nothing on the asphalt, and which place of the edge that is."""
        far, k = self.tree.query(p)
        on = ((p - self.tree.data[k]) * self.inward[k]).sum(1) > 0
        off = np.where(on, -far, far)
        near = np.flatnonzero((off > 0) & (off < 30))
        if len(near):
            # Out here it may be a ramp of the freeway, which has its own pavement.
            off[near[~np.isnan(self.ramps.at(p[near]))]] = -9
        return off, k

    def run(self, start, way, back, far):
        """How far the asphalt goes on along a line, up to the gutter if there is one, or nothing if it does not end."""
        t = np.arange(-back, far + PAN * 3, STEP)
        off, k = self.off(start + t[:, None] * way)
        on = off < 0
        if not on.any():
            return None
        n, first = round(SLIT / STEP), int(on.argmax())
        gone = ~on[first:]
        for i in np.flatnonzero(gone):
            if gone[i : i + n].all():
                edge = first + i
                if t[edge] > far:
                    return None
                room = PAN if self.curb[k[edge]] else 0.06
                inside = np.flatnonzero(off[first:edge] < -room)
                return float(t[first + inside[-1]]) if len(inside) else float(t[first])
        return None


class Crosswalk:
    def __init__(self, name, style, half, rungs, line):
        self.name, self.style, self.half, self.rungs, self.line = name, style, half, rungs, np.array(line, float)
        self.kind = style & 15
        self.ends = [self.line[0], self.line[-1]]
        ways = [self.line[0] - self.line[1], self.line[-1] - self.line[-2]]
        self.ways = [w / np.hypot(*w) for w in ways]
        self.long = LineString(self.line).length
        self.reach = np.zeros((2, 2))
        """By how much each side, left and right of the line, goes beyond each end of it."""
        self.kinds = ['free', 'free']

    def base(self, end, side):
        """Where this side is at this end of the line. Left and right are those of somebody going from the first end to the last."""
        out = right(self.ways[end]) * (1 if end else -1)
        return self.ends[end] + out * self.half * (1 if side else -1)

    def corner(self, end, side):
        return self.base(end, side) + self.ways[end] * self.reach[end, side]

    def edges(self):
        """The left and the right side from end to end, with as many points each."""
        inner = [], []
        for before, here, after in zip(self.line, self.line[1:], self.line[2:]):
            a, b = (here - before) / np.hypot(*(here - before)), (after - here) / np.hypot(*(after - here))
            n = right(a) + right(b)
            n *= 2 / (n @ n)
            for side in (0, 1):
                inner[side].append(here + n * self.half * (1 if side else -1))
        return [np.array([self.corner(0, side), *inner[side], self.corner(1, side)]) for side in (0, 1)]

    def shape(self):
        left, rig = self.edges()
        return Polygon(np.vstack([left, rig[::-1]])).buffer(0)


def divide(asphalt, walk):
    """The pieces of a crosswalk between the islands that lie across it."""
    line = LineString(walk.line)
    s = np.arange(0, line.length + STEP, STEP)
    p = np.array([line.interpolate(v).coords[0] for v in s])
    on = asphalt.off(p)[0] < 0
    edges = np.flatnonzero(np.diff(on.astype(int)))
    runs = [(a, b) for a, b in zip([0, *(edges + 1)], [*(edges + 1), len(s)]) if on[a]]
    joined = runs[:1]
    for a, b in runs[1:]:
        if (a - joined[-1][1]) * STEP < ISLAND:
            joined[-1] = joined[-1][0], b
        else:
            joined.append((a, b))
    kept = [(a, b) for a, b in joined if (b - a) * STEP > REST]
    if len(kept) < 2:
        return [walk]
    out = []
    for n, (a, b) in enumerate(kept):
        first, last = 0 if n == 0 else s[a], line.length if n == len(kept) - 1 else s[b - 1]
        inner = [q for q in walk.line[1:-1] if first < line.project(LineString([q, q + 1e-3]).centroid) < last]
        ends = [np.array(line.interpolate(v).coords[0]) for v in (first, last)]
        out.append(Crosswalk(f'{walk.name}.{n + 1}', walk.style, walk.half, walk.rungs, [ends[0], *inner, ends[1]]))
    return out


def land(asphalt, walk):
    """Brings both sides of both ends to the edge of the asphalt."""
    back = min(BACK, walk.long * 0.45)
    for end in (0, 1):
        found = [asphalt.run(walk.base(end, side), walk.ways[end], back, FAR) for side in (0, 1)]
        if found == [None, None]:
            continue
        walk.kinds[end] = 'curb'
        least = min(f for f in found if f is not None)
        # Where one side misses the corner, it stays level with where the list has it, or with the other side.
        found = [max(least, 0) if f is None else min(f, least + LEAN) for f in found]
        walk.reach[end] = found


def meet(walks):
    """Lets crosswalks stop at each other where they meet."""
    shapes = [w.shape() for w in walks]
    cuts = []
    for n, walk in enumerate(walks):
        for end in (0, 1):
            for m, other in enumerate(walks):
                if m == n or not shapes[n].intersects(shapes[m]):
                    continue
                inside = shapes[m].buffer(-0.04)
                entry = []
                for side in (0, 1):
                    t = np.arange(-min(BACK + 1.5, walk.long * 0.6), walk.reach[end, side] + STEP / 2, STEP)
                    p = walk.base(end, side) + t[:, None] * walk.ways[end]
                    hit = np.flatnonzero(contains_xy(inside, p[:, 0], p[:, 1]))
                    entry.append(float(t[hit[0]]) if len(hit) and hit[0] else None)
                if entry == [None, None]:
                    continue
                axis = LineString(other.line)
                at = axis.project(LineString([walk.ends[end], walk.ends[end] + 1e-3]).centroid)
                passed = min(at, axis.length - at) > PAST + walk.half * 0.5
                if walk.kind == RAILS == other.kind and not passed:
                    # The line on the side of the other one is the inner one.
                    body = np.array(axis.centroid.coords[0]) - walk.ends[end]
                    inner = int(body @ (right(walk.ways[end]) * (1 if end else -1)) > 0)
                    if entry[inner] is not None:
                        cuts.append((n, end, inner, entry[inner], False))
                elif passed or (walk.kind != RAILS and (other.kind == RAILS or m < n)):
                    both = [e for e in entry if e is not None]
                    for side in (0, 1):
                        cuts.append((n, end, side, entry[side] if entry[side] is not None else max(both), True))
    for n, end, side, t, whole in cuts:
        walks[n].reach[end, side] = min(walks[n].reach[end, side], t)
        if whole:
            walks[n].kinds[end] = 'joint'
    return len(cuts)


def fill(asphalt, walks):
    """The bricks between the end of a band and the curb, or the next band: strips as (crosswalk, left side, right side)."""
    bands = [walk for walk in walks if walk.kind == BRICK]
    laid, out = unary_union([walk.shape() for walk in bands]), []

    def gap(p, way):
        """How far it is from here to the curb or to the next bricks, or nothing if the street goes on."""
        long = asphalt.run(p, way, 0, FILL) if asphalt.off(p[None])[0][0] < 0 else 0
        hit = LineString([p + way * 1e-3, p + way * ((FILL if long is None else long) + 2e-3)]).intersection(laid)
        return long if hit.is_empty else hit.distance(points(p))

    # What is laid behind one band may close the gap behind another, so all of them get a second turn.
    for walk, end in [(walk, end) for _ in range(2) for walk in bands for end in (0, 1)]:
        way = walk.ways[end]
        a, b = (walk.corner(end, side) for side in ((0, 1) if end else (1, 0)))
        wide = np.hypot(*(b - a))
        across = (b - a) / wide
        # A strip ends where a corner of the other bricks lies ahead, so that no sliver is left beside it.
        s, t = np.linalg.solve(np.stack([across, way], 1), (get_coordinates(laid) - a).T)
        at = np.unique(np.round([*np.arange(0, wide, LANE), *s[(s > 0) & (s < wide) & (abs(t - FILL / 2) < FILL / 2)], wide], 2))
        strips, open_ = [], 0
        for low, high in zip(at, at[1:]):
            long = [gap(a + across * v, way) for v in (min(low + 0.02, high), max(high - 0.02, low))]
            if long == [None, None]:
                open_ += high - low
                continue
            if None in long:
                # The street goes on beside this strip: it ends level where that is only just so, or else in a point.
                side = long.index(None)
                long[side] = gap(a + across * (high - 0.2 if side else low + 0.2), way) or 0
            if max(long) > LAP:
                strips.append([a + across * v + way * np.array([[-LAP], [far + LAP]]) for v, far in zip((low - LAP / 2, high + LAP / 2), long)])
        if open_ < wide * OPEN:
            out += [(walk, *sides) for sides in strips]
            laid = unary_union([laid, *(Polygon(np.vstack([left, rig[::-1]])).buffer(0) for left, rig in strips)])
    # Chinks between the pieces.
    for chink in parts(laid.buffer(CHINK, join_style='mitre').buffer(-CHINK, join_style='mitre').difference(laid)):
        if chink.area < CHINK**2 / 20:
            continue
        walk = min(bands, key=lambda band: band.shape().distance(chink))
        frame = np.array([right(walk.ways[1]), walk.ways[1]])
        s, t = (get_coordinates(chink) @ frame.T).T
        at = np.unique(s.round(2))
        for low, high in zip(at, at[1:]):
            sides = []
            for v, out_of in ((low + 0.003, -LAP), (high - 0.003, LAP)):
                cut = LineString(np.array([[v, t.min() - 1], [v, t.max() + 1]]) @ frame).intersection(chink)
                if not cut.is_empty:
                    ends = np.sort((get_coordinates(cut) @ frame.T)[:, 1])
                    sides.append(np.array([[v + out_of, ends[0] - LAP], [v + out_of, ends[-1] + LAP]]) @ frame)
            if len(sides) == 2:
                out.append((walk, *sides))
    return out


def landings(asphalt, walks):
    """Where the curb goes down: the place on the edge and the way on to the sidewalk."""
    out = []
    for walk in walks:
        for end in (0, 1):
            if walk.kinds[end] != 'curb':
                continue
            middle = (walk.corner(end, 0) + walk.corner(end, 1)) / 2
            far, k = asphalt.tree.query(middle)
            edge, way = asphalt.tree.data[k], -asphalt.inward[k]
            if far > LANDING or not asphalt.curb[k] or asphalt.slab[k]:
                continue
            deep = asphalt.off(edge + np.outer((DEEP, DEEP * 0.6), way))[0]
            if (deep < 0.2).any() or any(np.hypot(*(edge - e)) < 1.6 for e, _, _ in out):
                continue
            out.append((edge, way, walk.name))
    return out


def split(sides):
    """The pieces of a crosswalk on the tiles where it lies. Where the border only takes off a corner, it stays whole."""
    for axis, first in enumerate((OX, OZ)):
        low, high = max(s[:, axis].min() for s in sides), min(s[:, axis].max() for s in sides)
        border = first + SIDE * np.ceil((low - first) / SIDE)
        if low + OVER < border < high - OVER and len(sides[0]) == 2:
            at = [a + (b - a) * (border - a[axis]) / (b - a)[axis] for a, b in sides]
            return [half for n in (0, 1) for half in split([np.array([s[0], c] if n == 0 else [c, s[1]]) for s, c in zip(sides, at)])]
    return [sides]


def laid(style, rungs, sides, org):
    """A crosswalk as a row of the file: style, rungs, then the left side and the right one."""
    q = np.round((np.vstack(sides) - org) * 100).astype(int)
    return [style, rungs, *q[0].tolist(), *np.diff(q, axis=0).ravel().tolist()]


def part(row, org, shapes, tree):
    """What is left of a line of a tile without its pieces in a crosswalk."""
    line, zones = LineString(places_of(row, org)), []
    for k in tree.query(line, 'dwithin', ALONG):
        shape, sides = shapes[k]
        own = any(line.intersection(side.buffer(ALONG, cap_style='flat')).length > OWN for side in sides)
        zones.append(shape.buffer(ALONG if own else CLEAR, join_style='mitre'))
    left = line.difference(unary_union(zones)) if zones else line
    if line.length - left.length < 0.01:
        return [row]
    out = []
    for piece in pieces(left):
        if piece.length > STUB:
            c = np.array(piece.coords)
            start = row[2] + round(line.project(points(c[0])) * 100) if row[0] in DASHED else row[2]
            out.append(row_of(row[0], row[1], start, c, org))
    return out


def main():
    asphalt = Asphalt()
    walks = [Crosswalk(str(n), row[0], row[1] / 100, row[2], points_of(row)) for n, row in enumerate(json.loads(LIST.read_text()))]
    walks = [piece for walk in walks for piece in divide(asphalt, walk)]
    for walk in walks:
        land(asphalt, walk)
    joints = meet(walks)
    corners = fill(asphalt, walks)
    ramps = landings(asphalt, walks)
    kinds = [k for w in walks for k in w.kinds]
    print(len(walks), 'crosswalks;', kinds.count('curb'), 'ends at a curb,', kinds.count('joint'), 'at another one,', kinds.count('free'), 'open;',
          joints, 'lines stop at another one;', len(corners), 'strips of brick behind the ends;', len(ramps), 'curbs let down')
    for walk in walks:
        for end in (0, 1):
            if walk.kinds[end] == 'free':
                print('  no curb:', walk.name, 'at', walk.ends[end].round(1).tolist())
    cut = [(walk.style, walk.rungs, sides) for walk in walks for sides in split(walk.edges())]
    cut += [(walk.style, 0, sides) for walk, *sides in corners]
    shapes = [(walk.shape(), [LineString(side) for side in walk.edges()]) for walk in walks]
    shapes += [(Polygon(np.vstack([left, rig[::-1]])).buffer(0), []) for _, left, rig in corners]
    tree = STRtree([shape for shape, _ in shapes])
    changed, lost = 0, 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        t = read(path)
        org = np.array([OX, OZ]) + np.array(list(map(int, path.stem.split('_')))) * SIDE
        mine = lambda p: (org <= p).all() and (p < org + SIDE).all()  # noqa: B023, E731
        rows = [laid(*walk, org) for walk in cut if mine(np.mean(walk[2], (0, 1)))]
        down = [[*np.round((edge - org) * 100).astype(int).tolist(), round(float(np.degrees(np.arctan2(way[0], -way[1])))) % 360]
                for edge, way, _ in ramps if mine(edge)]
        lines = [r for row in t['paint']['lines'] for r in ([row] if row[0] & 15 == BAR else part(row, org, shapes, tree))]
        if (rows, down, lines) != (t['paint'].get('crossings', []), t['paint'].get('ramps', []), t['paint']['lines']):
            lost += sum(LineString(places_of(r, org)).length for r in t['paint']['lines']) - sum(LineString(places_of(r, org)).length for r in lines)
            t['paint']['crossings'], t['paint']['ramps'], t['paint']['lines'] = rows, down, lines
            write(path, t)
            changed += 1
    print('%.0f m of other lines in them are gone, %d tiles changed' % (lost, changed))


if __name__ == '__main__':
    main()
