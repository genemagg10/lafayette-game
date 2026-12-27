"""Puts the paint where the laser scan sees it: words and arrows, lane lines, crosswalks and stop bars.

    pip install numpy shapely
    python3 scripts/streets/marks.py          # after strips.py, before ramps.py

Paint throws the laser back and asphalt swallows it, so in a picture of how bright each point of the 2018 scan came
back every arrow and every crosswalk can be read. `marks.json` holds what was read, and here it goes into the files of
the streets. It can be run again: then it finds nothing to do. Its parts, all in metres on the map:

    read        five streets on which every word and arrow was read: what the first survey guessed there goes
    words       symbol, x, z, heading, width and length in centimetres
    school      the same in yellow: the words in front of a school crossing
    lines       style, then the points; a new line takes the place of any that runs along it
    crossings   style, half its width in centimetres, rungs every so many decimetres, then its middle from end to end
    bars        stop bars from end to end
    wipe        old lines that are not there
    gone        the middles of old crosswalks, stop bars, words and short lines that are not there

Where two lines of one color lie on each other, one of them goes, and where a white one lies on a yellow one, the white
one: the laser sees both, but not their colors. The lines of the two-lane roads come from `twolane.json`, and take the
place of everything that ran along those roads before.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import STRtree, points
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import OX, OZ, SIDE, TILES, read, write  # noqa: E402

MARKS, TWO_LANE = (Path(__file__).with_name(f'{name}.json') for name in ('marks', 'twolane'))
SYMBOLS = ['STOP', 'SLOW', 'SCHOOL', 'XING', 'PED', 'KEEP', 'CLEAR', 'SIGNAL', 'AHEAD', '25', '35', 'LEFT', 'RIGHT', 'AHEAD_ARROW', 'BIKE', 'ACCESS', 'MERGE',
           'AHEAD_RIGHT', 'AHEAD_LEFT']
"""In the order of `src/game/paint.ts`."""
TINTED = 32
"""Added to the number of a yellow symbol."""
KEEP = {SYMBOLS.index(s) for s in ('STOP', 'BIKE', 'ACCESS')}
"""These stay on the streets that were read. Their places come from elsewhere."""
YELLOW, WHITE, BAR, ACROSS = (0, 4, 10), (1, 2, 3, 9), 5, (5, 6, 7, 8)
DASHED = (3, 4, 9)
BESIDE = {'white': 1.2, 'yellow': 0.6}
"""A new line takes away what runs this close to it."""
UNDER = 0.45
"""A line this close to another one is the same line, drawn twice. If one of them is white and one is yellow, it is yellow."""
WIDE = 11
"""A street that was read reaches this far to either side of its middle."""
ROOM = 1
"""And beside the edges of a two-lane road, where the first survey often drew the edge of the asphalt."""
SHORT = 16
"""Up to this long a line can be in `gone`: the first survey took some arrows and words for lines."""


def pairs(row):
    return np.reshape(row, (-1, 2)).astype(float)


def points_of(row, org):
    """The points of a line of a tile, on the map."""
    return np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100 + org


def row_of(style, half, start, p, org):
    q = np.round((p - org) * 100).astype(int)
    return [style, half, start, *q[0].tolist(), *np.diff(q, axis=0).ravel().tolist()]


def within(new, row):
    """Whether a line of a tile is this new one, with nothing but more points, or a bar or a crossing cut off at the curb."""
    if new[0] != row[0]:
        return False
    a, b = (np.cumsum(np.reshape(r[3:], (-1, 2)), 0) for r in (new, row))
    if row[0] & 15 in ACROSS:
        return new[1:3] == row[1:3] and LineString(b).within(LineString(a).buffer(5))
    a, b = a.tolist(), b.tolist()
    return new[1:3] == row[1:3] and a[0] == b[0] and a[-1] == b[-1] and all(p in b for p in a)


def pieces(shape):
    return [g for g in getattr(shape, 'geoms', [shape]) if g.geom_type == 'LineString' and not g.is_empty]


def lay(style, half, phase, p, frame, org):
    """A line as rows of one tile. Dashes run on from one tile to the next."""
    line = LineString(p)
    for part in pieces(line.intersection(frame)):
        if part.length > 0.3:
            c = np.array(part.coords)
            c = c if line.project(points(c[0])) <= line.project(points(c[-1])) else c[::-1]
            yield row_of(style, half, round(line.project(points(c[0])) * 100) if style in DASHED else phase, c, org)


def cut(row, org, zones):
    """What is left of an old line where it runs along one of these zones. Lines that only cross them stay whole."""
    p = points_of(row, org)
    line, left = LineString(p), None
    for zone in zones:
        if line.intersects(zone):
            along = [g for g in pieces(line.intersection(zone)) if g.length > min(4, line.length * 0.6)]
            if along:
                left = (line if left is None else left).difference(unary_union(along).buffer(0.02))
    if left is None:
        return [row]
    out = []
    for part in pieces(left):
        if part.length > 1:
            c = np.array(part.coords)
            start = row[2] + round(line.project(points(c[0])) * 100) if row[0] in DASHED else row[2]
            out.append(row_of(row[0], row[1], start, c, org))
    return out


def once(rows, org):
    """The lines without the pieces that lie on one before them, and the crossings and bars without a second one."""
    kinds = [r[0] if r[0] & 15 in ACROSS else 'yellow' if r[0] & 15 in YELLOW else 'dashes' if r[0] & 15 in DASHED else 'white' for r in rows]
    ways, out = [LineString(points_of(r, org)) for r in rows], []
    zones = [w.buffer(UNDER, cap_style='flat') for w in ways]
    for n, (row, kind, way) in enumerate(zip(rows, kinds, ways)):
        before = [b for b in range(n) if kinds[b] == kind]
        if row[0] & 15 not in ACROSS:
            out += cut(row, org, [zones[b] for b in before])
        elif all(way.intersection(zones[b]).length < 0.9 * min(way.length, ways[b].length) for b in before):
            out.append(row)
    return out


def apart(rows, org):
    """The lines without the pieces of white ones that lie on a yellow one."""
    yellow = [LineString(points_of(r, org)).buffer(UNDER, cap_style='flat') for r in rows if r[0] & 15 in YELLOW]
    return [r for row in rows for r in (cut(row, org, yellow) if row[0] & 15 in WHITE else [row])]


class Streets:
    """The streets on which every word and arrow was read."""

    def __init__(self, rows):
        lines = [pairs(w) for _, *ways in rows for w in ways]
        self.parts = [(a, b) for p in lines for a, b in zip(p, p[1:])]
        self.tree = STRtree([LineString(s) for s in self.parts])

    def along(self, x, z, heading):
        """Whether a word stands on one of them, to be read by its traffic."""
        at, far = self.tree.query_nearest(points(x, z), return_distance=True)
        a, b = self.parts[at[0]]
        way = np.degrees(np.arctan2(b[0] - a[0], a[1] - b[1]))
        return far[0] < WIDE and abs((heading - way + 90) % 180 - 90) < 30


def paint(t, org, data, streets, zones):
    """The new lines and words of one tile."""
    frame = points([[0, 0], [SIDE, SIDE]] + org)
    frame = unary_union(frame).envelope
    zones = {k: [z for z in v if z.intersects(frame)] for k, v in zones.items()}
    gone, near = np.array(data['gone']), lambda p: np.hypot(*(np.array(data['gone']) - p).T).min() < 0.3 if len(gone) else False
    lines = [r for style, *p in data['lines'] for r in lay(style, 0, 0, pairs(p), frame, org)]
    lines += [r for style, half, rungs, *p in data['crossings'] for r in lay(style, half, rungs, pairs(p), frame, org)]
    lines += [r for p in data['bars'] for r in lay(BAR, 0, 0, pairs(p), frame, org)]
    words = []
    for (name, x, z, heading, wide, long), tint in [(w, 0) for w in data['words']] + [(w, TINTED) for w in data['school']]:
        if (org <= (x, z)).all() and ((x, z) < org + SIDE).all():
            words.append([SYMBOLS.index(name) + tint, *np.round((np.array([x, z]) - org) * 100).astype(int).tolist(), round(heading), wide, long])
    old = []
    for row in sorted(t['paint']['lines'], key=lambda r: -LineString(points_of(r, org)).length):
        # `drape.py` gives a line more points, where it runs over a crest.
        here = next((k for k, new in enumerate(lines) if within(new, row)), None)
        if here is not None:
            lines[here] = row
            continue
        kind, p = row[0] & 15, points_of(row, org)
        if (kind in ACROSS or LineString(p).length < SHORT) and near((p[0] + p[-1]) / 2):
            continue
        old += [row] if kind in ACROSS else cut(row, org, zones['yellow' if kind in YELLOW else 'white'])
    kept = []
    for m in t['paint']['marks']:
        x, z = np.array(m[1:3]) / 100 + org
        if m not in words and not near((x, z)) and (m[0] in KEEP or not streets.along(x, z, m[3])):
            kept.append(m)
    return apart(once(old + lines, org), org), kept + words


def main():
    data = json.loads(MARKS.read_text())
    streets = Streets(data['read'])
    fresh = [LineString(pairs(p)) for _, *p in data['lines']]
    wipe = [LineString(pairs(p)).buffer(0.5, cap_style='flat') for p in data['wipe']]
    for road in json.loads(TWO_LANE.read_text()):
        data['lines'] += road['lines']
        wipe.append(Polygon(np.vstack([pairs(road['left']), pairs(road['right'])[::-1]])).buffer(ROOM, join_style='mitre'))
    zones = {k: wipe + [f.buffer(wide, cap_style='flat') for f in fresh] for k, wide in BESIDE.items()}
    changed = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        t, (i, j) = read(path), map(int, path.stem.split('_'))
        lines, words = paint(t, np.array([OX + i * SIDE, OZ + j * SIDE]), data, streets, zones)
        if any(sorted(a) != sorted(b) for a, b in ((lines, t['paint']['lines']), (words, t['paint']['marks']))):
            print(f"{path.stem}: {len(t['paint']['lines'])} lines, now {len(lines)}; {len(t['paint']['marks'])} words and arrows, now {len(words)}")
            t['paint']['lines'], t['paint']['marks'] = lines, words
            write(path, t)
            changed += 1
    print(changed, 'tiles changed')


if __name__ == '__main__':
    main()
