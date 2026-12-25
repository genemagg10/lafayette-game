"""The planted median of Mt. Diablo Boulevard, put where the laser scan saw it.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/medians.py            # run once, on tiles made before it

The first survey of the streets took the median for paint in some places and for a wide island in
others. This reads the street tiles it crosses, closes the wrong islands, cuts the right ones, drops
the lines that were really its curbs, and writes the tiles back. `MEDIANS` was read off the height of
the road surface in the 2018 USGS 3DEP scan (`CA_NoCAL_Wildfires_B5b_2018`), a metre at a time.
"""
import gzip
import json
import struct
from pathlib import Path

import numpy as np
import triangle
from scipy.spatial import cKDTree
from shapely import boundary, distance, points
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
TILES = ROOT / 'public/assets/streets'
SIDE, OX, OZ = 512.0, -2899.2, -2226.4
CURB, SEAM = 1, 2

# Each median from west to east: along the boulevard, its north edge and its south edge, in metres
# from the axis below.
MEDIANS = [
    [(90, -1.9, 1.6), (94, -1.6, 0.6), (100, -1.5, 0.0), (110, -1.4, -0.3), (121, -1.3, -0.4), (122.5, -1.1, -0.6)],
    [(146.5, 2.2, 3.1), (148, 2.0, 3.3), (160, 2.0, 3.3), (170, 1.9, 3.3), (174, 1.5, 3.3), (178, 0.7, 3.2), (182, 0.0, 2.6),
     (186, -0.6, 1.6), (190, -1.0, 1.0), (194, -1.1, 0.5), (200, -1.2, 0.1), (210, -1.3, 0.0), (217, -1.3, -0.1), (218.5, -1.0, -0.4)],
    [(246, 0.8, 1.7), (248, 0.6, 2.0), (252, 0.7, 2.2), (260, 0.7, 2.1), (266, 0.6, 1.9), (271, 0.3, 1.7), (276, -0.3, 1.5),
     (280, -1.0, 1.6), (286, -1.7, 1.9), (292, -1.5, 2.0), (300, -1.4, 2.2), (310, -1.6, 2.3), (316, -1.7, 2.0), (319, -1.7, 1.0),
     (322, -1.6, 0.2), (326, -1.5, -0.2), (340, -1.7, -0.4), (350, -2.0, -0.8), (360, -2.2, -1.0), (375, -2.5, -1.3),
     (385, -2.8, -1.5), (396, -3.2, -1.6), (410, -3.6, -1.9), (419, -3.9, -2.3), (421.5, -3.5, -2.7)],
    [(455.5, -2.3, -1.3), (457.5, -2.8, -0.8), (463, -2.9, -0.5), (470, -2.7, -0.2), (480, -2.3, 0.4), (490, -2.0, 0.6), (500, -2.0, 0.7),
     (510, -2.3, 0.5), (516, -2.6, 0.0), (522, -3.0, -0.9), (530, -3.5, -1.6), (540, -4.2, -2.1), (550, -4.7, -2.7), (560, -5.0, -3.1),
     (565.5, -4.6, -3.7)],
    [(592.5, 0.2, 1.2), (594.5, -0.1, 1.6), (600, -0.1, 1.8), (612, 0.1, 2.0), (625, 0.0, 2.0), (640, 0.1, 2.0), (660, 0.2, 2.0),
     (670, 0.3, 2.1), (674, -0.1, 1.7), (678, -1.0, 0.7), (682, -1.7, -0.3), (690, -1.9, -0.6), (705, -1.8, -0.5), (720, -1.7, -0.4),
     (740, -1.6, -0.2), (755, -1.5, -0.2), (766, -1.4, -0.3), (767.5, -1.1, -0.6)],
    [(801, 1.9, 3.0), (803, 1.5, 3.3), (815, 1.2, 3.0), (824, 0.9, 2.7), (828, 0.5, 2.5), (833, -0.5, 2.3), (838, -1.4, 2.2),
     (846, -1.9, 1.7), (852, -1.2, 1.4), (854, -0.3, 0.8)],
    [(1001.5, -1.8, -0.6), (1003, -2.2, -0.3), (1010, -2.1, -0.4), (1019, -2.1, -0.6), (1020.5, -1.8, -0.9)],
    [(1042, 1.2, 2.4), (1044, 0.9, 2.7), (1062, 0.4, 2.6), (1066, -0.2, 2.2), (1070, -1.4, 1.9), (1075, -2.2, 2.3)],
]
# Islands that touch these stretches are closed first. The last one goes on eastward, and is only closed as far as it is wrong.
WRONG = [(90, 98), (170, 219), (248, 421.5), (460, 560), (637, 673), (799, 854), (1000, 1022), (1041, 1074)]
# A dashed line that was really the arrows of a turn pocket: tile, and where along the boulevard.
STRAY = (9, 728, 769)

