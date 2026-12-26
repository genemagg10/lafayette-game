"""The streets under Highway 24, as wide as they are, with their sidewalks, medians and lanes.

    pip install numpy scipy opencv-python-headless shapely triangle laspy[lazrs]
    python3 scripts/streets/below.py            # before spans.py; safe to run again

From above, a street disappears under the freeway, and the first survey led five of them through there at half their
width. But most of these bridges are two decks with a gap of a few metres between them, and through that gap the
laser did reach the street: asphalt is dark, curbs, walks and the paved slopes are bright. It also shows lane lines
that are too worn for a photograph, once its hits are averaged along the road. Both were read off by hand, a metre at
a time. This lays the streets again between those edges, takes away what lay beside them, draws their lines and
arrows, moves the lanes that cars follow, and sets the ground to the height the laser found in the gaps.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from shapely import contains_xy, simplify, unary_union
from shapely.geometry import LineString, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'forest'))
import town  # noqa: E402
from creeks import pack  # noqa: E402
from medians import CURB, TILES, write  # noqa: E402
from patch import Tile, parts  # noqa: E402
from points import fetch  # noqa: E402
from spans import Surface, even  # noqa: E402

ROADS = town.PUBLIC / 'data/roads.json'
YELLOW, THIN, WHITE, DASHES, STOP = 0, 1, 2, 3, 5
"""Styles of paint, as in paint.ts."""
LEFT, RIGHT, AHEAD = 11, 12, 13
"""Arrows, as in paint.ts."""
ARROW = 170, 700
"""How wide and long the arrows on these streets are, in centimetres."""
WALK = CURB | 4 << 5
"""A curb with a sidewalk of 2.25 m right behind it."""
BESIDE = 9
"""What lies this many metres beside a street belongs to its old edge, and goes."""
GROUND = 2
"""What the scan calls a hit on the ground."""

# Each street has a line down its middle, from north to south, on the map. Everything else is measured along it: how
# many metres down that line, and how many to its right, which is west. `lanes` are the rows of roads.json, with the
# left and the right lane of traffic that goes the way of the row, and then of traffic that goes the other way. Old
# lines and arrows go from the strip called `wipe`, and other mistakes from those called `gone`: which lines, which marks.
STREETS = [
    dict(
        name='First Street',
        middle=[(727.3, -847), (728.4, -829), (729.4, -812), (730.4, -799), (731, -788), (731.3, -776), (731.9, -765), (732.6, -753),
                (733.3, -743), (734.2, -733), (735.6, -722), (737.3, -711), (738.5, -705.4), (739.8, -692), (741.8, -670), (744, -645),
                (746.4, -615), (748.5, -585)],
        east=[(31, -13), (36, -11.6), (42, -11), (49, -11.2), (57, -11.9), (72, -12.7), (87, -12.6), (99, -12.7), (110, -12.9), (122, -12.8),
              (136, -11.5), (147, -9.8), (152, -8.6)],
        west=[(62, 7.1), (72, 6.9), (87, 6.8), (100, 6.6), (111, 6.5), (122, 6.5), (136, 6.8), (147, 7.3), (153, 7.9)],
        rim=WALK,
        lines=[(YELLOW, (18, -0.6), (36, -0.7), (56, -0.6), (75, -0.3), (95, -0.1), (112, -0.3), (122, -0.3), (138, 0.2), (150, 0.8), (163, 1)),
               (WHITE, (5, 3), (28, 3), (51, 3.1)),
               (WHITE, (18, -4.4), (51, -4.3)),
               (WHITE, (18, -8.1), (51, -7.9)),
               (DASHES, (56, 3.1), (80, 3.2), (110, 3.3), (138, 4), (156, 4.6), (175, 5), (195, 5.2), (245, 5.3), (269, 5.4)),
               (DASHES, (56, -4.3), (80, -4.1), (110, -4), (139, -3.6)),
               (DASHES, (56, -7.9), (100, -7.8))],
        wipe=(4, 170, -13, 12),
        marks=[(LEFT, 25, -2.7, 1), (LEFT, 25, -6.3, 1), (AHEAD, 25, -6.3, 1), (RIGHT, 25, -9.5, 1),
               (LEFT, 46, -2.7, 1), (LEFT, 46, -6.3, 1), (AHEAD, 46, -6.3, 1), (RIGHT, 46, -9.6, 1), (AHEAD, 198.5, -2.4, 1), (RIGHT, 198, -7, 1)],
        lanes={1549: ([(14, 1.2), (56, 1.2), (122, 1.4), (138, 2.1), (150, 2.7)], [(40, 1.2), (62, 4.9), (122, 4.9), (138, 5.6), (150, 6.2)],
                      [(14, -2.5), (56, -2.4), (122, -2.2), (150, -1.4)], [(14, -6.2), (56, -6.1), (100, -5.9), (138, -2.2), (150, -1.4)]),
               1547: ([(146, 2.6), (175, 3.4), (262, 3.5)], [(146, 6.2), (175, 7.1), (262, 7.3)])},
    ),
    dict(
        name='Oak Hill Road',
        middle=[(248, -778), (256, -761), (262, -748), (273, -730), (283, -718), (293.8, -704.3), (307.8, -690.4), (318, -679.6), (327, -669.8),
                (336, -660.2), (344, -650.5), (352, -639.5), (358.5, -628), (365, -615), (371.5, -600), (378, -580), (383.5, -560), (388.5, -540),
                (392.7, -528.7)],
        east=[(109, -10.1), (127, -10.5), (147, -11.7), (159, -12.2), (169, -12.6), (183, -13.2), (189, -13.4)],
        west=[(107, 10.3), (129, 9.6), (148, 8.4), (161, 7.5), (170, 6.6), (183, 5.1), (193, 3.6)],
        rim=WALK,
        lines=[(YELLOW, (82, 0.8), (90, 0.9), (107, 1.2), (119, 1.1), (135, 0.3), (155, -1.1), (175, -2.6), (195, -3.8), (211, -4.4), (225, -4.8),
                (239, -4.9), (251, -4.7), (263, -4.3), (275, -3.9), (287, -3.2), (297, -2.1), (307, -1)),
               (WHITE, (17, -7.9), (32, -8), (44, -7.8), (56, -7.4)),
               (WHITE, (17, -4.1), (32, -4.1), (44, -4), (56, -3.8)),
               (DASHES, (61, -3.7), (81, -2.9), (107, -2.5), (135, -3.4), (155, -4.8)),
               (WHITE, (160, -5.2), (175, -6.3), (195, -7.5), (211, -8.1), (225, -8.5), (239, -8.6), (251, -8.4), (263, -8), (275, -7.6), (287, -6.9),
                (297, -5.8), (307, -4.7)),
               (DASHES, (90, 4.5), (107, 4.8), (135, 3.9), (155, 2.5), (175, 1), (195, -0.2), (211, -0.8), (225, -1.2), (239, -1.3), (251, -1.1),
                (263, -0.7), (275, -0.3), (284, 0.2))],
        wipe=(10, 311, -12, 2),
        marks=[(LEFT, 30, -2.4, 1), (LEFT, 30, -6.1, 1), (AHEAD, 30, -6.1, 1)],
        lanes={1363: ([(81, -1), (107, -0.7), (135, -1.6), (155, -3), (175, -4.5), (195, -5.7), (225, -6.7), (263, -6.2), (297, -4)],
                      [(81, -4.7), (107, -4.4), (135, -5.3), (155, -5.6), (175, -5), (195, -5.7), (225, -6.7), (263, -6.2), (297, -4)],
                      [(81, 2.7), (107, 3), (135, 2.1), (155, 0.7), (175, -0.8), (195, -2), (225, -3), (263, -2.5), (297, -0.3)],
                      [(81, 6.3), (107, 6.6), (135, 5.7), (155, 4.3), (175, 2.8), (195, 1.6), (225, 0.6), (263, 1.1), (297, 3.3)])},
    ),
    dict(
        name='Acalanes Road',
        middle=[(-2588.5, -590), (-2592.8, -560), (-2595.5, -535), (-2596.5, -505.5), (-2593.2, -486), (-2586.9, -455), (-2583.5, -436), (-2580.5, -420),
                (-2578.5, -410), (-2575, -391), (-2573.3, -380), (-2570, -360), (-2566, -330), (-2562, -300)],
        east=[(87, -6.4), (93, -6.3), (107, -6.8), (124, -7.1), (138, -7.5), (149, -7.9), (160, -7.9), (173, -7.6), (189, -7.7), (199, -8.1), (212, -9.1)],
        west=[(93, 11.1), (109, 10.2), (126, 10), (140, 9.3), (150, 8.5), (159, 7.9), (172, 7.9), (186, 8.3), (193, 9), (203, 10.6)],
        rim=WALK,
        lines=[(YELLOW, (16, 3.1), (30, 4), (44, 5), (52, 5), (66, 4.2), (80, 3), (93, 1.9), (104, 1.5), (124, 1.2), (150, 0.9), (186, 0.7), (212, 0.4), (227, 0.1)),
               (THIN, (86, 6.2), (92, 6), (104, 5.8), (124, 5.6), (150, 5.4), (182, 5.1), (205, 5.2), (228, 5.2)),
               (THIN, (86, 9.9), (100, 9.4), (124, 9.1), (140, 8.5), (158, 7.2), (172, 7.1), (186, 7.6), (200, 9.1)),
               (DASHES, (100, -2.4), (124, -2.7), (150, -2.9), (186, -3.2), (212, -3.8), (227, -4.5))],
        wipe=(16, 228, -4.8, 5.8),
        marks=[(AHEAD, 213, 3, -1), (RIGHT, 212, 6.8, -1)],
        lanes={1033: ([(80, -0.5), (100, -0.4), (124, -0.7), (150, -1), (186, -1.2), (222, -2)],
                      [(80, -4.3), (100, -4.2), (124, -4.8), (150, -5.2), (186, -5.4), (222, -6.3)],
                      [(80, 4.7), (100, 3.7), (124, 3.4), (150, 3.1), (186, 2.9), (222, 2.8)],
                      [(80, 4.7), (100, 3.7), (124, 3.4), (150, 3.1), (186, 2.9), (222, 2.8)])},
    ),
    dict(
        name='Brown Avenue',
        middle=[(1247, -905), (1252, -890), (1255, -872), (1255.3, -861), (1256, -845), (1257.3, -828.5), (1258.6, -813), (1259.5, -800), (1261.2, -780),
                (1264, -755), (1268, -730)],
        east=[(24, -12), (30, -10.2), (36, -7.9), (42, -6), (49, -5), (56, -4.9), (65, -5), (82, -4.7), (98, -3.9), (110, -3.3)],
        west=[(22, 6.3), (28, 5.7), (37, 5.3), (47, 4.9), (65, 5), (82, 4.6), (96, 4.1), (106, 3.7)],
        rim=CURB,
    ),
    dict(
        name='Pleasant Hill Road',
        middle=[(2469, -1341.5), (2487.6, -1290), (2500.7, -1253), (2518.5, -1203), (2532.6, -1162), (2543.9, -1128), (2549.3, -1113), (2554.5, -1092),
                (2557.1, -1077), (2561.1, -1051), (2563, -1036), (2563.2, -1015), (2564, -990), (2566, -965), (2570, -935)],
        east=[(205, -20.5), (213, -18.3), (222, -16.8), (235, -15.7), (252, -14.3), (275, -14.4), (288, -14.9), (316, -15.3), (330, -16.1), (339, -17.2),
              (346, -18.5), (354, -20.3), (361, -21.9)],
        west=[(242, 11.9), (258, 11.8), (269, 11.8), (282, 12.3), (295, 12.7), (313, 13), (324, 12.8), (333, 12.5)],
        rim=WALK,
        isles=[([(240, -0.9), (247, -2), (260, -1.8), (271, -1.6), (287, -1.5), (314, -1.7), (330, -2), (336, -2.9), (342, -3.6), (348, -3.4),
                 (354, -2.6), (357, -1.4)],
                [(240, -0.2), (247, 0.9), (260, 1.2), (271, 1.4), (287, 1.5), (314, 1.7), (330, 1.7), (342, 1.5), (348, 1.4), (354, 1.1), (357, 0.2)])],
        lines=[(YELLOW, (3, -3.3), (100, -3.3), (180, -3.3), (205, -3.1), (222, -2.4), (238, -1.1)),
               (YELLOW, (3, -1.4), (100, -1.3), (180, -1.2), (205, -1), (222, -0.5), (238, 0)),
               (DASHES, (3, -6.9), (100, -6.9), (200, -6.8), (228, -6.2), (256, -5.5), (290, -5.3), (318, -5.6), (336, -7.4), (352, -10), (364, -12)),
               (DASHES, (3, -10.6), (100, -10.5), (200, -10.4), (228, -9.8), (256, -9.1), (290, -8.9), (318, -9.4), (336, -11.4), (352, -13.9)),
               (DASHES, (3, 2.4), (100, 2.4), (200, 2.6), (228, 3.3), (256, 4.9), (290, 5.2), (318, 5.2), (336, 5), (366, 5), (384, 5.7), (400, 7.7), (414, 9.9)),
               (DASHES, (190, 6.2), (228, 6.9), (256, 8.5), (290, 8.8), (318, 8.7), (328, 8.2)),
               (YELLOW, (352, -5.6), (365, -6.8), (384, -6.9), (400, -5.8), (412, -3.2)),
               (YELLOW, (352, 1), (365, 1), (384, 1.9), (400, 3.2), (412, 4.3))],
        wipe=(0, 362, -13, 6),
        gone=[((380, 392, -6, 14), (STOP,), ())],
        lanes={1690: ([(30, -5.1), (200, -5), (228, -4.3), (256, -3.7), (290, -3.5), (318, -3.8), (336, -5.8), (352, -8), (366, -9.4), (400, -8.2)],
                      [(30, -8.7), (200, -8.6), (228, -8), (256, -7.3), (290, -7.1), (318, -7.5), (336, -9.4), (352, -12), (366, -13.9), (400, -12.2)]),
               1696: ([(30, 0.6), (200, 0.8), (228, 1.6), (256, 3.1), (290, 3.4), (318, 3.4), (336, 3.2), (366, 3), (384, 3.8), (400, 5.4)],
                      [(30, 4.2), (200, 4.4), (228, 5.1), (256, 6.7), (290, 7), (318, 7), (336, 6.6), (366, 6.4), (384, 7.6), (400, 9.6)])},
    ),
]
# The planted median of Mt. Diablo Boulevard goes on under the ramp that crosses it. The survey left a gap there.
BOULEVARD = [(2413, -955.2), (2420, -953.3), (2427, -950.6), (2433, -946.8), (2433, -938.6), (2427, -941.5), (2420, -946.5), (2413, -951.6)]


class Middle:
    """The line down the middle of a street."""

    def __init__(self, line):
        line = np.array(line, float)
        p = even(np.column_stack([line, np.zeros(len(line))]), 1)[:, :2]
        self.p = gaussian_filter1d(p, 6, axis=0, mode='nearest')
        self.t = np.gradient(self.p, axis=0)
        self.t /= np.hypot(*self.t.T)[:, None]
        self.near = cKDTree(self.p)

    def to(self, p):
        p = np.asarray(p, float)[..., :2]
        k = self.near.query(p)[1]
        d, t = p - self.p[k], self.t[k]
        return k + (d * t).sum(-1), d[..., 1] * t[..., 0] - d[..., 0] * t[..., 1]

    def back(self, s, c):
        k = np.arange(len(self.p))
        x, z, u, v = (np.interp(s, k, a) for a in (*self.p.T, *self.t.T))
        size = np.hypot(u, v)
        return np.column_stack([x - v / size * c, z + u / size * c])

    def strip(self, first, last, left, right):
        """The shape between two places along it and two across."""
        s = np.arange(first, last + 1.0)
        return Polygon(np.vstack([self.back(s, np.full(len(s), left)), self.back(s, np.full(len(s), right))[::-1]]))

    def draw(self, line, step=3.0):
        """A smooth line on the map through places given along and across."""
        s, c = np.array(line, float).T
        at = np.linspace(s[0], s[-1], max(2, round((s[-1] - s[0]) / step) + 1))
        return self.back(at, PchipInterpolator(s, c)(at) if len(s) > 2 else np.interp(at, s, c))


def meet(middle, line, road):
    """The edge of a street with both ends where the edge is that it goes on from."""
    line = [list(q) for q in line]
    for end in (0, -1):
        s, c = line[end]
        across = np.arange(c - 1.6, c + 1.6, 0.02)
        paved = contains_xy(road, *middle.back(np.full(len(across), s), across).T)
        at = across[1:][np.diff(paved.astype(int)) != 0]
        if len(at):
            line[end][1] = float(at[np.abs(at - c).argmin()])
    return line


def pave(street, middle, tiles):
    """Lays the asphalt between its two edges, takes away what is beside them, and puts the median in."""
    here = [t for t in tiles if t.frame.intersects(LineString(middle.p).buffer(30))]
    road = unary_union([t.road() for t in here])
    lines = {side: middle.draw(meet(middle, street[side], road)) for side in ('east', 'west')}
    # From one edge to the other, but no farther than both of them go: beyond that the street is as it was.
    whole, beside = [], []
    for side, sign in (('east', -1), ('west', 1)):
        s, c = middle.to(lines[side])
        axis = middle.back(s, np.zeros(len(s)))
        whole.append(Polygon(np.vstack([lines[side], axis[::-1]])).buffer(0.01))
        beside.append(Polygon(np.vstack([lines[side], middle.back(s, c + sign * BESIDE)[::-1]])))
    whole, beside = unary_union(whole), unary_union(beside)
    isles = [Polygon(np.vstack([middle.draw(a), middle.draw(b)[::-1]])).buffer(-0.3).buffer(0.3) for a, b in street.get('isles', ())]
    want = whole.difference(unary_union(isles)) if isles else whole
    zone = whole.union(beside)
    wrong = road.intersection(zone).symmetric_difference(want).area
    if wrong < 6:
        return
    for tile in here:
        for g in parts(beside.intersection(tile.road().buffer(0.01))):
            tile.shape(cut=g, flag=street['rim'])
        tile.shape(add=whole, flag=street['rim'])
        for isle in isles:
            tile.shape(cut=isle, flag=WALK)
    print(' ', round(wrong), 'm2 of asphalt laid or taken away')


def wipe(tile, zone, styles, symbols):
    """Takes lines and arrows out of a shape."""
    lines = []
    for row in tile.t['paint']['lines']:
        if row[0] & 15 not in styles:
            lines.append(row)
            continue
        p = np.cumsum(np.reshape(row[3:], (-1, 2)), 0)
        whole = LineString(p / 100 + tile.org)
        if not whole.intersects(zone):
            lines.append(row)
            continue
        for g in getattr(whole.difference(zone), 'geoms', [whole.difference(zone)]):
            if not g.is_empty and g.length > 3:
                lines.append(line(tile, row[0], np.array(g.coords), round(whole.project(g.interpolate(0)) * 100 + row[2]), row[1]))
    tile.t['paint']['lines'] = lines
    marks = [m for m in tile.t['paint']['marks'] if m[0] not in symbols or not contains_xy(zone, *(np.array(m[1:3]) / 100 + tile.org))]
    tile.t['paint']['marks'] = marks


def line(tile, style, p, along=0, half=0):
    """A row of the file: the way of the line in centimetres from the corner of the tile."""
    q = np.round((p - tile.org) * 100).astype(int)
    q = q[np.r_[True, (np.diff(q, axis=0) != 0).any(1)]]
    return [style, half, int(along) if style == DASHES else 0, *np.diff(q, axis=0, prepend=0).ravel().tolist()]


def paint(street, middle, tiles):
    """Its lines and arrows, in the place of what the first survey saw there. Gives back the tiles that changed."""
    if 'wipe' not in street:
        return []
    zone = middle.strip(*street['wipe'])
    gone = [(middle.strip(*spot), *what) for spot, *what in street.get('gone', ())]
    lines = [(style, simplify(LineString(middle.draw(q, 1.5)), 0.01)) for style, *q in street['lines']]
    done = []
    for tile in tiles:
        if not any(tile.frame.intersects(shape) for shape in (zone, *(q[0] for q in gone))):
            continue
        new = dict(lines=[], marks=[])
        for style, whole in lines:
            for g in getattr(whole.intersection(tile.frame), 'geoms', [whole.intersection(tile.frame)]):
                if g.length > 0.5:
                    new['lines'].append(line(tile, style, np.array(g.coords), round(whole.project(g.interpolate(0)) * 100)))
        for symbol, at, side, way in street.get('marks', ()):
            p, t = middle.back(np.array([at]), side)[0], middle.t[int(at)] * -way
            if contains_xy(tile.frame, *p):
                new['marks'].append([symbol, *np.round((p - tile.org) * 100).astype(int).tolist(), round(np.degrees(np.arctan2(t[0], -t[1]))) % 360, *ARROW])
        held = tile.t['paint']
        before = json.dumps(held)
        for kind in new:
            # What it drew the last time goes first, because some of it reaches out of that shape.
            held[kind] = [r for r in held[kind] if r not in new[kind]]
        wipe(tile, zone, (YELLOW, THIN, WHITE, DASHES), (LEFT, RIGHT, AHEAD))
        for shape, styles, symbols in gone:
            wipe(tile, shape, styles, symbols)
        for kind in new:
            held[kind] += new[kind]
        if json.dumps(held) != before:
            done.append(tile)
    return done


def lanes(street, middle, rows):
    """Moves the lanes that cars follow to where the lines leave room for them."""
    for k, ways in street.get('lanes', {}).items():
        row = rows[k]
        p = np.cumsum(np.reshape(row['p'], (-1, 2)), 0) / 10
        far = np.r_[0, np.hypot(*np.diff(p, axis=0).T).cumsum()]
        held = np.array(row['l']).reshape(2 if row.get('o') else 4, -1)
        d = np.append(np.arange(held.shape[1] - 1) * 10.0, far[-1])
        s, c = middle.to(np.column_stack([np.interp(d, far, p[:, 0]), np.interp(d, far, p[:, 1])]))
        down = 1 if s[-1] > s[0] else -1
        for way, table in enumerate(ways):
            a, b = np.array(table, float).T
            on = (s >= a[0] - 4) & (s <= a[-1] + 4)
            # To the right of the traffic.
            held[way, on] = np.round((np.interp(s, a, b) - c)[on] * down * (1 if way < 2 else -1) * 10)
        row['l'] = held.ravel().tolist()


def settle(street, middle, ground):
    """The ground below the street, from the hits in the gaps between the decks."""
    s0, s1 = max(street['east'][0][0], street['west'][0][0]), min(street['east'][-1][0], street['west'][-1][0])
    edge = [np.array(street[side], float).T for side in ('east', 'west')]
    q = middle.back(np.array([s0 - 14, s1 + 14, s0 - 14, s1 + 14]), np.array([-22, -22, 22, 22]))
    cloud = fetch(*q.min(0), *q.max(0))
    cloud = cloud[cloud[:, 3] == GROUND]
    s, c = middle.to(cloud)
    east, west = (np.interp(s, *e) for e in edge)
    on = (s > s0 - 12) & (s < s1 + 12) & (c > east + 0.6) & (c < west - 0.6)
    top = Surface(s[on], c[on], cloud[on, 2].astype(float))
    x = np.linspace(ground.west, ground.west + ground.wide, ground.cols)
    z = np.linspace(ground.north, ground.north + ground.deep, ground.rows)
    a, b = np.searchsorted(x, [q[:, 0].min(), q[:, 0].max()])
    e, f = np.searchsorted(z, [q[:, 1].min(), q[:, 1].max()])
    gx, gz = np.meshgrid(x[a:b], z[e:f])
    s, c = middle.to(np.column_stack([gx.ravel(), gz.ravel()]))
    east, west = (np.interp(s, *k) for k in edge)
    on = (s > s0 - 11) & (s < s1 + 11) & (c > east - 2.6) & (c < west + 2.6)
    share = np.clip(np.minimum(s - (s0 - 11), s1 + 11 - s) / 10, 0, 1)
    share = np.where(on, share * share * (3 - 2 * share), 0).reshape(gx.shape)
    old = ground.heights[e:f, a:b]
    new = top.at(s, np.clip(c, east, west)).reshape(gx.shape)
    off = np.abs(new - old)
    # Only once, or the ends would come closer to it with every run.
    if off[share == 1].max() > 0.05:
        ground.heights[e:f, a:b] = old + (new - old) * share
        print('  the ground moved by up to', round(float((off * share).max()), 2), 'm, and the laser is within', round(top.off, 3), 'm of it')


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    ground = town.Ground()
    rows = json.loads(ROADS.read_text())
    painted = []
    for street in STREETS:
        print(street['name'])
        middle = Middle(street['middle'])
        pave(street, middle, tiles)
        painted += paint(street, middle, tiles)
        lanes(street, middle, rows)
        settle(street, middle, ground)
    isle = Polygon(BOULEVARD)
    for tile in tiles:
        if tile.frame.contains(isle) and tile.road().intersection(isle).area > 3:
            tile.shape(cut=isle, flag=CURB)
    for tile in tiles:
        if not tile.save() and tile in painted:
            write(tile.path, tile.t)
    ROADS.write_text(json.dumps(rows, separators=(',', ':')))
    pack(ground)


if __name__ == '__main__':
    main()
