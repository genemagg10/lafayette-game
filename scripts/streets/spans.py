"""The bridges of Highway 24: straight edges, a gap between two decks where there is one, and concrete underneath.

    pip install numpy scipy opencv-python-headless shapely triangle laspy[lazrs]
    python3 scripts/streets/spans.py ortho_2018.png ortho_2021.png            # safe to run again

The first survey followed the edge of the asphalt, and beside a bridge that edge wanders: some decks sagged, bulged or
grew together, and none had anything to see from below. The laser hit the parapets and the street under them, so it
knows where each deck ends to about fifteen centimetres. This lays all 22 decks again between edges measured that way,
as one smooth surface each, leads the road on both sides back to the edges it had, and builds the girders, and walls
wherever the road stands higher than the ground beside it. The aerial photographs show where the pale concrete of
each deck begins and ends. Everything goes into public/assets/streets/freeway.lft.
"""
import gzip
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import shapely
import triangle
from scipy.interpolate import BSpline
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'forest'))
import town  # noqa: E402
from points import fetch  # noqa: E402

FILE = town.PUBLIC / 'assets/streets/freeway.lft'
CORNER = np.array([town.WEST, town.NORTH])
TILE = 51200
BARRIER, PARAPET, RAIL = KINDS = 1, 2, 3
"""What stands along an edge, as in freeway.ts."""
COLUMN, BART = 70, 80
"""The radius of a column under the freeway and of one that carries the trains, in centimetres."""
WALK, END, SPAN = 2.4, 4.5, 34
"""Metres from a curb to a column, from the end of a deck to the first one, and from one row to the next at most."""
NARROW, LOW = 9, 3.3
"""No street is narrower than this with its sidewalks, and no column shorter than this."""
LEAD = 44
"""Metres of road beside a deck in which its edges may find back to where they were."""
CONCRETE = 1.27
"""How much lighter than the asphalt a deck is in the file, for it to be as much lighter in the game as in the photographs."""
CRUMB = 200000
"""Square centimetres of asphalt that are not worth keeping on their own."""
LIP, DEPTH, LEAN = 0.5, 1.75, 1.35
"""Metres that the edge of a deck is high, that its girders reach below the road, and that they stand back from the edge."""
WEST, EAST, RAMP = 0, 1, 2
"""The carriageways, by the way their traffic runs, and the ramp that crosses two others."""
CROSSING = 1780
"""That ramp's row in roads.json."""

BRIDGES = [
    # Decks side by side, from north to south, each with its carriageway, both ends of its north edge and of its south
    # edge as class 17 of the scan shows them. Then how many metres the gap between two decks goes on, to the west and
    # to the east, until it is the one that was there. 0 where it ends with the decks.
    ('Acalanes Road', [(WEST, (-2627, -505), (-2574, -494.9), (-2602, -488.2), (-2574, -483)),
                       (WEST, (-2603, -484.3), (-2575, -479.8), (-2612, -460.4), (-2571, -454.2))], (0, 0)),
    ('Acalanes Road', [(EAST, (-2600, -438.8), (-2565, -433.6), (-2601, -417.8), (-2566, -411.5)),
                       (EAST, (-2592, -409), (-2555, -402.9), (-2604, -400.6), (-2554, -392))], (20, 14)),
    ('El Nido Ranch Road', [(WEST, (-1855, -393.3), (-1677, -413.6), (-1855, -375.2), (-1677, -393.4))], (0, 0)),
    ('El Nido Ranch Road', [(EAST, (-1808, -336.8), (-1612, -368.6), (-1785, -323.4), (-1594, -349.8))], (0, 0)),
    ('Dolores Drive', [(WEST, (-354, -492.4), (-309, -504.4), (-348, -472.3), (-306, -486.5))], (0, 0)),
    ('Dolores Drive', [(EAST, (-328, -451.8), (-290, -461.8), (-327, -431.5), (-287, -442.6))], (0, 0)),
    ('Happy Valley Road', [(WEST, (-133, -560), (-79, -576), (-127, -541.6), (-75, -556.8))], (0, 0)),
    ('Happy Valley Road', [(EAST, (-121, -515), (-70, -530), (-118, -497), (-67, -511.2))], (0, 0)),
    ('Oak Hill Road', [(WEST, (276, -684.4), (346, -699.8), (287, -664.6), (355, -679.4))], (0, 0)),
    ('Oak Hill Road', [(EAST, (313, -644.6), (382, -658.8), (323, -628.4), (391, -640.4))], (0, 0)),
    ('First Street', [(WEST, (704, -785.8), (757, -796.6), (706, -776.8), (759, -789.4)),
                      (WEST, (708, -774), (756, -784.4), (713, -754.4), (760, -763.6))], (0, 8)),
    ('First Street', [(EAST, (715, -728.2), (760, -737.4), (719, -709.4), (763, -717.6))], (0, 0)),
    ('Brown Avenue', [(WEST, (1133, -862.5), (1275, -889), (1103, -833.4), (1277, -866))], (0, 0)),
    ('Brown Avenue', [(EAST, (1109, -810), (1278, -844.5), (1115, -786.8), (1284, -822))], (0, 0)),
    ('Pleasant Hill Road', [(WEST, (2508, -1124.6), (2591, -1128.6), (2511, -1113.4), (2592, -1117.2)),
                            (WEST, (2511, -1111), (2592, -1114.6), (2512, -1090.6), (2593, -1093.6))], (0, 0)),
    ('Pleasant Hill Road', [(EAST, (2518, -1071), (2600, -1074.2), (2518, -1050.7), (2601, -1053.8)),
                            (EAST, (2521, -1048.4), (2603, -1051), (2521, -1033), (2604, -1040))], (20, 0)),
    ('the ramps', [(RAMP, (2427.5, -981), (2439.6, -911.5), (2418.8, -978), (2431.3, -911.5))], (0, 0)),
]


