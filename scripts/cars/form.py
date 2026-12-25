"""
Shapes as distance functions, and how to turn them into meshes.

A car body is easier to get right as a formula than as a cage of points: every panel is a surface of its own,
every edge between two panels has the radius it is given, and the direction of the surface is known exactly at
every point. That last one is what makes reflections run clean along a door.

Axes: x to the car's left and right (only x >= 0 is made, then mirrored), y forward, z up. Metres.
"""
import struct
import subprocess
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from skimage.measure import marching_cubes

from look import ID

HERE = Path(__file__).parent


def curve(points, soft=0.04, step=0.002):
    """A smooth line through (at, value) points, level beyond both ends, with `soft` metres of rounding."""
    points = sorted(points)
    a, v = np.array(points, float).T
    t = np.arange(a[0] - 0.6, a[-1] + 0.6, step)
    inside = np.clip(t, a[0], a[-1])
    table = PchipInterpolator(a, v)(inside) if len(a) > 2 else np.interp(inside, a, v)
    # Keep the end slopes going, so a nose does not flatten out at its tip.
    if soft:
        table = gaussian_filter1d(table, soft / step, mode='nearest')
    t0, n = t[0], len(table) - 2

    def at(x):
        s = np.clip((x - t0) / step, 0, n)
        i = s.astype('i4')
        return table[i] + (table[i + 1] - table[i]) * (s - i)

    return at


def smax(a, b, r):
    """The part inside both, with the edge between them rounded."""
    h = np.maximum(r - np.abs(a - b), 0) / r
    return np.maximum(a, b) + h * h * h * r / 6


def smin(a, b, r):
    return -smax(-a, -b, r)


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def outline(points, r=0.03, grow=0.0):
    """Signed distance to a convex polygon with corners rounded by `r`. Negative inside."""
    p = np.array(points, float)
    q = np.roll(p, -1, 0)
    if np.sum(p[:, 0] * q[:, 1] - q[:, 0] * p[:, 1]) < 0:
        p, q = q[::-1], p[::-1]
    d = q - p
    n = np.stack([d[:, 1], -d[:, 0]], 1) / np.linalg.norm(d, axis=1)[:, None]
    c = (n * p).sum(1)

    def at(u, v):
        out = None
        for (a, b), k in zip(n, c):
            e = a * u + b * v - k
            out = e if out is None else smax(out, e, r) if r else np.maximum(out, e)
        return out - grow

    return at


