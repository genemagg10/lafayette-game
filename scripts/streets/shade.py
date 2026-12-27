"""Parking under the solar roofs.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/shade.py          # after patch.py, before fronts.py

The laser sees nothing under a roof, so the first survey drew grass under the solar roofs at BART, at Acalanes High
School and beside the library, and hardly a car. The photograph of 2018 shows both big lots before the roofs went up:
paved from end to end. The scan has the raised island at each end of a row, and the cars that stick out from under
the roofs there, so it is known how the stalls slant: at BART's west lot every other row the other way, to suit the
one-way aisles between them. How full a lot is, and that the school's stalls stand square, is a guess.

It can be run again: then it finds nothing to do.
"""
import sys
from pathlib import Path

import numpy as np
from shapely import contains_xy
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, OX, OZ, SIDE, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402

# A row of stalls on one side of a line or on both: a place where a painted line meets the one between the noses of the
# cars | the heading of that one | from and to along it, in metres | the heading of the painted lines, and how far apart
# they are along it | how long they are on its left and on its right | how many of the stalls are taken
ROWS = """
BART, the west lot
100.5 -694.0 | 164.9 | -19.6 27.9 | 104 3.14 | 5.2 5.2 | 0.93 | islands
114.7 -695.0 | 164.9 | -23.4 25.0 | 44 3.14 | 5.2 5.2 | 0.93 | islands
128.1 -699.3 | 164.9 | -22.5 25.1 | 104 3.14 | 5.2 5.2 | 0.93 | islands
141.4 -703.7 | 164.9 | -22.3 25.7 | 44 3.14 | 5.2 5.2 | 0.93 | islands
155.3 -706.0 | 164.9 | -23.9 23.9 | 104 3.14 | 5.2 5.2 | 0.93 | islands
169.3 -708.5 | 164.9 | -26.1 22.3 | 44 3.14 | 5.2 5.2 | 0.93 | islands
182.6 -712.7 | 164.9 | -25.2 22.8 | 104 3.14 | 5.2 5.2 | 0.93 | islands
196.0 -716.8 | 164.9 | -25.1 22.5 | 44 3.14 | 5.2 5.2 | 0.93 | islands
210.1 -718.4 | 164.9 | -26.5 19.7 | 104 3.14 | 5.2 5.2 | 0.93 | islands
223.6 -722.5 | 164.9 | -24.2 19.7 | 44 3.14 | 5.2 5.2 | 0.93 | islands
237.1 -726.0 | 164.9 | -22.0 19.4 | 104 3.14 | 5.2 5.2 | 0.93 | islands

BART, the east lot
340.4 -763.6 | 75.5 | -32.5 27.5 | 17.3 2.86 | 5.2 5.2 | 0.93
422.7 -786.7 | 75.5 | -20.6 0.1 | 17.3 2.86 | 5.2 5.2 | 0.93

Acalanes High School
2369.9 -1671.3 | 158.8 | 0 52.1 | 68.8 2.6 | 5.5 5.5 | 0.8
2386.7 -1677.8 | 158.8 | 0 52.1 | 68.8 2.6 | 5.5 5.5 | 0.8
2429.9 -1694.5 | 158.8 | 0 46.9 | 68.8 2.6 | 5.5 5.5 | 0.8
2446.9 -1700.9 | 158.8 | 0 54.7 | 68.8 2.6 | 5.5 5.5 | 0.8
2405.5 -1681.8 | 158.8 | 0 14.6 | 68.8 2.41 | 0 5.3 | 0.8
2410.7 -1668.3 | 158.8 | 0 13.0 | 68.8 2.60 | 0 5.3 | 0.8
2415.4 -1656.1 | 158.8 | 0 15.5 | 68.8 2.58 | 0 5.3 | 0.8
2421.0 -1641.7 | 158.8 | 0 13.6 | 68.8 2.70 | 0 5.3 | 0.8
2415.0 -1685.8 | 158.8 | 0 29.6 | 68.8 2.68 | 5.3 0 | 0.8
2425.7 -1658.3 | 158.8 | 0 13.5 | 68.8 2.70 | 5.3 0 | 0.8
2430.5 -1645.7 | 158.8 | 0 14.1 | 68.8 2.80 | 5.3 0 | 0.8
2461.0 -1717.4 | 158.8 | 0 18.6 | 68.8 2.64 | 0 5.3 | 0.8
2467.7 -1700.1 | 158.8 | 0 24.1 | 68.8 2.66 | 0 5.3 | 0.8

The library
843 -434 | 85.2 | 0 35.2 | -4.8 2.69 | 0 5.3 | 0.7
"""
WALK = CURB | 7 << 5
"""Concrete all over."""
ISLAND = 7.2, 1.9
SCRAP = 16
"""What is left of the grass beside a row and has fewer square metres than this was under the roof too."""


def way(heading):
    h = np.radians(heading)
    return np.array([np.sin(h), -np.cos(h)])


