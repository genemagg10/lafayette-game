"""The two-lane roads out of town as the scan shows them: a yellow line, a white one along each edge, and the traffic between.

    pip install numpy scipy shapely
    python3 scripts/streets/twolane.py bright.npy     # reads the lines into twolane.json, which marks.py lays
    python3 scripts/streets/twolane.py                # after abreast.py and verges.py: puts the traffic into the lanes

The first survey followed these lines on aerial photographs. Under every tree it lost them, and often it went on along
the wrong one: then the yellow line ran on the edge of the road, with one lane five metres wide and the other one half
a metre. In the scan yellow paint on old asphalt is hardly brighter than the road around it, but averaged over twelve
metres the white lines show almost everywhere, and between them the yellow one. So this looks for the three of them
together, along the whole road at once: the brightest set in which both lanes are as wide as a lane is and nothing
bends faster than a road does. Where no white line is painted, the edge of the asphalt stands in for it.

`bright.npy` holds how bright the ground points of the scan came back, four pixels to a metre, as `heights.npy` holds
their heights. In `twolane.json` each stretch of road has the middle and the two edges of its lanes from end to end, and
the lines that are painted, style first. All of it is in metres on the map.

Where a turn lane opens in the middle, the lanes bend around it. `pockets.json` has the middle of each lane past such
places, read by hand from the lines in `marks.json`: the name of the road, then the points in the direction of travel.
"""
import json
import sys
from functools import partial
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, median_filter, uniform_filter1d
from shapely import STRtree, union_all
from shapely.geometry import LineString, Point
from shapely.ops import linemerge

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from abreast import FILE, YELLOW, file, paint  # noqa: E402

READ, VERGES, POCKETS = (Path(__file__).with_name(name) for name in ('twolane.json', 'verges.json', 'pockets.json'))
ROADS = [
    'Acalanes Road', 'Burton Drive', 'Camino Diablo', 'Deer Hill Road', 'El Nido Ranch Road', 'Glen Road', 'Glenside Drive', 'Hall Drive',
    'Happy Valley Road', 'Hidden Valley Road', 'Moraga Road', 'Murray Lane', 'Olympic Boulevard', 'Reliez Station Road', 'Rheem Boulevard',
    "Saint Mary's Road", 'Stanley Boulevard', 'Upper Happy Valley Road',
]
LEAVE = [
    (-85, -495, 150), (-2580, -490, 140), (2625, 1500, 76), (-5, 2230, 100), (100, 1775, 105), (480, 600, 130), (580, 0, 560),
    (2400, -1600, 75), (900, -860, 145), (270, -1600, 130), (-2752, 2105, 35),
]
"""Around these places a road has turn lanes, or no lines at all: x, z, how far."""
EDGE = 2890, 2218
"""How far the scan goes, to the east and west, to the south and north."""
PIXEL, ACROSS, SIDE = 0.25, 0.1, 8.0
OFF = np.round(np.arange(-SIDE, SIDE + ACROSS / 2, ACROSS), 1)
"""Where a road is looked at, in metres right of its line on the map."""
MIDDLES, HALVES = np.round(np.arange(-5, 5.01, 0.2), 1), np.round(np.arange(2.4, 5.01, 0.2), 1)
"""Where the middle of the two lanes can lie, and how wide a lane can be."""
ASPHALT, EARTH = (30000, 65000), 4000
"""How bright a point of a road can be, and how much brighter than its lanes the earth beside it is."""
WHITE, DOUBLE = 1, 0
MOUTH = 2.5
"""Where the asphalt goes on this far beyond the line along the edge, a side street comes in."""
FAINT, LEAST = 0.4, 6
"""A line with less than this part of its usual brightness is not there, and a rest shorter than this many metres neither."""


def ways(name):
    """A road of the map that goes both ways, from end to end."""
    rows = [LineString(r['p']) for r in town.roads() if r['n'] == name and not r.get('o') and not r['path'] and r['t'] != 'service']
    whole = linemerge(rows) if len(rows) > 1 else rows[0]
    return [w for w in getattr(whole, 'geoms', [whole]) if w.length > 60]


