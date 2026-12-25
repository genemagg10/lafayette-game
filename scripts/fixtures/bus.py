"""The way route 6 drives through town, for a bus that is 12 metres long."""

import heapq
import math

import numpy as np

from town import off_street, roads

# County Connection's route 6 calls at Moraga Road, the Boulevard at Moraga Road, and Lafayette BART. In between, the
# busway runs one way from Happy Valley Road to Deer Hill Road, so a bus goes up the one and back down Oak Hill Road.
STREETS = {"Moraga Road", "Mount Diablo Boulevard", "Happy Valley Road", "Bart Busway", "Bart Way", "Deer Hill Road", "Oak Hill Road"}
SOUTH = (9, 2226)
VIA = [SOUTH, (550, -453), (-47, -354), (-107, -602), (11, -634), (48, -728), (245, -771), (293, -705), (419, -423), (552, -444), SOUTH]
# From the middle of the bus: its bumpers and sides, its axles, and the front door.
LONG, WIDE = 12.1, 2.56
FRONT, REAR = 3.35, -3.05
DOOR = 4.9


def _web():
    """Every point of the streets above, and where one can drive to from it."""
    out, knots = {}, {}

    def key(p):
        """Streets that cross share a point, give or take the rounding."""
        x, z = float(p[0]), float(p[1])
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for q in knots.get((round(x) + i, round(z) + j), ()):
                    if math.dist(q, (x, z)) < 0.7:
                        return q
        knots.setdefault((round(x), round(z)), []).append((x, z))
        return x, z

    for row in roads():
        p = row["p"]
        # The way in from Happy Valley Road has no name.
        entry = not row["n"] and math.dist(p[0], (-107, -602)) < 2 and math.dist(p[-1], (-60, -615)) < 2
        if row["path"] or row["over"] or not (row["n"] in STREETS or entry):
            continue
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        lanes = np.array(row["l"]).reshape(2 if "o" in row else 4, -1) / 10 if "l" in row else None
        for a, b in zip(range(len(p) - 1), range(1, len(p))):
            out.setdefault(key(p[a]), []).append((key(p[b]), s[b] - s[a], Piece(row, p, s, lanes, a, b)))
            if "o" not in row:
                out.setdefault(key(p[b]), []).append((key(p[a]), s[b] - s[a], Piece(row, p, s, lanes, b, a)))
    return out


class Piece:
    """A straight stretch of street, driven from its point `a` to its point `b`."""

    def __init__(self, row, p, s, lanes, a, b):
        self.name, self.wide, self.one = row["n"], row["w"], "o" in row
        self.from_, self.to, self.lanes, self.a, self.b = p[a], p[b], lanes, s[a], s[b]
        self.size, self.whole = abs(self.b - self.a), s[-1]
        self.turn = math.atan2(*(p[b] - p[a])[::-1])

    def lane(self, t, side):
        """Metres right of the line to the left (0) or right (1) lane, a share `t` of the way along."""
        if self.lanes is None:
            return 0.0 if self.one else min(3.1, max(1.55, self.wide / 4))
        at = np.arange(self.lanes.shape[1]) * 10.0
        at[-1] = self.whole
        d = self.a + (self.b - self.a) * t
        rows = self.lanes[:2] if self.b > self.a else self.lanes[2:]
        return float(np.interp(d, at, rows[0]) * (1 - side) + np.interp(d, at, rows[1]) * side)

    def middle(self, t):
        """Metres right of the line to the paint between the two ways."""
        if self.lanes is None or self.one:
            return -9.0 if self.one else 0.0
        at = np.arange(self.lanes.shape[1]) * 10.0
        at[-1] = self.whole
        d = self.a + (self.b - self.a) * t
        on, back = (0, 2) if self.b > self.a else (2, 0)
        return float(np.interp(d, at, self.lanes[on]) - np.interp(d, at, self.lanes[back])) / 2


def _leg(web, a, b):
    """The shortest way from one point to another."""
    near = lambda q: min(web, key=lambda k: math.dist(k, q))
    start, goal = near(a), near(b)
    heap, seen, back = [(0.0, start)], {start: 0.0}, {}
    while heap:
        cost, at = heapq.heappop(heap)
        if at == goal:
            break
        if cost > seen[at]:
            continue
        for to, size, piece in web.get(at, ()):
            if cost + size < seen.get(to, math.inf):
                seen[to] = cost + size
                back[to] = (at, piece)
                heapq.heappush(heap, (cost + size, to))
    path = []
    while goal != start:
        goal, piece = back[goal]
        path.append(piece)
    return path[::-1]


def _runs():
    """The whole way round, broken where it turns from one street into another."""
    web = _web()
    runs = [[]]
    for piece in (p for a, b in zip(VIA, VIA[1:]) for p in _leg(web, a, b)):
        if runs[-1]:
            last = runs[-1][-1]
            turn = (piece.turn - last.turn + math.pi) % (2 * math.pi) - math.pi
            if abs(turn) > 0.6 and piece.name != last.name:
                runs.append([])
        runs[-1].append(piece)
    return runs