class Row:
    """The stalls along one side of a line, or along both."""

    def __init__(self, text):
        at, heading, reach, lines, long, full, *ends = (part.strip() for part in text.split('|'))
        self.at = np.array(at.split(), float)
        self.along = way(float(heading))
        self.right = np.array([-self.along[1], self.along[0]])
        self.reach = [float(n) for n in reach.split()]
        turn, self.step = (float(n) for n in lines.split())
        out = way(turn) * np.sign(way(turn) @ self.right)
        self.sides = [out * side for side in np.array(long.split(), float) * [-1, 1]]
        self.full, self.ends = float(full), bool(ends)
        self.tilt = np.sign(out @ self.along) * np.sign(out @ self.right)

    def place(self, along, right=0.0):
        return self.at + np.multiply.outer(along, self.along) + np.multiply.outer(right, self.right)

    def stalls(self):
        """For each side: where its lines meet the one between the noses, and which way they go from there."""
        for out in self.sides:
            if not out.any():
                continue
            shift = out @ self.along
            first, last = self.reach
            k = np.arange(np.ceil((first - min(shift, 0)) / self.step), np.floor((last - max(shift, 0)) / self.step) + 1)
            yield self.place(k * self.step), out

    def ground(self, more=0.6, far=0.3):
        """The asphalt it takes, with a little more at the bumpers and at its ends."""
        left, right = (abs(out @ self.right) + (more if out.any() else 0.1) for out in self.sides)
        a, b = self.reach[0] - far, self.reach[1] + far
        return Polygon(self.place(np.array([a, b, b, a]), np.array([-left, -left, right, right])))

    def islands(self):
        """The raised ends, turned a little toward the stalls."""
        long, wide = (n / 2 for n in ISLAND)
        across = self.right + self.along * self.tilt * 0.18
        across /= np.hypot(*across)
        for t in (self.reach[0] - 1.4, self.reach[1] + 1.4) if self.ends else ():
            middle = self.place(t)
            yield LineString([middle - across * (long - wide), middle + across * (long - wide)]).buffer(wide, quad_segs=3)


def seat(tiles, x, z):
    """The tile a place lies in."""
    return tiles[int((x - OX) // SIDE), int((z - OZ) // SIDE)]


def paint(tiles, row, dice):
    """The lines of a row and its parked cars, each in the tile it lies in. True if they were not there yet."""
    lines, cars = [], []
    for starts, out in row.stalls():
        middles = starts[:-1] + row.along * row.step / 2 + out / 2
        homes = [seat(tiles, *m) for m in middles]
        first = 0
        for k in range(1, len(homes) + 1):
            if k == len(homes) or homes[k] is not homes[first]:
                head = (starts[first] - homes[first].org) * 100
                numbers = np.round([*head, *(out * 100), *(row.along * row.step * 1000)]).astype(int).tolist()
                lines.append((homes[first], [*numbers, '1' * (k - first + 1)]))
                first = k
        for home, start in zip(homes, starts):
            taken, back, roll, slide, turn = dice.random(5)
            if taken > row.full:
                continue
            # The nose stops short of the posts, which stand on the line.
            spot = start + row.along * (row.step / 2 + (slide - 0.5) * 0.2) + out * (0.55 + (roll - 0.5) * 0.06)
            heading = np.degrees(np.arctan2(-out[0], out[1])) + (180 if back > 0.86 else 0) + (turn - 0.5) * 4
            cars.append((home, [*np.round((spot - home.org) * 100).astype(int).tolist(), round(heading) % 360]))
    if all(line in tile.t['paint']['stalls'] for tile, line in lines):
        return False
    zone = row.ground(0.4, -0.2)
    for tile in {id(t): t for t in tiles.values() if t.frame.intersects(zone)}.values():
        sheet = tile.t['paint']
        sheet['cars'] = [c for c in sheet['cars'] if not contains_xy(zone, *(np.array(c[:2]) / 100 + tile.org))]
        kept = []
        for line in sheet['stalls']:
            x, z, dx, dz, sx, sz, marks = line
            tips = np.array([x, z]) / 100 + tile.org + np.outer(np.arange(len(marks)), [sx, sz]) / 1000 + np.array([dx, dz]) / 200
            marks = ''.join('0' if c else m for c, m in zip(contains_xy(zone, *tips.T), marks))
            if marks.count('1') > 1:
                kept.append([*line[:6], marks])
        sheet['stalls'] = kept
        tile.changed = True
    for what, things in (('stalls', lines), ('cars', cars)):
        for tile, thing in things:
            tile.t['paint'][what].append(thing)
    return True


def main():
    tiles = {tuple(map(int, p.stem.split('_'))): Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))}
    dice = np.random.default_rng(2018)
    name = ''
    for text in ROWS.strip().splitlines():
        if '|' not in text:
            name = text or name
            continue
        row = Row(text)
        if not paint(tiles, row, dice):
            continue
        zone = row.ground(far=3) if row.ends else row.ground()
        islands = [island.buffer(0) for island in row.islands()]
        on = 0
        for tile in tiles.values():
            if not tile.frame.intersects(zone):
                continue
            before = tile.road().area
            tile.shape(add=zone, flag=CURB)
            beside = zone.buffer(1.5).intersection(tile.frame)
            for g in parts(beside.difference(tile.road())):
                if g.area < SCRAP and any(h.area < SCRAP and h.intersects(g) for h in tile.shapes()):
                    tile.shape(add=g.buffer(0.05), flag=CURB)
            for island in islands:
                if tile.frame.intersects(island):
                    tile.shape(cut=island, flag=WALK)
            on += tile.road().area - before
        print(f'{name}, {row.at[0]:.0f} {row.at[1]:.0f}: {on:.0f} m2 paved')
    print(sum(t.save() for t in tiles.values()), 'tiles changed')


if __name__ == '__main__':
    main()
