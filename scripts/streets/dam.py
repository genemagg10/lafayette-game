"""The parking lot along the top of the reservoir's dam, which the first survey cut off at the edge of a tile.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/dam.py            # run once, on a tile 3_5 without the lot

Tile 3_4 holds the west end of the lot. This draws the rest into tile 3_5: the road out, the gap by
the pay station, the lot with its beds, the stalls, and cars in some of them. Everything is in metres
along the dam from its west end and across it toward the water, read off the 2018 and 2021 aerials to
about half a metre. Which stalls are taken is made up.
"""
import gzip
import random
import struct
from pathlib import Path

import numpy as np
import triangle
from scipy.interpolate import RegularGridInterpolator
from scipy.spatial import cKDTree
from shapely import boundary, distance, points
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

from medians import CURB, OX, OZ, SEAM, SIDE, TILES, read, turned, write

ORIGIN, ALONG, ACROSS = np.array([-1370.0, 290.0]), np.array([0.918, 0.397]), np.array([-0.397, 0.918])
TONE = 139
"""How light the asphalt of the west end is."""
WIDE = 5 << 5
"""A sidewalk of three metres behind the curb: the flag that pavement.ts reads."""
NARROW = 1 << 5

ROAD = [(95, -17.8), (150, -17.4), (290, -15.5), (322, -15), (334, -13), (340, -5), (340, 10), (335.5, 27), (333, 35), (325, 38.6), (24, 38.6), (24, 34), (95, -8)]
# What stands in it. The first few are paved, and hold the walkway between the road and the lot.
WALKS = [
    [(60, -5.9), (98, -5.9), (98.5, -10.5), (105, -10.8), (109, -9.6), (111.5, -4), (113.3, 0), (113.6, 8), (113.6, 14.5), (117.5, 16), (117, 20.5),
     (110.5, 25), (108, 21), (112.2, 17.5), (112, 5.4), (100.4, 4.1), (60, 4.1)],
    [(125.5, 16), (127.8, 13.4), (126, 7), (127, 1), (132, -3), (141, -3.5), (143, 2.7), (310, 2.7), (320, -1), (327, 0.5), (327, 8.5), (320, 8.6),
     (311, 5.2), (143, 5.2), (138, 7), (135.5, 12), (130, 13.4), (127, 17.2)],
]
BEDS = [
    [(94, 16.5), (98.5, 16.5), (98.5, 26.5), (94, 26.5)],
    [(134, 17), (139.5, 17), (139.5, 27), (134, 27)],
    [(213, 16), (218.5, 16), (218.5, 26.5), (213, 26.5)],
    [(228, 17), (235.5, 15), (238, 22), (232, 28), (228, 28)],
    [(323, 18), (330, 17), (331, 27), (326, 28)],
    [(103, 33.6), (127, 33.6), (127, 60), (103, 60)],
    [(213, 33.6), (233, 33.6), (233, 60), (213, 60)],
]
# The little island that the pay station stands on.
BOOTH = [(118.4, -1), (121.2, -1), (121.2, 11), (118.4, 11)]
# Rows of stalls: the first line, how many lines, and how far one reaches along and across.
ROWS = [
    (146, 55, (-1.7, -4.4), 2.6),
    (147, 54, (1.9, 4.4), 5.3),
    (143.5, 24, (1.9, 4.4), 17.3), (143.5, 24, (-1.9, -4.4), 26.1),
    (242, 26, (1.9, 4.4), 17.3), (242, 26, (-1.9, -4.4), 26.1),
    (50, 18, (-1.9, -4.4), 38.3), (131, 28, (-1.9, -4.4), 38.3), (237, 28, (-1.9, -4.4), 38.3),
]
STEP = 3.02
# The strip at the waterline that gets an even slope.
TOP, FOOT = 67, 87


def world(s, d):
    return ORIGIN + np.multiply.outer(s, ALONG) + np.multiply.outer(d, ACROSS)


def shape(corners, soft):
    p = Polygon([world(s, d) for s, d in corners])
    return p.buffer(-soft).buffer(soft * 2).buffer(-soft)


def dotted(ring, seam, near=4.0):
    """A ring with a point every few metres, more in its bends, and the points of the next tile on the seam."""
    line = LineString(ring.simplify(0.05).coords)
    out = []
    p = np.array(line.coords)
    for a, b in zip(p[:-1], p[1:]):
        if abs(a[1] - OZ - 5 * SIDE) < 1e-6 and abs(b[1] - OZ - 5 * SIDE) < 1e-6:
            lo, hi = sorted((a[0], b[0]))
            x = np.array(sorted(q for q in seam if lo + 0.05 < q < hi - 0.05))
            x = x if b[0] > a[0] else x[::-1]
            out += [a, *np.column_stack([x, np.full(len(x), a[1])])]
        else:
            n = max(1, int(np.ceil(np.hypot(*(b - a)) / near)))
            out += [a + (b - a) * k / n for k in range(n)]
    return np.array(out)


