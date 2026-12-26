"""Lays streets back on the ground where the first survey had them at the wrong height.

    pip install numpy scipy opencv-python-headless shapely
    python3 scripts/streets/settle.py ground16.png

That picture is the scan's ground, a pixel for each metre, in centimetres. The first survey levelled the ground across
every street, from a profile along its middle. Where trees or parked cars hid the end of a driveway from the laser the
profile went astray, and the driveway with it: one ran 6.6 m up a ridge that is not there. And where `earth.py` took
asphalt away, the ground was still level for it. Those places get the scan's own ground, level only across the streets
that are left. It can be run again: then it changes nothing.
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import shapely
from scipy.ndimage import gaussian_filter, map_coordinates, median_filter
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from creeks import pack  # noqa: E402
from earth import PLACES  # noqa: E402

VERGE = 2.2
"""Metres beside the asphalt where the ground is level with it."""
BANK = 3.6
"""Metres from there to the ground as it is."""
FADE = 7.0
"""Metres over which a place gives way to the ground around it."""
NEAR = 8.0
"""Metres on either side of a street that hangs or is buried."""
TORN = 'Woodbury Highlands'
"""The scan has this hill full of pits and heaps, from the days when it was being built on."""
PIT = 31

# Streets at the wrong height, by a line along each of them.
ASTRAY = {
    'a driveway on Sierra Vista Way': [(1066, -1086), (1065, -1110), (1068, -1130), (1075, -1144)],
    'the lane between Paseo del Rio and Corte Royal': [(-583, 1700), (-566, 1697), (-545, 1693)],
    'the end of a driveway off Oleander Drive': [(-2512, -1412), (-2509, -1396), (-2506, -1385)],
    'the end of a driveway off Moraga Road': [(145, 802), (160, 798), (177, 796)],
    'the end of a driveway on Rimrock Road': [(-49, 800), (-47, 792), (-46, 782)],
    'the top of Brown Avenue': [(1152, -1702), (1157, -1710), (1163, -1719)],
    'the end of a driveway on Via Magdalena': [(-2048, -944), (-2042, -937), (-2037, -930)],
    'the end of a driveway off Old Jonas Hill Road': [(302, 1528), (310, 1527)],
}


def smooth(t):
    return t * t * (3 - 2 * t)


def main(path):
    scan = cv2.imread(path, cv2.IMREAD_UNCHANGED).astype(np.float32) / 100
    ground = town.Ground()
    h = ground.heights.astype(float)
    asphalt = town.asphalt()
    for name, shape in {**{k: Polygon(v[0]).buffer(0) for k, v in PLACES.items()}, **{k: LineString(v).buffer(NEAR) for k, v in ASTRAY.items()}}.items():
        far = FADE + 12
        west, north, east, south = np.array(shape.bounds) + [-far, -far, far, far]
        # The corners of the grid that it can move.
        i0, i1 = np.clip(np.array([west - ground.west, east - ground.west]) / ground.wide * (ground.cols - 1), 0, ground.cols - 1).astype(int)
        j0, j1 = np.clip(np.array([north - ground.north, south - ground.north]) / ground.deep * (ground.rows - 1), 0, ground.rows - 1).astype(int)
        i, j = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
        x, z = ground.west + i * ground.wide / (ground.cols - 1), ground.north + j * ground.deep / (ground.rows - 1)
        share = smooth(np.clip(1 - shapely.distance(shape, shapely.points(x, z)) / FADE, 0, 1))

        a0, b0 = int(max(west - town.WEST, 0)), int(max(north - town.NORTH, 0))
        part = scan[b0:int(south - town.NORTH) + 2, a0:int(east - town.WEST) + 2]
        part = gaussian_filter(median_filter(part, PIT if name == TORN else 3), 1.25)
        true = lambda x, z: map_coordinates(part, [z - town.NORTH - b0 - 0.5, x - town.WEST - a0 - 0.5], order=1, mode='nearest')  # noqa: E731

        there = true(x, z)
        fine = asphalt[b0 * 2:b0 * 2 + part.shape[0] * 2, a0 * 2:a0 * 2 + part.shape[1] * 2] > 0
        q, p = np.nonzero(fine)
        if len(p):
            p, q = town.WEST + a0 + (p + 0.5) / 2, town.NORTH + b0 + (q + 0.5) / 2
            off, k = cKDTree(np.column_stack([p, q])).query(np.column_stack([x.ravel(), z.ravel()]))
            off, level = off.reshape(x.shape), true(p[k], q[k]).reshape(x.shape)
            there = level + (there - level) * smooth(np.clip((off - VERGE) / BANK, 0, 1))
        old = h[j, i]
        if abs(there - old)[share > 0.99].max() < 0.06:
            continue
        new = old + (there - old) * share
        moved = np.where(share > 0, new - old, 0)
        h[j, i] = new
        print(f'{name}: {int((abs(moved) > 0.05).sum())} corners moved, {moved.min():.1f} to {moved.max():.1f} m')
    if abs(h - ground.heights).max() < 0.05:
        return
    ground.heights = h.astype(np.float32)
    pack(ground)


if __name__ == '__main__':
    main(*sys.argv[1:])
