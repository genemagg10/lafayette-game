"""The lane lines of Highway 24 without gaps and detours.

    python3 scripts/streets/stripes.py          # after spans.py, safe to run again

The first survey read the paint from aerial photographs. On the pale concrete of the bridges it lost the white lines,
it took worn yellow ones for white, and where it had lost a line it sometimes wandered half a lane before it found the
next. The lanes of this road are 3.73 metres wide from one end of town to the other, and a line keeps its distance from
the yellow one along the median. So this takes out what runs down the middle of a lane, and draws every other line
through to where it goes on. It also paints the crossings where a sidewalk meets a ramp.
"""
import gzip
import json

import numpy as np
import shapely
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from spans import CORNER, FILE, Way, areas, even, points, runs, sheet, steps, thin

LADDER, DASHED, YELLOW = 7, 9, 10
"""How a line is painted, as in paint.ts."""
CROSSINGS = [
    ((-2586.3, -562), (-2581, -558.2)), ((751.5, -704.1), (752.5, -681.2)), ((2505.1, -1191.1), (2507.9, -1197.5)),
    ((2549.2, -1180), (2555, -1178.2)), ((2539.3, -972), (2545, -969.3)), ((2587.5, -984.4), (2592, -987.3)),
]
"""From one end to the other along the middle of each, where the laser hit the white bars."""
LANE = 3.73
SIDE = 14.3
"""Metres from the yellow line to where shoulders and ramps begin."""
STEP = 2
"""Metres between two looks at a line."""
FAR = 360
"""The longest gap that the survey left, over Brown Avenue."""


class Line:
    """A line of paint along one carriageway, from west to east: so far along it, and so far north of the yellow one."""

    def __init__(self, style, p, way, row=None):
        self.style, self.p, self.way, self.row = style, p, way, row
        self.s, self.c = way.to(p)
        if self.s[0] > self.s[-1]:
            self.p, self.s, self.c = self.p[::-1], self.s[::-1], self.c[::-1]

    def straight(self, end):
        """Whether it runs along the road where it ends, and does not leave it."""
        near = slice(0, 9) if end == 0 else slice(-9, None)
        return abs(self.c[near][-1] - self.c[near][0]) < 0.03 * max(np.ptp(self.s[near]), 1)


def trace(row, ways):
    """A line from the file and the carriageway it runs along, or None for one on a ramp."""
    p = np.cumsum(np.reshape(row[1:], (-1, 2)), 0) / 100 + CORNER
    p = even(np.column_stack([p, np.zeros(len(p))]), STEP)[:, :2]
    best = min(ways, key=lambda way: np.median(np.abs(way.to(p)[1])))
    line = Line(row[0], p, best, row)
    far = np.median(np.abs(line.c))
    if far > 36:
        return None
    return Line(YELLOW, p, best) if far < 0.6 and row[0] != YELLOW else line


def steady(line):
    """The parts of a line that do not run down the middle of a lane."""
    far = np.abs(line.c)
    lane = np.round(far / LANE)
    off = np.abs(far - lane * LANE)
    out = np.zeros(len(off), bool)
    for a, b in runs((off > 0.25) & (far < SIDE) & (line.s > 1) & (line.s < len(line.way.p) - 2)):
        # An edge line may make way for a bush and come back.
        back = a > 0 and b < len(off) and lane[a - 1] == lane[b]
        out[a:b] = off[a:b].max() > 0.7 and not back
    if not out.any():
        return [line]
    return [Line(line.style, line.p[a:b], line.way) for a, b in runs(~out) if (b - a) * STEP > 24]


def pull(way, s, c, road):
    """These places along a carriageway, a little closer to the yellow line where the asphalt is narrow. None where it is too narrow."""
    by = np.full(len(s), np.nan)
    for step in np.arange(0, 1.8, 0.05):
        by[np.isnan(by) & shapely.contains_xy(road, *sheet(way.back(s, c - np.sign(c) * step)).T)] = step
    if np.isnan(by).any():
        return None
    return way.back(s, c - np.sign(c) * gaussian_filter1d(maximum_filter1d(by, 3), 1)) if len(s) else np.zeros((0, 2))


def after(line, lines, taken, road):
    """The line that goes on where this one ends, and the paint between them."""
    s, c = line.s[-1], line.c[-1]
    if not line.straight(1):
        return None
    for other in sorted(lines, key=lambda q: q.s[0]):
        gap = other.s[0] - s
        if other is line or other.way is not line.way or not -8 < gap < FAR or other.s[-1] <= s or id(other) in taken:
            continue
        if (other.style == DASHED) != (line.style == DASHED) or abs(other.c[0] - c) > 0.45 + 0.02 * np.clip(gap, 0, 25) or not other.straight(0):
            continue
        t = np.linspace(0, 1, max(2, round(gap / 4) + 1))[1:-1]
        way = pull(line.way, s + max(gap, 0) * t, c + (other.c[0] - c) * t, road)
        for third in lines:
            if third is not line and third is not other and third.way is line.way:
                k = (third.s > s + 1) & (third.s < other.s[0] - 1)
                if k.any() and np.abs(third.c[k] - np.interp(third.s[k], [s, other.s[0]], [c, other.c[0]])).min() < 1.6:
                    return None
        return None if way is None else (other, way)
    return None


def mend(lines, road):
    """Every line drawn through to where it goes on. Where the color changes, the yellow one covers the gap."""
    done, follows, taken = [], {}, set()
    for line in sorted(lines, key=lambda q: q.s[-1]):
        found = after(line, lines, taken, road)
        if found:
            follows[id(line)] = found
            taken.add(id(found[0]))
    for line in lines:
        if id(line) in taken:
            continue
        style, p, row = line.style, line.p, line.row
        while id(line) in follows:
            line, way = follows[id(line)]
            if line.style == style:
                before = line.way.to(p)[0] < line.s[0] - 0.5
                p, row = np.vstack([p[before], way, line.p]), None
                continue
            last = p[-1:]
            if style == YELLOW and len(way):
                p, last, way, row = np.vstack([p, way, line.p[:1]]), way[:0], way[:0], None
            done.append(row or pack(style, p))
            style, p, row = line.style, np.vstack([last, way, line.p]) if len(way) else line.p, None if len(way) else line.row
        done.append(row or pack(style, p))
    print(len(lines), 'lines became', len(done), 'and', sum(len(way) > 0 for _, way in follows.values()), 'gaps are closed')
    return done


def pack(style, p):
    q = np.round(sheet(thin(np.column_stack([p, np.zeros(len(p))]))[:, :2])).astype(int)
    return [style, *steps(q[np.r_[True, (np.diff(q, axis=0) != 0).any(1)]])]


def main():
    file = json.loads(gzip.decompress(FILE.read_bytes()))
    ways = [Way(points(way), 9) for way in file['ways']]
    faces = []
    for part in (part for tile in file['tiles'] for part in tile['parts']):
        v = np.cumsum(np.reshape(part['v'], (-1, 3)), 0)[:, :2].astype(float)
        faces.append(shapely.polygons(v[np.cumsum(part['t']).reshape(-1, 3)]))
    road = areas(shapely.union_all(np.concatenate(faces), grid_size=1)).buffer(-10)
    shapely.prepare(road)
    traced = [(row, trace(row, ways)) for row in file['lines'] if row[0] != LADDER]
    file['lines'] = [row for row, line in traced if not line] + mend([part for _, line in traced if line for part in steady(line)], road)
    file['lines'] += [pack(LADDER, np.array(ends)) for ends in CROSSINGS]
    FILE.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))


if __name__ == '__main__':
    main()
