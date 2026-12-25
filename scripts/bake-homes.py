"""
Bake every house outside downtown into public/data/homes.json.

Outlines come from Overture Maps (OpenStreetMap first, Microsoft's traced footprints where OSM has
none; both ODbL). Each outline is squared up and cut into a few overlapping rectangles, the wings
of the house, which is what the game builds from. The front faces the nearest named street.

  pip install pyarrow shapely numpy
  python3 scripts/bake-homes.py buildings.parquet

buildings.parquet is the Overture `building` theme cut to the bounding box in meta.json, with the
columns id, geometry, sources, height, num_floors, class and names.
"""
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely.affinity import rotate
from shapely.geometry import LineString, Polygon, box
from shapely.strtree import STRtree

DATA = Path(__file__).resolve().parent.parent / 'public' / 'data'
meta = json.loads((DATA / 'meta.json').read_text())
LAT, LON = meta['origin']['lat'], meta['origin']['lon']
M_LAT = 111320
M_LON = 111320 * math.cos(math.radians(LAT))
GROUND = meta['terrain']

STREET = {'residential', 'living_street', 'unclassified', 'tertiary', 'secondary'}
SOLID = STREET | {'primary', 'trunk', 'motorway', 'motorway_link', 'primary_link', 'secondary_link', 'tertiary_link'}
MAX_WINGS = 4
HALL = 900


def downtown(x, z):
    """Same box as inDowntown() in downtown.ts. That part of town is built by hand."""
    return 20 < x < 1040 and -720 < z < -220


def campus(x, z):
    """Same boxes as schoolDress() in districts.ts."""
    return (2140 < x < 2340 and -2220 < z < -1980) or (2280 < x < 2520 and -1960 < z < -1650)


def landmark(x, z):
    """The Town Hall Theatre, which the game models by hand."""
    return math.hypot(x - 624, z - 20) < 10


def outlines(path):
    for row in pq.read_table(path).to_pylist():
        shape = shapely.from_wkb(row['geometry'])
        if shape.geom_type == 'MultiPolygon':
            shape = max(shape.geoms, key=lambda part: part.area)
        ring = np.array(shape.exterior.coords)
        poly = Polygon(np.c_[(ring[:, 0] - LON) * M_LON, -(ring[:, 1] - LAT) * M_LAT]).buffer(0)
        if poly.geom_type == 'Polygon' and poly.area >= 14:
            yield poly, row


def grain_of(poly):
    """The direction most of the wall length runs in, modulo a quarter turn."""
    pts = np.array(poly.exterior.coords)
    d = np.diff(pts, axis=0)
    length = np.hypot(d[:, 0], d[:, 1])
    ang = np.arctan2(d[:, 1], d[:, 0]) * 4
    return math.atan2((np.sin(ang) * length ** 2).sum(), (np.cos(ang) * length ** 2).sum()) / 4


def wings(poly):
    """Overlapping rectangles, biggest first, that cover an outline whose walls run along x and y."""
    pts = np.array(poly.exterior.coords)

    def lines(values):
        kept = []
        for v in sorted(values):
            if not kept or v - kept[-1] > 1.1:
                kept.append(v)
        return kept

    xs, ys = lines(pts[:, 0]), lines(pts[:, 1])
    if len(xs) < 2 or len(ys) < 2:
        return []
    nx, ny = len(xs) - 1, len(ys) - 1
    cells = np.zeros((nx, ny), bool)
    size = np.outer(np.diff(xs), np.diff(ys))
    for i in range(nx):
        for j in range(ny):
            cells[i, j] = poly.intersection(box(xs[i], ys[j], xs[i + 1], ys[j + 1])).area > size[i, j] * 0.5
    total = size[cells].sum()
    left = cells.copy()
    found = []
    while len(found) < MAX_WINGS and size[left].sum() > max(6, total * 0.05):
        best = None
        for i0 in range(nx):
            for i1 in range(i0 + 1, nx + 1):
                for j0 in range(ny):
                    for j1 in range(j0 + 1, ny + 1):
                        if not cells[i0:i1, j0:j1].all():
                            break
                        w, d = xs[i1] - xs[i0], ys[j1] - ys[j0]
                        if min(w, d) < 2.4:
                            continue
                        gain = (size[i0:i1, j0:j1] * left[i0:i1, j0:j1]).sum()
                        score = gain + w * d * 0.05
                        if gain > 4 and (best is None or score > best[0]):
                            best = (score, i0, i1, j0, j1)
        if best is None:
            break
        _, i0, i1, j0, j1 = best
        left[i0:i1, j0:j1] = False
        found.append((xs[i0], ys[j0], xs[i1], ys[j1]))
    if not found and min(xs[-1] - xs[0], ys[-1] - ys[0]) >= 2.4:
        found.append((xs[0], ys[0], xs[-1], ys[-1]))
    return found