def even(v, n=9):
    return np.convolve(np.pad(v, n // 2, mode='reflect', reflect_type='odd'), np.ones(n) / n, 'valid')


class Way:
    """A road from metre to metre: where it runs, and which side is right."""

    def __init__(self, line):
        p = np.array([line.interpolate(s).coords[0] for s in np.arange(0, line.length, 1.0)])
        self.p = np.column_stack([even(even(v)) for v in p.T])
        d = np.gradient(self.p, axis=0)
        self.d = d / np.maximum(np.hypot(*d.T), 1e-6)[:, None]
        self.right = np.column_stack([-self.d[:, 1], self.d[:, 0]])

    def at(self, off):
        """Points this far right of it."""
        return self.p + self.right * off[:, None]

    def look(self, scan, among=ASPHALT):
        """What the scan has in every strip a metre long and 0.1 m wide: the sum of its points, and their number."""
        along = np.arange(4) * PIXEL - 0.375
        q = self.p[:, None, None] + self.d[:, None, None] * along[None, :, None, None] + self.right[:, None, None] * OFF[None, None, :, None]
        i, j = np.moveaxis((q - [town.WEST, town.NORTH]) / PIXEL, -1, 0).astype(int)
        i, j = i.clip(0, scan.shape[1] - 1), j.clip(0, scan.shape[0] - 1)
        v = np.array(scan[j.min():j.max() + 1, i.min():i.max() + 1], float)[j - j.min(), i - i.min()]
        good = (v > among[0]) & (v < among[1])
        return np.where(good, v, 0).sum(1), good.sum(1)


def around(total, count, along=12):
    """The same over some metres of road."""
    return [uniform_filter1d(a.astype(float), along, axis=0, mode='nearest') * along for a in (total, count)]


def band(total, count, a, b, least=3):
    """The mean from `a` to `b` metres right of each place."""
    s, n = np.zeros_like(total), np.zeros_like(count)
    for q in range(round(min(a, b) / ACROSS), round(max(a, b) / ACROSS) + 1):
        for into, of in ((s, total), (n, count)):
            moved = np.roll(of, -q, 1)
            moved[:, slice(-q, None) if q > 0 else slice(0, -q)] = 0
            into += moved
    return np.where(n >= least, s / np.maximum(n, 1e-6), np.nan)


def shine(total, count):
    """How much every place looks like a painted line, like the left edge of a road and like the right one."""
    mean = partial(band, *around(total, count))
    left, right = mean(-1.3, -0.5), mean(0.5, 1.3)
    line = np.where(np.isfinite(left) & np.isfinite(right), mean(-0.15, 0.15) - np.fmax(left, right), np.nan)
    # Beyond the asphalt lies something brighter: a gutter, or earth.
    left_edge, right_edge = np.fmax(line, 0.6 * (mean(-1, -0.3) - right)), np.fmax(line, 0.6 * (mean(0.3, 1) - left))
    return [np.nan_to_num(v) / 1000 for v in (line, left_edge, right_edge)]


def level(total, count, left, right):
    """How bright the asphalt of the lanes is."""
    mean = band(*around(total, count), -0.2, 0.2, 4)
    mean = np.where((OFF > left[:, None] + 0.5) & (OFF < right[:, None] - 0.5), mean, np.nan)
    some = np.isfinite(mean).any(1)
    k = np.arange(len(mean))
    mean = np.interp(k, k[some], np.nanmedian(mean[some], 1))
    return gaussian_filter1d(median_filter(mean, 31, mode='nearest'), 6)


def spot(off):
    return np.clip(np.round((off + SIDE) / ACROSS).astype(int), 0, len(OFF) - 1)


def through(cost, moves):
    """The cheapest way from one end of a road to the other. Every metre it can make one of these moves, at a price."""
    total, back = cost[0], np.zeros(cost.shape, np.int8)
    for k in range(1, len(cost)):
        best = np.full(total.shape, np.inf)
        for q, (move, price) in enumerate(moves):
            came = np.full(total.shape, np.inf)
            into, out = ([slice(max(s * m, 0), n + min(s * m, 0)) for m, n in zip(move, total.shape)] for s in (1, -1))
            came[tuple(into)] = total[tuple(out)] + price
            better = came < best
            best[better], back[k][better] = came[better], q
        total = best + cost[k]
    at, way = np.unravel_index(np.argmin(total), total.shape), []
    for k in range(len(cost) - 1, -1, -1):
        way.append(at)
        at = tuple(a - m for a, m in zip(at, moves[back[k][at]][0]))
    return np.array(way[::-1])


def near(way, lines, off, far=6.5):
    """The offset of the drawn yellow line that is closest to these, where there is one."""
    tree, found = STRtree(lines), np.full(len(way.p), np.nan)
    for k, (p, right) in enumerate(zip(way.p, way.right)):
        ray = LineString([p - right * far, p + right * far])
        for q in tree.query(ray, predicate='intersects'):
            at = ray.intersection(lines[q])
            for g in getattr(at, 'geoms', [at]):
                if g.geom_type == 'Point':
                    v = float((np.array(g.coords[0]) - p) @ right)
                    if not abs(found[k] - off[k]) <= abs(v - off[k]):
                        found[k] = v
    return found


def paved(way):
    """The middle of the asphalt, over sixty metres."""
    q = way.p[:, None] + way.right[:, None] * OFF[None, :, None]
    on, mid = town.off_street(q[..., 0], q[..., 1], open_air=True) <= 0.05, np.zeros(len(q))
    for k, row in enumerate(on):
        at = np.flatnonzero(row)
        if len(at):
            a = b = at[np.argmin(np.abs(at - len(OFF) // 2))]
            while a and row[a - 1]:
                a -= 1
            while b < len(OFF) - 1 and row[b + 1]:
                b += 1
            mid[k] = (OFF[a] + OFF[b]) / 2
    return median_filter(mid, 61, mode='nearest')


def lanes(way, bright, lines):
    """The middle and both edges of the two lanes, and how sure the paint of each is."""
    n = len(way.p)
    total, count = way.look(bright)
    bold, left, right = shine(total, count)
    line, left, right = np.clip(bold, -0.8, 2.5), np.clip(left, -0.5, 3), np.clip(right, -0.5, 3)
    centre = paved(way)
    old = near(way, lines, centre)
    middle, half = np.meshgrid(MIDDLES, HALVES, indexing='ij')
    cost = 0.25 * (half - 3.2)[None] ** 2 + 0.1 * np.maximum(np.abs(middle[None] - centre[:, None, None]) - 0.8, 0) ** 2
    for v, off, much in ((left, middle - half, 1), (right, middle + half, 1), (line, middle, 0.8)):
        cost = cost - much * v[:, spot(off)]
    follow = lambda off, most: np.nan_to_num(np.minimum(np.abs(off - old.reshape(-1, *[1] * (off.ndim - 1))), most))
    cost += 0.35 * follow(middle[None], 1.5)
    at = through(cost, [((a, b), 1.6 * abs(a) + 2.2 * abs(b)) for a in (-1, 0, 1) for b in (-1, 0, 1)])
    middle, half = MIDDLES[at[:, 0]], HALVES[at[:, 1]]
    old = near(way, lines, middle)

    def closest(off, far, much, more=0):
        """The painted line that runs beside this one, or this one."""
        aside = OFF[None] - off[:, None]
        cost = 0.6 * aside ** 2 + np.where(np.abs(aside) > far, 99, 0) - much + more
        return OFF[through(cost, [((a,), 0.7 * abs(a)) for a in range(-3, 4)])[:, 0]]

    yellow = closest(middle, 1.4, line, 0.5 * follow(OFF[None], 1.0))
    edges = [closest(middle + side * half, 0.9, np.clip(bold, -0.8, 6)) for side in (-1, 1)]
    here = lambda v, off: uniform_filter1d(v[np.arange(n), spot(off)], 15)
    sure, asphalt = [here(line, v) for v in (yellow, *edges)], level(total, count, *edges)
    for k, side in ((1, -1), (2, 1)):
        # The earth beside a road has bright streaks too. On this side of the white line there is asphalt.
        inside = band(*around(total, count), -side, -0.4 * side)[np.arange(n), spot(edges[k - 1])]
        sure[k][uniform_filter1d(np.nan_to_num(inside - asphalt), 15) > EARTH] = 0
    return [gaussian_filter1d(v, 3) for v in (yellow, *edges)], sure, old


def runs(mask, gap=0, least=1):
    """From where to where it holds. Short gaps don't count, and short runs neither."""
    at, out = np.flatnonzero(mask), []
    for k in at:
        if out and k - out[-1][1] <= gap:
            out[-1][1] = k + 1
        else:
            out.append([k, k + 1])
    return [(a, b) for a, b in out if b - a >= least]


def crossings(way, name):
    """Where other streets meet a road."""
    line, out = LineString(way.p), np.zeros(len(way.p), bool)
    for r in town.roads():
        if r['path'] or r['t'] == 'service' or r['n'] == name or r.get('over'):
            continue
        other = LineString(r['p'])
        if other.distance(line) < 9:
            for g in getattr(at := other.intersection(line.buffer(9)), 'geoms', [at]):
                s, reach = line.project(g.centroid), r['w'] / 2 + 3
                out[max(0, int(s - reach)):int(s + reach) + 1] = True
    return out


def points(p):
    return np.round(np.array(LineString(p).simplify(0.06).coords), 2).ravel().tolist()


def read(bright, name, lines):
    """The stretches of a road that can be read, for the file."""
    for line in ways(name):
        way = Way(line)
        (yellow, left, right), (sure, sure_left, sure_right), old = lanes(way, bright, lines)
        here = (np.abs(way.p) < EDGE).all(1)
        for x, z, far in LEAVE:
            here &= np.hypot(*(way.p - [x, z]).T) > far
        met = crossings(way, name)
        for a, b in runs(here, least=40):
            # It begins and ends where it meets what was there.
            same = a + np.flatnonzero(np.abs(old[a:b] - yellow[a:b]) < 0.25)
            a, b = min(same[same < a + 60], default=a), max(same[same > b - 60], default=b - 1) + 1
            put = [[DOUBLE, *points(way.at(yellow)[a + s:a + e])] for s, e in runs(((np.isfinite(old) | (sure > 0.6)) & ~(met & np.isnan(old)))[a:b], 0, 8)]
            for off, good in ((left, sure_left), (right, sure_right)):
                put += [[WHITE, *points(way.at(off)[a + s:a + e])] for s, e in runs(good[a:b] > 0.5, 10, 15)]
            yield {'road': name, 'middle': points(way.at(yellow)[a:b]), 'left': points(way.at(left)[a:b]), 'right': points(way.at(right)[a:b]), 'lines': put}


def bold(total, count, off, here):
    """How much brighter than the asphalt beside it a line is, over all these metres of road together."""
    q = np.round(np.arange(-1.3, 1.31, ACROSS), 1)
    s, n = (np.array([v[here, spot(off[here] + d)].sum() for d in q]) for v in (total, count))
    mean = lambda part: s[part].sum() / n[part].sum() if n[part].sum() >= 8 else np.nan
    return (mean(np.abs(q) < 0.2) - np.fmax(mean(q < -0.45), mean(q > 0.45))) / 1000


def opened(row, bright):
    """The same stretch, with no white line across the mouth of a side street where the scan shows none."""
    way = Way(LineString(np.reshape(row['middle'], (-1, 2))))
    seen, met, zones = way.look(bright), crossings(way, row['road']), []
    for side, name in ((-1, 'left'), (1, 'right')):
        edge = LineString(np.reshape(row[name], (-1, 2)))
        off = np.array([(np.array(edge.interpolate(edge.project(Point(p))).coords[0]) - p) @ r for p, r in zip(way.p, way.right)])
        for a, b in runs(met & (town.off_street(*way.at(off + side * MOUTH).T, open_air=True) <= 0), 2, 4):
            beside = np.r_[max(0, a - 27):max(0, a - 2), min(b + 2, len(off)):min(b + 27, len(off))]
            if len(beside) and bold(*seen, off, np.arange(a + 1, b - 1)) < FAINT * bold(*seen, off, beside):
                zones.append(LineString(way.at(off)[a:b]).buffer(0.6, cap_style='flat'))
    lines = [line for line in row['lines'] if line[0] != WHITE]
    for line in (line for line in row['lines'] if line[0] == WHITE):
        rest = LineString(np.reshape(line[1:], (-1, 2))).difference(union_all(zones))
        lines += [[WHITE, *points(g.coords)] for g in getattr(rest, 'geoms', [rest]) if g.length > LEAST]
    return {**row, 'lines': lines}


def measure(bright):
    lines = [w for k, w in zip(*paint()) if k in YELLOW]
    rows = [opened(row, bright) for name in ROADS for row in read(bright, name, lines)]
    READ.write_text('[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in rows) + '\n]\n')
    print(len(rows), 'stretches,', round(sum(LineString(np.reshape(r['middle'], (-1, 2))).length for r in rows)), 'm')


def drive():
    """Puts the traffic of these roads in the middle of its lanes, and around the turn lanes."""
    roads, changed = json.loads(FILE.read_text()), 0
    known, past = {}, {}
    for row, wide in zip(json.loads(READ.read_text()), json.loads(VERGES.read_text())):
        lines = [LineString(np.reshape(row[k], (-1, 2))) for k in ('middle', 'left', 'right')]
        known.setdefault(row['road'], []).append((*lines, np.array([wide['left'], wide['right']]) / 10))
    for name, *lane in json.loads(POCKETS.read_text()):
        past.setdefault(name, []).append(LineString(np.reshape(lane, (-1, 2))))
    for road in roads:
        if road['n'] not in {*known, *past} or 'l' not in road or road.get('o'):
            continue
        p = np.cumsum(np.array(road['p'], float).reshape(-1, 2), 0) / 10
        line, old = LineString(p), np.array(road['l'], float).reshape(4, -1) / 10
        new, sure = old.copy(), np.zeros(old.shape, bool)
        for k in range(old.shape[1]):
            s = min(k * 10.0, line.length)
            here, ahead, behind = (np.array(line.interpolate(np.clip(v, 0, line.length)).coords[0]) for v in (s, s + 4, s - 4))
            d = (ahead - behind) / np.hypot(*(ahead - behind))
            at, right = Point(here), np.array([-d[1], d[0]])
            off = lambda way: float((np.array(way.interpolate(way.project(at)).coords[0]) - here) @ right)
            for middle, *edges, wide in known.get(road['n'], []):
                along = middle.project(at)
                if middle.distance(at) > 7 or not 1 < along < middle.length - 1:
                    continue
                y, a, b = off(middle), *map(off, edges)
                # Where no white line is painted, a lane ends with the asphalt.
                a, b = np.minimum(np.abs([a - y, b - y]), wide[:, min(int(along), wide.shape[1] - 1)])[::1 if a < b else -1]
                # Beside a wide shoulder nobody drives in the middle.
                new[:2, k], new[2:, k], sure[:, k] = y + np.clip(b / 2, 1.3, 1.9), np.clip(a / 2, 1.3, 1.9) - y, True
            for lane in past.get(road['n'], []):
                along = lane.project(at)
                if lane.distance(at) > 7 or not 1 < along < lane.length - 1:
                    continue
                behind, ahead = (np.array(lane.interpolate(along + v).coords[0]) for v in (-1, 1))
                with_it = float((ahead - behind) @ d)
                if abs(with_it) > 1.4:
                    files = slice(0, 2) if with_it > 0 else slice(2, 4)
                    new[files, k], sure[files, k] = off(lane) * np.sign(with_it), True
        after = np.array([file(o, v, s) if s.sum() > 1 else o for o, v, s in zip(old, new, sure)])
        if np.abs(after - old).max() > 0.15:
            road['l'], changed = [int(v) for v in np.round(after * 10).ravel()], changed + 1
    FILE.write_text(json.dumps(roads, separators=(',', ':')))
    print(changed, 'stretches of road with their traffic in its lanes')


if __name__ == '__main__':
    if len(sys.argv) > 1:
        measure(np.load(sys.argv[1], mmap_mode='r'))
    else:
        drive()
