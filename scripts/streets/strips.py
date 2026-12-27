"""Lays the medians where the laser scan shows them, from curb to curb.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/strips.py          # after fronts.py, before ramps.py

Many medians here are no wider than a person is long. In the scan they are a strip some ten centimetres higher than the
street on both sides. The first survey missed most of them, or took a median and the turn lane beside it for one wide
island. `strips.json` holds both curbs of each, traced on the ground points of the 2018 scan a metre at a time: the
street around a median falls away evenly, and its curbs are where the ground steps down from that. Here each one is cut
out of the asphalt, and what an old island covered beside it is paved. It can be run again: then it finds nothing to do.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import boundary, distance, points
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from earth import bare  # noqa: E402
from medians import CURB, SEAM, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402

STRIPS = Path(__file__).with_name('strips.json')
CONCRETE = CURB | 7 << 5
"""A curb, and a walk as wide as there is room: the whole island is concrete."""
ROUND = 0.35
"""Radius of the corners at the ends."""
BESIDE = 6
"""An old island reaches no further to the side of a median than this."""
LARGEST = 2500
"""In square metres. What is larger lies beside the street and is no island."""

# Islands that nothing in the scan stands for: a place inside each.
FALSE = {'Mt. Diablo Boulevard, west of Risa Road': (-847, -16.6)}


def shape(row):
    """A median on the map."""
    return Polygon(row['left'] + row['right'][::-1]).buffer(-ROUND).buffer(ROUND, quad_segs=2)


def rest(row, org, zone, least=2):
    """What a shape leaves of a painted line: a row for each piece of at least so many metres."""
    line = LineString(np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + org)
    left, out = line.difference(zone), []
    for part in getattr(left, 'geoms', [left]):
        if part.length < least:
            continue
        q = np.round((np.array(part.coords) - org) * 100).astype(int)
        # Dashes go on where they were.
        start = row[2] + round(line.project(points(part.coords[0])) * 100)
        out.append([row[0], row[1], start if row[2] or row[0] in (3, 4, 9) else 0, *q[0].tolist(), *np.diff(q, axis=0).ravel().tolist()])
    return out


def spare(tile, zone):
    """Takes everything painted and parked out of a shape, and cuts the lines that run on beyond it. Says how much there was."""
    paint = tile.t['paint']
    lines, count = [], 0
    for row in paint['lines']:
        p = np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + tile.org
        line = LineString(p)
        if not line.intersects(zone):
            lines.append(row)
            continue
        count += 1
        # A line that mostly runs along the curb was the curb.
        if line.intersection(zone.buffer(0.2)).length > line.length / 3:
            continue
        lines += rest(row, tile.org, zone)
    paint['lines'] = lines
    return count + bare(tile, zone.buffer(-0.05))


def gaps(tile, here):
    """The islands of a tile that share ground with a shape, and their halves at the seam to the next tile."""
    # The asphalt may end a little before the seam, which would join them to the land beside the street.
    ground = tile.frame.difference(tile.road()).buffer(-0.03, join_style='mitre').buffer(0.03, join_style='mitre')
    return [g for g in parts(ground) if g.area < LARGEST and g.intersection(here).area > 0.5]


def even(tile, here, flag):
    """Gives the whole edge of an island one kind of border. A single point with a sidewalk would keep it from being planted."""
    rims = [boundary(g) for g in gaps(tile, here)]
    for c, flags, curb in tile.rings:
        near = np.zeros(len(c), bool)
        for rim in rims:
            near |= distance(points(c + tile.org), rim) < 0.04
        tile.changed |= bool((flags[near] & ~SEAM != flag).any())
        flags[near] = flags[near] & SEAM | flag
        curb[near] = 15


def lay(tiles, row):
    """Lays one median. Gives back what became an island, what was paved, and how many lines and cars had to go."""
    strip, flag = shape(row), CURB if row['planted'] else CONCRETE
    # One that only joins two islands leaves them as they are.
    beside = unary_union([LineString(row[k]).buffer(BESIDE, cap_style='flat') for k in ('left', 'right') if not row.get('joins')])
    on = off = gone = 0
    for tile in tiles:
        here = strip.intersection(tile.frame)
        if here.area < 0.5:
            continue
        extra = unary_union(gaps(tile, here)).intersection(beside).difference(strip)
        short = tile.road().intersection(here)
        if extra.area < 3 and short.area < 3:
            even(tile, here, flag)
            continue
        gone += (count := spare(tile, strip.buffer(0.1)))
        on, off = on + short.area, off + extra.area
        for g in parts(extra):
            if g.area > 0.2:
                tile.shape(add=g.buffer(0.06, join_style='mitre'))
        tile.shape(cut=strip, flag=flag)
        even(tile, here, flag)
        tile.changed |= count > 0
    return on, off, gone


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    for name, at in FALSE.items():
        for tile in tiles:
            for g in parts(tile.frame.difference(tile.road())):
                if g.contains(points(at)) and g.area < 60:
                    print(f'{name}: {g.area:.0f} m2 paved that were no island')
                    tile.shape(add=g.buffer(0.06, join_style='mitre'))
    for row in json.loads(STRIPS.read_text()):
        on, off, gone = lay(tiles, row)
        print(f"{row['name']}: {on:.0f} m2 of island, {off:.0f} m2 paved, {gone} lines and cars gone")
    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main()
