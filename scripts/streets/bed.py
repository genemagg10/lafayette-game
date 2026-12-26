"""Keeps the ground under the asphalt of Highway 24.

    python3 scripts/streets/bed.py          # after spans.py, safe to run again

The ground is a grid of 3 m cells, and beside a cut, a bank or the bed of the tracks a cell takes its height from both.
Then the hill comes through the road. This lowers the corners of such cells, as little as it takes, and leaves alone
what a street lies on.
"""
import gzip
import json

import numpy as np
import shapely
from creeks import pack
from spans import CORNER, FILE, Road, areas
from town import Ground, off_street

DEEP = 0.03
"""Metres that the ground stays below the asphalt."""
ROUND = 0.02
NEAR = 4.5
"""Metres from a street within which the ground is that street's own."""


def main():
    road, ground = Road(json.loads(gzip.decompress(FILE.read_bytes()))['tiles']), Ground()
    lies = areas(shapely.union_all(road.faces[road.deck == 0], grid_size=1))
    shapely.prepare(lies)
    x0, z0, x1, z1 = (np.array(lies.bounds) / 100 + [*CORNER, *CORNER]).round()
    places = []
    for x in np.arange(x0, x1, 0.75):
        p = np.column_stack([np.full(round((z1 - z0) / 0.75), x), z0 + np.arange(round((z1 - z0) / 0.75)) * 0.75])
        places.append(p[shapely.contains_xy(lies, *((p - CORNER) * 100).T)])
    p = np.vstack([*places, shapely.get_coordinates(lies) / 100 + CORNER])
    y = road.at(p)
    p, y = p[~np.isnan(y)], y[~np.isnan(y)] - DEEP
    u, v = (p[:, 0] - ground.west) / ground.wide * (ground.cols - 1), (p[:, 1] - ground.north) / ground.deep * (ground.rows - 1)
    i, j = np.clip(u.astype(int), 0, ground.cols - 2), np.clip(v.astype(int), 0, ground.rows - 2)
    u, v = u - i, v - j
    corner = np.stack([j * ground.cols + i, j * ground.cols + i + 1, (j + 1) * ground.cols + i, (j + 1) * ground.cols + i + 1], 1)
    share = np.stack([(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], 1)
    used = np.unique(corner)
    free = np.zeros(ground.cols * ground.rows, bool)
    free[used] = off_street(ground.west + used % ground.cols * ground.wide / (ground.cols - 1), ground.north + used // ground.cols * ground.deep / (ground.rows - 1)) > NEAR
    loose = share * free[corner]
    h = ground.heights.astype(float).ravel()
    before = h.copy()
    # The file rounds heights, so what a run has left behind is not worth another one.
    todo = ((h[corner] * share).sum(1) - y > ROUND) & (loose.max(1) > 0.3)
    for _ in range(200):
        over = (h[corner] * share).sum(1) - y
        bad = todo & (over > 0.004)
        if not bad.any():
            break
        by = np.zeros(len(h))
        np.maximum.at(by, corner[bad].ravel(), (over[bad, None] * loose[bad] / (loose[bad] ** 2).sum(1)[:, None]).ravel())
        h -= by * 0.8
    moved = before - h
    if not moved.any():
        print('No ground comes through the freeway')
        return
    print(int((moved > 0.005).sum()), 'corners of the grid are lower, by', round(float(np.median(moved[moved > 0.005])), 2), 'm, at most', round(float(moved.max()), 2), 'm')
    ground.heights = h.reshape(ground.rows, ground.cols).astype(np.float32)
    pack(ground)


if __name__ == '__main__':
    main()
