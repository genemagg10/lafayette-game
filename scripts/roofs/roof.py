"""
The roof model, and how a guess at one is scored against the scan. A wing is a rectangle with a
pitch, an eave height, and a bit for each side that slopes: 1 front, 2 right, 4 back, 8 left. None
is a flat roof, 5 or 10 a gable, 15 a hip. A building's roof is the highest of its wings.
"""

import math

import numba as nb
import numpy as np
from shapely.affinity import rotate
from shapely.geometry import Polygon, box

CAP = 0.5
PITCH = np.array([1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10, 12]) / 12
# sides: 1 +z(front) 2 +x 4 -z 8 -x ; set = roof slopes up from that side
PEN = np.zeros(16)
for m in range(16):
    n = bin(m).count('1')
    PEN[m] = {0: 0, 1: 0.05, 2: 0.035, 3: 0.02, 4: 0.0}[n]
PEN[5] = PEN[10] = 0


@nb.njit(cache=True)
def shape(mask, p, x, z, cx, cz, w, d):
    h = 1e9
    if mask & 1:
        h = min(h, cz + d / 2 - z)
    if mask & 2:
        h = min(h, cx + w / 2 - x)
    if mask & 4:
        h = min(h, z - (cz - d / 2))
    if mask & 8:
        h = min(h, x - (cx - w / 2))
    return 0.0 if mask == 0 else h * p


@nb.njit(cache=True)
def best(X, Z, Y, O, cx, cz, w, d, PITCH, PEN, lo, hi, cap, base):
    """Best mask, pitch, eave for one rectangle, given O, the height of everything else."""
    idx = [i for i in range(len(X)) if abs(X[i] - cx) <= w / 2 + 0.05 and abs(Z[i] - cz) <= d / 2 + 0.05]
    n = len(idx)
    out = (1e9, 0, 0.0, 0.0)
    if n < 8:
        return out
    B = int((hi - lo) / 0.1) + 1
    for mask in range(16):
        for p in PITCH:
            if mask == 0 and p != PITCH[0]:
                continue
            H = np.zeros(B + 2)
            for i in idx:
                if Y[i] < O[i] - 0.3 or (O[i] > -1e8 and abs(Y[i] - O[i]) < 0.12):
                    continue
                k = int((Y[i] - shape(mask, p, X[i], Z[i], cx, cz, w, d) - lo) / 0.1)
                if 0 <= k < B:
                    H[k] += 1
            k = 0
            v = -1.0
            for j in range(1, B):
                s = H[j - 1] + H[j] * 1.5 + H[j + 1]
                if s > v:
                    v = s
                    k = j
            for de in (0.02, 0.08):
                e = lo + k * 0.1 + de
                L = 0.0
                for i in idx:
                    m = max(O[i], e + shape(mask, p, X[i], Z[i], cx, cz, w, d))
                    r = abs(Y[i] - m)
                    L += min(r, cap) if Y[i] < m else min(r, cap) * 0.8
                L = L / n + PEN[mask]
                if L < out[0]:
                    out = (L, mask, p, e)
    return out


@nb.njit(cache=True)
def env(X, Z, W, skip):
    O = np.full(len(X), -1e9)
    for j in range(len(W)):
        if j == skip:
            continue
        cx, cz, w, d, mask, p, e = W[j]
        for i in range(len(X)):
            if abs(X[i] - cx) <= w / 2 + 0.05 and abs(Z[i] - cz) <= d / 2 + 0.05:
                O[i] = max(O[i], e + shape(int(mask), p, X[i], Z[i], cx, cz, w, d))
    return O


@nb.njit(cache=True)
def loss(X, Z, Y, W, cap):
    O = env(X, Z, W, -1)
    L = 0.0
    n = 0
    ok = 0
    for i in range(len(X)):
        if O[i] < -1e8:
            continue
        r = abs(Y[i] - O[i])
        n += 1
        L += min(r, cap)
        ok += r < 0.25
    return L / max(n, 1), ok / max(n, 1)


def grain(P):
    d = np.diff(P, axis=0)
    l = np.hypot(d[:, 0], d[:, 1])
    a = np.arctan2(d[:, 1], d[:, 0]) * 4
    return math.atan2((np.sin(a) * l**2).sum(), (np.cos(a) * l**2).sum()) / 4


def rects(poly, maxn, tol):
    pts = np.array(poly.exterior.coords)

    def lines(v):
        k = []
        for a in sorted(v):
            if not k or a - k[-1] > tol:
                k.append(a)
        return k

    xs, ys = lines(pts[:, 0]), lines(pts[:, 1])
    if len(xs) < 2 or len(ys) < 2:
        return []
    if len(xs) > 18 or len(ys) > 18:
        return rects(poly.simplify(tol), maxn, tol * 1.5) if tol < 9 else []
    nx, ny = len(xs) - 1, len(ys) - 1
    size = np.outer(np.diff(xs), np.diff(ys))
    cells = np.zeros((nx, ny), bool)
    for i in range(nx):
        for j in range(ny):
            cells[i, j] = poly.intersection(box(xs[i], ys[j], xs[i + 1], ys[j + 1])).area > size[i, j] * 0.5
    tot = size[cells].sum()
    left = cells.copy()
    out = []
    while len(out) < maxn and size[left].sum() > max(5, tot * 0.04):
        b = None
        for i0 in range(nx):
            for i1 in range(i0 + 1, nx + 1):
                for j0 in range(ny):
                    for j1 in range(j0 + 1, ny + 1):
                        if not cells[i0:i1, j0:j1].all():
                            break
                        w, d = xs[i1] - xs[i0], ys[j1] - ys[j0]
                        if min(w, d) < 2.2:
                            continue
                        g = (size[i0:i1, j0:j1] * left[i0:i1, j0:j1]).sum()
                        s = g + w * d * 0.05
                        if g > 4 and (b is None or s > b[0]):
                            b = (s, i0, i1, j0, j1)
        if b is None:
            break
        _, i0, i1, j0, j1 = b
        left[i0:i1, j0:j1] = False
        out.append((xs[i0], ys[j0], xs[i1], ys[j1]))
    if not out and min(xs[-1] - xs[0], ys[-1] - ys[0]) >= 2.2:
        out = [(xs[0], ys[0], xs[-1], ys[-1])]
    return [((a + c) / 2, (b + d) / 2, c - a, d - b) for a, b, c, d in out]


