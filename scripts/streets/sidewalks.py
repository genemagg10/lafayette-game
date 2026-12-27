"""Which of the two-lane roads out of town have a sidewalk or a path beside them, and where.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/sidewalks.py          # after verges.py

Dry earth reflects the laser as well as concrete does, so the first survey gave these roads pieces of sidewalk wherever a
verge was bare. Most of them have none. Four things together tell which do:

- the scan: concrete and asphalt are flat to a centimetre, earth and grass are not
- the aerial photographs: concrete and asphalt are gray, earth is brown
- the sidewalks on OpenStreetMap, which has those of Burton Drive, Glenside Drive and Olympic Boulevard
- the city's Walkways Plan, a list of the streets that have or shall have one, and on which side: the northeast side of
  Happy Valley Road, the east side of Upper Happy Valley Road and of Saint Mary's Road, both sides of Stanley Boulevard

What the scan of 2018 shows is laid. Along the rest of these roads the sidewalks are taken away. A `PATH` is a strip of
old asphalt instead of concrete. It can be run again: then it finds nothing to do.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import OX, OZ, SIDE, TILES, read, write  # noqa: E402
from twolane import READ, Way  # noqa: E402
from verges import ends, strand  # noqa: E402

WALK, PATH = {0: 0, 1: 1, 1.5: 2, 2: 3, 2.75: 4}, {0.1: 5, 0.8: 6, 1.5: 7}
"""How far a sidewalk or a path runs from the asphalt, and the number of the file for it."""
WIDE = 2
"""The number for 1.5 m, as wide as nearly all of them are."""
LAID = {
    # The road and which of its stretches: the side, from and to in metres along the yellow line, what it is and how far off.
    ('Burton Drive', 0): [('left', 0, 156, WALK, 0), ('left', 364, 418, WALK, 0), ('right', 0, 155, WALK, 0), ('right', 392, 418, WALK, 1)],
    ('Camino Diablo', 0): [('right', 14, 238, WALK, 0)],
    ('Deer Hill Road', 0): [('left', 1363, 1585, WALK, 0)],
    ('Glenside Drive', 0): [('left', 0, 115, WALK, 0), ('right', 0, 178, WALK, 0), ('right', 290, 388, PATH, 0.1)],
    ('Happy Valley Road', 0): [('right', 777, 1448, PATH, 1.5), ('right', 1535, 1651, PATH, 0.1)],
    ('Olympic Boulevard', 0): [('left', 0, 246, WALK, 0)],
    ("Saint Mary's Road", 0): [('right', 29, 405, PATH, 0.1), ('left', 250, 393, WALK, 2.75)],
    ('Stanley Boulevard', 0): [('left', 33, 440, WALK, 0), ('right', 120, 333, WALK, 0)],
    ('Upper Happy Valley Road', 0): [
        ('right', 29, 151, PATH, 0.8), ('right', 194, 318, PATH, 0.1), ('right', 366, 530, PATH, 0.8),
        ('right', 737, 1014, PATH, 0.1), ('right', 1347, 1460, PATH, 1.5), ('right', 1489, 1645, PATH, 0.8),
    ],
}
LEAVE = {'Moraga Road'}
"""Its sidewalks change from house to house here, and the first survey has them right."""
NEAR = 0.7
"""Metres between a point of the asphalt's edge and where the road ends on that side."""
BENT = 0.4
"""An edge that turns off the road by more than this, sideways by the metre, is the corner of a side street."""


def sides():
    """For every metre of every road and either side: the place, the way out, how far the asphalt goes and the flag its edge gets."""
    seen, out = {}, []
    for row in json.loads(READ.read_text()):
        name = row['road']
        seen[name] = seen.get(name, -1) + 1
        if name in LEAVE:
            continue
        way = Way(strand(row['middle']))
        for side, sign, now in zip(('left', 'right'), (-1, 1), ends(way)):
            flag = np.zeros(len(way.p), int)
            for where, a, b, sort, back in LAID.get((name, seen[name]), []):
                if where == side:
                    flag[a:b + 1] = sort[back] << 2 | WIDE << 5
            out.append((way.p, sign * way.right, sign * now, flag))
    return [np.concatenate(q) for q in zip(*out)]


def main():
    place, out, far, flag = sides()
    tree, laid, gone, touched = cKDTree(place), 0, 0, 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        i, j = map(int, path.stem.split('_'))
        t = read(path)
        n = int(t['lens'].sum())
        if not n:
            continue
        q, old = t['v'][:n] + [OX + i * SIDE, OZ + j * SIDE], t['flags']
        ring = np.repeat(np.arange(len(t['lens'])), t['lens'])
        ahead = np.concatenate([np.roll(np.flatnonzero(ring == r), -1) for r in range(len(t['lens']))])
        runs = np.zeros_like(q)
        runs[ahead] += q[ahead] - q
        runs += q[ahead] - q
        runs /= np.maximum(np.hypot(*runs.T), 1e-6)[:, None]
        new = old.copy()
        # Both sides of the road, here and a metre on.
        dist, near = tree.query(q, k=4, distance_upper_bound=12)
        for d, k in zip(dist.T[::-1], near.T[::-1]):
            k = np.where(np.isfinite(d), k, 0)
            off = ((q - place[k]) * out[k]).sum(1)
            here = np.isfinite(d) & (np.abs(off - far[k]) < NEAR) & (d ** 2 - off ** 2 < 1)
            # A path goes on across the mouth of a side street and not round its corner.
            bent = (flag[k] >> 2 & 7 >= PATH[0.1]) & (np.abs((runs * out[k]).sum(1)) > BENT)
            new = np.where(here, old & 3 | np.where(bent, 0, flag[k]), new)
        if (new != old).any():
            laid, gone, touched = laid + ((new > 31) & (old < 32)).sum(), gone + ((new < 32) & (old > 31)).sum(), touched + 1
            t['flags'] = new.astype(old.dtype)
            write(path, t)
    print(f'{laid} points of the edge get a sidewalk, {gone} lose one')
    print(touched, 'tiles changed')


if __name__ == '__main__':
    main()