def steps(rows):
    """Whole numbers, each as the step from the row before."""
    return np.diff(np.asarray(rows), axis=0, prepend=np.zeros((1, np.shape(rows)[1]), int)).ravel().tolist()


def points(row):
    """x, z, y in metres of a list from the file."""
    return np.cumsum(np.reshape(row, (-1, 3)), 0) / 100 + [*CORNER, 0]


def pack(p):
    """And back."""
    return steps(np.round((np.asarray(p) - [*CORNER, 0]) * 100).astype(int))


def sheet(p):
    """Places in metres as the centimetres of the file, in which all shapes here are."""
    return (np.asarray(p)[..., :2] - CORNER) * 100


def areas(shape):
    """Only what has an area, on whole centimetres."""
    parts = shapely.get_parts(shapely.set_precision(shapely.make_valid(shape), 1))
    return shapely.union_all([q for q in parts if q.geom_type == 'Polygon'], grid_size=1)


def ring(*lines):
    return areas(shapely.Polygon(np.round(sheet(np.vstack(lines)))))


def even(p, step):
    """The same line with a point at least that often."""
    far = np.r_[0, np.hypot(*np.diff(p[:, :2], axis=0).T).cumsum()]
    s = np.unique(np.r_[far, np.arange(0, far[-1], step)])
    return np.column_stack([np.interp(s, far, p[:, k]) for k in range(p.shape[1])])


def thin(p, off=0.03, far=16.0):
    """Without the points that a straight line passes that close to."""
    keep, i = [0], 0
    while i < len(p) - 1:
        j = i + 1
        while j + 1 < len(p) and np.hypot(*(p[j + 1] - p[i])[:2]) < far:
            d, q = p[j + 1] - p[i], p[i + 1 : j + 1] - p[i]
            if np.linalg.norm(q - np.outer(q @ d / max(d @ d, 1e-9), d), axis=1).max() > off:
                break
            j += 1
        keep.append(j)
        i = j
    return p[keep]


def runs(mask):
    """Where a list of yes and no says yes: from, to."""
    return np.flatnonzero(np.diff(np.r_[False, mask, False].astype(int))).reshape(-1, 2)


class Way:
    """A line along the road, west to east. Any place is so many metres along it and so many north of it."""

    def __init__(self, line, smooth):
        line = line[:, :2] if line[0, 0] < line[-1, 0] else line[::-1, :2]
        far = np.r_[0, np.hypot(*np.diff(line, axis=0).T).cumsum()]
        s = np.arange(0, far[-1])
        self.p = gaussian_filter1d(np.column_stack([np.interp(s, far, line[:, k]) for k in (0, 1)]), smooth, axis=0, mode='nearest')
        self.t = np.gradient(self.p, axis=0)
        self.t /= np.hypot(*self.t.T)[:, None]
        self.near = cKDTree(self.p)

    def to(self, p):
        p = np.asarray(p, float)[..., :2]
        k = self.near.query(p)[1]
        d, t = p - self.p[k], self.t[k]
        return k + (d * t).sum(-1), d[..., 0] * t[..., 1] - d[..., 1] * t[..., 0]

    def back(self, s, c):
        s, c = np.broadcast_arrays(np.atleast_1d(np.asarray(s, float)), c)
        k = np.arange(len(self.p))
        x, z, u, v = (np.interp(s, k, a) for a in (*self.p.T, *self.t.T))
        size = np.hypot(u, v)
        return np.column_stack([x + v / size * c, z - u / size * c])


class Road:
    """The freeway's asphalt as the file has it."""

    def __init__(self, tiles):
        v, tri, deck, edge, tone, at = [], [], [], [], [], 0
        for tile in tiles:
            for part in tile['parts']:
                v.append(np.cumsum(np.reshape(part['v'], (-1, 3)), 0))
                tri.append(np.cumsum(part['t']).reshape(-1, 3) + at)
                deck.append(np.full(len(tri[-1]), part['deck']))
                edge += part['e']
                tone += part['c']
                at += len(v[-1])
        self.tri, self.deck = np.vstack(tri), np.concatenate(deck)
        self.v, first, same = np.unique(np.vstack(v), axis=0, return_index=True, return_inverse=True)
        same = same.ravel()
        # Where concrete meets asphalt the points lie on top of each other, and each side has a tone of its own.
        self.tones = np.zeros((2, len(self.v)))
        for kind in (0, 1):
            for k in (1 - kind, kind):
                own = np.unique(self.tri[self.deck == k])
                self.tones[kind, same[own]] = np.array(tone)[own]
        self.tri, self.edge = same[self.tri], np.array(edge)[first]
        self.faces = shapely.polygons(self.v[self.tri][:, :, :2].astype(float))
        self.shape = areas(shapely.union_all(self.faces, grid_size=1))
        shapely.prepare(self.shape)
        self.tree, self.near = shapely.STRtree(self.faces), cKDTree(self.v[:, :2])

    def on(self, p):
        return shapely.contains_xy(self.shape, *sheet(p).T)

    def about(self, p):
        """Roughly how high it is, from the points around."""
        return np.median(self.v[self.near.query(sheet(p), k=8)[1], 2], axis=-1) / 100

    def at(self, p):
        """How high it is at each place, or nan beside it."""
        y = np.full(len(p), np.nan)
        if len(p):
            q = sheet(p)
            found, k = self.tree.query(shapely.points(q), predicate='intersects')
            a, b, c = np.moveaxis(self.v[self.tri[k]].astype(float), 1, 0)
            b, c, d = b - a, c - a, q[found] - a[:, :2]
            size = b[:, 0] * c[:, 1] - b[:, 1] * c[:, 0]
            ok = np.abs(size) > 1
            u = (d[ok, 0] * c[ok, 1] - d[ok, 1] * c[ok, 0]) / size[ok]
            w = (b[ok, 0] * d[ok, 1] - b[ok, 1] * d[ok, 0]) / size[ok]
            y[found[ok]] = (a[ok, 2] + u * b[ok, 2] + w * c[ok, 2]) / 100
        return y