def block(P, lo, hi, r):
    """A box with rounded edges."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    q = np.abs(P - (lo + hi) / 2) - (hi - lo) / 2 + r
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r


def tilt(P, at, angle):
    """Points as seen by something leaning back by `angle` about a sideways axis through `at` (y, z)."""
    c, s = np.cos(angle), np.sin(angle)
    y, z = P[..., 1] - at[0], P[..., 2] - at[1]
    return np.stack([P[..., 0], c * y + s * z + at[0], -s * y + c * z + at[1]], -1)


def slope(f, P, h=0.002):
    g = np.empty_like(P)
    for k in range(3):
        e = np.zeros(3)
        e[k] = h
        g[:, k] = (f(P + e) - f(P - e)) / (2 * h)
    return g


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def settle(f, P, turns=4, stay=None):
    """Move points onto the surface."""
    P = P.copy()
    for _ in range(turns):
        g = slope(f, P)
        move = (f(P) / np.maximum((g * g).sum(1), 1e-4))[:, None] * g
        size = np.linalg.norm(move, axis=1, keepdims=True)
        move *= np.minimum(1, 0.02 / np.maximum(size, 1e-9))
        if stay is not None:
            move[stay(P), 0] = 0
        P -= move
    return P


class Mesh:
    """Points, directions, triangles, and one surface number per triangle."""

    def __init__(self, pos, nor, tri, tag):
        self.pos, self.nor, self.tri = np.asarray(pos, float), np.asarray(nor, float), np.asarray(tri, 'i8').reshape(-1, 3)
        tag = ID[tag] if isinstance(tag, str) else tag
        self.tag = np.broadcast_to(tag, len(self.tri)).astype('i4').copy()

    @staticmethod
    def join(parts):
        parts = [p for p in parts if len(p.tri)]
        base = np.cumsum([0] + [len(p.pos) for p in parts[:-1]])
        return Mesh(np.concatenate([p.pos for p in parts]), np.concatenate([p.nor for p in parts]),
                    np.concatenate([p.tri + b for p, b in zip(parts, base)]), np.concatenate([p.tag for p in parts]))

    def pick(self, keep):
        tri = self.tri[keep]
        used, index = np.unique(tri, return_inverse=True)
        return Mesh(self.pos[used], self.nor[used], index.reshape(-1, 3), self.tag[keep])

    def mirrored(self):
        flip = np.array([-1, 1, 1])
        return Mesh(self.pos * flip, self.nor * flip, self.tri[:, ::-1], self.tag)

    def both(self):
        return Mesh.join([self, self.mirrored()])

    def moved(self, by=(0, 0, 0), turn=None):
        R = np.eye(3) if turn is None else np.asarray(turn)
        return Mesh(self.pos @ R.T + np.array(by, float), self.nor @ R.T, self.tri, self.tag)

    def middles(self):
        return self.pos[self.tri].mean(1)

    def split(self, g, keep=None):
        """
        Cut every triangle that the line g = 0 runs through, so that no triangle is on both sides. With `keep`, only
        those, and their neighbors just enough that no corner is left in the middle of an edge.
        """
        g = np.where(np.abs(g) < 1e-6, 0, g)
        s = np.sign(g)[self.tri]
        cross = (s.max(1) > 0) & (s.min(1) < 0)
        if keep is not None:
            cross &= keep
        if not cross.any():
            return
        n = len(self.pos)
        ends = np.stack([self.tri, np.roll(self.tri, -1, 1)], -1)
        key = ends.min(-1) * n + ends.max(-1)
        apart = g[ends[..., 0]] * g[ends[..., 1]] < 0
        cuts = np.unique(key[cross][apart[cross]])
        at = np.searchsorted(cuts, key).clip(0, len(cuts) - 1)
        cut = cuts[at] == key
        lo, hi = cuts // n, cuts % n
        t = (g[lo] / (g[lo] - g[hi]))[:, None]
        self.pos = np.concatenate([self.pos, self.pos[lo] * (1 - t) + self.pos[hi] * t])
        self.nor = np.concatenate([self.nor, unit(self.nor[lo] * (1 - t) + self.nor[hi] * t)])
        made = at + n
        count = cut.sum(1)
        tri, tag = [self.tri[count == 0]], [self.tag[count == 0]]

        def turned(which, first):
            """Corners and cuts of some triangles, starting from edge `first`."""
            i = np.flatnonzero(which)
            k = (first[which][:, None] + np.arange(3)) % 3
            return self.tri[i[:, None], k], made[i[:, None], k], self.tag[i]

        c, m, v = turned(count == 1, cut.argmax(1))
        tri += [np.stack([c[:, 0], m[:, 0], c[:, 2]], 1), np.stack([m[:, 0], c[:, 1], c[:, 2]], 1)]
        tag += [v, v]
        # Two cuts: start from the one that comes just before the whole edge's far end.
        c, m, v = turned(count == 2, ((~cut).argmax(1) + 1) % 3)
        tri += [np.stack([m[:, 0], c[:, 1], m[:, 1]], 1), np.stack([c[:, 0], m[:, 0], m[:, 1]], 1), np.stack([c[:, 0], m[:, 1], c[:, 2]], 1)]
        tag += [v, v, v]
        self.tri, self.tag = np.concatenate(tri), np.concatenate(tag)


def carve(f, lo, hi, step, half=False):
    """The surface f = 0 inside a box."""
    axes = [np.arange(a, b + step, step) for a, b in zip(lo, hi)]
    if half:
        # One layer past the middle, trimmed off again below.
        axes[0] = np.arange(-step, hi[0] + step, step)
    X, Y, Z = np.meshgrid(*axes, indexing='ij')
    value = np.empty(X.shape, 'f4')
    for i in range(0, len(axes[1]), 40):
        s = np.s_[:, i:i + 40]
        value[s] = f(np.stack([X[s], Y[s], Z[s]], -1))
    pos, tri, _, _ = marching_cubes(value, 0.0, spacing=(step,) * 3, gradient_direction='ascent')
    pos = pos + np.array([a[0] for a in axes])
    if half:
        keep = (pos[tri][:, :, 0] > -1e-7).all(1)
        used, index = np.unique(tri[keep], return_inverse=True)
        pos, tri = pos[used], index.reshape(-1, 3)
        pos[:, 0] = np.maximum(pos[:, 0], 0)
    pos = settle(f, pos.astype(float), stay=(lambda p: p[:, 0] < 1e-6) if half else None)
    nor = unit(slope(f, pos))
    # Winding from the known directions.
    a, b, c = (pos[tri[:, k]] for k in range(3))
    face = np.cross(b - a, c - a)
    big = np.linalg.norm(face, axis=1) > 1e-12
    tri = tri[big]
    if (face[big] * nor[tri].sum(1)).sum() < 0:
        tri = tri[:, ::-1]
    return Mesh(pos, nor, tri, 0)


def weld(mesh, grain=1e-5, turn=200):
    """One corner per place, direction and surface."""
    tag = np.repeat(mesh.tag, 3)
    at = mesh.tri.reshape(-1)
    key = np.concatenate([np.round(mesh.pos[at] / grain), np.round(mesh.nor[at] * turn), tag[:, None]], 1).astype('i8')
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return mesh.pos[at][first], mesh.nor[at][first], tag[first], index.reshape(-1, 3)


def thin(mesh, triangles, bend=0.35, looks=None, off=0.02, loose=False, hold=()):
    """
    Fewer triangles for the same shape. `bend` is how much a change of direction counts, which is what keeps the
    reflections right. `loose` lets the edges between surfaces go too, weighing how different they look. The
    outlines of the surfaces in `hold` stay as fine as they were cut, which is what keeps a lamp round.
    """
    if len(mesh.tri) <= triangles:
        return mesh
    pos, nor, tag, tri = weld(mesh)
    # Unlike surfaces must never blend, so without `looks` each gets a number of its own.
    kinds = np.stack([(tag * 7 % 11) / 11, (tag * 5 % 13) / 13], 1) if looks is None else looks[tag]
    extra = np.concatenate([nor, kinds], 1).astype('<f4')
    weights = [bend] * 3 + [0.35 if looks is not None else 1.0] * kinds.shape[1]
    held = np.zeros(len(pos), '<u4')
    if hold:
        _, place = np.unique(np.round(pos / 1e-5).astype('i8'), axis=0, return_inverse=True)
        place = place.reshape(-1)
        lo, hi = np.full(place.max() + 1, 999), np.zeros(place.max() + 1, int)
        np.minimum.at(lo, place, tag)
        np.maximum.at(hi, place, tag)
        mine = np.bincount(place, np.isin(tag, [ID[k] for k in hold]))
        held[((lo != hi) & (mine > 0))[place]] = 1
    data = struct.pack('<II', len(pos), tri.size) + pos.astype('<f4').tobytes() + extra.tobytes() + tri.astype('<u4').tobytes() + held.tobytes()
    flags = ['Prune', 'Permissive'] if loose else []
    args = ['node', str(HERE / 'thin.mjs'), triangles, off, extra.shape[1], *weights, *flags]
    out = subprocess.run([str(a) for a in args], input=data, stdout=subprocess.PIPE, check=True).stdout
    tri = np.frombuffer(out, '<u4').reshape(-1, 3).astype('i8')
    a, b, c = (pos[tri[:, k]] for k in range(3))
    big = np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-10
    tri = tri[big]
    # Where corners merged across an edge, two of the three say which surface it is.
    t = tag[tri]
    most = np.where(t[:, 1] == t[:, 2], t[:, 1], t[:, 0])
    return Mesh(pos, nor, tri, most).pick(slice(None))


# Small parts ---------------------------------------------------------------------------------------------------


def brick(lo, hi, tag, r=0.0):
    """A box, its edges cut at 45 degrees when `r` is given."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    pos, nor, tri = [], [], []

    def face(points, n):
        base = len(pos)
        points = np.array(points)
        if np.dot(np.cross(points[1] - points[0], points[2] - points[0]), n) < 0:
            points = points[::-1]
        pos.extend(points)
        nor.extend([unit(np.array(n, float))] * len(points))
        tri.extend([base, base + k, base + k + 1] for k in range(1, len(points) - 1))

    mid, half = (lo + hi) / 2, (hi - lo) / 2
    r = min(r, half.min() * 0.95)
    for k in range(3):
        u, v = (k + 1) % 3, (k + 2) % 3
        for s in (-1, 1):
            corners = []
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = mid.copy()
                p[k] += s * half[k]
                p[u] += a * (half[u] - r)
                p[v] += b * (half[v] - r)
                corners.append(p)
            n = np.zeros(3)
            n[k] = s
            face(corners, n)
            if not r:
                continue
            for t in (-1, 1):
                edge = []
                for w, first in ((-1, True), (1, True), (1, False), (-1, False)):
                    p = mid.copy()
                    p[v] += w * (half[v] - r)
                    p[k] += s * (half[k] - (0 if first else r))
                    p[u] += t * (half[u] - (r if first else 0))
                    edge.append(p)
                n = np.zeros(3)
                n[k], n[u] = s, t
                face(edge, n)
    if r:
        for a in (-1, 1):
            for b in (-1, 1):
                for c in (-1, 1):
                    s = np.array([a, b, c])
                    points = []
                    for k in range(3):
                        p = mid + s * (half - r)
                        p[k] = mid[k] + s[k] * half[k]
                        points.append(p)
                    face(points, s)
    return Mesh(pos, nor, tri, tag)