# Crosswalks laid in pavers, which the scan sees as light bands: both ends, and how wide.
CROSSINGS = [
    ((141.8, -10.0), (141.8, 11.5), 3.2),
    ((223.0, -11.0), (223.0, 11.0), 3.2),
    ((240.7, -11.0), (240.7, 11.0), 3.2),
    ((425.0, -11.5), (426.8, 10.5), 3.2),
    ((452.0, -12.5), (451.5, 12.0), 3.2),
    ((568.3, -13.0), (565.2, 13.0), 3.6),
    ((590.0, -13.0), (590.2, 12.0), 3.2),
    ((571.0, -15.4), (587.5, -15.4), 3.2),
    ((569.0, 14.0), (587.5, 14.0), 3.2),
    ((774.0, -12.0), (773.5, 12.5), 3.0),
    ((797.5, -11.5), (797.3, 12.0), 3.2),
    ((1024.5, -11.0), (1021.5, 12.0), 3.0),
    ((1040.5, -10.0), (1037.8, 12.0), 3.0),
]
BRICKS, EDGE = 8, 2

AXIS = ROOT / 'scripts/streets/boulevard.json'
"""The line half way between the two carriageways, a point a metre."""


def world(s, d):
    """From metres along and across the boulevard to the map. South is positive."""
    axis = np.array(json.loads(AXIS.read_text()))
    run = np.r_[0, np.cumsum(np.hypot(*np.diff(axis, axis=0).T))]
    at = lambda v: np.array([np.interp(v, run, axis[:, 0]), np.interp(v, run, axis[:, 1])])
    t = at(np.asarray(s) + 0.5) - at(np.asarray(s) - 0.5)
    t = t / np.hypot(*t)
    p = at(np.asarray(s))
    return np.stack([p[0] - t[1] * d, p[1] + t[0] * d], -1)


def along(pts):
    axis = np.array(json.loads(AXIS.read_text()))
    run = np.r_[0, np.cumsum(np.hypot(*np.diff(axis, axis=0).T))]
    t = np.gradient(axis, axis=0)
    t /= np.hypot(*t.T)[:, None]
    _, i = cKDTree(axis).query(pts)
    off = pts - axis[i]
    return run[i] + (off * t[i]).sum(1), -off[:, 0] * t[i, 1] + off[:, 1] * t[i, 0]


def outline(rows, step=2.0):
    """A median's shape on the map, clockwise or not, with a point every couple of metres."""
    r = np.array(rows, float)
    s = np.unique(np.r_[r[:, 0], np.arange(r[0, 0], r[-1, 0], step)])
    north, south = (world(s, np.interp(s, r[:, 0], r[:, k])) for k in (1, 2))
    return Polygon(np.vstack([north, south[::-1]]))


def strip(s0, s1, half=5.4):
    s = np.arange(s0, s1 + 0.1, 2.0)
    return Polygon(np.vstack([world(s, np.full(len(s), -half)), world(s, np.full(len(s), half))[::-1]]))


# --- the tile format, as in pavement.ts ---------------------------------------------------------


