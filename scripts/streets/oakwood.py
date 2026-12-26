"""Mt. Diablo Boulevard by the Oakwood club: its outer lanes, their lines, and where the traffic runs.

    pip install numpy shapely triangle
    python3 scripts/streets/oakwood.py            # run once, before islands.py

The first survey took the long median there for the edge of the street and lost the outer lane on both sides for
160 m. This puts the asphalt back, 19.4 m from curb to curb, draws the lines again and gives each way its two
lanes. Everything is in metres along the street from the median's west end and across it, south positive, read
off the 2018 USGS 3DEP scan: the curbs from the height of the ground, the lines from how bright it is. The median
itself comes from `islands.py`, which needs the asphalt round it.
"""
import json

import numpy as np
from shapely import Polygon

from medians import CURB, ROOT, TILES
from patch import Tile

START, END = np.array([-2136.2, -191.8]), np.array([-1970.4, -227.8])
LENGTH = np.hypot(*(END - START))
ALONG = (END - START) / LENGTH
ACROSS = np.array([-ALONG[1], ALONG[0]])
HALF = 9.7
WALK = 6 << 5
"""Four metres of sidewalk or trail behind both curbs."""

# Style and phase as in paint.ts. The lines on both sides of the gap were there already.
LINES = [
    [1, 0, [(14.5, 7.82), (40, 7.9), (90, 8.05), (140, 8.2), (165.9, 8.22)]],
    [2, 0, [(14.2, -8.29), (40, -8.1), (90, -8), (145, -7.69)]],
    [3, 0, [(-3.6, -4.48), (14, -4.8), (60, -4.95), (110, -5), (155.6, -4.82)]],
    [3, 0, [(-3.8, 3.76), (14, 4.45), (40, 4.8), (110, 5), (150, 5), (173.8, 4.44)]],
]
# Where the old lines bend toward the median, and a bit of its curb that was taken for one.
STRAY = [(3, -1, 15, 0, 6), (3, -1, 15, -6, 0), (3, 160, 170, 0, 6), (0, 130, 156, -4, 0)]
# Metres along, then the middle of the left and the right lane, for each way.
WEST = [(176, -1.7, -5.7), (165, -2.6, -6.1), (150, -3.35, -6.35), (30, -3.4, -6.55), (14, -3.2, -6.5), (0, -2.7, -6.5), (-25, -2.8, -6.6),
        (-45, -3.7, -7), (-54, -3.7, -6.5)]
EAST = [(290, 2.7, 6.6), (180, 2.4, 6.5), (165, 2.9, 6.55), (150, 3.4, 6.6), (100, 3.35, 6.45), (30, 3.2, 6.3), (14, 2.9, 6.2), (0, 1.9, 5.8),
        (-25, 1.5, 5.6), (-37, 0.7, 5), (-54, 0, 3)]


def place(p):
    """Metres along and across to metres on the map."""
    p = np.asarray(p, float)
    return START + p[:, :1] * ALONG + p[:, 1:] * ACROSS


def paint(tile):
    lines = []
    for line in tile.t['paint']['lines']:
        c = np.cumsum(np.reshape(line[3:], (-1, 2)), 0)
        s, o = (c / 100 + tile.org - START) @ ALONG, (c / 100 + tile.org - START) @ ACROSS
        for style, a, b, low, high in STRAY:
            if line[0] == style:
                keep = ~((s > a) & (s < b) & (o > low) & (o < high))
                c, s, o = c[keep], s[keep], o[keep]
        if len(c) > 1:
            lines.append([*line[:3], *c[0].tolist(), *np.diff(c, axis=0).ravel().tolist()])
    for style, phase, p in LINES:
        c = np.round((place(p) - tile.org) * 100).astype(int)
        lines.append([style, 0, phase, *c[0].tolist(), *np.diff(c, axis=0).ravel().tolist()])
    tile.t['paint']['lines'] = lines


def lanes(road):
    p = np.cumsum(np.array(road['p'], float).reshape(-1, 2), 0) / 10
    run = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    rows = np.array(road['l'], float).reshape(4, -1)
    d = np.minimum(np.arange(rows.shape[1]) * 10.0, run[-1])
    here = np.column_stack([np.interp(d, run, v) for v in p.T]) - START
    s, middle = here @ ALONG, here @ ACROSS
    for table, right, k in (WEST, -1, 0), (EAST, 1, 2):
        table = np.array(table)[::-1]
        near = (s < table[-1, 0]) & (s > table[0, 0] - 1)
        for lane in (0, 1):
            rows[k + lane, near] = ((np.interp(s, table[:, 0], table[:, 1 + lane]) - middle) * right * 10)[near]
    road['l'] = np.round(rows).astype(int).ravel().tolist()


def main():
    street = Polygon(place([(0, -HALF), (LENGTH, -HALF), (LENGTH, HALF), (0, HALF)]))
    tile = Tile(TILES / '1_3.lft')
    tile.shape(add=street, flag=CURB | WALK)
    paint(tile)
    tile.save()
    file = ROOT / 'public/data/roads.json'
    roads = json.loads(file.read_text())
    road = next(r for r in roads if r['n'] == 'Mount Diablo Boulevard' and np.allclose(r['p'][:2], [-18410, -2553], atol=9))
    lanes(road)
    file.write_text(json.dumps(roads, separators=(',', ':')))


if __name__ == '__main__':
    main()