def main():
    path = TILES / '3_5.lft'
    t = read(path)
    org = np.array([OX + 3 * SIDE, OZ + 5 * SIDE])
    if len(t['lens']) > 2:
        raise SystemExit('The lot is already there.')
    # Where the next tile's asphalt reaches the seam, and how deep below the ground it lies there.
    west = read(TILES / '3_4.lft')
    rim = int(west['lens'].sum())
    on = (np.arange(len(west['v'])) < rim) & (west['v'][:, 1] > SIDE - 0.01)
    seam = {float(x + org[0]): int(c) for x, c in zip(west['v'][on, 0], west['curb'][on])}

    walks = [shape(w, 0.3) for w in WALKS]
    beds = [shape(b, 0.6) for b in BEDS] + [shape(BOOTH, 0.5)]
    lot = shape(ROAD, 1.5).difference(unary_union(walks + beds)).buffer(0).intersection(box(*org, *(org + SIDE)))
    # Meet the west end exactly where it stops.
    ends = sorted(x for x in seam if x < -1200)
    gap = max(range(len(ends) - 1), key=lambda k: ends[k + 1] - ends[k])
    open_ = [(ends[0], ends[gap]), (ends[gap + 1], ends[-1])]
    foot = box(org[0], org[1], ends[-1] + 90, org[1] + 0.5)
    lot = lot.difference(foot)
    for a, b in open_:
        inside = lot.intersection(LineString([(a - 20, org[1] + 0.5), (b + 20, org[1] + 0.5)]))
        most = max(getattr(inside, 'geoms', [inside]), key=lambda g: min(g.bounds[2], b) - max(g.bounds[0], a))
        x = [c[0] for c in most.coords]
        lot = lot.union(Polygon([(a, org[1]), (b, org[1]), (max(x), org[1] + 0.501), (min(x), org[1] + 0.501)]))
        print('seam', round(a, 1), round(b, 1), 'meets', round(min(x), 1), round(max(x), 1))
    pieces = list(getattr(lot.buffer(0), 'geoms', [lot]))
    lot = max(pieces, key=lambda p: p.area)
    print('area', round(lot.area), 'beds', len(lot.interiors), 'dropped', [round(p.area, 1) for p in pieces if p is not lot])

    paved = unary_union(walks)
    new_p, new_f, new_c, new_l, holes = [], [], [], [], []
    for k, ring in enumerate([lot.exterior, *lot.interiors]):
        c = np.round((turned(dotted(ring, seam), 1 if k == 0 else -1) - org) * 50) / 50
        c = c[np.hypot(*(c - np.roll(c, 1, axis=0)).T) > 0.1]
        edge = c[:, 1] < 0.01
        low = np.full(len(c), 15)
        low[edge] = [seam[min(seam, key=lambda q: abs(q - x - org[0]))] for x in c[edge, 0]]
        beside = distance(points(c + org), paved) < 0.6
        s = (c + org - ORIGIN) @ ALONG
        thin = beside & (((s > 144) & (s < 309)) | (s < 96))
        flag = CURB | np.where(edge, SEAM, 0) | np.where(thin, NARROW, np.where(beside, WIDE, 0))
        new_p.append(c)
        new_f.append(flag)
        new_c.append(low)
        new_l.append(len(c))
        if k:
            holes.append(np.array(Polygon(ring).representative_point().coords[0]) - org)

    outline = np.vstack(new_p)
    a = np.r_[0, np.cumsum(new_l)]
    sides = np.vstack([np.column_stack([np.arange(n), (np.arange(n) + 1) % n]) + at for at, n in zip(a, new_l)])
    mesh = dict(vertices=outline, segments=sides)
    if holes:
        mesh['holes'] = np.array(holes)
    # Y keeps the rims as they are, since the tile next door counts on them.
    out = triangle.triangulate(mesh, 'pYYa22q12')
    p, tri = out['vertices'], out['triangles']
    assert np.allclose(p[:len(outline)], outline), 'the rim moved'
    edge = np.minimum(np.round(distance(points(p + org), boundary(lot)) * 20), 255)
    edge[:len(outline)] = 0
    low = np.concatenate(new_c)
    far, k = cKDTree(outline).query(p, k=6)
    w = 1 / (far + 0.5) ** 2
    deep = np.round((low[k] * w).sum(1) / w.sum(1))
    deep[:len(outline)] = low

    # The points of the rims come first in the file, then all the others.
    n0, m0 = int(t['lens'].sum()), len(outline)
    old = np.r_[np.arange(n0), np.arange(n0, len(t['v'])) + m0]
    new = np.r_[np.arange(m0) + n0, np.arange(m0, len(p)) + len(t['v'])]

    def both(a, b):
        r = np.empty((len(a) + len(b), *np.shape(a)[1:]))
        r[old], r[new] = a, b
        return r

    paint = t['paint']
    rng = random.Random(1932)
    # The survey's own scraps of these rows go.
    of = lambda q: np.array(q[:2]) / 100 + org - ORIGIN
    paint['stalls'] = [q for q in paint['stalls'] if (of(q) @ ACROSS) > 45 or (of(q) @ ALONG) > 345]
    paint['cars'] = [q for q in paint['cars'] if (of(q) @ ACROSS) > 45 or (of(q) @ ALONG) > 345]
    count = cars = 0
    for s0, n, (ds, dd), d in ROWS:
        reach = ALONG * ds + ACROSS * dd
        first = world(s0, d)
        lines = ''.join('1' if lot.contains(LineString([q + reach * 0.03, q + reach * 0.97])) else '0' for q in (first + ALONG * STEP * i for i in range(n)))
        head = np.degrees(np.arctan2(reach[0], reach[1]))
        # A row starts at its first line that lies on this tile's asphalt.
        i0 = lines.find('1')
        lines = lines[i0:lines.rfind('1') + 1]
        at = np.round((first + ALONG * STEP * i0 - org) * 100).astype(int)
        paint['stalls'].append([*at.tolist(), *np.round(reach * 100).astype(int).tolist(), *np.round(ALONG * STEP * 1000).astype(int).tolist(), lines])
        for i in range(len(lines) - 1):
            if lines[i:i + 2] != '11':
                continue
            count += 1
            # The dam fills up from the west end, nearest the way down to the lake.
            if rng.random() < (0.55 if s0 < 200 else 0.32):
                q = (first + ALONG * STEP * (i0 + i + 0.5) + reach * 0.5 - org) * 100
                paint['cars'].append([*np.round(q).astype(int).tolist(), round(head + (180 if rng.random() < 0.25 else 0) + rng.uniform(-2, 2)) % 360])
                cars += 1
    write(path, dict(
        v=both(t['v'], p), lens=np.r_[t['lens'], new_l], edge=both(t['edge'], edge), curb=both(t['curb'], deep),
        tone=both(t['tone'], np.full(len(p), TONE)), flags=np.concatenate([t['flags'], *new_f]),
        tri=np.vstack([old[t['tri']], new[tri]]), paint=paint))
    print('points', len(t['v']), '->', len(t['v']) + len(p), 'stalls', count, 'cars', cars, 'bytes', Path(path).stat().st_size)


