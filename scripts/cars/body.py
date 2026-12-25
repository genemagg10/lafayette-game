"""One car from its measurements: the shell, everything cut into it, and what is bolted on."""
import numpy as np

from form import Mesh, block, brick, carve, curve, outline, ramp, rod, settle, slope, smax, smin, thin, tilt, unit
from look import FAR, ID

LINE = 0.0042


class Body:
    def __init__(self, spec):
        self.s = s = spec
        self.width = curve(s['width'], 0.10)
        self.side = curve(s['side'], 0.010)
        self.top = curve(s['top'], 0.07)
        self.floor = curve(s['floor'], 0.05)
        self.front = curve(s['front'], 0.012)
        self.back = curve(s['back'], 0.012)
        self.roof = curve(s['roof'], 0.09)
        self.belt = curve(s['belt'], 0.06)
        self.rise = curve(s.get('rise', [(-1, 0), (1, 0)]), 0.1)
        self.nose = s['nose']
        self.rear = s['tail']
        self.wheels = s['axles']
        self.arch = s['wheel'] + s.get('gapping', 0.045)

    # Surfaces, each negative inside ---------------------------------------------------------------------------

    def rad(self, P):
        """Distance from the nearer axle, seen from the side."""
        out = None
        for y in self.wheels:
            r = np.hypot(P[..., 1] - y, P[..., 2] - self.s['wheel'] - 0.01)
            out = r if out is None else np.minimum(out, r)
        return out

    def across(self, P):
        s = self.s
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        w = self.width(y)
        out = self.side(z - self.rise(y))
        r = self.rad(P)
        reach = s.get('flare_reach', 0.15)
        near = 1 - ramp(r, self.arch + 0.02, self.arch + reach)
        out = out * (1 - near) + s.get('flare', 0.012) * near
        if 'clad' in s:
            out = out + s.get('clad_out', 0.010) * (1 - ramp(r, self.arch + s['clad'], self.arch + s['clad'] + 0.03))
        return x - w - out

    def lower(self, P):
        s = self.s
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        u = x / s['half']
        side = self.across(P)
        a, p = s.get('bow', (0.20, 2.6))
        front = y - (self.nose + self.front(z) - a * np.abs(u) ** p)
        a, p = s.get('stern', (0.13, 2.8))
        rear = -y + (self.rear - self.back(z) + a * np.abs(u) ** p)
        crown = s.get('crown', 0.045)
        lid = self.top(y) - crown * u * u
        for at, high, soft in s.get('folds', ()):
            # A soft fold along the hood, running in toward the nose.
            across = x - at * (0.72 + 0.28 * ramp(y, self.nose, 0.9))
            lid = lid + high * (1 - ramp(across, -soft, soft)) * ramp(y, *s.get('fold_y', (0.6, 1.0))) * (1 - ramp(y, self.nose - 0.55, self.nose - 0.15))
        top = (z - lid) * 0.97
        r = s.get('round', dict(corner=0.10, shoulder=0.06, lip=0.05, sill=0.05))
        f = smax(side, front, r['corner'])
        f = smax(f, rear, r['corner'])
        f = smax(f, top, r['shoulder'])
        return smax(f, self.floor(y) - z, r['sill'])

    def cab(self, P):
        s = self.s
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        u = x / s['half']
        roof = (z - self.roof(y) + s.get('roof_crown', 0.05) * u * u) * 0.98
        lean = s['lean']
        side = self.rim(P) / np.hypot(1, lean)
        f = smax(roof, side, s.get('rail', 0.10))
        f = smax(f, self.screen(P), s.get('brow', 0.10))
        f = smax(f, self.window(P), s.get('hem', 0.08))
        # Below the belt it is only there to be joined to.
        return np.maximum(np.maximum(f, s['screen'][1] - s.get('deep', 0.14) - z), self.rear + s.get('stop', 0.07) - y)

    def rim(self, P):
        """How far out from the side windows, measured across the car."""
        s = self.s
        return P[..., 0] - s['glass'] + (P[..., 2] - 1.0) * s['lean'] + s.get('glass_plan', 0.02) * (P[..., 1] - s.get('glass_mid', -0.2)) ** 2

    def screen(self, P):
        y0, z0, a, bow = self.s['screen']
        n = np.hypot(1, a)
        return (P[..., 1] - y0 + (P[..., 2] - z0) * a + bow * P[..., 0] ** 2) / n

    def window(self, P):
        y0, z0, a, bow = self.s['window']
        n = np.hypot(1, a)
        return (y0 - P[..., 1] + (P[..., 2] - z0) * a + bow * P[..., 0] ** 2) / n

    def shell(self, P):
        s = self.s
        f = smin(self.lower(P), self.cab(P), s.get('tuck', 0.03))
        if 'bed' in s:
            y0, y1, half, z0 = s['bed']
            hole = block(P, (-half, y1, z0), (half, y0, 3), 0.05)
            f = smax(f, -hole, 0.012)
        if 'fins' in s:
            f = smin(f, s['fins'](self, P), 0.05)
        return f

    def whole(self, P):
        cut = np.maximum(self.rad(P) - self.arch, s_in(self.s) - P[..., 0])
        return smax(self.shell(P), -cut, 0.006)

    # Cutting ----------------------------------------------------------------------------------------------------

    def mark(self, name, parts, only=('paint',), pick=None, sink=0.0, wall='gap'):
        """
        Give a surface to whatever lies inside every one of `parts`, which are functions of the points. `pick`
        chooses by triangle middle and direction, for telling the front of the car from its back.
        """
        m = self.mesh
        allowed = np.isin(m.tag, [ID[k] for k in only])
        if pick is not None:
            allowed &= pick(m.middles(), unit(m.nor[m.tri].sum(1)))
        if not allowed.any():
            return
        values = [g(m.pos) for g in parts]
        near = allowed.copy()
        for g in values:
            near &= g[m.tri].min(1) < 0
        for g in parts:
            if not near.any():
                return
            m.split(g(m.pos), near)
            allowed = np.isin(m.tag, [ID[k] for k in only])
            if pick is not None:
                allowed &= pick(m.middles(), unit(m.nor[m.tri].sum(1)))
            near = allowed.copy()
            for h in parts:
                near &= h(m.pos)[m.tri].min(1) < 0
        c = m.middles()
        inside = allowed
        for g in parts:
            inside = inside & (g(c) < 0)
        m.tag[inside] = ID[name]
        if sink:
            self.sink(inside, sink, wall)

    def sink(self, inside, depth, wall):
        """Push a patch into the car, with a wall round it."""
        m = self.mesh
        tri = m.tri[inside]
        used, index = np.unique(tri, return_inverse=True)
        index = index.reshape(-1, 3)
        way = m.nor[used]
        low = m.pos[used] - way * depth
        # The middle of the car stays in the middle.
        low[m.pos[used][:, 0] < 1e-6, 0] = 0
        base = len(m.pos)
        edges = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
        key = {(a, b) for a, b in edges.tolist()}
        rim = np.array([(a, b) for a, b in key if (b, a) not in key and not (m.pos[a][0] < 1e-6 and m.pos[b][0] < 1e-6)])
        m.pos = np.concatenate([m.pos, low])
        m.nor = np.concatenate([m.nor, way])
        m.tri[inside] = index + base
        if not len(rim) or wall is None:
            return
        where = {v: base + i for i, v in enumerate(used.tolist())}
        a, b = rim.T
        c, d = np.array([where[v] for v in a]), np.array([where[v] for v in b])
        along = m.pos[b] - m.pos[a]
        face = unit(np.cross(along, m.pos[d] - m.pos[a]))
        n = len(m.pos)
        k = len(a)
        i = np.arange(k)
        m.pos = np.concatenate([m.pos, m.pos[a], m.pos[b], m.pos[c], m.pos[d]])
        m.nor = np.concatenate([m.nor, face, face, face, face])
        quads = np.concatenate([np.stack([n + i, n + k + i, n + 3 * k + i], 1), np.stack([n + i, n + 3 * k + i, n + 2 * k + i], 1)])
        m.tri = np.concatenate([m.tri, quads])
        m.tag = np.concatenate([m.tag, np.full(len(quads), ID[wall])])

    def seam(self, line, limits=(), only=('paint',), pick=None, wide=LINE, name='gap'):
        """A narrow gap along line = 0."""
        self.mark(name, [lambda P: line(P) - wide, lambda P: -line(P) - wide, *limits], only, pick)

    # Dressing ---------------------------------------------------------------------------------------------------

    def make(self, step=0.0145):
        s = self.s
        hi = (s['half'] + 0.06, self.nose + 0.08, s['tall'] + 0.05)
        self.mesh = carve(self.whole, (0, self.rear - 0.08, 0.10), hi, step, half=True)
        self.mesh.tag[:] = ID['paint']
        self.dress()
        return self.mesh

    def dress(self):
        s = self.s
        x, y, z = (lambda P: P[..., 0]), (lambda P: P[..., 1]), (lambda P: P[..., 2])
        side = lambda c, n: (np.abs(n[:, 0]) > 0.35) & (c[:, 0] > 0.3)  # noqa: E731
        ahead = lambda c, n: (n[:, 1] > 0.05) & (c[:, 1] > self.wheels[0] + 0.2)  # noqa: E731
        behind = lambda c, n: (n[:, 1] < -0.05) & (c[:, 1] < self.wheels[1] - 0.2)  # noqa: E731
        self.x, self.y, self.z = x, y, z
        self.sideways, self.ahead, self.behind = side, ahead, behind

        self.mark('under', [lambda P: self.rad(P) - self.arch - 0.002, lambda P: s_in(s) - 0.02 - P[..., 0]])
        self.mark('under', [lambda P: P[..., 2] - self.floor(P[..., 1]) - 0.012], pick=lambda c, n: n[:, 2] < -0.6)
        if 'bed' in s:
            y0, y1, half, z0 = s['bed']
            self.mark('trim', [lambda P: block(P, (-half - 0.01, y1 - 0.01, z0 - 0.01), (half + 0.01, y0 + 0.01, 3), 0.05), lambda P: P[..., 2] - self.top(P[..., 1]) + 0.012])
        self.glazing()
        if 'clad' in s:
            self.mark('trim', [lambda P: self.rad(P) - self.arch - s['clad']], pick=side)
        if 'skirt' in s:
            skirt = curve(s['skirt'], 0.03)
            self.mark('trim', [lambda P: P[..., 2] - skirt(P[..., 1])])
        for part in s['details']:
            part(self)
        if s.get('doors', True):
            self.doors()

    def glazing(self):
        """Side windows with a dark surround, then the windshield and the back window."""
        s = self.s
        high = lambda c, n: (c[:, 2] > self.belt(c[:, 1]) - 0.05) & (np.abs(n[:, 0]) > 0.15)  # noqa: E731
        edge = s.get('surround', 0.022)
        line = self.daylight
        if s.get('bright'):
            self.mark(s['bright'], [lambda P: line(P) - edge - 0.011], pick=high)
            self.mark('gloss', [lambda P: line(P) - edge], (s['bright'],), high)
        else:
            self.mark('gloss', [lambda P: line(P) - edge], pick=high)
        self.mark('glass', [line, *[self.post(p) for p in s['posts']]], ('gloss',), high, sink=0.006, wall='gloss')

        y0, z0, a, _ = s['screen']
        top = lambda P: P[..., 2] - self.roof(P[..., 1]) + s.get('roof_crown', 0.05) * (P[..., 0] / s['half']) ** 2  # noqa: E731
        pane = self.screen
        rim = self.rim
        front = lambda c, n: (n[:, 1] > 0.12) & (pane(c) > -0.05) & (c[:, 2] > self.top(c[:, 1]) - 0.06)  # noqa: E731
        inset = s.get('pillar', 0.075)
        base = curve(s.get('cowl', [(0, z0 + 0.03), (0.5, z0 + 0.025), (0.9, z0 - 0.0)]), 0.05)
        g = lambda P: smax(smax(rim(P) + inset, P[..., 2] - s['brow_line'][0] + s['brow_line'][1] * P[..., 0] ** 2, 0.05), base(P[..., 0]) - P[..., 2], 0.03)  # noqa: E731
        self.mark('gloss', [g], pick=front)
        self.mark('glass', [lambda P: g(P) + 0.028], ('gloss',), front)

        if s.get('rear_glass', True):
            pane2 = self.window
            back = lambda c, n: (n[:, 1] < -0.12) & (pane2(c) > -0.05) & (c[:, 2] > s['pane'][0] - 0.08)  # noqa: E731
            lo, hi, cut, bend = s['pane']
            h = lambda P: smax(smax(rim(P) + cut, P[..., 2] - hi + bend * P[..., 0] ** 2, 0.05), lo - P[..., 2] + bend * 0.4 * P[..., 0] ** 2, 0.05)  # noqa: E731
            self.mark('gloss', [h], pick=back)
            self.mark('glass', [lambda P: h(P) + 0.025], ('gloss',), back)

    def daylight(self, P):
        """The side windows as one shape: negative inside."""
        if not hasattr(self, '_lid'):
            self._lid = curve(self.s['eaves'], 0.08)
        r = self.s.get('daylight_round', 0.05)
        y, z = P[..., 1], P[..., 2]
        f = smax(self._corner(y, z), z - self._lid(y), r)
        return smax(f, self.belt(y) - z, r * 0.7)

    def _corner(self, y, z):
        """The slanted ends of the side windows: (y at the belt, y at the roof) for the front and the back."""
        (a, b), (c, d) = self.s['ends']
        z0, z1 = self.s['span']
        front = (y - a - (b - a) * (z - z0) / (z1 - z0)) / np.hypot(1, (b - a) / (z1 - z0))
        back = (c + (d - c) * (z - z0) / (z1 - z0) - y) / np.hypot(1, (d - c) / (z1 - z0))
        return np.maximum(front, back)

    def post(self, p):
        a, b, wide = p
        z0, z1 = self.s['span']
        return lambda P: wide / 2 - np.abs(P[..., 1] - a - (b - a) * (P[..., 2] - z0) / (z1 - z0))

    def doors(self):
        s = self.s
        for shape, r in s['door_shapes']:
            flat = outline(shape, r)

            def edge(P, flat=flat):
                d = flat(P[..., 1], P[..., 2])
                return smax(d, self.arch + s.get('door_clear', 0.085) - self.rad(P), 0.05)

            self.seam(edge, only=('paint', 'trim'), pick=self.sideways)
        if s.get('fuel'):
            y, z, a, b = s['fuel']
            lid = outline([(y - a, z - b), (y + a, z - b), (y + a, z + b), (y - a, z + b)], 0.03)
            self.seam(lambda P: lid(P[..., 1], P[..., 2]), pick=self.sideways, wide=0.0025)


def s_in(s):
    return s['half'] - 0.30


def meet(f, start, way, reach=1.2, steps=160):
    """Where a line from `start` going `way` first comes to the surface."""
    way = unit(np.array(way, float))
    t = np.linspace(0, reach, steps)
    P = np.array(start, float) + t[:, None] * way
    v = f(P)
    hit = np.flatnonzero((v[:-1] > 0) & (v[1:] <= 0))
    i = hit[0] if len(hit) else int(np.argmin(np.abs(v)))
    if len(hit):
        return P[i] + (P[i + 1] - P[i]) * v[i] / (v[i] - v[i + 1])
    return P[i]
