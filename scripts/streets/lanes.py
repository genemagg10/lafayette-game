"""Puts the traffic on Mt. Diablo Boulevard into its painted lanes, clear of the medians.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/lanes.py            # run once, after medians.py

The lanes in `roads.json` were measured before the medians stood in their right places. Between Oak Hill
Road and the library both lanes ran on one line, and near First Street that line went through the shrubs.
`EAST` and `WEST` were read off the painted lines. Everywhere else a lane too close to a median moves
over until a car clears the curb. Only `l` changes, so the list of walked streets stays good.
"""
import json

import numpy as np

import medians as streets

FILE = streets.ROOT / 'public/data/roads.json'
# Metres along the boulevard, then the middle of the left and of the right lane, across it. South is positive.
EAST = [(418, 3.8, 7.6), (440, 2.6, 6.8), (452, 2.0, 6.2), (462, 2.0, 6.4), (475, 2.6, 6.9), (500, 3.5, 7.6), (540, 3.6, 8.0), (565, 2.4, 6.6),
        (580, 2.9, 6.6), (592, 3.7, 6.9), (660, 3.8, 7.0), (690, 3.9, 7.3), (705, 4.7, 8.2), (768, 4.8, 8.2), (800, 4.9, 8.1), (824, 4.5, 7.8),
        (846, 3.5, 7.7), (865, 2.3, 7.4)]
WEST = [(378, -4.3, -7.7), (390, -4.7, -8.2), (404, -5.2, -8.9), (421, -5.6, -9.2), (440, -5.2, -8.8), (460, -4.6, -8.1), (480, -4.0, -7.4),
        (500, -3.9, -7.4), (520, -4.8, -8.2), (540, -5.9, -9.2), (566, -6.5, -9.7), (580, -5.6, -9.0), (592, -4.8, -8.2), (660, -4.8, -8.2),
        (690, -3.7, -7.2), (768, -3.4, -6.9), (800, -3.8, -7.0), (835, -3.9, -7.1), (855, -3.0, -6.9)]
# From a median's curb to the middle of the lane beside it.
CLEAR = 1.6


def edges(s):
    """The north and south edge of the median at `s`, a car's length and more past its ends too, or nothing."""
    for m in streets.MEDIANS:
        r = np.array(m, float)
        if r[0, 0] - 8 <= s <= r[-1, 0] + 8:
            return np.interp(s, r[:, 0], r[:, 1]), np.interp(s, r[:, 0], r[:, 2])
    return None


def main():
    roads = json.loads(FILE.read_text())
    length = len(json.loads(streets.AXIS.read_text()))
    count = 0
    for road in roads:
        if 'l' not in road or not road.get('o') or road['n'] != 'Mount Diablo Boulevard':
            continue
        p = np.cumsum(np.array(road['p'], float).reshape(-1, 2), 0) / 10
        run = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        lanes = np.array(road['l'], float).reshape(2, -1) / 10
        before = lanes.copy()
        n = lanes.shape[1]
        east = p[-1, 0] > p[0, 0]
        table = np.array(EAST if east else WEST)
        for i, d in enumerate(np.minimum(np.arange(n) * 10.0, run[-1])):
            k = min(max(np.searchsorted(run, d, 'right'), 1), len(run) - 1)
            t = (p[k] - p[k - 1]) / max(run[k] - run[k - 1], 1e-6)
            here = p[k - 1] + t * (d - run[k - 1])
            right = np.array([-t[1], t[0]])
            (s,), (across,) = streets.along(here[None])
            if not 5 < s < length - 5 or abs(across) > 20:
                continue
            if table[0, 0] <= s <= table[-1, 0]:
                for q in (0, 1):
                    lanes[q, i] = (streets.world([s], [np.interp(s, table[:, 0], table[:, q + 1])])[0] - here) @ right
                continue
            gap = edges(s)
            if gap is None:
                continue
            (_,), (at,) = streets.along((here + right * lanes[0, i])[None])
            short = gap[1] + CLEAR - at if east else at - (gap[0] - CLEAR)
            if short > 0:
                lanes[0, i] += short
                lanes[1, i] = max(lanes[1, i], lanes[0, i])
        if np.abs(lanes - before).max() > 0.05:
            count += 1
            road['l'] = [int(np.floor(v * 10 + 0.5)) for v in lanes.reshape(-1)]
            print('east' if east else 'west', p[0].round(), p[-1].round(), 'moved up to', np.abs(lanes - before).max(1).round(1))
    FILE.write_text(json.dumps(roads, separators=(',', ':')))
    print(count, 'stretches')


if __name__ == '__main__':
    main()
