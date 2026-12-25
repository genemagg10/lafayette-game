"""Grows trees as low-poly game meshes: a bent trunk, limbs that reach each clump of leaves, and cards
round every clump. `grow` makes one tree in metres, standing on the origin."""

from dataclasses import dataclass

import numpy as np

GOLDEN = 2.399963
UP = np.array([0, 1, 0.0])


@dataclass
class Kind:
    tall: float
    wide: float
    base: float
    """Height of the lowest leaves."""
    clumps: int
    clump: tuple[float, float]
    """Size of a clump against the crown, and how much smaller it gets towards the top."""
    cells: tuple[int, int]
    """Which sprays on the leaf sheet."""
    fork: tuple[float, float]
    trunk: float
    stems: int
    inner: float
    gap: float
    crown: float
    """How far the topmost clump sits under the top."""
    cards: tuple[int, int]
    """Cards on each clump, near and far."""
    card: tuple[float, float]
    flat: float


KINDS = {
    # Coast live oak: low fork, wide dome, heavy limbs.
    "oak": Kind(10.0, 5.6, 2.6, 19, (0.36, 0.06), (0, 1), (1.3, 2.2), 0.46, 3, 0.72, 0.80, 1.5, (15, 4), (0.62, 1.12), 0.25),
    # Pistache, pear, plane: one stem, upright oval.
    "street": Kind(9.0, 3.2, 3.0, 14, (0.42, 0.08), (2, 3), (2.2, 3.0), 0.17, 1, 0.62, 0.74, 1.0, (13, 4), (0.66, 1.12), 0.1),
    # Valley oak, ash, gum: high open crown.
    "tall": Kind(18.0, 5.4, 6.0, 23, (0.34, 0.05), (4, 5), (4.2, 6.0), 0.42, 1, 0.72, 0.84, 1.6, (13, 4), (0.66, 1.14), 0.12),
    # Pine: a bare leader and rounded shelves of needles.
    "conifer": Kind(20.0, 4.6, 5.2, 21, (0.36, 0.10), (6, 7), (4.2, 5.4), 0.34, 1, 0.78, 0.80, 1.1, (13, 4), (0.68, 1.16), 0.55),
    # Hedges, young trees, chaparral: leaves to the ground.
    "shrub": Kind(3.0, 1.7, 0.55, 11, (0.42, 0.08), (0, 3), (0.2, 0.3), 0.05, 0, 0.66, 0.70, 0.6, (12, 3), (0.60, 1.05), 0.1),
}

# How wide the crown is, from its lowest leaves (0) to its top (1), against `wide`.
OUTLINE = {
    "oak": lambda t: 0.80 + 0.35 * np.sin(np.pi * min(1, t * 1.15 + 0.12)) - 0.55 * max(0, t - 0.55) ** 1.3 * 2,
    "street": lambda t: 0.55 + 0.62 * np.sin(np.pi * min(1, t * 0.95 + 0.14)),
    "tall": lambda t: 0.62 + 0.50 * np.sin(np.pi * min(1, t * 0.95 + 0.10)) - 0.25 * max(0, t - 0.7),
    "conifer": lambda t: 0.95 - 0.62 * t,
    "shrub": lambda t: 0.85 + 0.25 * np.sin(np.pi * t) - 0.35 * t,
}


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


class Mesh:
    """p, n: points and normals. ao: open sky. kind: 1 on leaves. idx: triangles."""

    def __init__(self):
        self.p, self.n, self.uv, self.kind, self.idx = [], [], [], [], []
        self.count = 0

    def add(self, p, n, uv, kind, idx):
        self.p.append(p)
        self.n.append(n)
        self.uv.append(uv)
        self.kind.append(np.full(len(p), kind, np.float32))
        self.idx.append(np.asarray(idx) + self.count)
        self.count += len(p)

    def close(self):
        self.p, self.n, self.uv, self.kind = (np.concatenate(a) for a in (self.p, self.n, self.uv, self.kind))
        self.idx = np.concatenate(self.idx).reshape(-1, 3).astype(np.int64)