def main():
    lines, solid = [], []
    for road in json.loads((DATA / 'roads.json').read_text()):
        p = road['p']
        line = LineString([(p[i], p[i + 1]) for i in range(0, len(p), 3)])
        if road['t'] in STREET and road['n']:
            lines.append(line)
        if road['t'] in SOLID and not road['b']:
            solid.append(line.buffer(road['w'] / 2 + 0.6, cap_style='flat'))
    streets, asphalt = STRtree(lines), STRtree(solid)
    lakes = []
    for body in json.loads((DATA / 'water.json').read_text())['bodies']:
        lakes.append(Polygon(np.array(body['p']).reshape(-1, 2)).buffer(0))

    homes, dropped = [], defaultdict(int)
    x0, z0 = GROUND['originX'] + 16, GROUND['originZ'] + 16
    x1, z1 = GROUND['originX'] + GROUND['sizeX'] - 16, GROUND['originZ'] + GROUND['sizeZ'] - 16
    bart = next(place for place in meta['places'] if place['id'] == 'bart')
    for poly, row in outlines(sys.argv[1]):
        c = poly.centroid
        named = (row['names'] or {}).get('primary')
        if named and 'visitor center' in named.lower():
            dropped['built elsewhere'] += 1
            continue
        civic = row['class'] in ('school', 'library', 'kindergarten', 'retail', 'commercial', 'church')
        if downtown(c.x, c.y) or campus(c.x, c.y) or landmark(c.x, c.y) or math.hypot(c.x - bart['x'], c.y - bart['z']) < 90:
            dropped['built elsewhere'] += 1
            continue
        if not (x0 < c.x < x1 and z0 < c.y < z1):
            dropped['off the map'] += 1
            continue
        if any(asphalt.geometries[i].intersection(poly).area > 1.5 for i in asphalt.query(poly)):
            dropped['on a road'] += 1
            continue
        if any(lake.intersects(poly) for lake in lakes) or row['class'] == 'roof':
            dropped['in the water or only a roof'] += 1
            continue
        turn = grain_of(poly)
        near = streets.nearest(c)
        spot = lines[near].interpolate(lines[near].project(c))
        # Local +z is the front. Pick the quarter turn that looks at the street most squarely.
        away = math.atan2(spot.y - c.y, spot.x - c.x)
        front = min((turn + k * math.pi / 2 for k in range(4)), key=lambda a: -math.cos(a - away))
        # Turn the plan so that the front looks along +y.
        plan = rotate(poly, math.pi / 2 - front, origin=(c.x, c.y), use_radians=True)
        parts = []
        for ax, ay, bx, by in wings(plan):
            parts += [round(v, 1) for v in ((ax + bx) / 2 - c.x, (ay + by) / 2 - c.y, bx - ax, by - ay)]
        if not parts:
            dropped['too thin'] += 1
            continue
        kind = 1 if named or civic or poly.area > HALL else 0
        # three.js yaw: local +z points along (sin yaw, cos yaw) in x and z.
        yaw = math.atan2(math.cos(front), math.sin(front))
        homes.append([round(c.x, 1), round(c.y, 1), round(yaw, 3), round(row['height'] or 0, 1), kind, *parts])
    homes.sort(key=lambda h: (h[0] // 256, h[1] // 256))
    out = DATA / 'homes.json'
    out.write_text('[\n' + ',\n'.join(json.dumps(h, separators=(',', ':')) for h in homes) + '\n]\n')
    count = np.bincount([(len(h) - 5) // 4 for h in homes])
    print(len(homes), 'homes', dict(dropped), 'by wings', count.tolist(), out.stat().st_size // 1024, 'KB')


main()
