"""The town's own streets and ground, as the game has them, for the scripts that need to know where they are."""

import gzip
import json
import struct
from pathlib import Path

import numpy as np

PUBLIC = Path(__file__).resolve().parents[1] / "public"


def roads():
    """The rows of roads.json, with `p` as x and z in metres. `path` is true for a trail, `over` where it leaves the ground."""
    for row in json.loads((PUBLIC / "data/roads.json").read_text()):
        line = np.cumsum(np.array(row["p"]).reshape(-1, 2), axis=0) / 10
        yield {**row, "p": line, "path": "d" in row, "over": "y" in row}


class Ground:
    """height.lft: the bare ground on a grid of about three metres. src/game/height.ts reads the same file."""

    def __init__(self):
        raw = gzip.decompress((PUBLIC / "assets/land/height.lft").read_bytes())
        self.cols, self.rows = struct.unpack("<HH", raw[4:8])
        self.west, self.north, self.wide, self.deep, low, step = struct.unpack("<6f", raw[12:36])
        # Steps from the plane through three neighbours, low bytes first.
        planes = np.frombuffer(raw, np.uint8, self.cols * self.rows * 2, 40).reshape(2, self.rows, self.cols).astype(np.int32)
        folded = planes[0] | planes[1] << 8
        steps = (folded >> 1) ^ -(folded & 1)
        self.heights = (np.cumsum(np.cumsum(steps, 0), 1) * step + low).astype(np.float32)

    def at(self, x, z):
        u = np.clip((np.asarray(x) - self.west) / self.wide * (self.cols - 1), 0, self.cols - 1.001)
        v = np.clip((np.asarray(z) - self.north) / self.deep * (self.rows - 1), 0, self.rows - 1.001)
        i, j = u.astype(int), v.astype(int)
        u, v = u - i, v - j
        near = self.heights[j, i] * (1 - u) + self.heights[j, i + 1] * u
        far = self.heights[j + 1, i] * (1 - u) + self.heights[j + 1, i + 1] * u
        return near * (1 - v) + far * v