def bank():
    """One even slope into the water along the dam. The scan saw a shelf of rocks at the waterline there, which cells of three metres turn into teeth."""
    path = TILES.parents[0] / 'land/height.lft'
    raw = gzip.decompress(path.read_bytes())
    cols, rows = struct.unpack('<HH', raw[4:8])
    west, north, wide, deep, low, step = struct.unpack('<6f', raw[12:36])
    size = cols * rows
    planes = np.frombuffer(raw, np.uint8, size * 2, 40).reshape(2, rows, cols).astype(np.int64)
    folded = planes[0] | planes[1] << 8
    grid = np.cumsum(np.cumsum((folded >> 1) ^ -(folded & 1), 0), 1)
    x, z = np.meshgrid(west + np.arange(cols) * wide / (cols - 1), north + np.arange(rows) * deep / (rows - 1))
    q = np.stack([x, z], -1) - ORIGIN
    s, d = q @ ALONG, q @ ACROSS
    near = (s > -4) & (s < 300) & (d > TOP) & (d < FOOT)
    at = RegularGridInterpolator((z[:, 0], x[0]), grid.astype(float))
    # The slope above and the bed below are even already: average each along the dam and join them.
    even = lambda d: np.mean([at(world(s[near] + k, np.full(near.sum(), d))[:, ::-1]) for k in range(-9, 10, 3)], 0)
    t = (d[near] - TOP) / (FOOT - TOP)
    slope = even(TOP) * (1 - t) + even(FOOT) * t
    w = np.clip(np.minimum(s[near] + 4, 300 - s[near]) / 10, 0, 1)
    was = grid.copy()
    grid[near] = np.round(grid[near] * (1 - w) + slope * w)
    back = np.diff(np.diff(grid, axis=0, prepend=0), axis=1, prepend=0)
    folded = (back << 1) ^ (back >> 63)
    assert 0 <= folded.min() and folded.max() < 65536
    body = np.stack([folded & 255, folded >> 8]).astype(np.uint8).tobytes()
    path.write_bytes(gzip.compress(raw[:40] + body + raw[40 + size * 2:], 9, mtime=0))
    print('bank: points', int((grid != was).sum()), 'most', round(float(abs(was - grid).max() * step), 2), 'm')


if __name__ == '__main__':
    main()
    bank()