def limb(mesh, path, radius, sides, grain):
    """A tube along a path, with the bark running its length."""
    path = np.asarray(path, float)
    along = unit(np.gradient(path, axis=0))
    ref = np.array([0, 0, 1.0]) if abs(along[0][2]) < 0.9 else np.array([1.0, 0, 0])
    turn = np.linspace(0, 2 * np.pi, sides + 1)
    p, n, uv = [], [], []
    run = 0
    for i, here in enumerate(path):
        a = unit(np.cross(along[i], ref))
        b = np.cross(along[i], a)
        if i:
            run += np.linalg.norm(here - path[i - 1])
        out = np.cos(turn)[:, None] * a + np.sin(turn)[:, None] * b
        p.append(here + out * radius[i])
        n.append(out)
        around = np.linspace(0, 1, sides + 1) * max(1, round(radius[0] * 6))
        uv.append(np.stack([around, np.full(sides + 1, run * grain)], 1))
    idx = []
    for i in range(len(path) - 1):
        for j in range(sides):
            q = i * (sides + 1) + j
            r = q + sides + 1
            idx += [q, r, q + 1, q + 1, r, r + 1]
    mesh.add(np.concatenate(p), np.concatenate(n), np.concatenate(uv), 0, idx)


def bend(a, b, c, n):
    t = np.linspace(0, 1, n)[:, None]
    return a * (1 - t) ** 2 + b * 2 * t * (1 - t) + c * t * t


