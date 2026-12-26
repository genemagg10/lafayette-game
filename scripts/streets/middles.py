"""Give narrow streets and ramps a middle.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/middles.py

The mesh knows at each point how far the edge of the asphalt is, and the game draws dirt along an edge that has
no curb. Where a street is narrow, some triangles reached from one edge to the other with no point between
them, so they counted as edge all over and came out brown. This puts a point halfway along every side that
crosses the pavement like that. Run again, it finds nothing left to do.
"""
import gzip
import json

import numpy as np
from shapely import STRtree, linestrings, points

from medians import TILES, read, write

EDGE = 6
"""In steps of five centimetres: closer than this is at the edge."""
SHORT = 1.0


def split(xz, tri, edge):
    """
    New points for sides that run from edge to edge: the two ends of each, the triangles that use them, and how
    far from the edge they are.
    """
    sides = np.sort(tri[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
    keys, back, times = np.unique(sides, axis=0, return_inverse=True, return_counts=True)
    a, b = keys.T
    rim = keys[times == 1]
    cross = (times == 2) & (edge[a] < EDGE) & (edge[b] < EDGE) & (np.hypot(*(xz[a] - xz[b]).T) > SHORT)
    away = np.zeros(len(keys), int)
    away[cross] = far((xz[a] + xz[b])[cross] / 2, xz, rim)
    cross &= away >= EDGE
    number = np.where(cross, np.cumsum(cross) - 1 + len(xz), -1)
    mids = number[back.reshape(-1, 3)]
    out = [tri[(mids < 0).all(1)]]
    for t, m in zip(tri, mids):
        cut = [k for k in range(3) if m[k] >= 0]
        if not cut:
            continue
        if len(cut) == 3:
            out.append([[t[0], m[0], m[2]], [m[0], t[1], m[1]], [m[2], m[1], t[2]], [m[0], m[1], m[2]]])
        elif len(cut) == 2:
            # Turn it so the side left whole runs from the third corner to the first.
            k = (next(q for q in range(3) if m[q] < 0) + 1) % 3
            p, q, r = t[k], t[(k + 1) % 3], t[(k + 2) % 3]
            u, w = m[k], m[(k + 1) % 3]
            out.append([[u, q, w], [p, u, w], [p, w, r]])
        else:
            k = cut[0]
            p, q, r = t[k], t[(k + 1) % 3], t[(k + 2) % 3]
            out.append([[p, m[k], r], [m[k], q, r]])
    return keys[cross], np.vstack([np.reshape(o, (-1, 3)) for o in out if len(o)]), away[cross]


def far(p, xz, rim):
    """How far each new point is from the edge of the pavement, in the file's steps."""
    lines = linestrings(xz[rim])
    _, d = STRtree(lines).query_nearest(points(p), return_distance=True, all_matches=False)
    return np.minimum(np.round(d * 20), 255).astype(int)


def main():
    added = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        t = read(path)
        if not len(t['tri']):
            continue
        ends, tri, away = split(t['v'], t['tri'], t['edge'])
        if not len(ends):
            continue
        t['v'] = np.vstack([t['v'], np.round(t['v'][ends].mean(1) * 50) / 50])
        t['edge'] = np.r_[t['edge'], away]
        for name in ('curb', 'tone'):
            t[name] = np.r_[t[name], np.round(t[name][ends].mean(1)).astype(int)]
        t['tri'] = tri
        assert len(t['v']) < 65536
        write(path, t)
        added += len(ends)
    print(added, 'points on the streets')

    path = TILES / 'freeway.lft'
    file = json.loads(gzip.decompress(path.read_bytes()))
    added = 0
    for tile in file['tiles']:
        for part in tile['parts']:
            v = np.cumsum(np.reshape(part['v'], (-1, 3)), 0)
            e, c = np.array(part['e']), np.array(part['c'])
            ends, tri, away = split(v[:, :2] / 100, np.cumsum(part['t']).reshape(-1, 3), e)
            if not len(ends):
                continue
            v = np.vstack([v, np.round(v[ends].mean(1)).astype(int)])
            part['e'] = np.r_[e, away].tolist()
            part['c'] = np.r_[c, np.round(c[ends].mean(1)).astype(int)].tolist()
            part['v'] = np.diff(v, axis=0, prepend=np.zeros((1, 3), int)).ravel().tolist()
            part['t'] = np.diff(tri.ravel(), prepend=0).tolist()
            added += len(ends)
    if added:
        path.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))
    print(added, 'points on the freeway')


if __name__ == '__main__':
    main()