def read(path):
    raw = gzip.decompress(path.read_bytes())
    n, rims, faces, loops = struct.unpack_from('<HHIH', raw, 4)
    body = np.frombuffer(raw, np.uint8, offset=16).astype(np.int64)
    at = 0

    def take(count):
        nonlocal at
        at += count
        return body[at - count:at]

    def steps(count):
        lo, hi = take(count), take(count)
        v = lo | (hi << 8)
        return (v >> 1) ^ -(v & 1)

    lens = take(loops * 2)
    lens = lens[0::2] | (lens[1::2] << 8)
    x, z = np.cumsum(steps(n)) / 50, np.cumsum(steps(n)) / 50
    edge, curb, tone, flags = take(n), take(n), take(n), take(rims)
    a = np.cumsum(steps(faces))
    b = a + steps(faces)
    c = b + steps(faces)
    return dict(v=np.column_stack([x, z]), lens=lens, edge=edge, curb=curb, tone=tone, flags=flags,
                tri=np.column_stack([a, b, c]), paint=json.loads(raw[16 + at:]))


def planes(d):
    q = ((d << 1) ^ (d >> 63)).astype(np.int64)
    assert q.max(initial=0) < 65536
    return (q & 255).astype(np.uint8).tobytes() + (q >> 8).astype(np.uint8).tobytes()