def rod(path, r, tag, sides=8, closed=False, flat=1.0):
    """A pipe along points. `flat` squashes it up and down."""
    path = np.array(path, float)
    n = len(path)
    ahead = np.roll(path, -1, 0) - np.roll(path, 1, 0)
    if not closed:
        ahead[0], ahead[-1] = path[1] - path[0], path[-1] - path[-2]
    ahead = unit(ahead)
    up = np.where(np.abs(ahead[:, 2:3]) > 0.9, [[0, 1, 0]], [[0, 0, 1]])
    side = unit(np.cross(ahead, up))
    up = np.cross(side, ahead)
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    ring = np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None] * flat
    pos = (path[:, None] + ring * r).reshape(-1, 3)
    nor = unit(np.cos(a)[None, :, None] * side[:, None] * flat + np.sin(a)[None, :, None] * up[:, None]).reshape(-1, 3)
    tri = []
    for i in range(n if closed else n - 1):
        for j in range(sides):
            p, q = i * sides + j, i * sides + (j + 1) % sides
            s, t = (p + sides) % (n * sides), (q + sides) % (n * sides)
            tri += [[p, q, t], [p, t, s]]
    mesh = [Mesh(pos, nor, np.array(tri), tag)]
    if not closed:
        for i, way in ((0, -1), (n - 1, 1)):
            cap = pos[i * sides:(i + 1) * sides]
            mesh.append(Mesh(cap, np.tile(ahead[i] * way, (sides, 1)), [[0, k, k + 1] for k in range(1, sides - 1)], tag))
    return outward(Mesh.join(mesh))


