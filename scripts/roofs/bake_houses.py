"""
Writes public/data/homes.json from the fits: tidies wings, picks a style for each house from its
plan, pitch, roof and neighborhood, and turns it to face its street. The row format is in
src/game/homeplan.ts.
"""

import colorsys
import json
import math
from collections import Counter
from functools import lru_cache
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


@lru_cache(1)
def streets():
    """The middle of every street that has a name, and all asphalt of streets, to look up by place."""
    lines, solid = [], []
    for r in roads():
        l = LineString(r['p'])
        if r['t'] in STREET and r['n']:
            lines.append(l)
        if r['t'] in SOLID and not r['over']:
            solid.append(l.buffer(r['w'] / 2 + 0.4, cap_style='flat'))
    return STRtree(lines), STRtree(solid)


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


def style(W, area, x, z, rgb, seed):
    """Which of the styles of homeplan.ts a roof belongs to."""
    n = lambda k: (math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1
    main = max(W, key=lambda w: w[2] * w[3])
    p = main[5] * 12 if main[4] else 0
    tall = max(w[6] + (w[5] * min(w[2], w[3]) / 4 if w[4] else 0) for w in W if w[2] * w[3] > 25) if any(w[2] * w[3] > 25 for w in W) else main[6]
    two = tall > 4.3
    steep = max((w[5] * 12 for w in W if w[4] and w[2] * w[3] > 25), default=p)
    H, S, V = colorsys.rgb_to_hsv(*(c / 255 for c in rgb)) if rgb else (0, 0, 0.5)
    clay = S > 0.2 and (H < 0.09 or H > 0.95) and 0.4 < V < 0.95
    if area < 48:
        return 0
    if clay:
        return 5
    if p <= 2:
        return 2
    y = era(x, z)[1]
    if steep >= 6.4:
        return 6 if V < 0.5 and area > 190 and n(1) < 0.55 else 4
    if two:
        return 3 if n(2) < 0.72 else 4
    if y < 1956 and area < 150 and p >= 4.5:
        return 8  # small postwar cottage
    return 1


def plan(f):
    """What the wings of a fit cover."""
    c, s = math.cos(f['ang']), math.sin(f['ang'])
    boxes = []
    for x, z, w, d, *_ in f['W']:
        corners = ((x - w / 2, z - d / 2), (x + w / 2, z - d / 2), (x + w / 2, z + d / 2), (x - w / 2, z + d / 2))
        boxes.append(Polygon([(f['cx'] + X * c - Z * s, f['cz'] + X * s + Z * c) for X, Z in corners]))
    return unary_union(boxes)


def turn(X, Z, w, d, mk, q):
    """Turns the frame of a wing by quarters: old +x becomes new +z for q=1."""
    for _ in range(q):
        # new z axis = old x axis; new x axis = -old z axis
        X, Z, w, d = -Z, X, d, w
        mk = ((mk & 2) >> 1) | ((mk & 4) >> 1) | ((mk & 8) >> 1) | ((mk & 1) << 3)
    return X, Z, w, d, mk


def row(f, U):
    """The row of homes.json for a fit that covers U."""
    W = [list(w) for w in f['W']]
    cx, cz = f['cx'], f['cz']
    ridge(W)
    # Local +z is the front. Of the four ways round, take the one that looks at the street most squarely.
    m = U.centroid
    lines = streets()[0]
    near = lines.geometries[lines.nearest(m)]
    s = near.interpolate(near.project(m))
    vx, vz = s.x - m.x, s.y - m.y
    yaw = -f['ang']
    q = max(range(4), key=lambda q: math.sin(yaw + q * math.pi / 2) * vx + math.cos(yaw + q * math.pi / 2) * vz)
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
    r = f.get('rgb') or [0, 0, 0]
    kind = style(out, U.area, cx, cz, f.get('rgb'), seed)
    return [round(cx, 1), round(cz, 1), round(yaw, 3), kind, (r[0] << 16) | (r[1] << 8) | r[2], *(v for w in out[:7] for v in packed(*w))]


def packed(x, z, w, d, mask, pitch, eave):
    """A wing as homes.json has it."""
    return [round((x - w / 2) * 10), round((z - d / 2) * 10), round((x + w / 2) * 10), round((z + d / 2) * 10), round(eave * 20), mask, round(pitch * 24)]


def main():
    B = json.load(open(WORK / 'bld.json'))
    F = {f['k']: f for f in json.load(open(WORK / 'fit2.json'))}
    asphalt = streets()[1]
    lakes = [Polygon(np.array(b['p']).reshape(-1, 2)).buffer(0) for b in json.loads((DATA / 'water.json').read_text())['bodies']]
    bart = next(p for p in meta['places'] if p['id'] == 'bart')
    x0, z0 = GR['originX'] + 16, GR['originZ'] + 16
    x1, z1 = GR['originX'] + GR['sizeX'] - 16, GR['originZ'] + GR['sizeZ'] - 16
    homes, drop = [], Counter()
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
            used += 1
        else:
            q = P.minimum_rotated_rectangle
            e = np.array(q.exterior.coords)
            a, d = e[1] - e[0], e[2] - e[1]
            w, dd = np.hypot(*a), np.hypot(*d)
            if min(w, dd) < 2.4:
                drop['thin'] += 1
                continue
            f = {**f, 'cx': c.x + 1, 'cz': c.y + 0.5, 'ang': math.atan2(a[1], a[0]), 'W': [[0, 0, w, dd, 5 if w >= dd else 10, 1 / 3, 2.5]]}
            drop['no scan'] += 1
        U = plan(f)
        if any(asphalt.geometries[i].intersection(U).area > 2.5 for i in asphalt.query(U)):
            drop['on a road'] += 1
            continue
        homes.append(row(f, U))
    homes.sort(key=lambda h: (h[0] // 256, h[1] // 256))
    (DATA / 'homes.json').write_text('[\n' + ',\n'.join(json.dumps(h, separators=(',', ':')) for h in homes) + '\n]\n')
    print(len(homes), 'scanned', used, dict(drop), 'styles', sorted(Counter(h[3] for h in homes).items()), (DATA / 'homes.json').stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    main()
