"""The barrier along the median of Highway 24, and the shoulder in front of it, where the laser hit them.

    pip install numpy scipy opencv-python-headless shapely triangle laspy[lazrs]
    python3 scripts/streets/barriers.py            # before spans.py, takes two minutes, does nothing the second time

The first survey took the edge of the asphalt from how the ground reflects, and beside the yellow lines that went
wrong: gravel passed for asphalt, bushes hid it, and so the barrier wound its way from one metre beside the paint to
seven and back. In the scan it is a straight row of hits three quarters of a metre above the road, three and a half
metres from the yellow line. This follows that row from one bridge to the next, paves the shoulder up to it and stands
the barrier there. It also takes away the barriers and rails beside the other lanes that the laser never hit.
"""
import gzip
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import shapely
from scipy.ndimage import gaussian_filter1d, uniform_filter1d
from scipy.spatial import cKDTree
from spans import BARRIER, CORNER, CRUMB, EAST, FILE, PARAPET, RAIL, WEST, Edge, Road, Way, areas, even, fetch, lay, pack, points, ring, runs, sheet, thin, tiles, tones
from town import DEEP, WIDE

MAP = shapely.box(0, 0, round(WIDE * 100), round(DEEP * 100))

INNER = 0.3
"""Metres from the yellow line to where the new asphalt starts."""
FINE, REACH = 0.1, 9
"""Metres to a step across the road, and how far from the yellow line a barrier can be."""
FACE = 0.27
"""Metres from the foot of a barrier to its middle, as freeway.ts draws it."""
BARE = [
    # Where no barrier stands: the carriageway, the end of the last one, and the beginning of the next, or None where
    # that is a bridge or the edge of the map. Then places along the yellow line, and how far from it the asphalt ends
    # there. The ground beyond is brighter, and soon starts to climb.
    (WEST, (-2502.4, -443.9), None, [((-2556.4, -454.2), 3.3), ((-2527, -448.6), 3.5), ((-2487.7, -441), 3.4), ((-2360, -416.8), 3.2), ((-2212.6, -388.7), 3.4),
                                     ((-2114, -372.4), 4.1), ((-2064.2, -367.8), 4), ((-2004.2, -365.8), 3.3), ((-1884.6, -373.4), 3.2)]),
    (EAST, (-1995.1, -323.9), None, [((-1995.1, -323.9), 3.7), ((-1958.1, -321.7), 6), ((-1878.3, -324.7), 6), ((-1853.5, -327.7), 5), ((-1828.7, -331.5), 3.4)]),
    (EAST, (853.5, -754.7), (1039.6, -793.1), [((838.9, -751.7), 3.5), ((873.1, -758.8), 2.8), ((1029.8, -791.1), 2.8), ((1078.8, -801.3), 3.4)]),
    (EAST, (1827.8, -957), (2219.5, -1037.9), [((1827.8, -957), 3.3), ((1857.2, -963.1), 2.9), ((2204.8, -1035), 2.9), ((2219.5, -1037.9), 3.3), ((2253.9, -1044.3), 3.5)]),
    (EAST, (2695.4, -1075.4), None, [((2695.4, -1075.4), 3.4), ((2710.4, -1075.9), 2.7), ((2894.3, -1082.3), 2.9)]),
]
NEWS = 1000
"""Square metres of asphalt that have to be missing."""
SHORT, SEEN, HEDGE = 8, {BARRIER: 0.4, RAIL: 0.12}, 2.5
"""Barriers and rails that do not lead onto a bridge have to be that long in metres, and to have hits on this share of
them, of which a thin rail catches few, and twice as many as the ground beside it. With that many hits above each metre
it is a hedge."""


