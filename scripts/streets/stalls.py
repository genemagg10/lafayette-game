"""Asphalt under every parking stall, and parked cars between the curbs.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/stalls.py heights.npy

A row of parked cars hides the asphalt under it, so the first survey ended many lots at the bumpers of the cars, and
250 rows of stalls lay more than a fifth on grass. The scan did see their lines, and the ground between the cars. This
follows the ground along each stall from the aisle to the first curb, or to the end of its lines, and paves that far.
A row that climbs a bank or lies on the freeway never was one, so its lines go. Then every parked car that stands over
a curb moves back between the curbs, or goes where it finds no room.

`heights.npy` is the picture of the scan's ground points that `islands.py` reads. It can be run again. Without the
heights it only moves the cars, for when the curbs have changed since.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from shapely import STRtree, contains_xy, intersection, length, linestrings, points, polygons, prepare
from shapely.geometry import Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from clear import ways  # noqa: E402
from medians import OX, OZ, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from ramps import Ramps  # noqa: E402

BIN = 0.25
"""Metres along a stall."""
SPAN = 3
"""Ground this many bins long, 0.75 m, is compared with the next."""
CURB_HIGH = 0.07
"""What rises this much more than the lot does is a curb."""
BANK = 0.55
"""Ground that climbs more than this from the aisle to the head of a stall is no stall."""
BEYOND = 4
"""How far past its lines a row looks for the asphalt of its aisle."""
CAR = np.stack(np.meshgrid(np.linspace(-0.9, 0.9, 7), np.linspace(-1.75, 1.75, 11)), -1).reshape(-1, 2)
"""Places under a car, right of its middle and behind it. Its bumpers may hang over a curb."""


class Row:
    """One row of stalls. `q` counts stalls along it, `t` is in metres from the curb to the aisle."""

    def __init__(self, tile, k):
        x, z, dx, dz, sx, sz, self.lines = tile.t['paint']['stalls'][k]
        self.tile, self.k, self.n = tile, k, len(self.lines) - 1
        self.head = np.array([x, z]) / 100 + tile.org
        self.deep = float(np.hypot(dx, dz)) / 100
        self.out = np.array([dx, dz]) / 100 / self.deep
        self.step = np.array([sx, sz]) / 1000

    def turn(self):
        """The survey took some rows for their own mirror image, with the curb at the aisle."""
        x, z, dx, dz, *_ = line = self.tile.t['paint']['stalls'][self.k]
        line[:4] = x + dx, z + dz, -dx, -dz
        self.head, self.out = self.head + self.out * self.deep, -self.out

    def at(self, q, t):
        return self.head + np.multiply.outer(q, self.step) + np.multiply.outer(t, self.out)

    def heights(self, scan):
        """The middle height of the ground for each stall and each quarter of a metre, from the head to beyond the aisle."""
        count = int((self.deep + 3) / BIN)
        seen = np.full((self.n, count), np.nan)
        corners = np.array([self.at(q, t) for q in (0, self.n) for t in (0, count * BIN)])
        i0, j0 = np.maximum(np.floor((corners.min(0) - [OX, OZ]) / BIN).astype(int) - 2, 0)
        i1, j1 = np.ceil((corners.max(0) - [OX, OZ]) / BIN).astype(int) + 2
        here = np.array(scan[j0:j1, i0:i1])
        j, i = np.nonzero(here)
        p = np.column_stack([(i + i0 + 0.5) * BIN + OX, (j + j0 + 0.5) * BIN + OZ])
        q, t = np.linalg.solve(np.column_stack([self.step, self.out]), (p - self.head).T)
        q, t = np.floor(q).astype(int), np.floor(t / BIN).astype(int)
        ok = (q >= 0) & (q < self.n) & (t >= 0) & (t < count)
        key, y = (q * count + t)[ok], here[j, i][ok]
        order = np.argsort(key, kind='stable')
        for part in np.split(order, np.nonzero(np.diff(key[order]))[0] + 1):
            if len(part):
                seen.flat[key[part[0]]] = np.median(y[part])
        return seen

    def curb(self, scan):
        """Where the curb is, how high the ground climbs from the aisle to the head, and which stalls lie on something raised."""
        seen = self.heights(scan)
        aisle = int(self.deep / BIN)
        # How much higher each piece of ground is than the one in front of it. A car's edge is only a bump.
        side = np.array([middle(seen[:, k:k + SPAN], 1, np.nan) for k in range(aisle + SPAN)]).T
        rise = side[:, :-SPAN - 1] - side[:, SPAN + 1:]
        known = (~np.isnan(rise)).sum(0) >= min(3, self.n)
        rise = np.where(known, middle(rise, 0), 0)
        slope = np.median(rise[known]) if known.any() else 0
        at = 0.0
        for k in range(len(rise) - 1, 0, -1):
            if rise[k] - max(slope, 0) > CURB_HIGH:
                near = range(max(1, k - SPAN), k + 1)
                at = (max(near, key=lambda i: rise[i]) + SPAN + 0.5) * BIN
                break
        # Each stall against the aisle in front of it, and that against the other stalls.
        above = middle(seen[:, int((at + 0.5) / BIN):aisle - 2], 1, np.nan) - middle(seen[:, aisle:], 1, np.nan)
        climb = middle(seen[:, :4], 1, np.nan) - middle(seen[:, aisle:], 1, np.nan)
        return at, float(middle(climb, 0)), above - middle(above, 0) > 0.09


def middle(a, axis, empty=0.0):
    """The median of what is known along an axis."""
    if not a.shape[axis]:
        a = np.full([1 if k == axis else n for k, n in enumerate(a.shape)], np.nan)
    known = ~np.isnan(a).all(axis)
    return np.where(known, np.nanmedian(np.where(known if axis == 0 else np.expand_dims(known, axis), a, 0), axis), empty)


def quad(row, q, t0, t1):
    return Polygon([*row.at([q, q + 1], [t0, t0]), *row.at([q + 1, q], [t1, t1])])


def wider(row, road, scan):
    """What to pave for a row, or nothing where it never was one."""
    q = np.repeat(np.arange(row.n) + 0.5, 9)
    ends = [contains_xy(road, *row.at(q, np.tile(np.linspace(*end, 9), row.n)).T).mean()
            for end in ((-1.5, 1), (row.deep - 1, row.deep + 1.5))]
    if ends[0] > ends[1] + 0.1:
        row.turn()
    at, climb, raised = row.curb(scan)
    if climb > BANK or at > row.deep - 2.4:
        return None
    q = np.arange(row.n) + 0.5
    t = np.arange(row.deep - 0.4, row.deep + BEYOND, 0.2)
    p = row.at(q, q * 0)[:, None] + row.out * t[None, :, None]
    paved = contains_xy(road, p[..., 0], p[..., 1])
    far = np.where(paved.any(1), t[paved.argmax(1)], np.nan)
    if np.isnan(far).mean() > 0.5:
        return None
    reach = max(row.deep, float(np.nanmedian(far))) + 0.4
    u, v = np.meshgrid(np.linspace(0.1, 0.9, 5), np.linspace(at + 0.2, row.deep - 0.2, 7))
    keep = []
    for k in range(row.n):
        spot = row.at(k + u.ravel(), v.ravel())
        if raised[k] or town.indoors(*spot.T).mean() > 0.4:
            continue
        keep.append(quad(row, k, at, reach).buffer(0.02, join_style='mitre'))
    return unary_union(keep)


def pave(tiles, scan):
    """Asphalt from the aisle to the curb in every row. Rows that never were any lose their lines."""
    ramps = unary_union(polygons(Ramps().corners[:, :, :2]).tolist())
    prepare(ramps)
    roads = [t.road() for t in tiles]
    frames = [t.frame for t in tiles]
    more, gone, grown = [[] for _ in tiles], 0, 0
    for tile in tiles:
        near = [r for r, f in zip(roads, frames) if f.intersects(tile.frame.buffer(12))]
        road = unary_union([r.intersection(tile.frame.buffer(12)) for r in near])
        prepare(road)
        rows = [Row(tile, k) for k in range(len(tile.t['paint']['stalls']))]
        keep = []
        for row in rows:
            middle = points(row.at(row.n / 2, row.deep / 2))
            if row.n < 1 or ramps.distance(middle) < 0.5 or (shape := wider(row, road, scan)) is None:
                old = polygons(row.at([0, row.n, row.n, 0], [0, 0, row.deep, row.deep]))
                # A row that climbs and still lies on asphalt is a steep lot, or was measured badly: it stays.
                if row.n >= 1 and old.intersection(road).area > old.area * 0.7:
                    keep.append(row.k)
                else:
                    gone += max(1, row.n)
                continue
            keep.append(row.k)
            new = shape.difference(road)
            if new.area < 0.4:
                continue
            grown += new.area
            for k, frame in enumerate(frames):
                if frame.intersects(shape):
                    more[k].append(shape)
        tile.changed |= len(keep) < len(rows)
        tile.t['paint']['stalls'] = [tile.t['paint']['stalls'][k] for k in keep]
    for tile, road, shapes in zip(tiles, roads, more):
        if not shapes:
            continue
        add = unary_union(shapes)
        # Slivers between a new edge and an old one close up.
        both = road.intersection(add.buffer(3)).union(add)
        closed = both.buffer(0.3, join_style='mitre').buffer(-0.3, join_style='mitre')
        add = unary_union([add, closed.difference(both).buffer(0.02)]).buffer(0)
        for shape in parts(add):
            tile.shape(add=shape, flag=None)
    print('%d m2 of stalls paved, %d stalls that never were are gone' % (grown, gone))


def untangle(tiles):
    """Where two rows cross, the one with more cars in it stays, and the other keeps the lines beside it."""
    cars = np.array([[*(np.array(c[:2]) / 100 + t.org), np.radians(c[2])] for t in tiles for c in t.t['paint']['cars']])

    def parked(row):
        q, t = np.linalg.solve(np.column_stack([row.step, row.out]), (cars[:, :2] - row.head).T)
        square = abs(np.cos(cars[:, 2]) * row.out[0] + np.sin(cars[:, 2]) * row.out[1]) < 0.2
        return ((q > 0) & (q < row.n) & (t > 0) & (t < row.deep) & square).sum()

    rows = [Row(tile, k) for tile in tiles for k in range(len(tile.t['paint']['stalls']))]
    rows.sort(key=lambda r: (parked(r), r.n), reverse=True)
    grounds = [polygons(r.at([0, r.n, r.n, 0], [0, 0, r.deep, r.deep])) for r in rows]
    tree = STRtree(grounds)
    lost = 0
    for k, row in enumerate(rows):
        first = [grounds[i] for i in tree.query(grounds[k], predicate='intersects') if i < k]
        if not first:
            continue
        lines = linestrings([row.at([q, q], [0, row.deep]) for q in range(row.n + 1)])
        clash = length(intersection(lines, unary_union(first).buffer(-0.2))) > 1.2
        lost += sum(c != '0' and bad for c, bad in zip(row.lines, clash))
        kept = ''.join('0' if bad else c for c, bad in zip(row.lines, clash))
        row.tile.t['paint']['stalls'][row.k][6] = kept if clash.any() else row.lines
        row.tile.changed |= bool(clash.any())
    for tile in tiles:
        tile.t['paint']['stalls'] = [s for s in tile.t['paint']['stalls'] if s[6].count('0') < len(s[6]) - 1]
    print(lost, 'lines that crossed another row are gone')


def heads(tiles):
    """The lines of each stall start at the curb."""
    moved = 0
    for tile in tiles:
        rows = []
        for row in (Row(tile, k) for k in range(len(tile.t['paint']['stalls']))):
            t = np.arange(0, row.deep, 0.1)
            p = row.at(np.arange(row.n + 1), np.zeros(row.n + 1))[:, None] + row.out * t[None, :, None]
            dry = town.off_street(p[..., 0], p[..., 1]) > 0.1
            line = tile.t['paint']['stalls'][row.k]
            if row.n < 1:
                continue
            lines = ''.join('0' if d.mean() > 0.6 else c for c, d in zip(row.lines, dry))
            there = [d for c, d in zip(lines, dry) if c != '0']
            if not there:
                continue
            start = float(np.median([t[np.nonzero(d[:25])[0][-1]] + 0.1 if d[:25].any() else 0 for d in there]))
            if 0.15 < start < 2.4:
                moved += 1
                a = (row.head + row.out * start - tile.org) * 100
                d = row.out * (row.deep - start) * 100
                line = [*np.round(a).astype(int).tolist(), *np.round(d).astype(int).tolist(), *line[4:6], lines]
            else:
                line = [*line[:6], lines]
            rows.append(line)
        if rows != tile.t['paint']['stalls']:
            tile.t['paint']['stalls'] = rows
            tile.changed = True
    print(moved, 'rows start at the curb now')


def settle(tiles):
    """Parked cars stand with their wheels on asphalt."""
    rows = [(r, np.cumsum(np.reshape(r['p'], (-1, 2)), 0) / 10) for r in json.loads((town.PUBLIC / 'data/roads.json').read_text())]
    lanes = cKDTree(ways(rows)[0])
    cars = np.array([[*(np.array(c[:2]) / 100 + t.org), np.radians(c[2])] for t in tiles for c in t.t['paint']['cars']])
    near = cKDTree(cars[:, :2])
    u, v = np.meshgrid(np.arange(-1.25, 1.3, 0.25), np.arange(-2.5, 2.6, 0.25))
    shift = np.column_stack([u.ravel(), v.ravel()])
    # A car would rather roll than slide.
    shift = shift[np.argsort(np.hypot(shift[:, 0] * 1.6, shift[:, 1]), kind='stable')]

    def under(x, z, h, more=0.0):
        c, s = np.cos(h), np.sin(h)
        p = CAR * (1 + more)
        return np.column_stack([x + p[:, 0] * c - p[:, 1] * s, z + p[:, 0] * s + p[:, 1] * c])

    def dry(p):
        return (town.off_street(*p.T) > 0.05).mean()

    moved = gone = 0
    at = 0
    for tile in tiles:
        kept = []
        for car in tile.t['paint']['cars']:
            x, z, h = cars[at]
            at += 1
            here = under(x, z, h)
            if dry(here) <= 0.06:
                kept.append(car)
                continue
            others = [cars[k] for k in near.query_ball_point([x, z], 8) if k != at - 1 and np.isfinite(cars[k, 0])]
            room = lanes.query(here)[0].min()
            for a, b in shift:
                nx, nz = x + a * np.cos(h) - b * np.sin(h), z + a * np.sin(h) + b * np.cos(h)
                p = under(nx, nz, h)
                if dry(p) > 0.02 or lanes.query(p)[0].min() < min(1.1, room):
                    continue
                if any(hits(p, o) for o in others):
                    continue
                cars[at - 1, :2] = nx, nz
                kept.append([*np.round((np.array([nx, nz]) - tile.org) * 100).astype(int).tolist(), car[2]])
                moved += 1
                break
            else:
                cars[at - 1, :2] = np.nan
                gone += 1
        if kept != tile.t['paint']['cars']:
            tile.t['paint']['cars'] = kept
            tile.changed = True
    print('%d parked cars rolled back between the curbs, %d had no place' % (moved, gone))


def hits(p, other):
    """Whether any of these places is in another car, or right beside it."""
    x, z, h = other
    d = p - [x, z]
    a, b = d @ [np.cos(h), np.sin(h)], d @ [-np.sin(h), np.cos(h)]
    return bool(((abs(a) < 1.0) & (abs(b) < 2.4)).any())


def main(heights=None):
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    if heights:
        pave(tiles, np.load(heights, mmap_mode='r'))
        untangle(tiles)
        print(sum(t.save() for t in tiles), 'tiles changed')
        # The lines and the cars look at the asphalt as it is now.
        for seen in (town.asphalt, town._clearance):
            seen.cache_clear()
        tiles = [Tile(t.path) for t in tiles]
        heads(tiles)
    settle(tiles)
    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main(*sys.argv[1:])
