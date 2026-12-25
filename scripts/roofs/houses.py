"""
Fits every house outside downtown: slides its outline onto the scan, redraws the plan from the
points, and finds the roof of each wing. Writes fit2.json. About ten minutes on four cores.
"""

import json
import math
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numba as nb
import numpy as np
from scipy.spatial import cKDTree
from shapely import contains_xy
from shapely.affinity import translate
from shapely.geometry import Polygon
from shapely.strtree import STRtree

from roof import CAP, PEN, PITCH, best, env, grain, loss, solve
from where import WORK

OX, OZ = -2899.2, -2226.4
C = 0.5
_P = _I = None


def pts(x0, z0, x1, z1):
    global _P, _I
    if _P is None:
        _P = np.load(WORK / 'near_pts.npy', mmap_mode='r')
        _I = np.load(WORK / 'near_idx.npy')
    out = []
    i0, i1 = int((x0 - OX) // 16), int((x1 - OX) // 16)
    for j in range(max(0, int((z0 - OZ) // 16)), int((z1 - OZ) // 16) + 1):
        if j >= 299:
            break
        out.append(np.array(_P[_I[j * 400 + max(i0, 0)] : _I[j * 400 + min(i1, 398) + 1]]))
    q = np.concatenate(out) if out else np.zeros(0, _P.dtype)
    return q[(q['x'] > x0) & (q['x'] < x1) & (q['z'] > z0) & (q['z'] < z1)]


@nb.njit(cache=True)
def maxrect(V, minw, mind):
    """Heaviest rectangle in a grid of weights."""
    n, m = V.shape
    b = (-1e9, 0, 0, 0, 0)
    for i0 in range(n):
        col = np.zeros(m)
        for i1 in range(i0, n):
            for j in range(m):
                col[j] += V[i1, j]
            if i1 - i0 + 1 < minw:
                continue
            # Best run at least mind long.
            lo = 0.0
            loj = 0
            acc = np.zeros(m + 1)
            for j in range(m):
                acc[j + 1] = acc[j] + col[j]
            for j in range(mind, m + 1):
                if acc[j - mind] < lo or j == mind:
                    lo = acc[j - mind]
                    loj = j - mind
                s = acc[j] - lo
                if s > b[0]:
                    b = (s, i0, i1 + 1, loj, j)
    return b


def snap(R, tol=0.8):
    """Pull edges that nearly line up onto one line, longest wing first."""
    R = [list(r) for r in R]
    for a in (0, 1):
        E = sorted(((r[a], -(r[2] - r[0]) * (r[3] - r[1]), i, a) for i, r in enumerate(R)), key=lambda t: t[1]) + sorted(
            ((r[a + 2], -(r[2] - r[0]) * (r[3] - r[1]), i, a + 2) for i, r in enumerate(R)), key=lambda t: t[1]
        )
        E.sort(key=lambda t: t[1])
        keep = []
        for v, _, i, s in E:
            k = next((u for u in keep if abs(u - v) < tol), None)
            if k is None:
                keep.append(v)
            else:
                R[i][s] = k
    return [r for r in R if r[2] - r[0] >= 1.9 and r[3] - r[1] >= 1.9]


def prep(p, others, mode='home'):
    poly = Polygon(np.array(p).reshape(-1, 2)).buffer(0)
    if poly.is_empty:
        return None
    if poly.geom_type != 'Polygon':
        poly = max(poly.geoms, key=lambda g: g.area)
    x0, z0, x1, z1 = poly.bounds
    q = pts(x0 - 5, z0 - 5, x1 + 5, z1 + 5)
    if len(q) < 60:
        return None
    G = q['y'][q['c'] == 2]
    if len(G) < 8:
        return None
    gx, gz = q['x'][q['c'] == 2], q['z'][q['c'] == 2]
    near = contains_xy(poly.buffer(4), gx, gz) & ~contains_xy(poly.buffer(-0.8), gx, gz)
    N = G[near] if near.sum() > 8 else G
    glo, ghi = np.percentile(N, [8, 92])
    ref = float(glo + (ghi - glo) * 0.66)
    s = q[(q['c'] != 2) & (q['last'] == 1)]
    # Height over the bare ground nearest by, so sheds and patios on a slope are not lost.
    T = cKDTree(np.c_[gx, gz])
    d, i = T.query(np.c_[s['x'], s['z']], k=min(6, len(G)))
    h = s['y'] - np.median(G[i], axis=1)
    s = s[(h > 2) & (h < 24)]
    if len(s) < 30:
        return dict(poly=poly, glo=float(glo), ghi=float(ghi), ref=ref, roof=None)
    A = np.c_[s['x'], s['z'], s['y']].astype(float)
    A0 = A.mean(0)
    A -= A0
    d, i = cKDTree(A[:, :2]).query(A[:, :2], k=min(9, len(A)))
    Q = A[i]
    Q = Q - Q.mean(1, keepdims=True)
    cov = np.einsum('nki,nkj->nij', Q, Q) / Q.shape[1]
    w, v = np.linalg.eigh(cov)
    flat = (np.sqrt(np.maximum(w[:, 0], 0)) < 0.075) & (np.abs(v[:, 2, 0]) > 0.62) & (d[:, -1] < 2.2)
    return dict(poly=poly, glo=float(glo), ghi=float(ghi), ref=ref, roof=(A + A0), flat=flat, g=np.c_[gx, gz])


def shift(D, others):
    """How far the traced outline sits from the roof the scanner saw."""
    R = D['roof'][D['flat']]
    P = D['poly']
    best_ = (-1e9, 0, 0)
    if len(R) < 40:
        return 0, 0
    inn, ring = P, P.buffer(1.6, join_style='mitre')
    for dx in np.arange(-3.5, 3.6, 0.5):
        for dz in np.arange(-3.5, 3.6, 0.5):
            a = contains_xy(inn, R[:, 0] - dx, R[:, 1] - dz).sum()
            b = contains_xy(ring, R[:, 0] - dx, R[:, 1] - dz).sum()
            g = contains_xy(inn, D['g'][:, 0] - dx, D['g'][:, 1] - dz).sum()
            s = a - 0.9 * (b - a) - 0.5 * g - len(R) * 0.012 * math.hypot(dx, dz)
            if s > best_[0]:
                best_ = (s, dx, dz)
    return best_[1], best_[2]


def plan(D, poly, ang, others, maxn):
    """Rectangles covering the roof the scanner saw, along the grain of the building."""
    c = poly.centroid
    ca, sa = math.cos(-ang), math.sin(-ang)

    def loc(x, z):
        x, z = x - c.x, z - c.y
        return x * ca - z * sa, x * sa + z * ca

    L = Polygon(np.c_[loc(*np.array(poly.exterior.coords).T)])
    x0, z0, x1, z1 = L.buffer(2).bounds
    n, m = int((x1 - x0) / C) + 1, int((z1 - z0) / C) + 1
    if n > 420 or m > 420:
        return None
    gx, gz = np.meshgrid(x0 + (np.arange(n) + 0.5) * C, z0 + (np.arange(m) + 0.5) * C, indexing='ij')
    ins = contains_xy(L, gx, gz)
    near = contains_xy(L.buffer(1.6, join_style='mitre'), gx, gz)

    def grid(x, z):
        i = ((x - x0) / C).astype(int)
        j = ((z - z0) / C).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < n) & (j < m)
        H = np.zeros((n, m))
        np.add.at(H, (i[ok], j[ok]), 1)
        return H

    R = D['roof']
    rf = grid(*loc(R[D['flat'], 0], R[D['flat'], 1]))
    rn = grid(*loc(R[~D['flat'], 0], R[~D['flat'], 1]))
    gr = grid(*loc(D['g'][:, 0], D['g'][:, 1]))
    V = np.where(ins, 0.35, -1.0)
    V += np.where(rf > 0, np.where(ins, 0.75, 1.5), 0)
    V -= np.where((gr > 0) & (rf == 0), np.where(ins, 1.3, 0.5), 0)
    V += np.where((rn > 0) & (rf == 0) & ins, 0.2, 0)
    V[~near] = -3
    for o in others:
        O = Polygon(np.c_[loc(*np.array(o.exterior.coords).T)])
        V[contains_xy(O.buffer(0.3), gx, gz) & ~ins] = -3
    out = []
    U = V.copy()
    first = None
    while len(out) < maxn:
        s, i0, i1, j0, j1 = maxrect(U, 5, 5)
        if first is None:
            first = s
            if s < 20:
                return None
        elif s < max(9, first * 0.035):
            break
        out.append((x0 + i0 * C, z0 + j0 * C, x0 + i1 * C, z0 + j1 * C))
        # Ground a wing has covered is free to cross again, at a small price, so wings overlap instead of leaving slots.
        b = U[i0:i1, j0:j1]
        U[i0:i1, j0:j1] = np.where(b > 0, -0.06, b * 0.5)
    out = snap(out)
    (V > 0).sum()
    return c.x, c.y, [((a + b) / 2, (p + q) / 2, b - a, q - p) for a, p, b, q in out]


def tidy(X, Z, Y, W, lo):
    """Builders use one pitch and one eave line where they can. So does this, where the scan does not object."""
    L = loss(X, Z, Y, W, CAP)[0]
    a = W[:, 2] * W[:, 3]
    o = np.argsort(-a)
    for j in o[1:]:
        for i in o:
            if i == j:
                break
            tries = []
            if W[j, 4] and W[i, 4]:
                tries += [(W[i, 5], W[i, 6]), (W[i, 5], W[j, 6])]
            tries.append((W[j, 5], W[i, 6]))
            done = False
            for p, e in tries:
                if abs(e - W[j, 6]) > 0.45 or abs(p - W[j, 5]) > 0.13:
                    continue
                V = W.copy()
                V[j, 5:] = p, e
                l = loss(X, Z, Y, V, CAP)[0]
                if l < L + 0.008:
                    W, L, done = V, l, True
                    break
            if done:
                break
    return W


def fit_one(a):
    k, p, others, maxn = a
    D = prep(p, others)
    if D is None:
        return dict(k=k, none=1)
    base = dict(k=k, glo=D['glo'], ghi=D['ghi'], ref=D['ref'])
    if D['roof'] is None:
        return {**base, 'none': 1}
    dx, dz = shift(D, others)
    poly = translate(D['poly'], dx, dz)
    ang = grain(np.array(poly.exterior.coords))
    if poly.area < 14:
        return {**base, 'none': 1}
    r = plan(D, poly, ang, others, maxn)
    if r is None or not r[2]:
        return {**base, 'none': 1}
    cx, cz, R = r
    ca, sa = math.cos(-ang), math.sin(-ang)
    A = D['roof']
    x, z = A[:, 0] - cx, A[:, 1] - cz
    X, Z, Y = x * ca - z * sa, x * sa + z * ca, A[:, 2]
    ok = np.zeros(len(X), bool)
    for a_ in R:
        ok |= (abs(X - a_[0]) < a_[2] / 2) & (abs(Z - a_[1]) < a_[3] / 2)
    fl = D['flat'][ok]
    X, Z, Y = X[ok], Z[ok], Y[ok]
    # Leaves are kept only where there is little else to go on.
    if fl.mean() > 0.5:
        X, Z, Y = X[fl], Z[fl], Y[fl]
    base.update(cx=cx, cz=cz, ang=ang, dx=dx, dz=dz, n=len(X), fl=float(fl.mean()), area=poly.area)
    if len(X) < 30:
        return {**base, 'none': 1}
    if len(X) > 900:
        s = np.random.default_rng(1).choice(len(X), 900, replace=False)
        X, Z, Y = X[s], Z[s], Y[s]
    X, Z, Y = (np.ascontiguousarray(v, dtype=float) for v in (X, Z, Y))
    lo, hi = D['glo'] + 2.0, min(D['ref'] + 20, np.percentile(Y, 99) + 0.5)
    hi = max(hi, lo + 1)
    W = solve(R, X, Z, Y, lo, hi)
    L, okk = loss(X, Z, Y, W, CAP)
    for t in range(3):
        if L < 0.075 or len(W) >= maxn + 3:
            break
        cand = None
        for j in np.argsort(-W[:, 2] * W[:, 3])[:3]:
            cx_, cz_, w, d = W[j, :4]
            for ax, s in ((0, w), (1, d)):
                if s < 6:
                    continue
                for f in np.arange(2.5, s - 2.4, 1.0):
                    if ax == 0:
                        a1, b1 = (cx_ - w / 2 + f / 2, cz_, f, d), (cx_ - w / 2 + f + (s - f) / 2, cz_, s - f, d)
                    else:
                        a1, b1 = (cx_, cz_ - d / 2 + f / 2, w, f), (cx_, cz_ - d / 2 + f + (s - f) / 2, w, s - f)
                    V = np.vstack([np.delete(W, j, 0), [[*a1, 0, 0, -1e9], [*b1, 0, 0, -1e9]]])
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
        if cand is None or cand[0] > L - 0.02:
            break
        V = solve([tuple(v[:4]) for v in cand[1]], X, Z, Y, lo, hi)
        L2, ok2 = loss(X, Z, Y, V, CAP)
        if L2 > L - 0.015:
            break
        W, L, okk = V, L2, ok2
    # Drop a wing the others already explain.
    j = len(W) - 1
    while j > 0 and len(W) > 1:
        V = np.delete(W, j, 0)
        O = env(X, Z, V, -1)
        inn = (abs(X - W[j, 0]) < W[j, 2] / 2) & (abs(Z - W[j, 1]) < W[j, 3] / 2)
        if inn.sum() and (O[inn] > -1e8).mean() > 0.97 and loss(X, Z, Y, V, CAP)[0] < L + 0.006:
            W = V
        j -= 1
    W = tidy(X, Z, Y, W, lo)
    L, okk = loss(X, Z, Y, W, CAP)
    return {**base, 'W': [[round(float(v), 2) for v in w[:5]] + [round(float(w[5]), 4), round(float(w[6] - D['ref']), 2)] for w in W], 'loss': float(L), 'ok': float(okk)}


def run(ch):
    out = []
    for a in ch:
        try:
            out.append(fit_one(a))
        except Exception as e:
            out.append(dict(k=a[0], none=1, err=repr(e)))
    return out


if __name__ == '__main__':
    B = json.load(open(WORK / 'bld.json'))
    S = [(i, b) for i, b in enumerate(B) if b['src'] == 'ov']
    G = []
    for i, b in S:
        g = Polygon(np.array(b['p']).reshape(-1, 2)).buffer(0)
        G.append(max(g.geoms, key=lambda a: a.area) if g.geom_type == 'MultiPolygon' else g)
    T = STRtree(G)
    jobs = []
    pick = [int(a) for a in sys.argv[2:]]
    for n, (i, b) in enumerate(S):
        if pick and i not in pick:
            continue
        if G[n].is_empty or G[n].area < 14:
            continue
        jobs.append((i, b['p'], [G[m] for m in T.query(G[n].buffer(6)) if m != n and G[m].geom_type == 'Polygon' and not G[m].is_empty], 5))
    lim = int(sys.argv[1])
    if lim and not pick:
        jobs = jobs[:: max(1, len(jobs) // lim)]
    t = time.time()
    fit_one(jobs[0])
    ch = [jobs[i::64] for i in range(64)]
    with ProcessPoolExecutor(4) as p:
        out = [r for c in p.map(run, ch) for r in c]
    json.dump(out, open(WORK / ('fit2.json' if not lim and not pick else 'fit2s.json'), 'w'))
    g = [r for r in out if 'W' in r]
    l = np.array([r['loss'] for r in g])
    ok = np.array([r['ok'] for r in g])
    print(
        len(jobs),
        len(g),
        round(time.time() - t, 1),
        'loss',
        np.percentile(l, [10, 25, 50, 75, 90]).round(3),
        'ok',
        np.percentile(ok, [10, 25, 50, 75, 90]).round(2),
        'shift',
        np.median([r['dx'] for r in g]),
        np.median([r['dz'] for r in g]),
        [r['err'] for r in out if 'err' in r][:3],
    )