def solve(R, X, Z, Y, lo, hi, rounds=3):
    W = np.array([[*r, 0, 0, -1e9] for r in R], float)
    for r in range(rounds):
        old = W.copy()
        for j in range(len(W)):
            O = env(X, Z, W, j)
            L, m, p, e = best(X, Z, Y, O, *W[j, :4], PITCH, PEN, lo, hi, CAP, 0.0)
            if L < 1e8:
                W[j, 4:] = m, p, e
        if np.allclose(old, W):
            break
    # a wing with too little to go on takes the main wing's height and lies flat to it
    for j in range(len(W)):
        if W[j, 6] < -1e8:
            W[j, 4:] = W[0, 4:] if W[0, 6] > -1e8 else (0, 0, lo + 1.5)
    return W


def fit_one(args):
    k, src, p, P, maxn, split = args
    poly = Polygon(np.array(p).reshape(-1, 2)).buffer(0)
    if poly.is_empty:
        return None
    if poly.geom_type != 'Polygon':
        poly = max(poly.geoms, key=lambda g: g.area)
    c = poly.centroid
    ang = grain(np.array(poly.exterior.coords))
    q = rotate(poly, -ang, origin=(c.x, c.y), use_radians=True)
    q = Polygon(np.array(q.exterior.coords) - [c.x, c.y])
    if q.area < 14:
        return None
    R = rects(q, maxn, 1.1)
    if not R:
        return None
    x, z = P['x'] - c.x, P['z'] - c.y
    ca, sa = math.cos(-ang), math.sin(-ang)
    X, Z = x * ca - z * sa, x * sa + z * ca
    Y = P['y'].astype(float)
    G = Y[P['c'] == 2]
    near = G if len(G) >= 6 else np.sort(Y)[: max(3, len(Y) // 25)]
    if len(near) == 0:
        return None
    glo, ghi = np.percentile(near, [5, 95])
    ref = glo + (ghi - glo) * 0.66
    use = (P['c'] != 2) & (P['rn'] == P['nr']) & (Y > ref + 1.7) & (Y < ref + 22)
    X, Z, Y = X[use].astype(float), Z[use].astype(float), Y[use]
    base = dict(k=k, cx=c.x, cz=c.y, ang=ang, glo=float(glo), ghi=float(ghi), ref=float(ref), area=q.area, n=int(use.sum()))
    if len(X) < 25:
        return {**base, 'W': [[*r, 0, 0, 0] for r in R], 'loss': 9, 'ok': 0}
    if len(X) > 900:
        s = np.random.default_rng(1).choice(len(X), 900, replace=False)
        X, Z, Y = X[s], Z[s], Y[s]
    lo, hi = ref + 1.9, min(ref + 20, np.percentile(Y, 99) + 0.5)
    if hi < lo + 1:
        hi = lo + 1
    W = solve(R, X, Z, Y, lo, hi)
    L, ok = loss(X, Z, Y, W, CAP)
    # The outline cannot show an upper floor over part of a wing, so try cutting wings in two.
    for t in range(split):
        if L < 0.09 or len(W) >= maxn + 2:
            break
        cand = None
        for j in np.argsort(-W[:, 2] * W[:, 3])[:3]:
            cx, cz, w, d = W[j, :4]
            for ax, s in ((0, w), (1, d)):
                if s < 6.5:
                    continue
                for f in np.arange(2.8, s - 2.7, 1.2):
                    if ax == 0:
                        a, b = (cx - w / 2 + f / 2, cz, f, d), (cx - w / 2 + f + (s - f) / 2, cz, s - f, d)
                    else:
                        a, b = (cx, cz - d / 2 + f / 2, w, f), (cx, cz - d / 2 + f + (s - f) / 2, w, s - f)
                    V = np.vstack([np.delete(W, j, 0), [[*a, 0, 0, -1e9], [*b, 0, 0, -1e9]]])
                    for i in (len(V) - 2, len(V) - 1):
                        O = env(X, Z, V, i)
                        l, m, p_, e = best(X, Z, Y, O, *V[i, :4], PITCH[[1, 4, 6, 9, 12]], PEN, lo, hi, CAP, 0.0)
                        if l < 1e8:
                            V[i, 4:] = m, p_, e
                    if (V[:, 6] < -1e8).any():
                        continue
                    l = loss(X, Z, Y, V, CAP)[0]
                    if cand is None or l < cand[0]:
                        cand = (l, V)
        if cand is None or cand[0] > L - 0.025:
            break
        W = solve([tuple(v[:4]) for v in cand[1]], X, Z, Y, lo, hi)
        L2, ok2 = loss(X, Z, Y, W, CAP)
        if L2 > L - 0.02:
            break
        L, ok = L2, ok2
    return {**base, 'W': [[round(float(v), 3) for v in w[:6]] + [round(float(w[6] - ref), 2)] for w in W], 'loss': float(L), 'ok': float(ok)}


def run(chunk):
    return [fit_one(a) for a in chunk]