def _even(line, step=1.0):
    """The same line with a point every metre."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    at = np.linspace(0, s[-1], max(2, round(s[-1] / step) + 1))
    return np.stack([np.interp(at, s, line[:, k]) for k in (0, 1)], 1)


def _soft(line, reach):
    """Round off the corners, leaving the ends where they are."""
    pad = np.pad(line, ((reach, reach), (0, 0)), mode="reflect", reflect_type="odd")
    sums = np.cumsum(np.vstack([np.zeros(2), pad]), 0)
    return (sums[2 * reach + 1 :] - sums[: -2 * reach - 1]) / (2 * reach + 1)


def _right(line, reach=3):
    """The way to the right of a line at each of its points."""
    n = len(line)
    k = np.arange(n)
    d = line[np.minimum(k + reach, n - 1)] - line[np.maximum(k - reach, 0)]
    d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
    return np.stack([-d[:, 1], d[:, 0]], 1)


def _lane(run, side, pocket):
    """The middle of the lane along a run, and the paint on its far left. `pocket` is (metres to the right, where it begins and is reached, counted from the end)."""
    line, off, mid = [], [], []
    for piece in run:
        n = max(1, round(piece.size))
        for t in np.arange(n) / n:
            line.append(piece.from_ + (piece.to - piece.from_) * t)
            off.append(piece.lane(t, side))
            mid.append(piece.middle(t))
    line.append(run[-1].to)
    off.append(run[-1].lane(1, side))
    mid.append(run[-1].middle(1))
    line, off = np.array(line), np.array(off)
    if pocket:
        more, begin, reach = pocket
        left = np.r_[np.cumsum(np.hypot(*np.diff(line, axis=0).T)[::-1])[::-1], 0]
        t = np.clip((begin - left) / (begin - reach), 0, 1)
        off += more * t * t * (3 - 2 * t)
    line = _soft(_even(line), 3)

    def beside(off):
        off = np.interp(np.linspace(0, 1, len(line)), np.linspace(0, 1, len(off)), off)
        off = _soft(np.stack([off, off], 1), 10)[:, 0]
        return _even(_soft(line + _right(line) * off[:, None], 3))

    return beside(off), beside(mid)


def drive(line, step=0.5):
    """Pull the bus along with its front axle on the line. Gives its middle and heading at every step of the front axle."""
    line = _even(line, step)
    base = FRONT - REAR
    d = line[min(len(line) - 1, round(base / step))] - line[0]
    tail = line[0] - d / np.hypot(*d) * base
    out = np.zeros((len(line), 4))
    for k, nose in enumerate(line):
        d = nose - tail
        d /= np.hypot(*d)
        tail = nose - d * base
        out[k] = (*(tail - d * REAR), *d)
    return line, out


def room(poses):
    """Metres of asphalt between the bus and the curb on its left and on its right, less than nothing where a corner of it is over."""
    out = []
    for across in (-WIDE / 2, WIDE / 2):
        least = np.full(len(poses), 99.0)
        for along in np.linspace(-LONG / 2, LONG / 2, 9):
            x = poses[:, 0] + poses[:, 2] * along - poses[:, 3] * across
            z = poses[:, 1] + poses[:, 3] * along + poses[:, 2] * across
            least = np.minimum(least, -off_street(x, z))
        out.append(least)
    return out


def _right_of(paint, poses):
    """Metres between the left side of the bus and a painted line on its left."""
    across = _right(paint)
    out = np.full(len(poses), 99.0)
    for along in np.linspace(-LONG / 2, LONG / 2, 5):
        x = poses[:, 0] + poses[:, 2] * along + poses[:, 3] * WIDE / 2
        z = poses[:, 1] + poses[:, 3] * along - poses[:, 2] * WIDE / 2
        k = np.concatenate([np.hypot(a[:, None] - paint[:, 0], b[:, None] - paint[:, 1]).argmin(1) for a, b in zip(np.array_split(x, 9), np.array_split(z, 9))])
        out = np.minimum(out, (x - paint[k, 0]) * across[k, 0] + (z - paint[k, 1]) * across[k, 1])
    return out


def _clear(line, least=0.45, rounds=14, paint=None):
    """Move the line over wherever the bus would cut a curb, or its tail would swing over the paint in the middle of the road."""
    for _ in range(rounds):
        line, poses = drive(line, 1.0)
        left, right = room(poses)
        if paint is not None:
            left = np.minimum(left, _right_of(paint, poses) + 0.15)
        left, right = (np.clip(least - r, 0, 1) for r in (left, right))
        if max(left.max(), right.max()) < 0.05:
            break
        # The tail runs over it some metres after the front has passed.
        push = left - right
        ease = np.hanning(33)
        push = np.convolve(np.pad(push, 16, mode="edge"), ease / ease.sum(), "valid") * 1.6
        line = _soft(line + _right(line) * push[:, None], 2)
    return _even(line)


def _corner(one, two):
    """Join the ends of two lines with the tightest curve that keeps the bus off the curbs."""
    tail, head = one[-45:], two[:45]
    far = np.hypot(*(tail[:, None] - head[None]).transpose(2, 0, 1))
    i, j = np.unravel_index(far.argmin(), far.shape)
    i += len(one) - len(tail)
    best = None
    for a in range(6, 31, 2):
        for b in range(6, 31, 2):
            if i - a < 2 or j + b > len(two) - 3:
                continue
            p, q = one[i - a], two[j + b]
            u, v = one[i - a] - one[i - a - 2], two[j + b + 2] - two[j + b]
            c1, c2 = p + u / np.hypot(*u) * a * 0.56, q - v / np.hypot(*v) * b * 0.56
            t = np.linspace(0, 1, 48)[:, None]
            curve = _even((1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * c1 + 3 * (1 - t) * t * t * c2 + t**3 * q)
            way = np.vstack([one[max(0, i - a - 14) : i - a], curve[:-1], two[j + b : j + b + 24]])
            line, poses = drive(way, 1.0)
            d = np.diff(line, axis=0)
            turn = np.diff(np.unwrap(np.arctan2(d[:, 1], d[:, 0])))
            tight = np.abs(np.convolve(turn, np.ones(4) / 4, "same")).max()
            over = np.clip(0.4 - np.minimum(*room(poses)), 0, None).sum()
            cost = over * 4 + max(0, tight * 10.5 - 1) * 30 + (a + b) * 0.08
            if best is None or cost < best[0]:
                best = (cost, a, b, over, 1 / tight, curve)
    cost, a, b, over, tight, curve = best
    print(f"  turn at {np.round(one[i]).astype(int)}: {a} m before, {b} m after, radius {tight:.1f} m, over the curb {over:.1f}")
    return np.vstack([one[: i - a], curve[:-1]]), two[j + b :]


def _beside(line, x, z):
    """The point of the line closest to something on its right, and how far off it is."""
    d = np.array([x, z]) - line
    right = (d * _right(line)).sum(1)
    far = np.where((right > 0) & (right < 18), np.hypot(*d.T), 99)
    k = int(far.argmin())
    return k, float(far[k])


def _pull_in(line, x, z):
    """Bend the line over to the curb at a stop."""
    k, far = _beside(line, x, z)
    across = _right(line)
    # The door is behind the bumper but ahead of the axle.
    zone = np.arange(k - 13, k + 5) - round(DOOR - FRONT)
    shift = 0.0
    while shift < min(9, far - WIDE / 2 - 0.9) and off_street(*(line[zone] + across[zone] * (shift + 0.1 + WIDE / 2)).T).max() < -0.35:
        shift += 0.1
    n = np.arange(len(line))
    ease = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
    over = shift * ease((n - zone[0]) / (18 + shift * 3) + 1) * ease((zone[-1] - n) / (16 + shift * 3) + 1)
    return _even(line + across * over[:, None])


def _spare(line, slack=0.05):
    """Leave out every point that the line passes within a hair of anyway."""
    keep = np.zeros(len(line), bool)
    keep[[0, -1]] = True
    todo = [(0, len(line) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        d = line[b] - line[a]
        off = np.abs(d[0] * (line[a + 1 : b, 1] - line[a, 1]) - d[1] * (line[a + 1 : b, 0] - line[a, 0])) / max(1e-6, math.hypot(*d))
        k = a + 1 + int(off.argmax())
        if off[k - a - 1] > slack:
            keep[k] = True
            todo += [(a, k), (k, b)]
    return line[keep]


def bus(stops):
    """`way` has the line that the front axle follows, x and z in centimetres, each less the one before. `calls` has the
    metres along it where a bus stands at each stop, and which stop that is."""
    runs = _runs()
    parts = []
    for k, run in enumerate(runs):
        line, paint = _lane(run, 0 if run[0].name == "Oak Hill Road" else 1, (3.5, 95, 60) if k == 0 else None)
        parts.append(_clear(line, paint=paint))
        print(f"  {run[0].name}: over the paint for {(_right_of(paint, drive(parts[-1], 1.0)[1]) < 0).sum()} m")
    way = parts[0]
    for part in parts[1:]:
        way = np.vstack(_corner(way, part))
    way = _even(way)
    # The two shelters at the station stand one behind the other. This line calls at the front one.
    called = [i for i, s in enumerate(stops) if s[4] != "County Connection bus stop" and s[0] != min(s[0] for s in stops if "BART" in s[4])]
    for i in called:
        way = _pull_in(way, *stops[i][:2])
    way = _clear(_soft(way, 4), 0.3)
    calls = []
    for i in called:
        k, far = _beside(way, *stops[i][:2])
        calls.append((round(k + FRONT - DOOR, 1), i))
        print(f"  {calls[-1][0]:6.0f} m, {stops[i][4]}: {far - WIDE / 2:.1f} m from the door to the sign")
    calls.sort()
    least = np.minimum(*room(drive(way)[1]))
    dots = np.round(_spare(way) * 100).astype(int)
    print(f"  {len(way) / 1000:.1f} km in {len(dots)} points, {(least < 0).sum() / 2:.1f} m of it over a curb")
    steps = np.diff(np.vstack([[0, 0], dots]), axis=0)
    return {"way": steps.ravel().tolist(), "calls": [v for call in calls for v in call]}
