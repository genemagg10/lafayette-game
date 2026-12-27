"""Finds the small gaps between sidewalks, so that the game can pave them.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/scraps.py          # after drape.py; needs Node 22.18 or later

How wide a sidewalk is at each metre of the curb is in the tiles, but how far it really goes is settled in the game: one
stops where another begins. Where two meet at an odd corner, or one gets narrow right beside one that stays wide, a
triangle of bare ground was left between them, with grass in the middle of the sidewalk. `scraps.mjs` lays them all as the
game does. Here everything paved is put together, and what is left open in the middle of a walk goes into the tile as a
small shape of its own, which the game paves with the rest. Planted islands stay as they are. It has to run again after
any change to an edge.
"""
import json
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from shapely import area as size
from shapely import linestrings, polygons, transform, union_all
from shapely.geometry import MultiPoint, Polygon

from medians import CURB, TILES, read, write
from patch import Tile, area, parts

LEAST, MOST = 0.02, 3
"""Square metres. Less is a hairline, and more may be a flower bed."""
JOIN = 0.012
"""Metres. Two pieces of concrete this close together have no ground between them."""
BESIDE = 0.4
"""At least this much of the outline lies against a walk, and not only against the curb or the asphalt."""
PAVED = [(648.2, -450.8), (992.8, -413.5), (859.2, -416), (869.1, -416.2), (870.3, -418.3), (589.5, -190.9), (1368.4, -592.7), (1360.4, -589.1)]
"""Places on the map where a larger gap is as bright and as level in the laser scan as the walk around it."""


def walks():
    """The triangles of all curbs and walks: for each tile the corners in metres from its own corner, and who joins whom."""
    run = subprocess.run(['node', Path(__file__).with_suffix('.mjs'), TILES], capture_output=True, check=True)
    return {name: (np.column_stack([t['x'], t['z']]) / 1000, np.reshape(t['index'], (-1, 3))) for name, t in json.loads(run.stdout).items()}


def scraps(path, corners, faces):
    """The gaps of one tile, as rows for its file: a corner and the steps to the others, in centimetres. And how large they are."""
    tile, rows, whole = Tile(path), [], 0
    laid = polygons(corners[faces])
    laid = union_all(laid[size(laid) > 1e-4], grid_size=0.01)
    road = transform(tile.road(), lambda p: p - tile.org)
    sides = [np.stack([c, np.roll(c, -1, 0)], 1)[f & np.roll(f, -1) & CURB > 0] for c, f, _ in tile.rings]
    curb = union_all(linestrings(np.concatenate(sides))).buffer(0.22)
    planted = union_all([Polygon(c) for c, f, _ in tile.rings if area(c) < 0 and not (f >> 5).any()])
    paved = union_all([g.buffer(JOIN, join_style='mitre') for g in (laid, road)])
    known = MultiPoint(np.array(PAVED) - tile.org)
    for gap in [Polygon(r) for g in parts(paved) for r in g.interiors]:
        if not gap.intersects(known):
            if not LEAST < gap.area < MOST or planted.contains(gap.representative_point()):
                continue
            around = gap.buffer(0.5)
            free = gap.exterior.difference(curb.intersection(around))
            if free.intersection(laid.intersection(around).buffer(0.03)).length < gap.length * BESIDE:
                continue
        ring = np.array(gap.buffer(JOIN + 0.01, join_style='mitre').simplify(0.01).exterior.coords)[:-1]
        ring = np.round(ring * 100).astype(int)
        rows.append(np.r_[ring[:1], np.diff(ring, axis=0)].ravel().tolist())
        whole += gap.area
    return rows, whole


def main():
    laid = walks()
    paths = [p for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft')) if p.stem in laid]
    with ProcessPoolExecutor() as pool:
        found = list(pool.map(scraps, paths, *zip(*(laid[p.stem] for p in paths))))
    changed = 0
    for path, (rows, _) in zip(paths, found):
        t = read(path)
        if rows != t['paint'].get('scraps', []):
            t['paint']['scraps'] = rows
            write(path, t)
            changed += 1
    print(f'{sum(len(r) for r, _ in found)} gaps in the sidewalks, {sum(m for _, m in found):.0f} m2; {changed} tiles changed')


if __name__ == '__main__':
    main()
