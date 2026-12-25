#!/usr/bin/env python3
"""Take survey spikes and stray mounds out of the elevation grid, ahead of time.

The game used to do this on every visit, which held the title back by most of a second on a phone.
Run it last, after resample-dem.py and settle-water.py. The header records that it has run, so
running it again changes nothing.

    python3 scripts/ease-terrain.py
"""

import struct
from pathlib import Path

import numpy as np

TERRAIN = Path(__file__).resolve().parent.parent / 'public' / 'data' / 'terrain.bin'
EASED = 40  # Header bytes 40 to 43: 1 once the grid has been eased.
F_WATER = 1


def ease(heights: np.ndarray, wet: np.ndarray, rad: int, limit: float, keep: float) -> np.ndarray:
    """Pull a cell that stands more than `limit` metres off the median of its neighbours toward it."""
    size = 2 * rad + 1
    windows = np.lib.stride_tricks.sliding_window_view(heights, (size, size))
    around = np.delete(windows.reshape(*windows.shape[:2], -1), size * size // 2, axis=2)
    half = around.shape[2] // 2
    ranked = np.partition(around, (half - 1, half), axis=2)
    middle = (ranked[..., half - 1] + ranked[..., half]) / 2 if rad == 1 else ranked[..., half]
    inner = heights[rad:-rad, rad:-rad]
    odd = (np.abs(inner - middle) > limit) & ~wet[rad:-rad, rad:-rad]
    out = heights.copy()
    out[rad:-rad, rad:-rad] = np.where(odd, inner * keep + middle * (1 - keep), inner)
    return out


def main() -> None:
    raw = bytearray(TERRAIN.read_bytes())
    if struct.unpack_from('<I', raw, EASED)[0]:
        print('already eased')
        return
    cols, rows = struct.unpack_from('<II', raw, 4)
    count = cols * rows
    before = np.frombuffer(raw, '<i2', count, 44).reshape(rows, cols) / 10
    wet = (np.frombuffer(raw, 'u1', count, 44 + count * 2).reshape(rows, cols) & F_WATER) > 0

    # USGS cells sometimes spike one sample above the neighbours. A real slope under about 8 m per
    # cell is left alone, and so is the water.
    heights = ease(before, wet, 1, 8, 0.4)
    # A smooth pyramid clears that test on every cell. The wider window catches it, while a steady
    # hillside stays, because its median already sits on the slope.
    for _ in range(2):
        heights = ease(heights, wet, 3, 12, 0.25)

    raw[44 : 44 + count * 2] = np.round(heights * 10).astype('<i2').tobytes()
    struct.pack_into('<I', raw, EASED, 1)
    TERRAIN.write_bytes(raw)
    print(f'{int((np.abs(heights - before) > 0.05).sum())} of {count} cells eased')


if __name__ == '__main__':
    main()