def spray(cell):
    """Corners of one spray on the leaf sheet, a hair inside its edges."""
    u, v, e = (cell % 4) / 4, (cell // 4) / 2, 0.004
    return u + e, v + e, u + 0.25 - e, v + 0.5 - e


def clothe(mesh, rnd, middle, size, crown, kind, near):
    """Leaf cards over one clump. They face out from it, and their light falls as on one rounded crown."""
    heart, reach = crown
    count = kind.cards[0 if near else 1]
    for i in range(count):
        y = max(-1, 1 - (i + 0.5) / count * 1.75)
        ring = np.sqrt(max(0, 1 - y * y))
        a = i * GOLDEN + rnd.uniform(0, 6.28) * 0.2 + middle[0] * 3
        d = np.array([np.cos(a) * ring, y, np.sin(a) * ring])
        out = unit((middle - heart) / reach + 1e-6)
        if d @ out < -0.55:
            d = unit(d + out * 0.9)
        face = unit(d + rnd.normal(0, 0.42, 3) + np.array([0, kind.flat, 0]))
        right = unit(np.cross(UP if abs(face[1]) < 0.95 else np.array([1.0, 0, 0]), face))
        up = np.cross(face, right)
        t = rnd.uniform(0, 6.28)
        right, up = right * np.cos(t) + up * np.sin(t), up * np.cos(t) - right * np.sin(t)
        s = kind.card[0 if near else 1] * size * rnd.uniform(0.85, 1.18)
        o = middle + d * size * np.array([0.62, 0.5, 0.62])
        p = np.array([o + right * s * x + up * s * z for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        lit = (p - middle) / size * 0.75 + (p - heart) / reach * 0.7 + np.array([0, 0.18, 0]) + face * 0.15
        u0, v0, u1, v1 = spray(kind.cells[rnd.integers(len(kind.cells))])
        uv = np.array([[u0, v1], [u1, v1], [u1, v0], [u0, v0]])
        if rnd.random() < 0.5:
            uv = uv[[1, 0, 3, 2]]
        mesh.add(p, unit(lit), uv, 1, [0, 1, 2, 0, 2, 3])


def shade(mesh, clumps, reach, thick=0.55, floor=0.16):
    """Open sky each point can see through the clumps above it."""
    rays = 40
    i = np.arange(rays) + 0.5
    y = np.clip(1 - i / rays * 1.05, 0.02, 1)
    r = np.sqrt(1 - y * y)
    sky = np.stack([np.cos(i * GOLDEN) * r, y, np.sin(i * GOLDEN) * r], 1)
    start = mesh.p + mesh.n * 0.12 * reach
    leaves = np.zeros((len(start), rays))
    for middle, size in clumps:
        size = size * 0.92
        oc = start - middle
        b = oc @ sky.T
        h = b * b - ((oc * oc).sum(1)[:, None] - size * size)
        s = np.sqrt(np.maximum(h, 0))
        leaves += np.where(h > 0, np.maximum(-b + s, 0) - np.maximum(-b - s, 0), 0)
    seen = (np.exp(-leaves * thick / reach * 2.2) * (0.35 + sky[:, 1])).sum(1) / (0.35 + sky[:, 1]).sum()
    mesh.ao = (floor + (1 - floor) * seen).astype(np.float32)


def scatter(rnd, name, kind, lean):
    """Spread clumps through the crown, close to its outside, none on top of another."""
    out = []
    high = kind.tall - kind.crown
    for _ in range(6000):
        if len(out) >= kind.clumps:
            break
        t = rnd.uniform(0, 1) ** 0.85
        wide = kind.wide * OUTLINE[name](t)
        a = rnd.uniform(0, 6.283)
        r = wide * kind.inner * np.sqrt(rnd.uniform(0.12, 1))
        off = lean * t * 2
        c = np.array([np.cos(a) * r + off[0], kind.base + (high - kind.base) * t, np.sin(a) * r + off[1]])
        size = kind.wide * (kind.clump[0] - kind.clump[1] * t) * rnd.uniform(0.82, 1.18)
        if all(np.linalg.norm((c - o) * [1, 1.15, 1]) > kind.gap * (size + s) * 0.5 for o, s in out):
            out.append((c, size))
    return out


def redwood(rnd, near):
    """A dense cone of hanging sprays."""
    mesh = Mesh()
    tall, wide = 22.0, 3.9
    clumps = []
    lean = rnd.normal(0, 0.12, 2)
    steps = np.linspace(0, 1, 6 if near else 3)
    path = np.array([[lean[0] * t * t, tall * t * 0.97 - 0.35 * (t == 0), lean[1] * t * t] for t in steps])
    limb(mesh, path, np.interp(steps, [0, 0.08, 1], [0.48, 0.36, 0.04]), 8 if near else 4, 0.35)
    tiers = 19 if near else 9
    for i in range(tiers):
        t = ((i + 0.5) / tiers) ** 0.92
        y = 2.4 + (tall - 2.6) * t
        reach = (wide * (1 - t) ** 0.80 * rnd.uniform(0.88, 1.12) + 0.42) * min(1, 0.72 + t * 2.2)
        count = max(4, int(round((8.5 if near else 5.2) * (1 - t * 0.5))))
        first = rnd.uniform(0, 6.28)
        for j in range(count):
            a = first + j / count * 6.283 + rnd.normal(0, 0.2)
            d = np.array([np.cos(a), 0, np.sin(a)])
            side = np.array([-d[2], 0, d[0]])
            long = reach * rnd.uniform(0.80, 1.14)
            w = long * (0.50 if near else 0.80) + 0.12
            dip = long * rnd.uniform(0.55, 0.95) + 0.15
            y0 = y + rnd.normal(0, 0.3) + dip * 0.45
            root = np.array([0, y0, 0]) + d * 0.04
            tip = np.array([0, y0 - dip, 0]) + d * long
            tilt = np.array([0, rnd.normal(0, 0.35), 0]) * w
            p = np.array([root - side * w - tilt, tip - side * w - tilt, tip + side * w + tilt, root + side * w + tilt])
            out = np.array([d * 0.5, d, d, d * 0.5]) + np.array([-side, -side, side, side]) * 0.45
            u0, v0, u1, v1 = spray(6 if rnd.random() < 0.5 else 7)
            uv = np.array([[u0, v0], [u0, v1], [u1, v1], [u1, v0]])
            if rnd.random() >= 0.5:
                uv = uv[[3, 2, 1, 0]]
            mesh.add(p, unit(out + np.array([0, 0.55, 0])), uv, 1, [0, 1, 2, 0, 2, 3])
        clumps.append((np.array([0, y, 0.0]), reach * 0.8))
    mesh.close()
    shade(mesh, clumps, wide, 0.42, 0.26)
    return mesh


def grow(name, seed, near):
    rnd = np.random.default_rng(seed)
    if name == "conifer" and seed % 2:
        return redwood(rnd, near)
    kind = KINDS[name]
    mesh = Mesh()
    lean = rnd.normal(0, 0.05 * kind.wide, 2)
    clumps = scatter(rnd, name, kind, lean)
    heart = np.mean([c for c, _ in clumps], 0)
    high = kind.tall - kind.crown
    crown = (
        np.array([heart[0], kind.base + (high - kind.base) * 0.38, heart[2]]),
        np.array([kind.wide, (kind.tall - kind.base) * 0.62, kind.wide]),
    )
    if kind.stems:
        limbs(mesh, rnd, name, kind, lean, heart, clumps, near)
    for middle, size in clumps:
        clothe(mesh, rnd, middle, size, crown, kind, near)
    mesh.close()
    shade(mesh, clumps, kind.wide)
    return mesh


def limbs(mesh, rnd, name, kind, lean, heart, clumps, near):
    single = kind.stems == 1
    forks = []
    for s in range(kind.stems):
        a = s / kind.stems * 6.283 + rnd.uniform(0, 1)
        spread = 0.0 if single else 0.16 * kind.wide
        up = rnd.uniform(*kind.fork) + (0 if single else 0.9)
        tip = np.array([np.cos(a) * spread + lean[0], up, np.sin(a) * spread + lean[1]])
        middle = np.array([tip[0] * 0.35 + rnd.normal(0, 0.05), tip[1] * 0.5, tip[2] * 0.35 + rnd.normal(0, 0.05)])
        thick = kind.trunk * (1 if single else 0.72)
        foot = np.array([np.cos(a), 0, np.sin(a)]) * (0.0 if single else kind.trunk * 0.35) - [0, 0.35, 0]
        path = bend(foot, middle, tip, 4 if near else 2)
        radius = np.interp(np.linspace(0, 1, len(path)), [0, 0.18, 1], [thick * 1.35, thick, thick * 0.74])
        limb(mesh, path, radius, (9 if single else 7) if near else 4, 0.35)
        forks.append((tip, thick * 0.72))
    spine = forks
    if name in ("tall", "conifer", "street"):
        # One stem runs on up through the crown.
        foot, thick = forks[0]
        high = kind.base + (kind.tall - kind.crown - kind.base) * (0.92 if name == "conifer" else 0.62)
        end = np.array([heart[0], high, heart[2]])
        path = bend(foot - [0, 0.05, 0], (foot + end) / 2 + rnd.normal(0, 0.25, 3), end, 5 if near else 3)
        limb(mesh, path, np.linspace(thick, 0.05, len(path)), 6 if near else 3, 0.4)
        spine = [(p, np.interp(i / (len(path) - 1), [0, 1], [thick, 0.05])) for i, p in enumerate(path)]
    for c, size in sorted(clumps, key=lambda k: k[0][1]):
        below = [q for q in spine if q[0][1] < c[1] - 0.12 * np.linalg.norm((c - q[0])[[0, 2]])] or spine[:1]
        foot, thick = min(below, key=lambda q: np.linalg.norm(c - q[0]))
        way = c - foot
        long = np.linalg.norm(way)
        if not near and rnd.random() > 0.45:
            continue
        middle = foot + way * np.array([0.36, 0.62, 0.36]) + rnd.normal(0, 0.05 * long, 3)
        path = bend(foot - unit(way) * 0.05, middle, c + unit(way) * size * 0.2, 4 if near else 2)
        radius = min(thick * 0.8, 0.030 * long + 0.035 * size + 0.02)
        limb(mesh, path, np.linspace(radius, radius * 0.28, len(path)), 5 if near else 3, 0.5)