class Scan:
    """The hits around one yellow line: metres along it, metres towards the median, and metres above the lanes."""

    def __init__(self, way, sign):
        self.long = len(way.p)

        def part(a):
            q = way.p[a : a + 260]
            p = fetch(*(q.min(0) - 14), *(q.max(0) + 14))
            s, c = way.to(p)
            return np.column_stack([s, c * sign, p[:, 2]])[(s >= a) & (s < min(a + 250, self.long)) & (np.abs(c) < 11) & (p[:, 3] != 7)]

        with ThreadPoolExecutor(4) as pool:
            hits = np.vstack(list(pool.map(part, range(0, self.long, 250))))
        self.s, self.m, y = hits[np.argsort(hits[:, 0])].T
        # The plane of the lanes: how high it is at the yellow line, and how much it rises with every metre towards the median.
        level, self.tilt = (np.interp(np.arange(self.long), np.arange(len(q)) * 2, q) for q in self.lanes(y))
        self.high = y - np.interp(self.s, np.arange(self.long), level) - self.m * np.interp(self.s, np.arange(self.long), self.tilt)

    def lanes(self, y):
        """The plane of the lanes every two metres: its height at the yellow line, and its tilt."""
        out = []
        for at in range(0, self.long, 2):
            i, j = np.searchsorted(self.s, [at - 5, at + 5])
            on = np.abs(self.m[i:j] + 4.2) < 4.8
            m, q = self.m[i:j][on], y[i:j][on]
            keep = np.abs(q - np.median(q)) < 1
            for _ in range(4):
                fit = np.polyfit(m[keep], q[keep], 1)
                off = np.abs(np.polyval(fit, m) - q)
                keep = off < max(0.06, 2 * np.median(off[keep]))
            out.append(fit[::-1])
        return np.array(out).T

    def middle(self, values, ok, reach=4):
        """The median of the hits' values around every metre."""
        s, values = self.s[ok], values[ok]
        ends = np.searchsorted(s, np.arange(self.long)[:, None] + [-reach, reach + 1])
        out = np.array([np.median(values[i:j]) if j - i > 3 else np.nan for i, j in ends])
        lost = np.isnan(out)
        out[lost] = np.interp(np.flatnonzero(lost), np.flatnonzero(~lost), out[~lost])
        return out

    def barrier(self):
        """How far from the yellow line the middle of the barrier is at every metre."""
        wall = (self.high > 0.35) & (self.high < 1.2)
        i, j = self.s[wall].astype(int), np.floor(self.m[wall] / FINE).astype(int)
        ok = (j >= 0) & (j < round(REACH / FINE))
        count = np.zeros((self.long, round(REACH / FINE)))
        np.add.at(count, (i[ok], j[ok]), 1)
        near = uniform_filter1d(uniform_filter1d(count, 13, axis=0) * 13, 4, axis=1) * 4
        # The fence of the tracks farther on gives hits, too. The way there leads across the barrier, and that costs more.
        crossed = np.pad(np.cumsum(uniform_filter1d(count, 5, axis=0), 1), ((0, 0), (4, 0)))[:, : count.shape[1]]
        at = (follow(np.minimum(near, 24) / 24 - 0.5 * crossed) + 0.5) * FINE
        return gaussian_filter1d(self.middle(self.m, wall & (np.abs(self.m - at[self.s.astype(int)]) < 0.3)), 3)

    def sag(self, edge):
        """How much higher the shoulder is in front of its edge than the lanes would be there."""
        far = edge[self.s.astype(int)] - self.m
        return gaussian_filter1d(self.middle(self.high, (far > 0.1) & (far < 1.2) & (np.abs(self.high) < 0.6)), 6)


def follow(score):
    """The best way through a picture from its first row to its last, at most two steps to the side in each."""
    best, back = score[0], np.zeros(score.shape, int)
    for k in range(1, len(score)):
        wide = np.pad(best, 2, constant_values=-1e9)
        ways = np.stack([wide[d : d + len(best)] - 0.25 * abs(d - 2) for d in range(5)])
        choice = ways.argmax(0)
        back[k] = choice - 2
        best = ways[choice, np.arange(len(best))] + score[k]
    path = [int(best.argmax())]
    for k in range(len(score) - 1, 0, -1):
        path.append(path[-1] + back[k, path[-1]])
    return np.array(path[::-1])