class Edge:
    """One side of a deck: how far north of the line it runs, at every place along it."""

    def __init__(self, way, ends, sign):
        self.way, self.sign = way, sign
        s, c = way.to(ends)
        self.s0, self.s1 = s
        self.fit = np.polyfit([-1, 1], c, 1)

    def at(self, s):
        """Beyond the ends of the deck it goes straight on."""
        t = (np.asarray(s, float) - self.s0) / (self.s1 - self.s0) * 2 - 1
        near = np.clip(t, -1, 1)
        return np.polyval(self.fit, near) + np.polyval(np.polyder(self.fit), near) * (t - near)

    def measure(self, s, c, high):
        """Moves it to where the laser stops hitting the deck, hits the parapet, and then only what is far below."""
        out = (c - self.at(s)) * self.sign
        near = (np.abs(out) < 6) & (s > self.s0 - 4) & (s < self.s1 + 4)
        s, out, high = s[near], out[near], high[near]
        deck, wall, low = np.abs(high) < 0.3, (high > 0.45) & (high < 1.25), high < -1
        worth = [(deck, -3, 0, 1), (deck, 0, 2, -1.5), (low, 0, 3, 1), (low, -3, 0, -1.5), (wall, -0.5, 0.05, 3)]
        tries, places = np.arange(-2.6, 2.61, 0.1), np.arange(self.s0, self.s1 + 1, 2)
        found, sure = [], []
        for a in places:
            here = np.abs(s - a) < 3
            score = 0
            for kind, first, last, each in worth:
                q = np.sort(out[here & kind])
                score = score + each * (np.searchsorted(q, tries + last) - np.searchsorted(q, tries + first))
            found.append(tries[np.argmax(score)])
            sure.append(1 if (here & low).sum() > 25 else 0.15)
        long = self.s1 - self.s0
        t, c = (places - self.s0) / long * 2 - 1, self.at(places) + self.sign * np.array(found)
        sure, keep = np.array(sure), np.ones(len(t), bool)
        for _ in range(8):
            self.fit = np.polyfit(t[keep], c[keep], 1 if long < 62 else 2 if long < 140 else 3, w=sure[keep])
            off = np.abs(c - self.at(places))
            keep = off < max(0.35, 2.2 * np.median(off[keep]))
        return float(np.sqrt(np.mean(off[keep] ** 2)))

    def old(self, road, s, c):
        """Where the asphalt ended at a place, closest to an offset."""
        tries = c + np.arange(-14, 14, 0.02)
        on = road.on(self.way.back(s, tries))
        ends = np.flatnonzero(on[:-1] & ~on[1:] if self.sign > 0 else ~on[:-1] & on[1:])
        return tries[ends[np.argmin(np.abs(tries[ends] - c))]] + 0.01 if len(ends) else np.nan

    def lead(self, road, end, far):
        """A smooth curve from a corner of the deck to the old edge: places along the road, and offsets."""
        reach = far - end
        u = np.linspace(0, 1, round(abs(reach) / 2.5) + 1)
        before, there, after = (self.old(road, far + d, self.at(far)) for d in (-1.5, 0, 1.5))
        leave, arrive = (self.at(end + 0.5) - self.at(end - 0.5)) * reach, np.clip((after - before) / 3, -0.7, 0.7) * reach
        curve = (1 + 2 * u) * (1 - u) ** 2 * self.at(end) + u * (1 - u) ** 2 * leave + u * u * (3 - 2 * u) * there + u * u * (u - 1) * arrive
        return end + u * reach, curve

    def draw(self, road, west, east):
        """The whole line, from so far west of the deck to so far east of it. Without a place it ends where it bends the least."""
        s = [np.linspace(self.s0, self.s1, round((self.s1 - self.s0) / 4) + 1)]
        c = [self.at(s[0])]
        for end, side, far in ((self.s0, -1, west), (self.s1, 1, east)):
            if far is not None and abs(far - end) < 2:
                own = np.array([end, far]), self.at([end, far])
            elif far is not None:
                own = self.lead(road, end, far)
            else:
                tries = [self.lead(road, end, end + side * long) for long in range(20, LEAD + 1, 4)]
                bends = [np.abs(np.diff(b) / np.diff(a) - (self.at(end + 0.5) - self.at(end - 0.5))).max() + 0.002 * abs(a[-1] - end) for a, b in tries]
                own = tries[int(np.nanargmin(bends))]
            s.append(own[0][1:])
            c.append(own[1][1:])
        self.s, self.c = np.r_[s[1][::-1], s[0], s[2]], np.r_[c[1][::-1], c[0], c[2]]
        self.mark([])

    def mark(self, places):
        """Put points there, too, as far as the line goes."""
        s = np.union1d(self.s, [m for m in places if self.s[0] < m < self.s[-1]])
        self.s, self.c = s, np.interp(s, self.s, self.c)
        self.first, self.last = (int(np.argmin(np.abs(s - end))) for end in (self.s0, self.s1))
        self.p = self.way.back(self.s, self.c)

    def line(self, s):
        """The edge as it is drawn, or the deck's own beyond that."""
        return np.where((s >= self.s[0]) & (s <= self.s[-1]), np.interp(s, self.s, self.c), self.at(s))

    def joined(self, line):
        """Whether a ramp comes in or leaves on either side of the deck."""
        return any(line.intersects(shapely.LineString(sheet(q))) for q in (self.p[: self.first + 1], self.p[self.last :]) if len(q) > 1)

    def beyond(self, road, ramps=shapely.Polygon()):
        """The asphalt outside of the line, as a shape to take away, without that of the ramps."""
        s = np.linspace(self.s[0], self.s[-1], round((self.s[-1] - self.s[0]) / 0.5) + 1)
        c, tries = self.line(s), np.arange(0.05, 14, 0.1)
        on = road.on(self.way.back(np.repeat(s, len(tries)), (c[:, None] + self.sign * tries).ravel())).reshape(len(s), -1)
        ramp = shapely.contains_xy(ramps, *sheet(self.way.back(s, c + self.sign * 0.5)).T)
        far = np.where(on.all(1) | ramp, 0, np.argmin(on, 1) * 0.1)
        return ring(self.p, self.way.back(s, c + self.sign * (maximum_filter1d(far, 3) + 0.1))[::-1])