def outward(mesh):
    """Wind every triangle to agree with its directions."""
    a, b, c = (mesh.pos[mesh.tri[:, k]] for k in range(3))
    wrong = (np.cross(b - a, c - a) * mesh.nor[mesh.tri].sum(1)).sum(1) < 0
    mesh.tri[wrong] = mesh.tri[wrong][:, ::-1]
    return mesh


def lathe(profile, sides, crease=30):
    """
    Turn (radius, x, surface) points about the x axis. Surfaces belong to the stretch that ends at a point.
    Go from the hub outward across the face, then back over the tread toward -x.
    """
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    c, s = np.cos(a), np.sin(a)
    parts = []
    pts = np.array([(r, x) for r, x, _ in profile], float)
    seg = np.diff(pts, axis=0)
    n = unit(np.stack([-seg[:, 1], seg[:, 0]], 1))
    limit = np.cos(np.radians(crease))
    for i in range(len(seg)):
        if np.linalg.norm(seg[i]) < 1e-6:
            continue
        n0 = unit(n[i] + n[i - 1]) if i and n[i] @ n[i - 1] > limit else n[i]
        n1 = unit(n[i] + n[i + 1]) if i + 1 < len(n) and n[i] @ n[i + 1] > limit else n[i]
        rings, normals = [], []
        for (r, x), m in ((pts[i], n0), (pts[i + 1], n1)):
            rings.append(np.stack([np.full(sides, x), r * c, r * s], 1))
            normals.append(np.stack([np.full(sides, m[1]), m[0] * c, m[0] * s], 1))
        j = np.arange(sides)
        k = (j + 1) % sides
        tri = []
        if pts[i][0] > 1e-6:
            tri.append(np.stack([j, k, k + sides], 1))
        if pts[i + 1][0] > 1e-6:
            tri.append(np.stack([j, k + sides, j + sides], 1))
        parts.append(outward(Mesh(np.concatenate(rings), np.concatenate(normals), np.concatenate(tri), profile[i + 1][2])))
    return Mesh.join(parts)
