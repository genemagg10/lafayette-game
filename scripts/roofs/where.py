"""Where things are: the game's data, the scratch folder for the evidence, and the game's own ground."""

import json
import math
import os
import struct
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parents[2] / 'public' / 'data'
WORK = Path(os.environ.get('ROOFS', 'roofs-work')).resolve()
WORK.mkdir(parents=True, exist_ok=True)

meta = json.loads((DATA / 'meta.json').read_text())
LAT, LON = meta['origin']['lat'], meta['origin']['lon']
M_LAT = 111320
M_LON = M_LAT * math.cos(math.radians(LAT))

_raw = (DATA / 'terrain.bin').read_bytes()
_cols, _rows = struct.unpack('<II', _raw[4:12])
_ox, _oz, _sx, _sz = struct.unpack('<4f', _raw[12:28])
_heights = np.frombuffer(_raw, '<i2', _cols * _rows, 44).reshape(_rows, _cols) / 10


def ground(x, z):
    """Height of the game's terrain, which agrees with the scan's bare earth to a few centimetres."""
    fx = np.clip((np.asarray(x) - _ox) / _sx * (_cols - 1), 0, _cols - 1.001)
    fz = np.clip((np.asarray(z) - _oz) / _sz * (_rows - 1), 0, _rows - 1.001)
    i, j = fx.astype(int), fz.astype(int)
    u, v = fx - i, fz - j
    top = _heights[j, i] * (1 - u) + _heights[j, i + 1] * u
    low = _heights[j + 1, i] * (1 - u) + _heights[j + 1, i + 1] * u
    return top * (1 - v) + low * v
