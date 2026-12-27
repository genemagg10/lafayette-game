"""Moves the line of the map onto the road where it lies beside it.

    pip install numpy scipy shapely
    python3 scripts/streets/lines.py         # after sides.py

In the hills, under trees, OpenStreetMap's line of a street can lie ten metres beside its asphalt. The traffic knows
better, because `sides.py` put its lanes on the road, but names on the map, walked streets and travellers go by the
line. Here the points of such a street move to the middle between its two directions. Streets that meet there keep
meeting: a point that they share moves for all of them. Every street keeps as many points as it had, so nobody loses the
streets that they walked, and the lanes stay where they are. It can be run again: then it finds nothing to do.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from abreast import FILE  # noqa: E402
from clear import along, guess, stops  # noqa: E402

KIND = re.compile('^(residential|unclassified|living_street)$')
"""The big streets were surveyed under open sky, and other files count metres along them."""
FAR = 3
"""A street moves if its line lies this many metres beside it somewhere, and off its asphalt."""
SHORT = 0.4
"""The game counts no stretch of a street that is shorter than this. Points whose move would change the count stay."""
WIDE = 15
"""Metres to either side of the new line in which its lanes are looked for."""


def points(row):
    return np.cumsum(np.array(row['p'], int).reshape(-1, 2), 0)


def corners(line):
    """The points of a line as streets share them, in decimetres."""
    return [tuple(q) for q in np.round(line * 10).astype(int).tolist()]


def moved(line, far):
    return np.round([q + far.get(key, 0) for q, key in zip(line, corners(line))], 1)


def lanes(row, line):
    """A row for each file of cars, in metres right of the way it goes."""
    d = stops(along(line)[0])
    files = 2 if row.get('o') else 4
    if 'l' in row and len(row['l']) == files * len(d):
        return d, np.array(row['l'], float).reshape(files, -1) / 10
    return d, np.repeat(np.array(guess(row), float)[:, None], len(d), 1)


def beside(row, line):
    """How far right of its line a street has its middle at each of its points, and which way right is there."""
    d, files = lanes(row, line)
    run = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    way = np.gradient(line, axis=0) if len(line) > 2 else np.repeat(line[1:] - line[:1], 2, 0)
    way /= np.maximum(np.hypot(*way.T), 1e-6)[:, None]
    return np.interp(run, d, files[:2].mean(0) - files[2:].mean(0)) / 2, np.stack([-way[:, 1], way[:, 0]], 1)


def shifts(rows, lines):
    """The points that move, as places on the map, and by how much."""
    far, still = {}, set()
    for row, line in zip(rows, lines):
        if row.get('d') or len(line) < 2:
            continue
        keys = corners(line)
        astray = KIND.match(row['t']) and not row.get('o') and 'y' not in row and 'l' in row
        off, right = beside(row, line) if astray else (np.zeros(len(line)), line)
        if astray and (town.off_street(*line.T, open_air=True)[np.abs(off) > FAR] > 0).any():
            for key, v, r in zip(keys, off, right):
                far.setdefault(key, []).append(v * r)
        elif row['t'] != 'service':
            # Where a street ends at another one, the other one says where the corner is.
            still.update(keys[1:-1] if KIND.match(row['t']) else keys)
    far = {key: np.mean(v, 0) for key, v in far.items() if key not in still and np.hypot(*np.mean(v, 0)) > 0.3}
    # A stretch that falls under the least length would shift the count of all that follow.
    while True:
        bad = set()
        for line in lines:
            keys, new = corners(line), moved(line, far)
            long = [np.hypot(*np.diff(q, axis=0).T) >= SHORT for q in (line, new)]
            bad.update(key for k in np.flatnonzero(long[0] != long[1]) for key in keys[k:k + 2] if key in far)
        if not bad:
            return far
        for key in bad:
            del far[key]


def relay(row, old, new):
    """The lanes of a street in the same places as before, seen from its new line."""
    then, before = lanes(row, old)
    (place, right), side = along(old)[1](then), [1, 1] if row.get('o') else [1, 1, -1, -1]
    ways = [LineString(place + right * (v * file)[:, None]) for v, file in zip(side, before)]
    length, at = along(new)
    d = stops(length)
    out = np.zeros((len(side), len(d)))
    for k, (here, across) in enumerate(zip(*at(np.clip(d, 0.01, length - 0.01)))):
        look = LineString([here - across * WIDE, here + across * WIDE])
        for i, (v, way) in enumerate(zip(side, ways)):
            met = shapely.get_coordinates(look.intersection(way))
            met = met if len(met) else shapely.get_coordinates(way.interpolate(way.project(Point(here))))
            off = (met - here) @ across
            out[i, k] = v * off[np.abs(off).argmin()]
    return out


def main():
    rows = json.loads(FILE.read_text())
    lines = [points(row) / 10 for row in rows]
    far, count = shifts(rows, lines), 0
    for row, line in zip(rows, lines):
        if not any(key in far for key in corners(line)):
            continue
        new, count = moved(line, far), count + 1
        if not row.get('d') and 'y' not in row:
            row['l'] = [int(v) for v in np.round(relay(row, line, new) * 10).ravel()]
        row['p'] = np.diff(np.round(new * 10).astype(int), axis=0, prepend=[[0, 0]]).ravel().tolist()
    FILE.write_text(json.dumps(rows, separators=(',', ':')))
    print(f'{len(far)} points of {count} streets moved, by up to {max((np.hypot(*v) for v in far.values()), default=0):.1f} m')


if __name__ == '__main__':
    main()
