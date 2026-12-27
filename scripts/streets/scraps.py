"""Finds what is left between sidewalks: small gaps, which the game paves, and beds, which it plants.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/scraps.py          # after drape.py; needs Node 22.18 or later

How wide a sidewalk is at each metre of the curb is in the tiles, but how far it really goes is settled in the game: one
stops where another begins. Where two meet at an odd corner, or one gets narrow right beside one that stays wide, a
triangle of bare ground was left between them, with grass in the middle of the sidewalk. `scraps.mjs` lays them all as the
game does. Here everything paved is put together, and what is left open in the middle of a walk goes into the tile as a
small shape of its own, which the game paves with the rest.

An island with no sidewalk is planted from curb to curb, and the game finds those by itself. One with a sidewalk on some
of its sides is planted behind it: that ground goes into the tile as `beds`. It has to run again after any change to an
edge.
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
KERB = 0.17
"""Metres. The game keeps this far from the edge of a bed: that is how wide the top of a curb is."""
CURBED, ISLAND = 0.35, 2500
"""An island has a curb on at least this much of its outline and is no larger than this, as in pavement.ts."""
PLOT, BED, SLIM = 5, 420, 6
"""Square metres. In a smaller bed there is no room for a shrub, so it is paved. A larger one is a lawn or a lot, unless it
is no wider than so many metres, as in planting.ts."""
PAVED = [(648.2, -450.8), (992.8, -413.5), (859.2, -416), (869.1, -416.2), (870.3, -418.3), (589.5, -190.9), (1368.4, -592.7), (1360.4, -589.1)]
"""Places on the map where a larger gap is as bright and as level in the laser scan as the walk around it."""


def walks():
    """The triangles of all curbs and walks: for each tile the corners in metres from its own corner, and who joins whom."""
    run = subprocess.run(['node', Path(__file__).with_suffix('.mjs'), TILES], capture_output=True, check=True)
    return {name: (np.column_stack([t['x'], t['z']]) / 1000, np.reshape(t['index'], (-1, 3))) for name, t in json.loads(run.stdout).items()}


def row(shape):
    """A shape for the file: a corner and the steps to the others, in centimetres."""
    ring = np.round(np.array(shape.exterior.coords)[:-1] * 100).astype(int)
    return np.r_[ring[:1], np.diff(ring, axis=0)].ravel().tolist()


def between(path, corners, faces):
    """The gaps and the beds of one tile, as rows for its file, and how many square metres each of the two make."""
    tile, gaps, beds, whole, green = Tile(path), [], [], 0, 0
    laid = polygons(corners[faces])
    laid = union_all(laid[size(laid) > 1e-4], grid_size=0.01)
    road = transform(tile.road(), lambda p: p - tile.org)
    sides = [np.stack([c, np.roll(c, -1, 0)], 1)[f & np.roll(f, -1) & CURB > 0] for c, f, _ in tile.rings]
    curb = union_all(linestrings(np.concatenate(sides))).buffer(0.22)
    holes = [(Polygon(c), f) for c, f, _ in tile.rings if area(c) < 0]
    planted = union_all([h for h, f in holes if not (f >> 5).any()])
    # A strip between two paths has a walk all round it, and is only grass.
    islands = union_all([h for h, f in holes if 0 < (f >> 5 > 0).mean() < 0.95 and (f & CURB > 0).mean() >= CURBED and h.area < ISLAND])
    paved = union_all([g.buffer(JOIN, join_style='mitre') for g in (laid, road)])
    known = MultiPoint(np.array(PAVED) - tile.org)
    for gap in [Polygon(r) for g in parts(paved) for r in g.interiors]:
        most = PLOT if islands.contains(gap.representative_point()) else MOST
        if gap.area >= most == PLOT and (gap.area < BED or 2 * gap.area < SLIM * gap.length):
            beds.append(row(gap.buffer(KERB, join_style='mitre', mitre_limit=2).simplify(0.04)))
            green += gap.area
            continue
        if not gap.intersects(known):
            if not LEAST < gap.area < most or planted.contains(gap.representative_point()):
                continue
            around = gap.buffer(0.5)
            free = gap.exterior.difference(curb.intersection(around))
            if free.intersection(laid.intersection(around).buffer(0.03)).length < gap.length * BESIDE:
                continue
        gaps.append(row(gap.buffer(JOIN + 0.01, join_style='mitre').simplify(0.01)))
        whole += gap.area
    return gaps, beds, whole, green


def main():
    laid = walks()
    paths = [p for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft')) if p.stem in laid]
    with ProcessPoolExecutor() as pool:
        found = list(pool.map(between, paths, *zip(*(laid[p.stem] for p in paths))))
    changed = 0
    for path, (gaps, beds, *_) in zip(paths, found):
        t = read(path)
        if gaps != t['paint'].get('scraps', []) or beds != t['paint'].get('beds', []):
            t['paint'].update(scraps=gaps, beds=beds)
            write(path, t)
            changed += 1
    gaps, beds, whole, green = zip(*found)
    print(f'{sum(map(len, gaps))} gaps in the sidewalks, {sum(whole):.0f} m2, and {sum(map(len, beds))} beds behind them, '
          f'{sum(green):.0f} m2; {changed} tiles changed')


if __name__ == '__main__':
    main()
