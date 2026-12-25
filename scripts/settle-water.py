#!/usr/bin/env python3
"""Lower the reservoir to the shoreline that the 1 m DEM shows.

bake-map.mjs takes the surface from OpenStreetMap's elevation tag (139 m). resample-dem.py then
replaces the land with the 1 m USGS survey, where the water stood near 134.7 m, so the banks
ended up under a flat sheet of water. Run this after resample-dem.py. Running it twice is safe.

    python3 scripts/settle-water.py
"""

import json
import struct
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parent.parent / 'public' / 'data'
DEPTH = 2.4
F_WATER = 1


def main() -> None:
    raw = bytearray((DATA / 'terrain.bin').read_bytes())
    cols, rows = struct.unpack_from('<II', raw, 4)
    (level,) = struct.unpack_from('<f', raw, 36)
    count = cols * rows
    heights = np.frombuffer(raw, '<i2', count, 44).reshape(rows, cols).copy()
    wet = (np.frombuffer(raw, 'u1', count, 44 + count * 2).reshape(rows, cols) & F_WATER) > 0

    bed = wet & (np.abs(heights / 10 - (level - DEPTH)) < 0.06)
    shore = np.zeros_like(bed)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            shore |= np.roll(bed, (dj, di), (0, 1))
    settled = round(float(np.percentile(heights[shore & ~wet] / 10, 5)), 1)
    print(f'reservoir {level:.1f} m -> {settled:.1f} m, {int(bed.sum())} cells')

    heights[bed] = round((settled - DEPTH) * 10)
    raw[44 : 44 + count * 2] = heights.astype('<i2').tobytes()
    struct.pack_into('<f', raw, 36, settled)
    (DATA / 'terrain.bin').write_bytes(raw)

    meta = json.loads((DATA / 'meta.json').read_text())
    meta['terrain']['waterLevel'] = settled
    (DATA / 'meta.json').write_text(json.dumps(meta, separators=(',', ':')))

    water = json.loads((DATA / 'water.json').read_text())
    for body in water['bodies']:
        if abs(body['level'] - level) < 0.06:
            body['level'] = settled
    (DATA / 'water.json').write_text(json.dumps(water, separators=(',', ':')))


if __name__ == '__main__':
    main()
