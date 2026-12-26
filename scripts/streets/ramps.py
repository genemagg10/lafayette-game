"""Where a freeway ramp comes down to a street, the two meet as one road.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/ramps.py

The streets and the freeway were surveyed apart. Where their asphalt touches, the streets still had a curb and
a sidewalk along their edge, laid across the foot of the ramp. This takes those away and brings the edge to the
height of the ramp. Neither side counts as an edge there any more, so no dirt lies along it. It can be run again.
"""
import gzip
import json
import sys
from pathlib import Path

import numpy as np
import triangle
from scipy.spatial import cKDTree
from shapely import get_coordinates, intersects, polygons

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import OX, OZ, SEAM, SIDE, TILES, read, rings, write  # noqa: E402

DEEP = 0.13
"""How far below the ground a gutter lies: 15 in the file, as in pavement.ts."""
INSIDE = 40
"""Two metres from the edge, in the steps of five centimetres of the file: too far in for dirt."""


class Ramps:
    """The freeway's pavement where it lies on the ground."""

    def __init__(self):
        points, faces, at = [], [], 0
        for tile in json.loads(gzip.decompress((TILES / 'freeway.lft').read_bytes()))['tiles']:
            for part in tile['parts']:
                if part['deck']:
                    continue
                points.append(np.cumsum(np.reshape(part['v'], (-1, 3)), 0) / 100 + [OX, OZ, 0])
                faces.append(np.cumsum(part['t']).reshape(-1, 3) + at)
                at += len(points[-1])
        self.corners = np.vstack(points)[np.vstack(faces)]
        self.near = cKDTree(self.corners[:, :, :2].mean(1))

    def at(self, p):
        """Its height at each place, or nan beside it."""
        _, k = self.near.query(p, k=16)
        a, b, c = np.moveaxis(self.corners[k], 2, 0)
        x, z = p[:, :1], p[:, 1:]
        with np.errstate(divide='ignore', invalid='ignore'):
            den = (b[..., 1] - c[..., 1]) * (a[..., 0] - c[..., 0]) + (c[..., 0] - b[..., 0]) * (a[..., 1] - c[..., 1])
            u = ((b[..., 1] - c[..., 1]) * (x - c[..., 0]) + (c[..., 0] - b[..., 0]) * (z - c[..., 1])) / den
            v = ((c[..., 1] - a[..., 1]) * (x - c[..., 0]) + (a[..., 0] - c[..., 0]) * (z - c[..., 1])) / den
            w = 1 - u - v
            y = np.where((u > -1e-3) & (v > -1e-3) & (w > -1e-3), u * a[..., 2] + v * b[..., 2] + w * c[..., 2], -np.inf)
        most = y.max(1)
        return np.where(np.isfinite(most), most, np.nan)


def carve(hole):
    """Takes the ramps' pavement away inside a shape, for a street to lie there."""
    path = TILES / 'freeway.lft'
    file = json.loads(gzip.decompress(path.read_bytes()))
    for tile in file['tiles']:
        for part in tile['parts']:
            v = np.cumsum(np.reshape(part['v'], (-1, 3)), 0)
            tri = np.cumsum(part['t']).reshape(-1, 3)
            faces = polygons((v[:, :2] / 100 + [OX, OZ])[tri])
            hit = intersects(faces, hole)
            if part['deck'] or not hit.any():
                continue
            held = np.column_stack([v, part['e'], part['c']])
            rows, known, new = held.tolist(), {tuple(q): k for k, q in enumerate(v[:, :2].tolist())}, []
            for t, left in zip(tri[hit], [f.difference(hole) for f in faces[hit]]):
                for g in getattr(left, 'geoms', [left]):
                    if g.geom_type != 'Polygon' or g.area < 0.01:
                        continue
                    c = get_coordinates(g.exterior)[:-1]
                    n = np.arange(len(c))
                    mesh = triangle.triangulate(dict(vertices=c, segments=np.column_stack([n, np.roll(n, -1)])), 'p')
                    q = np.round((mesh['vertices'] - [OX, OZ]) * 100)
                    # Height, edge and tone as they were at each place in the old triangle.
                    share = np.linalg.solve(np.vstack([held[t, :2].T, np.ones(3)]), np.vstack([q.T, np.ones(len(q))]))
                    at = []
                    for spot, rest in zip(q.astype(int).tolist(), np.round(share.T @ held[t, 2:]).astype(int).tolist()):
                        if tuple(spot) not in known:
                            known[tuple(spot)] = len(rows)
                            rows.append(spot + rest)
                        at.append(known[tuple(spot)])
                    new += np.array(at)[mesh['triangles']].tolist()
            rows, tri = np.array(rows).astype(int), np.vstack([tri[~hit], np.array(new).reshape(-1, 3)]).astype(int)
            # Only the corners that are still in use, in their old order.
            used, tri = np.unique(tri, return_inverse=True)
            rows = rows[used]
            part['v'] = np.diff(rows[:, :3], axis=0, prepend=0).ravel().tolist()
            part['e'], part['c'] = rows[:, 3].tolist(), rows[:, 4].tolist()
            part['t'] = np.diff(tri.ravel(), prepend=0).tolist()
    path.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))


def blend():
    """Where a ramp lies against a street, its points are no longer at an edge."""
    path = TILES / 'freeway.lft'
    file = json.loads(gzip.decompress(path.read_bytes()))
    for tile in file['tiles']:
        for part in tile['parts']:
            if not part['deck']:
                x, z = (np.cumsum(np.reshape(part['v'], (-1, 3)), 0)[:, :2] / 100 + [OX, OZ]).T
                part['e'] = np.where(town.off_street(x, z) < 0.3, np.maximum(part['e'], INSIDE), part['e']).tolist()
    path.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))


def outward(c):
    e = np.roll(c, -1, 0) - np.roll(c, 1, 0)
    return np.column_stack([e[:, 1], -e[:, 0]]) / np.maximum(np.hypot(*e.T), 1e-6)[:, None]


def main():
    ramps, ground = Ramps(), town.Ground()
    count = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        i, j = map(int, path.stem.split('_'))
        t = read(path)
        v = t['v'] + [OX + i * SIDE, OZ + j * SIDE]
        flags, curb, edge = t['flags'].copy(), t['curb'].copy(), t['edge'].copy()
        for r in rings(t):
            c, n = v[r], outward(v[r])
            high = np.full(len(r), np.nan)
            for d in (0.9, 0.6, 0.3, 0):
                y = ramps.at(c + n * d)
                high = np.where(np.isnan(y), high, y)
            on = ~np.isnan(high)
            flags[r[on]] = SEAM
            curb[r[on]] = np.clip(np.round((ground.at(*c[on].T) - high[on]) / DEEP * 15), 0, 45)
            edge[r[on]] = INSIDE
            count += on.sum()
        if (flags != t['flags']).any() or (curb != t['curb']).any() or (edge != t['edge']).any():
            t['flags'], t['curb'], t['edge'] = flags, curb, edge
            write(path, t)
    blend()
    print(count, 'points of the streets lie against a ramp')


if __name__ == '__main__':
    main()