class Surface:
    """A deck and the road on either side of it, smooth along, and level or tilted across, through the laser's hits."""

    def __init__(self, s, c, y):
        self.s0, self.long, self.c0 = s.min(), np.ptp(s), c.mean()
        self.rise, self.tilt = max(3, round(self.long / 24)), max(2, round(self.long / 45))
        self.mean = y.mean()
        keep = np.ones(len(s), bool)
        rows = self.basis(s, c)
        calm = np.eye(rows.shape[1]) * 0.3
        for _ in range(6):
            self.fit = np.linalg.lstsq(np.vstack([rows[keep], calm]), np.r_[y[keep] - self.mean, np.zeros(len(calm))], rcond=None)[0]
            off = np.abs(rows @ self.fit + self.mean - y)
            keep = off < max(0.06, 2.5 * np.median(off[keep]))
        self.off = float(np.sqrt(np.mean(off[keep] ** 2)))

    def basis(self, s, c):
        t = np.clip((s - self.s0) / self.long, 0, 1)
        out = []
        for n, k, by in ((self.rise, 3, 1), (self.tilt, 1, (c - self.c0) / 10)):
            knots = np.r_[[0] * k, np.linspace(0, 1, n + 1), [1] * k]
            out.append(BSpline.design_matrix(t, knots, k).toarray() * np.reshape(by, (-1, 1)))
        return np.hstack(out)

    def at(self, s, c):
        return self.basis(np.ravel(s).astype(float), np.ravel(c).astype(float)) @ self.fit + self.mean


