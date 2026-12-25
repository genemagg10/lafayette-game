"""Takes the parking deck on Golden Gate Way out of the bare ground.

    pip install numpy
    python3 scripts/streets/deck.py            # run once, on the ground as streets left it

The laser scan of 2018 calls the top of that deck ground, because you can drive onto it from the boulevard.
So the ground had a seven metre cliff of earth along the sidewalk. This lowers it round the three open
sides; src/game/deck.ts builds the walls, and a floor over the gap behind them.
"""
import gzip
import struct
from pathlib import Path

import numpy as np

PATH = Path(__file__).resolve().parents[2] / 'public/assets/land/height.lft'
# The street front, then the east side with its step, then the west side: from, to, with the deck on the left.
FRONT = ((885.3, -422.4), (937.1, -425.5))
EAST = [((937.1, -425.5), (936.6, -437.2)), ((936.6, -437.2), (932.4, -437.4)), ((932.4, -437.4), (931.9, -446.5))]
WEST = ((884.7, -440.5), (885.3, -422.4))
# A cell of the ground is three metres, so nothing nearer than this to a wall may be up on the deck.
CLEAR = 3.3


def inside(p, q, x, z):
    """Metres to the deck's side of the line from p to q, and how far along it."""
    ux, uz = q[0] - p[0], q[1] - p[1]
    n = np.hypot(ux, uz)
    return ((x - p[0]) * uz - (z - p[1]) * ux) / n, ((x - p[0]) * ux + (z - p[1]) * uz) / n, n


raw = gzip.decompress(PATH.read_bytes())
cols, rows = struct.unpack('<HH', raw[4:8])
west, north, wide, deep, low, step = struct.unpack('<6f', raw[12:36])
size = cols * rows
planes = np.frombuffer(raw, np.uint8, size * 2, 40).reshape(2, rows, cols).astype(np.int64)
folded = planes[0] | planes[1] << 8
steps = (folded >> 1) ^ -(folded & 1)
grid = np.cumsum(np.cumsum(steps, 0), 1)
was = grid.copy()
xs, zs = west + np.arange(cols) * wide / (cols - 1), north + np.arange(rows) * deep / (rows - 1)
col = lambda x: int(np.argmin(np.abs(xs - x)))
for j in np.flatnonzero((zs > -452) & (zs < -415)):
    for i in np.flatnonzero((xs > 875) & (xs < 948)):
        x, z = xs[i], zs[j]
        lows = []
        off, along, n = inside(*FRONT, x, z)
        if off < CLEAR and -8 < along < n + 6:
            lows.append(was[int(np.argmin(np.abs(zs + 417.5))), i])
        for side in EAST:
            off, along, n = inside(*side, x, z)
            if off < CLEAR and off > -9 and -1 < along < n + 1:
                lows.append(was[j, col(943.5)])
        off, along, n = inside(*WEST, x, z)
        if off < CLEAR and off > -9 and 0 < along < n + 1:
            lows.append(was[j, col(878)])
        if lows:
            grid[j, i] = min(grid[j, i], *lows)
print('points lowered', int((grid != was).sum()), 'most', round(float((was - grid).max() * step), 1), 'm')
back = np.diff(np.diff(grid, axis=0, prepend=0), axis=1, prepend=0)
folded = (back << 1) ^ (back >> 63)
assert 0 <= folded.min() and folded.max() < 65536
body = np.stack([folded & 255, folded >> 8]).astype(np.uint8).tobytes()
PATH.write_bytes(gzip.compress(raw[:40] + body + raw[40 + size * 2:], 9, mtime=0))
print(PATH.stat().st_size, 'bytes')