def write(path, t):
    rim = int(t['lens'].sum())
    v = np.round(t['v'] * 50).astype(np.int64).clip(0, 25600)
    # Inner points run in a snake across the tile, and triangles in the order of their points: that packs small.
    inner = np.arange(rim, len(v))
    row = v[inner, 1] // 400
    key = row * 2000 + np.where(row % 2 > 0, 1999 - v[inner, 0] // 15, v[inner, 0] // 15)
    order = np.r_[np.arange(rim), inner[np.argsort(key, kind='stable')]]
    back = np.empty(len(v), int)
    back[order] = np.arange(len(v))
    v = v[order]
    tri = back[t['tri']]
    first = tri.argmin(1)
    tri = np.stack([tri[np.arange(len(tri)), (first + i) % 3] for i in range(3)], 1)
    tri = tri[np.lexsort((tri[:, 1], tri[:, 0]))]
    a, b, c = v[tri[:, 0]], v[tri[:, 1]], v[tri[:, 2]]
    up = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    tri = np.where((up > 0)[:, None], tri[:, [0, 2, 1]], tri)[up != 0]
    d = np.diff(v, axis=0, prepend=np.zeros((1, 2), int))
    byte = lambda q: np.asarray(q)[order].astype(np.uint8).tobytes()
    out = struct.pack('<4sHHIHH', b'LFS1', len(v), rim, len(tri), len(t['lens']), 0)
    out += t['lens'].astype('<u2').tobytes() + planes(d[:, 0]) + planes(d[:, 1])
    out += byte(t['edge']) + byte(t['curb']) + byte(t['tone']) + t['flags'].astype(np.uint8).tobytes()
    out += planes(np.diff(tri[:, 0], prepend=0)) + planes(tri[:, 1] - tri[:, 0]) + planes(tri[:, 2] - tri[:, 1])
    out += json.dumps(t['paint'], separators=(',', ':')).encode()
    path.write_bytes(gzip.compress(out, 9, mtime=0))


def spaced(c, least=0.3):
    """Points of a new ring, none of them on top of the next."""
    out = [c[0]]
    for q in c[1:]:
        if np.hypot(*(q - out[-1])) > least:
            out.append(q)
    if np.hypot(*(out[-1] - out[0])) <= least:
        out.pop()
    return np.array(out)


def turned(c, way):
    """A ring running the way the game expects: 1 for the outside of the pavement, -1 for an island in it."""
    x, z = c.T
    return c if way * (np.roll(x, 1) * z - x * np.roll(z, 1)).sum() > 0 else c[::-1]


# --- the change -----------------------------------------------------------------------------------


def rings(t):
    at = 0
    for n in t['lens']:
        yield np.arange(at, at + n)
        at += n


def mend(i, j):
    path = TILES / f'{i}_{j}.lft'
    t = read(path)
    org = np.array([OX + i * SIDE, OZ + j * SIDE])
    v = t['v'] + org
    frame = box(*org, *(org + SIDE))
    close = [strip(*w) for w in WRONG]
    cut = unary_union([outline(m) for m in MEDIANS]).buffer(0)
    loops = list(rings(t))
    shape = [Polygon(v[r]) for r in loops]
    # A ring that others lie in is an outer edge; the rest here are islands.
    old = [k for k, p in enumerate(shape) if any(p.intersects(c) for c in close) and p.area < 1500 and p.within(frame.buffer(1e-6)) and max(c.intersection(p).area for c in close) > 2]
    gone = unary_union([shape[k].buffer(0) for k in old]) if old else Polygon()
    keepers = []
    if not gone.is_empty:
        # Islands reach past the stretch where they are wrong. What lies beyond it stays an island.
        rest = gone.difference(unary_union(close).buffer(0.02))
        keepers = [g for g in getattr(rest, 'geoms', [rest]) if g.area > 3]
    holes = unary_union([cut, *[k.buffer(0.03) for k in keepers]])
    holes = [g for g in getattr(holes, 'geoms', [holes]) if g.intersects(frame)]
    print(path.name, 'closed', len(old), 'cut', len(holes))
    if not holes and not old:
        return
    stay = [k for k in range(len(loops)) if k not in old]
    # Points are kept to two centimetres, so one on the seam may lie a little inside it.
    seam = lambda p: np.min(np.abs(np.r_[p - org, p - org - SIDE])) < 0.05
    P, F, L, C = [], [], [], []
    inside = []
    edge_cuts = []
    for g in holes:
        whole = g.within(frame)
        q = g.intersection(frame)
        for part in getattr(q, 'geoms', [q]):
            if part.area < 0.5:
                continue
            if whole:
                c = turned(spaced(np.array(part.exterior.coords)[:-1]), -1)
                P.append(c)
                F.append(np.full(len(c), CURB))
                C.append(np.full(len(c), 15))
                L.append(len(c))
                inside.append(np.array(part.representative_point().coords[0]))
            else:
                edge_cuts.append(part)
    base_p, base_f, base_c, base_l = [], [], [], []
    for k in stay:
        r = loops[k]
        poly = shape[k]
        hit = [e for e in edge_cuts if poly.intersects(e)]
        if not hit or poly.area < 900:
            base_p.append(v[r]); base_f.append(t['flags'][r]); base_c.append(t['curb'][r]); base_l.append(len(r))
            continue
        # The median runs over the seam between two tiles, so it opens this outer edge.
        filled = unary_union([poly.buffer(0), *[c.intersection(frame) for c in close if not c.within(frame) and c.intersects(frame)]])
        new = filled.difference(unary_union(hit))
        new = max(getattr(new, 'geoms', [new]), key=lambda g: g.area)
        # The survey ran the outer edge round one whole block, joined on by a single point. The block gets
        # an outline of its own, a step away from that point, or it would be paved over.
        for ring, way in ((new.exterior, 1), *((r, -1) for r in new.interiors if Polygon(r).area > 3)):
            c = turned(np.array(ring.coords)[:-1], way)
            d, near = cKDTree(v[r]).query(c)
            # New points go when they crowd another; the old ones and those on the seam all stay.
            held = (d < 0.011) | np.array([seam(p) for p in c])
            crowded = np.hypot(*(c - np.roll(c, 1, axis=0)).T) < 0.3
            ok = held | ~crowded
            if way < 0:
                ok &= distance(points(c), new.exterior) > 0.3
            # Two that would round to the same place make a side of no length, which the mesher cannot take.
            ok &= np.hypot(*(np.round(c * 50) - np.round(np.roll(c, 1, axis=0) * 50)).T) > 1.5
            c, d, near = c[ok], d[ok], near[ok]
            f = np.where(d < 0.011, t['flags'][r][near], [CURB | (SEAM if seam(p) else 0) for p in c])
            cb = np.where(d < 0.011, t['curb'][r][near], 15)
            base_p.append(c); base_f.append(f); base_c.append(cb); base_l.append(len(c))
            print('  outer edge opened at the seam,' if way > 0 else '  a block of its own,', int((d >= 0.011).sum()), 'new points of', len(c))
    ringed = base_p + P
    lens = base_l + L
    flags = np.concatenate(base_f + F)
    curb = np.concatenate(base_c + C)
    # Round before triangulating, as the file will.
    rim = np.round((np.vstack(ringed) - org) * 50) / 50
    seg, at = [], 0
    for n in lens:
        k = np.arange(n)
        seg.append(np.column_stack([k, (k + 1) % n]) + at)
        at += n
    # Old inner points stay, unless they are now in a median or right at its curb.
    n0 = int(t['lens'].sum())
    inner = t['v'][n0:]
    lost = unary_union([g.buffer(0.55) for g in holes])
    ok = distance(points(inner + org), lost) > 0
    inner = inner[ok]
    # Holes: a point inside every island that was there, from the old mesh, and every new one.
    solid = []
    at = 0
    for n in base_l:
        solid.append(Polygon(rim[at:at + n]).buffer(0))
        at += n
    dry = []
    for a, p in enumerate(solid):
        depth = sum(1 for b, q in enumerate(solid) if b != a and q.area > p.area and q.contains(p.representative_point()))
        if depth % 2:
            dry.append(np.array(p.representative_point().coords[0]))
    dry += [p - org for p in inside]
    mesh = dict(vertices=np.vstack([rim, inner]), segments=np.vstack(seg))
    if dry:
        mesh['holes'] = np.array(dry)
    # Y keeps the rims as they are, since their neighbours in the file count on it.
    out = triangle.triangulate(mesh, 'pYYa22q12')
    p, tri = out['vertices'], out['triangles']
    assert np.allclose(p[:len(rim)], rim), 'the rim moved'
    lines = [boundary(Polygon(rim[a:a + n]).buffer(0)) for a, n in zip(np.r_[0, np.cumsum(lens)[:-1]], lens)]
    edge = np.minimum(np.round(distance(points(p), unary_union(lines)) * 20), 255)
    edge[:len(rim)] = 0
    # The mesh used to know how light the asphalt is and how low it lies; a new point asks its neighbours.
    near = cKDTree(t['v'])
    dist, k = near.query(p, k=4)
    w = 1 / (dist + 0.05) ** 2
    tone = np.round((t['tone'][k] * w).sum(1) / w.sum(1))
    dist, k = cKDTree(rim).query(p, k=6)
    w = 1 / (dist + 0.5) ** 2
    low = np.round((curb[k] * w).sum(1) / w.sum(1))
    low[:len(rim)] = curb
    # Points that did not move keep exactly what they had.
    d, k = near.query(p)
    same = (d < 0.005) & (np.arange(len(p)) >= len(rim))
    far = distance(points(p + org), unary_union(holes + close)) > 6
    low = np.where(same & far, t['curb'][k], low)
    tone = np.where(d < 0.005, t['tone'][k], tone)
    kept = []
    for line in t['paint']['lines']:
        q = np.cumsum(np.array(line[3:], float).reshape(-1, 2), 0) / 100 + org
        s, across = along(q)
        on = distance(points(q), cut) < 0.35
        stray = line[0] == STRAY[0] and abs(s.min() - STRAY[1]) < 3 and abs(s.max() - STRAY[2]) < 3 and abs(across).max() < 3
        if on.mean() > 0.5 or stray:
            print('  dropped a line, style', line[0], 'from', s[0].round(), 'to', s[-1].round())
            continue
        kept.append(line)
    for a, b, wide in CROSSINGS:
        ends = np.array([world(*a), world(*b)])
        if not (frame.contains(points(ends.mean(0)))):
            continue
        n = max(2, int(np.hypot(*(ends[1] - ends[0])) / 1.6) + 1)
        line = ends[0] + (ends[1] - ends[0]) * np.linspace(0, 1, n)[:, None]
        way = (ends[1] - ends[0]) / np.hypot(*(ends[1] - ends[0]))
        out_ = np.array([-way[1], way[0]]) * wide / 2
        for style, half, q in ((BRICKS, round(wide * 50), line), (EDGE, 0, line - out_), (EDGE, 0, line + out_)):
            cm = np.round((q - org) * 100).astype(int)
            kept.append([style, half, 0, *cm[0].tolist(), *np.diff(cm, axis=0).ravel().tolist()])
    t['paint']['lines'] = kept
    before = path.stat().st_size
    write(path, dict(v=p, lens=np.array(lens), edge=edge, curb=low, tone=tone, flags=flags, tri=tri, paint=t['paint']))
    print('  points', len(v), '->', len(p), 'triangles', len(t['tri']), '->', len(tri), 'bytes', before, '->', path.stat().st_size)


if __name__ == '__main__':
    for tile in ((5, 3), (6, 3), (7, 3)):
        mend(*tile)
