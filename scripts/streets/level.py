"""Lays the ground under the streets the way the laser saw it.

    pip install numpy scipy opencv-python-headless shapely triangle
    python3 scripts/streets/level.py ground25.npy     # after twolane.py, before ramps.py

That file is the scan's ground, four pixels to the metre, in metres, and nothing where no ray came through. The first
survey levelled the ground across each street it knew, from a profile along its middle. Since then streets were moved,
made wider or added, and in the hills their edges climbed a bank or hung over one. Here every corner of the 3 m grid that
a street or a lot lies on goes to where the asphalt fits the scan best, all of them at once. Then a street leans into its
bends as it really does, and the banks beside it begin where it ends. Bridges, creeks and the freeway keep their ground.
It can be run again: then it changes next to nothing.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import sparse
from scipy.sparse.linalg import cg
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from creeks import pack  # noqa: E402
from earth import PLACES  # noqa: E402
from medians import TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402

CURB, DEEP, CROWN, ROUND = 15, 0.13, 0.02, 3.6
"""How the asphalt lies on the ground, as in pavement.ts: a full curb in the file and how far it steps down there, and
how much higher the asphalt gets with each metre from its edge, for so many metres."""
BESIDE, LIGHT = 3.0, 0.12
"""Metres of ground beside the asphalt that count too, but only so much."""
STAY, EVEN = 0.004, 0.02
"""How hard a corner holds on to where it was, and to moving like its neighbours."""
FAR = 2.5
"""Metres. Where the scan is further from the ground than this it saw something else, or something was built since."""
SURE = 0.06
"""Metres. What lies further off than this once the ground fits counts less and less: leaves, cars and curbs."""
BANK, DECK, EDGE = 5.0, 14.0, 4.0
"""Metres around the middle of a creek, around a bridge and beside the freeway where the ground stays."""
TORN = 'Woodbury Highlands'
"""The scan has this hill as it was when it was being built on."""


def curbs(x, z):
    """How much of a curb's step the asphalt goes down at each place: like the nearest points of its edge, as in the tiles."""
    at, low = [], []
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        tile = Tile(path)
        for c, _, curb in tile.rings:
            at.append(c + tile.org)
            low.append(curb)
    d, k = cKDTree(np.vstack(at)).query(np.column_stack([x, z]), 6, workers=-1)
    w = 1 / (d + 0.5) ** 2
    return (np.concatenate(low).astype(float)[k] * w).sum(1) / w.sum(1) / CURB


def kept(shape):
    """Where the ground stays as it is, as a picture like that of the asphalt."""
    out = np.zeros(shape, np.uint8)

    def dots(line):
        return np.round((np.asarray(line, float)[:, :2] - [town.WEST, town.NORTH]) / town.CELL * 16 - 8).astype(np.int32)

    def draw(line, wide):
        cv2.polylines(out, [dots(line)], False, 255, round(2 * wide / town.CELL), cv2.LINE_8, 4)

    for row in json.loads((town.PUBLIC / 'data/water.json').read_text())['creeks']:
        draw(np.reshape(row['p'], (-1, 4)), BANK)
    for road in json.loads((town.PUBLIC / 'data/roads.json').read_text()):
        if 'y' in road:
            draw(np.cumsum(np.reshape(road['p'], (-1, 2)), 0) / 10, DECK)
    for lies in town.freeway():
        for part in parts(lies.buffer(EDGE)):
            cv2.fillPoly(out, [dots(part.exterior.coords)], 255, cv2.LINE_8, 4)
    cv2.fillPoly(out, [dots(PLACES[TORN][0])], 255, cv2.LINE_8, 4)
    return out > 0


def points(path, asphalt):
    """Places on asphalt and beside it that the laser saw, how high the ground should be there, and which of them are asphalt."""
    scan = np.load(path, mmap_mode='r')
    rows, cols = asphalt.shape
    near = cv2.distanceTransform(255 - asphalt, cv2.DIST_L2, 5) * town.CELL < BESIDE
    inside = cv2.distanceTransform(asphalt, cv2.DIST_L2, 5) * town.CELL
    out = []
    for top in range(0, rows, 512):
        here = near[top:top + 512]
        part = np.zeros((here.shape[0] * 2, cols * 2), np.float32)
        seen = scan[top * 2:(top + here.shape[0]) * 2, :cols * 2]
        part[:seen.shape[0], :seen.shape[1]] = seen
        # The four pixels of the scan in each one of the asphalt's picture.
        part = part.reshape(here.shape[0], 2, cols, 2).transpose(0, 2, 1, 3)[here].reshape(-1, 4)
        part[part <= 0] = np.nan
        ok = np.isfinite(part).any(1)
        j, i = np.nonzero(here)
        out.append(np.column_stack([j[ok] + top, i[ok], np.nanmedian(part[ok], 1)]))
    j, i, y = np.vstack(out).T
    j, i = j.astype(int), i.astype(int)
    x, z = town.WEST + (i + 0.5) * town.CELL, town.NORTH + (j + 0.5) * town.CELL
    on = asphalt[j, i] > 0
    y[on] += DEEP * curbs(x[on], z[on]) - CROWN * np.minimum(ROUND, inside[j[on], i[on]])
    return x, z, y, on