class Bridge:
    """The decks over one street in one direction, with the road on either side of them."""

    def __init__(self, name, decks, gap, ways, road, photos, ramps):
        self.name, self.way, self.road = name, ways[decks[0][0]], road
        ends = np.array([p for deck in decks for p in deck[1:]], float)
        cloud = fetch(*(ends.min(0) - [LEAD + 11, 12]), *(ends.max(0) + [LEAD + 11, 12]))
        s, c = self.way.to(cloud)
        y = cloud[:, 2].astype(float)
        high = y - road.about(cloud)
        self.edges = [Edge(self.way, np.array(deck[k : k + 2], float), sign) for deck in decks for k, sign in ((1, 1), (3, -1))]
        off = max(edge.measure(s, c, high) for edge in self.edges)
        self.pairs = list(zip(self.edges[::2], self.edges[1::2]))
        west, east = min(e.s0 for e in self.edges), max(e.s1 for e in self.edges)
        self.open = [gap[0] and west - gap[0], gap[1] and east + gap[1]]
        first, last = self.outer = self.edges[0], self.edges[-1]
        for edge in self.edges:
            ends = (None, None) if edge in self.outer else (edge.s0 - 1, edge.s1 + 1)
            edge.draw(road, self.open[0] or ends[0], self.open[1] or ends[1])
        self.tops = []
        for north, south in self.pairs:
            on = (s > west - LEAD) & (s < east + LEAD) & (c < north.at(s) - 0.8) & (c > south.at(s) + 0.8) & (np.abs(high) < 0.3)
            self.tops.append(Surface(s[on], c[on], y[on]))
        print(name, 'edges within', round(off, 2), 'm, heights within', round(max(q.off for q in self.tops), 3), 'm')

        slabs = [[self.slab(north, south, side, photos) for side in (-1, 1)] for north, south in self.pairs]
        for (north, south), ((a, b), (d, e)) in zip(self.pairs, slabs):
            north.mark([a, d])
            south.mark([b, e])
        self.decks = [ring(n.p[n.first : n.last + 1], q.p[q.first : q.last + 1][::-1]) for n, q in self.pairs]
        self.pale = [self.between(n, q, *ends) for (n, q), ends in zip(self.pairs, slabs)]
        self.fill = ring(first.p, last.p[::-1])
        joins = [shapely.union_all([line.buffer(wide) for line, wide in ramps if edge.joined(line)]) for edge in self.outer]
        self.cut = areas(shapely.union_all([edge.beyond(road, ramp) for edge, ramp in zip(self.outer, joins)], grid_size=1))
        self.zone = areas(shapely.union_all([self.fill, self.cut], grid_size=1))
        self.holes = []
        for a, b in zip(self.edges[1:-1:2], self.edges[2:-1:2]):
            # Where the gap goes on, a little into the one that was there, so that no crumb is left between them.
            before = [q.p[:1] + (q.p[0] - q.p[1]) * 0.15 for q in (a, b) if self.open[0]]
            after = [q.p[-1:] + (q.p[-1] - q.p[-2]) * 0.15 for q in (a, b) if self.open[1]]
            self.holes.append(ring(*before[:1], a.p, *after, b.p[::-1], *before[1:]))

    def slab(self, north, south, side, photos):
        """Where the pale concrete ends, with the slabs that lead onto the deck: along its north edge, and its south edge."""
        ends = np.array([north.s0, south.s0] if side < 0 else [north.s1, south.s1])
        middle, half = ends.mean(), (north.at(ends.mean()) - south.at(ends.mean())) / 2 - 1.2
        u = np.linspace(-1, 1, round(half * 2.5))
        s = np.arange(middle - 45, middle + 45, 0.5)
        x, z = (self.way.back(np.tile(s, len(u)), np.repeat(south.at(middle) + 1.2 + (u + 1) * half, len(s))) - CORNER - 0.5).T.astype(np.float32)
        light = np.mean([cv2.remap(photo, x[None], z[None], cv2.INTER_LINEAR)[0].astype(float).mean(-1) for photo in photos], 0).reshape(len(u), -1)
        total = np.column_stack([np.zeros(len(u)), light.cumsum(1)])
        best, wide, row = (20, ends), 12, np.arange(len(u))
        for at in np.arange(middle - 22, middle + 22, 0.5):
            for skew in range(-16, 17):
                k = np.round((at + skew * u - s[0]) * 2).astype(int)
                if k.min() >= wide and k.max() < len(s) - wide:
                    step = (total[row, k + wide] - 2 * total[row, k] + total[row, k - wide]) / wide
                    # A crooked end needs a better reason than a straight one.
                    clear = np.median(step) * -side - abs(skew) * 0.05
                    if clear > best[0]:
                        best = clear, np.array([at + skew, at - skew])
        room = [16, 16]
        if (north, south) == self.outer:
            room = [min(16, abs(edge.s[0 if side < 0 else -1] - end) - 1) for edge, end in zip((north, south), ends)]
        return ends + side * np.clip(side * (best[1] - ends), -13, room)

    def between(self, north, south, west, east):
        """The road from edge to edge, from one line across it to another."""
        lines = []
        for edge, a, b in ((north, west[0], east[0]), (south, west[1], east[1])):
            s = np.unique(np.r_[a, edge.s[(edge.s > a) & (edge.s < b)], b])
            lines.append(self.way.back(s, edge.line(s)))
        return ring(lines[0], lines[1][::-1])

    def top(self, s, c):
        """How high the road is. Between two decks it goes from the one to the other."""
        y = self.tops[0].at(s, c)
        for (_, a), (b, _), q in zip(self.pairs, self.pairs[1:], self.tops[1:]):
            a, b = a.at(s), b.at(s)
            share = np.clip((a - c) / (a - b), 0, 1)
            y = np.where(share == 0, y, self.tops[0].at(s, np.maximum(c, a)) * (1 - share) + q.at(s, np.minimum(c, b)) * share)
        return y

    def height(self, p):
        """The height at each place: the measured one on the decks, and what it was at the far ends of the leads."""
        s, c = self.way.to(p)
        y = self.top(s, c)
        north, south = self.outer
        share = np.clip((c - south.at(s)) / (north.at(s) - south.at(s)), 0, 1)
        t = 0
        for side, k, a, b in ((-1, 0, north.s0, south.s0), (1, -1, north.s1, south.s1)):
            near = b + (a - b) * share
            far = south.s[k] + (north.s[k] - south.s[k]) * share
            t = np.maximum(t, np.clip(((s - near) * side - 3) / np.maximum(np.abs(far - near) - 5, 1), 0, 1))
        t = t * t * (3 - 2 * t)
        # Beside the old asphalt, from the closest place on it.
        old, at, middle = self.road.at(p), c.copy(), (north.at(s) + south.at(s)) / 2
        for _ in range(40):
            lost = np.isnan(old) & (t > 0)
            if not lost.any():
                break
            at[lost] += np.clip(middle[lost] - at[lost], -0.25, 0.25)
            old[lost] = self.road.at(self.way.back(s[lost], at[lost]))
        old = np.where(np.isnan(old), y, old + y - self.top(s, at))
        return y * (1 - t) + old * t

    def pave(self, shape):
        """A shape with this road in it, and without what is beside it or between its decks."""
        shape = areas(shapely.union(areas(shapely.difference(shape, self.cut, grid_size=1)), self.fill, grid_size=1))
        for hole in self.holes:
            shape = areas(shapely.difference(shape, hole, grid_size=1))
        return shapely.union_all([part for part in shapely.get_parts(shape) if part.area > CRUMB])


def lay(road, bridges):
    """The asphalt with the new decks in it: points, triangles, which of them are concrete, and the outline."""
    out = road.shape
    for b in bridges:
        out = b.pave(out)
    gone = np.zeros(len(road.tri), bool)
    v, tri, pale, count = [road.v], [], [], len(road.v)
    for b in bridges:
        hit = shapely.intersects(road.faces, b.zone) & ~gone
        gone |= hit
        known = {tuple(road.v[k, :2]): k for k in np.unique(road.tri[~gone])}
        area = b.pave(areas(shapely.union_all(road.faces[hit], grid_size=1)))
        lines = [area.boundary]
        for shape, (north, south) in zip(b.pale, b.pairs):
            corners = shapely.get_coordinates(shape)
            s, c = b.way.to(corners / 100 + CORNER)
            upper = c > (north.at(s) + south.at(s)) / 2
            for side in (-1, 1):
                a, z = (corners[half][np.argmax(s[half] * side)] for half in (upper, ~upper))
                k = np.linspace(0, 1, round(np.hypot(*(a - z)) / 360) + 1)[:, None]
                lines.append(shapely.LineString(np.round(a + (z - a) * k)))
        web = shapely.get_parts(shapely.union_all(lines, grid_size=1))
        ends = np.vstack([np.stack([p[:-1], p[1:]], 1) for p in map(shapely.get_coordinates, web)]).astype(int)
        spots, pairs = np.unique(ends.reshape(-1, 2), axis=0, return_inverse=True)
        pairs = pairs.reshape(-1, 2)
        # Around zero, where its sums are exact.
        mesh = triangle.triangulate(dict(vertices=(spots - spots[0]) / 100, segments=pairs[pairs[:, 0] != pairs[:, 1]]), 'pYYq20a24')
        p, faces = np.round(mesh['vertices'] * 100).astype(int) + spots[0], mesh['triangles']
        shapely.prepare(area)
        d, e = p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]]
        faces = faces[shapely.contains_xy(area, *p[faces].mean(1).T) & (d[:, 0] * e[:, 1] != d[:, 1] * e[:, 0])]
        at = np.array([known.get(tuple(q), -1) for q in p])
        new = np.flatnonzero(at < 0)
        at[new] = count + np.arange(len(new))
        count += len(new)
        v.append(np.column_stack([p, np.round(b.height(p / 100 + CORNER) * 100).astype(int)])[new])
        tri.append(at[faces])
        on = np.zeros(len(faces), int)
        for shape in b.pale:
            on |= shapely.contains_xy(shape, *p[faces].mean(1).T)
        pale.append(on)
    old = ~gone & shapely.contains_xy(out, *road.v[road.tri][:, :, :2].mean(1).T)
    return np.vstack(v), np.vstack([road.tri[old], *tri]), np.concatenate([road.deck[old], *pale]), out


