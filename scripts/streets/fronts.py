"""Lays the sidewalks and strips of green that the first survey missed between a street and the shops or parking lots.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/fronts.py          # after walks.py, before drape.py

Street trees hid these from it, and the asphalt ran right up to the walls or on into the lot. The curbs in
`fronts.json` were measured on the 2018 scan, where the ground steps up by the height of a curb along several metres of
street, and the driveways where it does not. Only those at Lafayette Elementary, rebuilt a year after the scan, follow
the photograph of 2021. Each row has a name and

- `curb`, its edge by the street, and `deep`, how many metres it reaches back to the right of that line, or to the left
  if that is negative. Instead of `deep` there can be `back`, the rest of its outline. An `outline` alone has a curb
  all round, and `round` is an island: its middle and its radius.
- `walk`, the sidewalk behind the curb as a number of the file: 7 is concrete all over and 0 none. The rest is planted.
- `flush`, if the lot behind it lies level with it.
- `drives`, the middle and the width of each driveway across it. The curb is let down there.

A row with `paved` is a stretch of street that was missing, and one with `grass` is not paved and has no curb either. It
can be run again: then it finds nothing to do.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from shapely import distance, line_locate_point, points
from shapely.geometry import LineString, Point, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from strips import spare  # noqa: E402

FRONTS = Path(__file__).with_name('fronts.json')
SLOPE = 1
"""Metres over which a curb goes down beside a driveway."""


def strip(row):
    """The outline of a front, and the flag of each new point of the street's edge around it."""
    if 'grass' in row:
        return Polygon(row['grass']).buffer(0), 0
    walk = row['walk']
    if 'round' in row:
        x, z, r = row['round']
        return Point(x, z).buffer(r, quad_segs=6), CURB | walk << 5
    if 'outline' in row:
        return Polygon(row['outline']).buffer(0), CURB | walk << 5
    curb = LineString(row['curb'])
    drives = [(curb.project(Point(x, z)), wide / 2) for x, z, wide in row.get('drives', [])]
    if 'back' in row:
        back = row['back']
        front = list(curb.coords)
    else:
        # The same places on both sides, among them where the curb starts and ends going down.
        at = {curb.project(Point(p)) for p in curb.coords} | {m + s * (half + d) for m, half in drives for s in (-1, 1) for d in (0, SLOPE)}
        front, back = [], []
        for t in sorted(t for t in at if 0 <= t <= curb.length):
            p, a, b = (curb.interpolate(min(max(t + d, 0), curb.length)) for d in (0, -0.5, 0.5))
            long = math.hypot(b.x - a.x, b.y - a.y)
            front.append((p.x, p.y))
            back.insert(0, (p.x - (b.y - a.y) / long * row['deep'], p.y + (b.x - a.x) / long * row['deep']))

    def flag(places):
        spots = points(places)
        along, street = line_locate_point(curb, spots), distance(spots, curb) < 0.1
        down = np.zeros(len(places), bool)
        for m, half in drives:
            down |= abs(along - m) < half + 0.05
        kerb = np.where(street | (not row.get('flush')), CURB, 0)
        return np.where(down, 0, kerb) | np.where(street | (walk == 7), walk << 5, 0)

    return Polygon(front + back).buffer(0), flag


def lay(tiles, row):
    """Takes the asphalt off a front, with its paint and parked cars. Says how much there was."""
    shape, flag = strip(row)
    off = gone = 0
    for tile in tiles:
        if tile.frame.intersects(shape) and (paved := tile.road().intersection(shape).area) > 1:
            off += paved
            gone += spare(tile, shape.buffer(-0.1))
            tile.shape(cut=shape, flag=flag)
    return off, gone


def pave(tiles, row):
    """Adds a stretch of street, as far as it is missing."""
    shape, on = Polygon(row['paved']).buffer(0), 0
    for tile in tiles:
        if tile.frame.intersects(shape) and (more := shape.intersection(tile.frame).difference(tile.road())).area > 1:
            on += more.area
            for g in parts(more):
                tile.shape(add=g.buffer(0.06, join_style='mitre'), flag=None)
    return on


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    for row in json.loads(FRONTS.read_text()):
        if 'paved' in row:
            print(f"{row['name']}: {pave(tiles, row):.0f} m2 paved")
        else:
            print(f"{row['name']}: {{:.0f}} m2, {{}} lines and signs gone".format(*lay(tiles, row)))
    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main()