def level(way, sign, s, road):
    """The road close to the yellow line at these places along it."""
    y = road.at(way.back(s, sign * INNER))
    lost = np.isnan(y)
    y[lost] = np.interp(s[lost], s[~lost], y[~lost])
    return y


class Shoulder(Edge):
    """The road from the yellow line to its edge along the median, which is given as x, z, y from west to east."""

    pale = pairs = ()

    def __init__(self, way, sign, line, road):
        self.way, self.sign, self.road, self.p, self.top = way, sign, road, line[:, :2], line[:, 2]
        self.s, self.c = way.to(self.p)
        self.low = level(way, sign, self.s, road)
        self.fill = areas(shapely.intersection(ring(way.back(self.s, sign * INNER), self.p[::-1]), MAP))
        self.cut = self.beyond(road)
        # A little smaller, so that it does not touch what is next to it.
        self.zone = areas(shapely.union_all([self.fill, self.cut], grid_size=1)).buffer(-1)

    def at(self, s):
        return np.interp(s, self.s, self.c)

    def pave(self, shape):
        """A shape with this shoulder in it, and without what is behind the barrier."""
        shape = areas(shapely.union(areas(shapely.difference(shape, self.cut, grid_size=1)), self.fill, grid_size=1))
        return shapely.union_all([part for part in shapely.get_parts(shape) if part.area > CRUMB])

    def height(self, p):
        """The road as it was in the lanes, and from there straight to the edge."""
        s, c = self.way.to(p)
        c = c * self.sign
        share = np.clip((c - INNER) / (self.at(s) * self.sign - INNER), 0, 1)
        y = np.interp(s, self.s, self.low) * (1 - share) + np.interp(s, self.s, self.top) * share
        old = self.road.at(p)
        lanes = (c < INNER) & ~np.isnan(old)
        y[lanes] = old[lanes]
        return y


def concrete(way, sign, file, road):
    """Where the bridges and the slabs that lead onto them begin and end along the median. The road there belongs to spans.py."""
    pale = np.unique(road.tri[road.deck == 1])
    at, c = way.to(road.v[pale, :2] / 100 + CORNER)
    at = at[np.abs(c * sign - 1.5) < 2]
    out = []
    for kind, *row in file['rims']:
        s, c = way.to(points(row))
        if kind == PARAPET and 0 < np.median(c * sign) < 6:
            near = at[(at > s.min() - 18) & (at < s.max() + 18)]
            out.append((min(near.min(), s.min()) - 1, max(near.max(), s.max()) + 1))
    return sorted(out)


def shoulders(side, way, sign, file, road):
    """Those along one yellow line from west to east, and the barriers as x, z, y, with the road on their right."""
    scan, along = Scan(way, sign), np.arange(len(way.p))
    foot = scan.barrier() - FACE
    wide, stands = foot.copy(), np.ones(len(foot), bool)
    decks = concrete(way, sign, file, road)
    for own, end, begin, table in BARE:
        if own != side:
            continue
        a, *s = way.to(np.array([end, *(place for place, _ in table)]))[0]
        b = way.to(np.array([begin]))[0][0] if begin else min((first for first, _ in decks if first > a), default=len(along))
        stands[(along > a) & (along < b)] = False
        here = (along >= s[0]) & (along <= max(b, s[-1]))
        bare = np.interp(along, s, [m for _, m in table])
        wide[here] = np.where(stands, np.minimum(foot, bare), bare)[here]
    low, sag = level(way, sign, along, road), scan.sag(wide)

    def line(s, far):
        return thin(np.column_stack([way.back(s, sign * far[s]), low[s] + scan.tilt[s] * (far[s] - INNER) + sag[s]]), 0.02, 8)

    on = np.flatnonzero(road.on(way.back(along, sign * INNER)))
    # It begins and ends a little beyond the map, whose edge it meets askew.
    ends = [on[0] - 15, *(q for deck in decks for q in deck), on[-1] + 15]
    made, lines = [], []
    for a, b in zip(ends[::2], ends[1::2]):
        s = along[(along >= a) & (along <= b)]
        if len(s) < 2:
            continue
        made.append(Shoulder(way, sign, line(s, wide), road))
        for i, j in runs(stands[s] & shapely.contains_xy(MAP, *sheet(way.back(s, sign * foot[s])).T)):
            if j - i > SHORT:
                lines.append(line(s[i:j], foot)[::sign])
    print(('West', 'East')[side] + 'bound:', len(made), 'shoulders,', round(float(np.median(wide)), 1), 'm wide')
    return made, lines


