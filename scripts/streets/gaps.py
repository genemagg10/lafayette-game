"""Paves the streets, drives and parking lots that the first survey left out.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/gaps.py          # after shade.py, before fronts.py

It went through the town tile by tile, and what a tile holds of a street or lot was judged on its own: where one tile
had it and the next did not, the asphalt stopped dead on a straight line. `gaps.json` has what was missing, traced on the
2018 scan, where asphalt gives back less light than earth and lies flat to a centimetre. Each row has a name and

- `paved`, the outline of the asphalt, or several of them, and `tone`, how light each of them is: 128 is plain asphalt.
- `islands`, what is left out of it, with a curb around if the rest has one.
- `curb`, the lines along which its edge has a curb, none of them for a drive, or `all`. Without this the edge is like
  the one it joins.
- `stalls`, rows of parked cars, written as in `shade.py`.

It can be run again: then it finds nothing to do.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import contains_xy, distance, points
from shapely.geometry import MultiLineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, TILES, write  # noqa: E402
from patch import Tile, parts  # noqa: E402
from shade import Row, paint  # noqa: E402

GAPS = Path(__file__).with_name('gaps.json')


def rim(row):
    """The flag of new points on the edge, or what gives it for places on the map."""
    curb = row.get('curb')
    if not curb:
        return None if curb is None else 0
    if curb == 'all':
        return CURB
    lines = MultiLineString(curb)
    return lambda places: np.where(distance(points(places), lines) < 0.3, CURB, 0)


def outlines(row):
    """The outlines of a row's asphalt, and how light each is."""
    many = isinstance(row['paved'][0][0], list)
    return (row['paved'], row['tone']) if many else ([row['paved']], [row['tone']])


def pave(tiles, row):
    """Adds what is missing of a row's asphalt. Says how much that was."""
    rings, _ = outlines(row)
    islands = [Polygon(ring).buffer(0) for ring in row.get('islands', [])]
    shape, on = unary_union([Polygon(ring).buffer(0) for ring in rings]).difference(unary_union(islands)), 0
    for tile in tiles:
        if tile.frame.intersects(shape) and (more := shape.intersection(tile.frame).difference(tile.road())).area > 1:
            on += more.area
            for g in parts(more):
                tile.shape(add=g.buffer(0.06, join_style='mitre'), flag=rim(row))
            for island in islands:
                tile.shape(cut=island, flag=0 if row.get('curb') == [] else CURB)
    return on


def tint(tile, rows):
    """Makes the asphalt of a tile as light as the scan saw it."""
    t = tile.t
    for row in rows:
        for ring, tone in zip(*outlines(row)):
            shape = Polygon(ring).buffer(0.1)
            if tile.frame.intersects(shape):
                t['tone'][contains_xy(shape, *(t['v'] + tile.org).T)] = tone


def main():
    tiles = {tuple(map(int, p.stem.split('_'))): Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))}
    dice = np.random.default_rng(7)
    total, rows = 0, json.loads(GAPS.read_text())
    for row in rows:
        if on := pave(tiles.values(), row):
            print(f"{row['name']}: {on:.0f} m2")
        for text in row.get('stalls', []):
            paint(tiles, Row(text), dice)
        total += on
    print(f'{total:.0f} m2 paved')
    changed = [tile for tile in tiles.values() if tile.save()]
    for tile in (Tile(tile.path) for tile in changed):
        tint(tile, rows)
        write(tile.path, tile.t)
    print(len(changed), 'tiles changed')


if __name__ == '__main__':
    main()
