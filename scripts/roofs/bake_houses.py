"""
Writes public/data/homes.json from the fits: tidies wings, picks a style for each house from its
plan, pitch, roof and neighborhood, and turns it to face its street. The row format is in
src/game/homeplan.ts.
"""

import colorsys
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

from where import DATA, WORK  # isort: skip
from town import roads

meta = json.loads((DATA / 'meta.json').read_text())
GR = meta['terrain']
STREET = {'residential', 'living_street', 'unclassified', 'tertiary', 'secondary'}
SOLID = STREET | {'primary', 'trunk', 'motorway', 'motorway_link', 'primary_link', 'secondary_link', 'tertiary_link'}
downtown = lambda x, z: 20 < x < 1040 and -720 < z < -220
# Everything outside downtown that is not a house: halls.txt has their middles, or the ends and width of a long one.
HALLS = [
    [float(v) for v in line.split('|')[0].split()]
    for line in (Path(__file__).parent / 'halls.txt').read_text().splitlines()
    if line and line[0] != '#'
]


def hall(P, at):
    """True for the building a line of halls.txt names, and for any that a long one covers."""
    for x, z, *rest in HALLS:
        if not rest and math.hypot(at[0] - x, at[1] - z) < 0.3:
            return True
        if len(rest) > 2 and LineString([(x, z), rest[:2]]).buffer(rest[2] / 2, cap_style='flat').intersection(P).area > 0.4 * P.area:
            return True
    return False


landmark = lambda x, z: any(math.hypot(x - a, z - b) < 10 for a, b in [(624, 20), (-92.4, -376.3)])
# Neighborhoods: box in game metres, median year its houses were built (homes.com local guides, 2026).
ERAS = [
    ('Burton Valley', 1400, 600, 2899, 2226, 1958),
    ('Trails', -200, -220, 1500, 900, 1953),
    ('Springhill', 900, -2226, 2899, -700, 1959),
    ('Happy Valley', -2899, -2226, 300, -720, 1957),
    ('Reliez', 1500, -700, 2899, 600, 1965),
]


def era(x, z):
    for n, x0, z0, x1, z1, y in ERAS:
        if x0 <= x < x1 and z0 <= z < z1:
            return n, y
    return 'Lafayette', 1957


B = json.load(open(WORK / 'bld.json'))
F = {f['k']: f for f in json.load(open(WORK / 'fit2.json'))}
lines, solid = [], []
for r in roads():
    l = LineString(r['p'])
    if r['t'] in STREET and r['n']:
        lines.append(l)
    if r['t'] in SOLID and not r['over']:
        solid.append(l.buffer(r['w'] / 2 + 0.4, cap_style='flat'))
streets, asphalt = STRtree(lines), STRtree(solid)
lakes = [Polygon(np.array(b['p']).reshape(-1, 2)).buffer(0) for b in json.loads((DATA / 'water.json').read_text())['bodies']]
bart = next(p for p in meta['places'] if p['id'] == 'bart')


def ridge(W):
    """Two slopes that lean on one another share a ridge line at one height."""

    def h(w, s):  # height at the high side of a shed
        return w[6] + w[5] * (w[2] if int(w[4]) in (2, 8) else w[3])

    for i, a in enumerate(W):
        for b in W[i + 1 :]:
            ma, mb = int(a[4]), int(b[4])
            pair = {ma, mb}
            if pair == {2, 8}:
                l, r = (a, b) if ma == 8 else (b, a)
                touch = abs((l[0] + l[2] / 2) - (r[0] - r[2] / 2)) < 0.3
                ov = min(l[1] + l[3] / 2, r[1] + r[3] / 2) - max(l[1] - l[3] / 2, r[1] - r[3] / 2)
            elif pair == {1, 4}:
                l, r = (a, b) if ma == 4 else (b, a)
                touch = abs((l[1] + l[3] / 2) - (r[1] - r[3] / 2)) < 0.3
                ov = min(l[0] + l[2] / 2, r[0] + r[2] / 2) - max(l[0] - l[2] / 2, r[0] - r[2] / 2)
            else:
                continue
            if not touch or ov < 2:
                continue
            d = h(l, 0) - h(r, 0)
            if abs(d) < 0.45:
                l[6] -= d / 2
                r[6] += d / 2