def seen(kind, p):
    """Whether the laser hit a barrier or rail that is said to stand along this line of x, z, y."""
    p = even(p, 1)
    cloud = fetch(*(p.min(0)[:2] - 3), *(p.max(0)[:2] + 3))
    d = np.gradient(p[:, :2], axis=0)
    d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
    far, k = cKDTree(p[:, :2]).query(cloud[:, :2])
    out = ((cloud[:, :2] - p[k, :2]) * np.column_stack([d[k, 1], -d[k, 0]])).sum(1)
    high = cloud[:, 2] - p[k, 2]
    near = (far < 2.4) & (cloud[:, 3] != 7)
    low, close = near & (high > 0.3) & (high < 1), np.abs(out - 0.3) < 0.6
    share = (np.bincount(k[low & close], minlength=len(p)) > 0).mean()
    beside = np.count_nonzero(low & ~close) / 3
    above = np.count_nonzero(near & (high > 1.2) & (high < 6)) / len(p)
    return share >= SEEN[kind] and np.count_nonzero(low & close) > 2 * beside and above < HEDGE


def borders(rows, made, lines):
    """What stands along the edges: the new barriers, and of the old rows what is elsewhere and can be seen in the scan."""
    zone = shapely.union_all([b.zone for b in made]).buffer(12)
    shapely.prepare(zone)
    ends = np.vstack([points(row)[[0, -1], :2] for kind, *row in rows if kind == PARAPET])
    kept, asked = [], []
    for kind, *row in rows:
        if kind not in (BARRIER, RAIL):
            kept.append([kind, *row])
            continue
        p = even(points(row), 0.25)
        for a, b in runs(~shapely.contains_xy(zone, *sheet(p).T)):
            onto = cKDTree(ends).query(p[[a, b - 1], :2])[0].min() < 0.3
            if onto or (b - a) / 4 > SHORT:
                (kept if onto else asked).append([kind, *(row if b - a == len(p) else pack(thin(p[a:b])))])
    with ThreadPoolExecutor(3) as pool:
        there = list(pool.map(lambda row: seen(row[0], points(row[1:])), asked))
    print(there.count(False), 'of', len(there), 'other barriers and rails are not in the scan')
    return kept + [row for row, ok in zip(asked, there) if ok] + [[BARRIER, *pack(p)] for p in lines]


def main():
    file = json.loads(gzip.decompress(FILE.read_bytes()))
    road = Road(file['tiles'])
    made, lines = [], []
    for side, sign in ((WEST, -1), (EAST, 1)):
        a, b = shoulders(side, Way(points(file['ways'][side]), 9), sign, file, road)
        made += a
        lines += b
    if areas(shapely.difference(shapely.union_all([b.fill for b in made], grid_size=1), road.shape, grid_size=1)).area < 1e4 * NEWS:
        print('The shoulders are paved already')
        return
    v, tri, pale, out = lay(road, made)
    file['tiles'] = tiles(file, road, v, tri, pale, tones(road, made, v), out)
    file['rims'] = borders(file['rims'], made, lines)
    print(len(road.tri), 'triangles became', len(tri), 'and the asphalt', round((out.area - road.shape.area) / 1e4), 'm2 more')
    FILE.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))


if __name__ == '__main__':
    main()