def tones(road, bridges, v):
    """How light the asphalt is around each point, and the concrete. The old points stay as they are."""
    n = len(road.v)
    out = np.pad(road.tones, ((0, 0), (0, len(v) - n)))
    pale = np.isin(np.arange(n), road.tri[road.deck == 1])
    kinds = [np.flatnonzero((road.edge >= 20) & (pale == kind)) for kind in (0, 1)]
    trees = [cKDTree(road.v[k, :2]) for k in kinds]
    for b in bridges:
        mine = n + np.flatnonzero(shapely.contains_xy(b.zone.buffer(5000), *v[n:, :2].T))
        level = []
        for kind, k in enumerate(kinds):
            out[kind, mine] = np.median(road.tones[kind, k[trees[kind].query(v[mine, :2], k=6)[1]]], 1)
            level.append(road.tones[kind, k[shapely.contains_xy(b.zone, *road.v[k, :2].T)]])
        if b.pale:
            out[1, mine] += np.median(level[0]) * CONCRETE - np.median(level[1])
    return np.clip(np.round(out), 0, 255).astype(int)


def tiles(file, road, v, tri, pale, tone, out):
    """The asphalt in the shape of the file, one part on the ground and one of concrete for each tile."""
    far = shapely.distance(out.boundary, shapely.points(v[len(road.v) :, :2].astype(float)))
    edge = np.r_[road.edge, np.minimum(255, np.round(far / 5)).astype(int)]
    home = (v[tri][:, :, :2].mean(1) // TILE).astype(int)
    before = {(tile['i'], tile['j'], part['deck']): part for tile in file['tiles'] for part in tile['parts']}
    made = {}
    for i, j, deck in sorted(set(zip(*home.T.tolist(), pale.tolist()))):
        used, own = np.unique(tri[(home == [i, j]).all(1) & (pale == deck)], return_inverse=True)
        order = np.lexsort((np.round(v[used, 1] / 100), v[used, 0]))
        rank = np.empty(len(order), int)
        rank[order] = np.arange(len(order))
        own, used = rank[own.reshape(-1, 3)], used[order]
        own = own[np.lexsort((own[:, 1], own[:, 0]))]
        part = dict(deck=int(deck), v=steps(v[used]), e=edge[used].tolist(), t=steps(own.reshape(-1, 1)), c=tone[deck, used].tolist())
        was = before.get((i, j, deck))
        # A tile with nothing new in it stays as it was.
        same = was and len(was['t']) == len(part['t']) and (used < len(road.v)).all()
        made.setdefault((i, j), []).append(was if same else part)
    return [dict(i=i, j=j, parts=parts) for (i, j), parts in sorted(made.items())]


def outside(kind, p, out):
    """The parts of a border beside a deck that have no asphalt behind them, where a ramp leaves."""
    if kind == PARAPET:
        return [[kind, p]]
    q = even(p, 0.5)
    d = np.gradient(q[:, :2], axis=0)
    d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
    free = ~shapely.contains_xy(out, *sheet(q[:, :2] + np.column_stack([d[:, 1], -d[:, 0]]) * 0.6).T)
    return [[kind, p]] if free.all() else [[kind, thin(q[a:b])] for a, b in runs(free) if b - a > 8]


def borders(rows, bridges, out):
    """What stands along the edges: parapets on the decks, on the leads what stands beyond them, elsewhere as it was."""
    old = [(kind, even(points(line), 0.25)) for kind, *line in rows if kind in KINDS]
    near, kinds = cKDTree(np.vstack([p[:, :2] for _, p in old])), np.concatenate([np.full(len(p), kind) for kind, p in old])
    zone = shapely.union_all([b.zone for b in bridges]).buffer(10)
    shapely.prepare(zone)
    rest, made = [], []
    for kind, p in old:
        rest += [[kind, p[a:b]] for a, b in runs(~shapely.contains_xy(zone, *sheet(p).T)) if b - a > 8]

    def beyond(end, before):
        """The kind of border that goes on from the end of a lead."""
        far, k = near.query(end + np.outer(np.arange(0.5, 9, 0.5), (end - before) / np.hypot(*(end - before))))
        found = kinds[k[far < 1]]
        return RAIL if not len(found) else BARRIER if found[0] == PARAPET else int(found[0])

    for b in bridges:
        lines = []
        for edge in b.edges:
            closed = [edge not in b.outer and not far for far in b.open]
            ends = [PARAPET if shut else beyond(edge.p[k], edge.p[n]) for shut, k, n in zip(closed, (0, -1), (1, -2))]
            p = np.column_stack([edge.p, b.height(edge.p)])
            line = [[ends[0], p[: edge.first + 1]], [PARAPET, p[edge.first : edge.last + 1]], [ends[1], p[edge.last :]]]
            # The way off the road is on the left, so the south edge of a deck runs west.
            lines.append(line if edge.sign > 0 else [[kind, q[::-1]] for kind, q in line[::-1]])
        made += [lines[0], lines[-1]]
        for a, c in zip(lines[1:-1:2], lines[2:-1:2]):
            # Around the gap between two decks, where it ends with them.
            west, east = ([[PARAPET, np.vstack([p[-1][1][-1], q[0][1][0]])]] for p, q in ((a, c), (c, a)))
            if b.open[0]:
                made += [a, c] if b.open[1] else [c + east + a]
            else:
                made.append(a + west + c + ([] if b.open[1] else east))
    new = []
    for line in made:
        whole = []
        for kind, p in line:
            if whole and whole[-1][0] == kind:
                whole[-1][1] = np.vstack([whole[-1][1], p[1:]])
            elif len(p) > 1:
                whole.append([kind, p])
        for kind, p in [q for line in whole for q in outside(*line, out)]:
            # The old border was cut a little short of the new one.
            for other in rest:
                if other[0] == kind and 0.01 < np.hypot(*(other[1][-1] - p[0])[:2]) < 0.8:
                    other[1] = np.vstack([other[1], p[0]])
                if other[0] == kind and 0.01 < np.hypot(*(other[1][0] - p[-1])[:2]) < 0.8:
                    other[1] = np.vstack([p[-1], other[1]])
            new.append([kind, p])
    return rest + new


class Concrete:
    """Walls and undersides, as triangles."""

    def __init__(self):
        self.v, self.t = [], []

    def strip(self, a, b):
        """What lies between two lines with as many points each, given as x, z, y. Seen from outside, they run to
        the right, and the first lies above the second."""
        at, n = len(self.v), len(a)
        self.v += [*a, *b]
        for k in range(at, at + n - 1):
            self.t += [(k, k + n, k + 1), (k + 1, k + n, k + n + 1)]

    def pack(self):
        return dict(v=pack(self.v), t=steps(np.reshape(self.t, (-1, 1))))


def girders(bridge, north, south, ground):
    """One deck from below: its edge, the slope under it, the flat bottom, and a wall at both ends."""
    def across(t, f):
        """Places `t` of the way along the deck and `f` of the way across it, and the road above."""
        a, b = north.s0 + t * (north.s1 - north.s0), south.s0 + t * (south.s1 - south.s0)
        c, d = north.at(a), south.at(b)
        s, c = a + f * (b - a), c + f * (d - c)
        return np.column_stack([bridge.way.back(s, c), bridge.top(s, c)])

    def down(p, by):
        return p - [0, 0, by]

    t = np.linspace(0, 1, round(max(north.s1 - north.s0, south.s1 - south.s0) / 4) + 1)
    wide = north.at(north.s0 + t * (north.s1 - north.s0)) - south.at(south.s0 + t * (south.s1 - south.s0))
    back = np.minimum(LEAN / wide, 0.17)
    made = Concrete()
    # From the top of the south edge, around below, to the top of the north edge.
    around = [(1, -0.02), (1, LIP), (1 - back, DEPTH), (back, DEPTH), (0, LIP), (0, -0.02)]
    around = [down(across(t, f), by) for f, by in around]
    for a, b in zip(around, around[1:]):
        made.strip(a, b)
    for end in (0, 1):
        top = across(np.full(9, end), np.linspace(1 - end, end, 9))
        low = np.minimum(ground.at(*top[:, :2].T) - 0.6, top[:, 2] - LIP - 0.1)
        made.strip(down(top, LIP - 0.05), np.column_stack([top[:, :2], low]))
    return made.pack()


def banks(lines, bridges, ground):
    """Walls down to the ground where the road beside a bridge lies higher than what is next to it."""
    decks = shapely.union_all([d for b in bridges for d in b.decks]).buffer(20)
    shapely.prepare(decks)
    made, long = [], 0
    for _, p in lines:
        p = even(p, 2)
        d = np.gradient(p[:, :2], axis=0)
        d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
        # Just off the edge, which is on the left.
        low = ground.at(*(p[:, :2] + np.column_stack([d[:, 1], -d[:, 0]]) * 0.6).T)
        for a, b in runs((p[:, 2] - low > 0.65) & ~shapely.contains_xy(decks, *sheet(p).T)):
            if b - a > 2:
                a, b = max(a - 1, 0), min(b + 1, len(p))
                wall = Concrete()
                wall.strip((p[a:b] - [0, 0, 0.03])[::-1], np.column_stack([p[a:b, :2], np.minimum(low[a:b], p[a:b, 2]) - 0.6])[::-1])
                made.append(wall.pack())
                long += np.hypot(*np.diff(p[a:b, :2], axis=0).T).sum()
    print(len(made), 'walls beside the road,', round(long), 'm')
    return made


def bents(at, first, last, r, trails):
    """Where columns of this radius stand along a line under a deck, in metres along it.

    The scan shows none of them, so this follows how such bridges are built: a row behind the sidewalk on both sides
    of each street, one in the median of a wide street, one between two streets that lie close together, none near an
    end, and more where a span would get too long. One on a trail steps aside.
    """
    s = np.arange(first, last, 0.25)
    off = town.off_street(*at(s).T)
    rows = []
    for a, b in runs(off < WALK + r):
        if (b - a) / 4 < NARROW:
            continue
        rows += [s[k] for k in (a - 1, b) if 0 < k < len(s) - 1]
        if (b - a) / 4 > SPAN - 6:
            for c, d in runs(off[a:b] > r + 0.3) + a:
                if (off[a:c] < 0).any() and (off[d:b] < 0).any():
                    rows.append(s[c + off[c:d].argmax()])
    rows = sorted(q for q in rows if first + END < q < last - END)
    for a, b in list(zip(rows, rows[1:])):
        if b - a < NARROW:
            rows = [q for q in rows if q not in (a, b)] + [(a + b) / 2]
    rows.sort()
    for a, b in list(zip([first, *rows], [*rows, last])):
        more = int(np.ceil((b - a) / SPAN)) - 1
        # Over a street the span is as long as it has to be.
        if more > 0 and off[(s > a) & (s < b)].min() > r:
            rows += [a + (b - a) * k / (more + 1) for k in range(1, more + 1)]
    far = shapely.distance(shapely.points(at(s)), trails) - r
    clear = s[(far > 0.2) & (off > WALK) & (s > first + END) & (s < last - END)]
    return np.array([q if np.interp(q, s, far) > 0.1 else clear[np.abs(clear - q).argmin()] for q in sorted(rows)])


def along(bridge, north, south, share):
    """A line along a deck, this far across it from its south edge: its places, the road above, and both ends."""
    def across(s):
        return south.at(s) + share * (north.at(s) - south.at(s))

    ends = (a + share * (b - a) for a, b in ((south.s0, north.s0), (south.s1, north.s1)))
    return lambda s: bridge.way.back(s, across(s)), lambda s: bridge.top(s, across(s)), *ends


def rail(shape, rows):
    """The same for a deck that carries trains, from its corners, and from the columns that it had."""
    p = points(shape['v'])
    far = p[:, :2] - p[:, :2].mean(0)
    t = np.linalg.svd(far, full_matrices=False)[2][0]
    t *= np.sign(t[0])
    s, c = far @ t, far @ [-t[1], t[0]]
    bins = np.linspace(s.min(), s.max(), max(3, round(np.ptp(s) / 6)))
    near = [np.abs(s - q) < 4 for q in bins]
    middle = np.array([(c[k].min() + c[k].max()) / 2 for k in near])
    way = Way(p[:, :2].mean(0) + bins[:, None] * t + middle[:, None] * [-t[1], t[0]], 3)
    at, _ = way.to(p)
    high = np.array([p[np.abs(at - q) < 4, 2].max() for q in range(len(way.p))])
    a, b = way.to(rows)
    mine = (a > 0) & (a < len(way.p) - 1) & (np.abs(b) < 1.5)
    lift = np.median(rows[mine, 2] - high[a[mine].astype(int)])
    return lambda s: way.back(s, 0), lambda s: np.interp(s, np.arange(len(high)), high) + lift, 0, len(way.p) - 1


def columns(rows, shapes, bridges, ground):
    """Every column: where it stands, how high the road or the rail above it is, and its radius."""
    lines = []
    for b in bridges:
        for north, south in b.pairs:
            middle = (north.s0 + north.s1) / 2
            for share in (0.2, 0.8) if north.at(middle) - south.at(middle) > 14 else (0.5,):
                lines.append((along(b, north, south, share), COLUMN))
    trains = np.array([row for row in rows if row[3] == BART])[:, :3] / 100 + [*CORNER, 0]
    lines += [(rail(shape, trains), BART) for shape in shapes]
    trails = shapely.union_all([shapely.LineString(row['p']).buffer(row['w'] / 2) for row in town.roads() if row['path']])
    out = []
    for (at, top, first, last), r in lines:
        s = bents(at, first, last, r / 100, trails)
        s = s[top(s) - ground.at(*at(s).T) > LOW] if len(s) else s
        if len(s):
            out += np.round(np.column_stack([sheet(at(s)), top(s) * 100, np.full(len(s), r)])).astype(int).tolist()
    return out


def stripes(rows, bridges, out):
    """The lane lines, without what would lie beside the new edges."""
    # Beyond the bridges the paint is where it was, even close to an edge.
    beside = shapely.difference(shapely.union_all([b.zone for b in bridges]), out.buffer(-15))
    shapely.prepare(beside)
    done = []
    for style, *line in rows:
        whole = shapely.LineString(np.cumsum(np.reshape(line, (-1, 2)), 0))
        if not beside.intersects(whole):
            done.append([style, *line])
            continue
        for part in shapely.get_parts(whole.difference(beside)):
            if part.length > 150:
                q = np.round(shapely.get_coordinates(part)).astype(int)
                done.append([style, *steps(q[np.r_[True, (np.diff(q, axis=0) != 0).any(1)]])])
    return done


def main():
    photos = [cv2.imread(path) for path in sys.argv[1:]]
    if not photos or any(photo is None for photo in photos):
        sys.exit(__doc__)
    file = json.loads(gzip.decompress(FILE.read_bytes()))
    road, ground = Road(file['tiles']), town.Ground()
    rows = json.loads((town.PUBLIC / 'data/roads.json').read_text())
    ramp = np.cumsum(np.reshape(rows[CROSSING]['p'], (-1, 2)), 0) / 10
    ways = [*(Way(points(way), 9) for way in file['ways']), Way(ramp, 4)]
    # The middle of each ramp, and how far from it it may reach.
    ramps = [(shapely.LineString(sheet(np.cumsum(np.reshape(r['p'], (-1, 2)), 0) / 10)), r['w'] * 50 + 300) for r in rows if r['t'] == 'motorway_link']
    bridges = [Bridge(*b, ways, road, photos, ramps) for b in BRIDGES]
    v, tri, pale, out = lay(road, bridges)
    lines = borders(file['rims'], bridges, out)
    file['tiles'] = tiles(file, road, v, tri, pale, tones(road, bridges, v), out)
    file['rims'] = [[kind, *pack(thin(p))] for kind, p in lines] + [r for r in file['rims'] if r[0] not in KINDS]
    file['under'] = [girders(b, *pair, ground) for b in bridges for pair in b.pairs] + banks(lines, bridges, ground)
    file['cols'] = columns(file['cols'], file['bart'], bridges, ground)
    file['lines'] = stripes(file['lines'], bridges, out)
    new = v[len(road.v) :]
    over = ground.at(*(new[:, :2] / 100 + CORNER).T) - new[:, 2] / 100
    print(len(road.tri), 'triangles became', len(tri), 'and the ground is', round(float(-over.max()), 2), 'm below them at least')
    FILE.write_bytes(gzip.compress(json.dumps(file, separators=(',', ':')).encode(), 9, mtime=0))


if __name__ == '__main__':
    main()
