"""Street corners, islands and sidewalks that the survey took for asphalt, and corners that it cut off.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/corners.py          # after curbs.py, before marks.py

Where a sidewalk is of the same gray as the street, only its height tells them apart: a curb is a step of 8 to 15 cm.
`corners.json` has one row for each place where the 2018 scan shows such a step in the middle of our asphalt:

    curb   the line of the curb's face with the road on its right, x and z in metres. Both ends lie past the edge of
           our asphalt. What is left of it goes.
    ring   or the outline of an island, or of the whole corner
    pave   or the outline of a place where the asphalt reaches farther than ours. The edge keeps its curb
    gaps   with `curb`: where a drive leaves the street, from and to in metres along the line
    walk   how wide the sidewalk behind the curb is. 5 is concrete all over, 0 is bare ground
    ramp   the place lies on the pavement of a freeway ramp, which makes room for it

It can be run again: then there is nothing left to cut.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import LineString, Polygon
from shapely.ops import substring, unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, TILES  # noqa: E402
from patch import WIDE, Tile, parts  # noqa: E402
from ramps import Ramps, carve  # noqa: E402

CORNERS = Path(__file__).with_name('corners.json')
MOST = 900
"""Square metres. A larger piece to the left of a line is a street or a lot, and the line does not reach the edge."""
STEP = 0.5
"""How far apart the places along a line are that tell its two sides apart."""
LEAST = 0.3
"""Smaller pieces are left alone."""


def beside(line, side):
    """Places a hand's breadth beside a line: on its left if `side` is 1, on its right if it is -1."""
    s = np.arange(STEP / 2, line.length, STEP)
    p = shapely.get_coordinates(line.interpolate(s))
    way = shapely.get_coordinates(line.interpolate(s + 0.05)) - shapely.get_coordinates(line.interpolate(s - 0.05))
    way /= np.hypot(*way.T)[:, None]
    return shapely.points(p + side * 0.15 * np.column_stack([way[:, 1], -way[:, 0]]))


def behind(road, row):
    """The pieces of asphalt behind the curb of a row."""
    if 'ring' in row:
        return parts(road.intersection(Polygon(np.reshape(row['ring'], (-1, 2)))))
    line = LineString(np.reshape(row['curb'], (-1, 2)))
    pieces = parts(road.intersection(line.buffer(60)).difference(line.buffer(0.01, cap_style='flat')))
    left, right = (np.array([shapely.contains(g, beside(line, side)).sum() for g in pieces]) for side in (1, -1))
    out = [g for g, a, b in zip(pieces, left, right) if a > b]
    for g in out:
        assert g.area < MOST, f"{row['name']}: the curb at {row['curb'][:2]} does not reach the edge of the asphalt"
    stay = []
    for a, b in np.reshape(row.get('gaps', []), (-1, 2)):
        stay.append(substring(line, a, b).buffer(60, single_sided=True, cap_style='flat'))
        stay.append(substring(line, a, b).buffer(-60, single_sided=True, cap_style='flat'))
    return parts(unary_union(out).difference(unary_union(stay))) if stay else out


def pave(tiles, shape):
    """Asphalt to the edge of a shape, in square metres."""
    more = 0
    for tile in [tile for tile in tiles if tile.frame.intersects(shape)]:
        bare = [g for g in parts(shape.intersection(tile.frame).difference(tile.road())) if g.buffer(-0.1).area > LEAST]
        if bare:
            tile.shape(add=unary_union([g.buffer(0.03, join_style='mitre') for g in bare]).intersection(tile.frame), flag=None)
            more += sum(g.area for g in bare)
    return more


def main():
    # What is missing comes first: a curb may run along the edge of it.
    rows = sorted(json.loads(CORNERS.read_text()), key=lambda row: 'pave' not in row)
    more = 0
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    ramps, gone = unary_union(shapely.buffer(shapely.polygons(Ramps().corners[:, :, :2]), 0.01, quad_segs=1)), 0
    for row in rows:
        if 'pave' in row:
            more += pave(tiles, Polygon(np.reshape(row['pave'], (-1, 2))))
            continue
        shape = Polygon(np.reshape(row['ring'], (-1, 2))) if 'ring' in row else LineString(np.reshape(row['curb'], (-1, 2)))
        here = [tile for tile in tiles if tile.frame.intersects(shape)]
        if row.get('ramp') and ramps.intersection(shape).area > 1:
            foot = shape.convex_hull.buffer(0.9, quad_segs=2)
            carve(foot)
            for tile in here:
                tile.shape(add=foot.buffer(0.06, join_style='mitre'))
        flag = CURB | int(np.searchsorted(WIDE, row['walk'])) << 5
        for tile in here:
            cut = [g for g in behind(tile.road(), row) if g.buffer(-0.1).area > LEAST]
            if cut:
                tile.shape(cut=unary_union([g.buffer(0.02, join_style='mitre') for g in cut]), flag=flag)
                gone += sum(g.area for g in cut)
                print('  %s: %.0f m2 at %.0f %.0f' % (row['name'], sum(g.area for g in cut), *cut[0].representative_point().coords[0]))
    print('%.0f m2 of asphalt are sidewalk and island now, %.0f m2 are new, %d tiles changed' % (gone, more, sum([tile.save() for tile in tiles])))


if __name__ == '__main__':
    main()