def style(f, W, area, x, z, rgb, seed):
    n = lambda k: (math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1
    main = max(W, key=lambda w: w[2] * w[3])
    p = main[5] * 12 if main[4] else 0
    tall = max(w[6] + (w[5] * min(w[2], w[3]) / 4 if w[4] else 0) for w in W if w[2] * w[3] > 25) if any(w[2] * w[3] > 25 for w in W) else main[6]
    two = tall > 4.3
    steep = max((w[5] * 12 for w in W if w[4] and w[2] * w[3] > 25), default=p)
    H, S, V = colorsys.rgb_to_hsv(*(c / 255 for c in rgb)) if rgb else (0, 0, 0.5)
    clay = S > 0.2 and (H < 0.09 or H > 0.95) and 0.4 < V < 0.95
    rgb and min(rgb) > 178
    if area < 48:
        return 0, clay, two
    if clay:
        return 5, True, two
    if p <= 2:
        return 2, False, two
    y = era(x, z)[1]
    if steep >= 6.4:
        return (6 if V < 0.5 and area > 190 and n(1) < 0.55 else 4), False, two
    if two:
        return (3 if n(2) < 0.72 else 4), False, two
    if y < 1956 and area < 150 and p >= 4.5:
        return 8, False, two  # small postwar cottage
    return 1, False, two


homes, drop = [], Counter()
st = Counter()
byera = defaultdict(Counter)
x0, z0 = GR['originX'] + 16, GR['originZ'] + 16
x1, z1 = GR['originX'] + GR['sizeX'] - 16, GR['originZ'] + GR['sizeZ'] - 16
used = 0
# Downtown is built from the map's own tiles, which know its shops but few of the houses round its edges.
shops = [Polygon(np.array(b['p']).reshape(-1, 2)).buffer(0) for b in B if b['src'] == 'tile']
shops = STRtree([p for p in shops if downtown(p.centroid.x, p.centroid.y)])
for k, b in enumerate(B):
    if b['src'] != 'ov':
        continue
    P = Polygon(np.array(b['p']).reshape(-1, 2)).buffer(0)
    if P.geom_type != 'Polygon':
        P = max(P.geoms, key=lambda g: g.area)
    if P.area < 14:
        continue
    f = F.get(k, {})
    c = P.centroid
    if hall(P, (round(f.get('cx', c.x), 1), round(f.get('cz', c.y), 1))):
        drop['in halls.txt'] += 1
        continue
    if downtown(c.x, c.y) and sum(shops.geometries[i].intersection(P).area for i in shops.query(P)) > P.area * 0.15:
        drop['a shop'] += 1
        continue
    if landmark(c.x, c.y) or math.hypot(c.x - bart['x'], c.y - bart['z']) < 90:
        drop['built elsewhere'] += 1
        continue
    if not (x0 < c.x < x1 and z0 < c.y < z1):
        drop['off the map'] += 1
        continue
    if b['cls'] == 'roof' or any(l.intersects(P) for l in lakes):
        drop['water or roof'] += 1
        continue
    if 'W' in f:
        W = [list(w) for w in f['W']]
        cx, cz, ang = f['cx'], f['cz'], f['ang']
        used += 1
    else:
        q = P.minimum_rotated_rectangle
        e = np.array(q.exterior.coords)
        a, d = e[1] - e[0], e[2] - e[1]
        ang = math.atan2(a[1], a[0])
        cx, cz = c.x + 1, c.y + 0.5
        w, dd = np.hypot(*a), np.hypot(*d)
        if min(w, dd) < 2.4:
            drop['thin'] += 1
            continue
        W = [[0, 0, w, dd, 5 if w >= dd else 10, 1 / 3, 2.5]]
        drop['no scan'] += 1
    ridge(W)
    ca, sa = math.cos(ang), math.sin(ang)
    U = unary_union(
        [
            Polygon(
                [
                    (cx + X * ca - Z * sa, cz + X * sa + Z * ca)
                    for X, Z in ((w[0] - w[2] / 2, w[1] - w[3] / 2), (w[0] + w[2] / 2, w[1] - w[3] / 2), (w[0] + w[2] / 2, w[1] + w[3] / 2), (w[0] - w[2] / 2, w[1] + w[3] / 2))
                ]
            )
            for w in W
        ]
    )
    if any(asphalt.geometries[i].intersection(U).area > 2.5 for i in asphalt.query(U)):
        drop['on a road'] += 1
        continue
    area = U.area
    # Local +z is the front. Of the four ways round, take the one that looks at the street most squarely.
    m = U.centroid
    near = lines[streets.nearest(m)]
    s = near.interpolate(near.project(m))
    vx, vz = s.x - m.x, s.y - m.y
    yaw = -ang
    q = max(range(4), key=lambda q: math.sin(yaw + q * math.pi / 2) * vx + math.cos(yaw + q * math.pi / 2) * vz)

    # Turning the frame by a quarter: old +x becomes new +z for q=1.
    def turn(X, Z, w, d, mk, q):
        for _ in range(q):
            # new z axis = old x axis; new x axis = -old z axis
            X, Z, w, d = -Z, X, d, w
            mk = ((mk & 2) >> 1) | ((mk & 4) >> 1) | ((mk & 8) >> 1) | ((mk & 1) << 3)
        return X, Z, w, d, mk

    yaw += q * math.pi / 2
    yaw = (yaw + math.pi) % (2 * math.pi) - math.pi
    out = []
    for w in W:
        X, Z, ww, dd, mk = turn(*w[:4], int(w[4]), q)
        out.append([X, Z, ww, dd, mk, w[5] if mk else 0, w[6]])
    out.sort(key=lambda w: -w[2] * w[3])
    lift = min(1.2, max(0, 2.55 - out[0][6] - out[0][5] * 0.55))
    low = max([2.38 - w[6] - w[5] * 0.3 for w in out if w[2] * w[3] > 18 and min(w[2], w[3]) > 3] + [0])
    lift = max(lift, min(low, 0.7))
    for w in out:
        w[6] = max(2.05, w[6] + lift)
    seed = int(round(cx * 10) * 31 + round(cz * 10))
    s_, clay, two = style(f, out, area, cx, cz, f.get('rgb'), seed)
    st[s_] += 1
    byera[era(cx, cz)[0]][s_] += 1
    r = f.get('rgb') or [0, 0, 0]
    row = [round(cx, 1), round(cz, 1), round(yaw, 3), s_, (r[0] << 16) | (r[1] << 8) | r[2]]
    for w in out[:7]:
        a = [round((w[0] - w[2] / 2) * 10), round((w[1] - w[3] / 2) * 10), round((w[0] + w[2] / 2) * 10), round((w[1] + w[3] / 2) * 10)]
        row += a + [round(w[6] * 20), w[4], round(w[5] * 24)]
    homes.append(row)
homes.sort(key=lambda h: (h[0] // 256, h[1] // 256))
(DATA / 'homes.json').write_text('[\n' + ',\n'.join(json.dumps(h, separators=(',', ':')) for h in homes) + '\n]\n')
print(len(homes), 'scanned', used, dict(drop), 'styles', sorted(st.items()), (DATA / 'homes.json').stat().st_size // 1024, 'KB')
print({k: sorted(v.items()) for k, v in byera.items()})
