"""The trees of Woodbury Highlands, whose homes went up on the hill after the scan.

    pip install numpy opencv-python-headless
    python3 scripts/forest/young.py            # safe to run again, before scripts/streets/clear.py

Old trees that would reach far into the new homes are taken out. Young ones go along the lanes, about ten metres apart,
where there is room between the sidewalk and the walls, none in front of a garage and none in front of the sign. Where
they stand is a guess.
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.append(str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from gaps import TALL, WIDE, load, save  # noqa: E402

LOOKS = {'rows', 'condos', 'clubhouse'}
# From the asphalt, past the sidewalk, and from any wall.
VERGE, WALL = 2.2, 2.6
STREET_TREE = 1
# The neighborhood's stone sign, and how far trees stay from it.
SIGN, VIEW = (-583, -237.6), 8


def homes():
    return [row for row in json.loads((town.PUBLIC / 'data/halls.json').read_text()) if row['look'] in LOOKS]


def seat(row, x, z):
    """How far a place lies beyond the ends of a building, and beyond its front or back."""
    c, s = np.cos(row['yaw']), np.sin(row['yaw'])
    x0, z0, x1, z1 = row['wings'][0][:4]
    u, v = (x - row['x']) * c - (z - row['z']) * s, (x - row['x']) * s + (z - row['z']) * c
    return np.maximum(x0 - u, u - x1), np.maximum(z0 - v, v - z1)


def lanes(box):
    """Every metre along the paved lanes of the hill, with the way to the right."""
    for row in town.roads():
        p = row['p']
        if row['t'] != 'service' or not ((p > box[:2]) & (p < box[2:])).all(1).any():
            continue
        run = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        for d in np.arange(3, run[-1] - 3, 1.0):
            k = int(np.searchsorted(run, d, 'right')) - 1
            t = (p[k + 1] - p[k]) / (run[k + 1] - run[k])
            q = p[k] + t * (d - run[k])
            if (q > box[:2]).all() and (q < box[2:]).all() and town.off_street(*q) < 0:
                yield q, np.array([-t[1], t[0]])


def main():
    t, head = load()
    built = homes()
    at = np.array([[row['x'], row['z']] for row in built])
    box = np.r_[at.min(0) - 45, at.max(0) + 32]

    keep = np.hypot(t['x'] - SIGN[0], t['z'] - SIGN[1]) > VIEW
    for row in built:
        ends, sides = seat(row, t['x'], t['z'])
        keep &= np.maximum(ends, sides) > t['wide'] * WIDE * 0.5
    t = {k: v[keep] for k, v in t.items()}

    dice = np.random.default_rng(5)
    new = {k: [] for k in t}
    for q, right in lanes(box):
        for way in (-1, 1):
            # Not as far as the island in the fork, where the sign stands.
            spots = q + right * way * np.arange(2, 8, 0.25)[:, None]
            free = np.where(town.off_street(spots[:, 0], spots[:, 1]) >= VERGE)[0]
            if not len(free):
                continue
            x, z = spots[free[0]]
            if town.off_walls(x, z) < WALL or np.hypot(x - SIGN[0], z - SIGN[1]) < VIEW:
                continue
            if any(e < 1 and s < 12 for e, s in (seat(row, x, z) for row in built if row['look'] == 'rows')):
                continue
            far = np.hypot(np.r_[t['x'], new['x']] - x, np.r_[t['z'], new['z']] - z)
            street = np.r_[t['sort'], new['sort']].astype(int) >> 5 == STREET_TREE
            if (far < np.where(street, 10, 5)).any():
                continue
            tall = dice.uniform(4.6, 6.4)
            for k, v in dict(x=x, z=z, tall=round(tall / TALL), wide=round(tall * dice.uniform(0.32, 0.38) / WIDE), sort=dice.integers(2, 4) << 4 | dice.integers(16)).items():
                new[k].append(v)
    save({k: np.r_[t[k], new[k]] for k in t}, head)
    print(int((~keep).sum()), 'trees out,', len(new['x']), 'young ones in')


if __name__ == '__main__':
    main()