def loose(ground, asphalt):
    """The corners of the grid that may move: those with asphalt in one of the four cells around them that nothing keeps."""
    rows, cols = ground.rows, ground.cols
    j, i = np.nonzero(asphalt)
    j, i = (j + 0.5) * town.CELL / ground.deep * (rows - 1), (i + 0.5) * town.CELL / ground.wide * (cols - 1)
    cell = np.zeros((rows, cols), bool)
    cell[np.minimum(j.astype(int), rows - 2), np.minimum(i.astype(int), cols - 2)] = True
    free = cell.copy()
    free[1:] |= cell[:-1]
    free[:, 1:] |= cell[:, :-1]
    free[1:, 1:] |= cell[:-1, :-1]
    j, i = np.mgrid[:rows, :cols]
    j = np.clip((j * ground.deep / (rows - 1) / town.CELL).astype(int), 0, asphalt.shape[0] - 1)
    i = np.clip((i * ground.wide / (cols - 1) / town.CELL).astype(int), 0, asphalt.shape[1] - 1)
    return (free & ~kept(asphalt.shape)[j, i]).ravel()


def bends(free, number, rows, cols):
    """How far each corner moves off the line between its neighbours, both ways of the grid, for all that may move."""
    where, out = np.arange(rows * cols), []
    for step, along, size in ((1, where % cols, cols), (cols, where // cols, rows)):
        mid = np.flatnonzero((along > 0) & (along < size - 1))
        mid = mid[free[mid] | free[mid - step] | free[mid + step]]
        # What stays has no number, and does not move.
        row, corner = np.tile(np.arange(len(mid)), 3), np.concatenate([mid - step, mid, mid + step])
        share, moves = np.repeat([1.0, -2.0, 1.0], len(mid)), free[corner]
        out.append(sparse.csr_matrix((share[moves], (row[moves], number[corner[moves]])), (len(mid), free.sum())))
    return sparse.vstack(out)


def main(path):
    ground, asphalt = town.Ground(), town.asphalt()
    rows, cols = ground.rows, ground.cols
    old = ground.heights.astype(float).ravel()
    free = loose(ground, asphalt)
    number, count = np.cumsum(free) - 1, int(free.sum())

    # Each place takes its height from the four corners of its cell.
    x, z, y, on = points(path, asphalt)
    u, v = (x - ground.west) / ground.wide * (cols - 1), (z - ground.north) / ground.deep * (rows - 1)
    i, j = np.clip(u.astype(int), 0, cols - 2), np.clip(v.astype(int), 0, rows - 2)
    u, v = u - i, v - j
    corner = (j * cols + i)[:, None] + [0, 1, cols, cols + 1]
    share = np.stack([(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], 1)
    off = y - (old[corner] * share).sum(1)
    use = free[corner].any(1) & (abs(off) < FAR)
    corner, share, off, on = corner[use], share[use], off[use], on[use]
    moves = free[corner]
    take = sparse.csr_matrix((share[moves], (np.nonzero(moves)[0], number[corner[moves]])), (len(off), count))

    bent = bends(free, number, rows, cols)
    hold = EVEN * (bent.T @ bent) + sparse.diags(np.full(count, STAY))
    # A cell of the grid is nine square metres.
    much = np.where(on, 1.0, LIGHT) / 9
    weight, move = much / (1 + (off / 0.5) ** 2), np.zeros(count)
    for _ in range(6):
        pull = take.T @ sparse.diags(weight)
        fit = pull @ take + hold
        move, _ = cg(fit, pull @ off, move, rtol=1e-6, maxiter=800, M=sparse.diags(1 / fit.diagonal()))
        left = off - take @ move
        weight = much / (1 + (left / SURE) ** 2)

    print(f'{(abs(move) > 0.05).sum()} of {count} corners moved more than 5 cm, {move.min():.2f} to {move.max():.2f} m')
    was, now = (np.quantile(abs(d[on]), [0.5, 0.9, 0.99]) * 100 for d in (off, left))
    print('asphalt off the scan, half of it, 90 and 99% of it by less than', *was.round(1), 'cm before and', *now.round(1), 'cm now')
    ground.heights = old.reshape(rows, cols).astype(np.float32)
    ground.heights.ravel()[free] += move.astype(np.float32)
    pack(ground)


if __name__ == '__main__':
    main(sys.argv[1])
