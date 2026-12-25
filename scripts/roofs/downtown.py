"""
Fits every downtown building, which take more care: tiled skirts round sunken flat roofs,
parapets, and the machines on top. Writes fitdt2.json.
"""

import json
import math
import time

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

from houses import OX, OZ, Polygon, ProcessPoolExecutor, env, grain, loss, plan, prep, shift, solve, tidy, translate
from roof import PEN, PITCH, best, shape
from where import WORK

CAPD = 0.6
DEBUG = False
MASKS = (15, 7, 11, 13, 14, 5, 10, 1, 2, 4, 8, 3, 6, 9, 12)


def score(X, Z, Y, W):
    return loss(X, Z, Y, W, CAPD)[0] + 0.0035 * len(W)


def dist(m, X, Z, w):
    h = np.full(len(X), 1e9)
    cx, cz, ww, d = w[:4]
    if m & 1:
        h = np.minimum(h, cz + d / 2 - Z)
    if m & 2:
        h = np.minimum(h, cx + ww / 2 - X)
    if m & 4:
        h = np.minimum(h, Z - (cz - d / 2))
    if m & 8:
        h = np.minimum(h, X - (cx - ww / 2))
    return h


def bands(w, m, b, p, e, hw):
    cx, cz, ww, d = w[:4]
    x0, x1, z0, z1 = cx - ww / 2, cx + ww / 2, cz - d / 2, cz + d / 2
    a0, a1, c0, c1 = x0 + (b if m & 8 else 0), x1 - (b if m & 2 else 0), z0 + (b if m & 4 else 0), z1 - (b if m & 1 else 0)
    out = [[(a0 + a1) / 2, (c0 + c1) / 2, a1 - a0, c1 - c0, 0, 0, hw]]

    def add(a0, c0, a1, c1, mk):
        out.append([(a0 + a1) / 2, (c0 + c1) / 2, a1 - a0, c1 - c0, mk, p, e])

    if m & 1:
        add(x0, z1 - b, x1, z1, 1 | (m & 2) | (m & 8))
    if m & 4:
        add(x0, z0, x1, z0 + b, 4 | (m & 2) | (m & 8))
    if m & 2:
        add(x1 - b, z0, x1, z1, 2 | (m & 1) | (m & 4))
    if m & 8:
        add(x0, z0, x0 + b, z1, 8 | (m & 1) | (m & 4))
    return out


def tryband(X, Z, Y, W, j, cur):
    w = W[j]
    if min(w[2], w[3]) < 7:
        return None
    rest = np.delete(W, j, 0)
    inn = (abs(X - w[0]) <= w[2] / 2) & (abs(Z - w[1]) <= w[3] / 2)
    if inn.sum() < 25:
        return None
    x, z, y = X[inn], Z[inn], Y[inn]
    bst = None
    for m in MASKS:
        D = dist(m, x, z, w)
        for b in (1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.5):
            if ((m & 5) == 5) + ((m & 10) == 10) and b * 2 > min(w[3] if (m & 5) == 5 else 99, w[2] if (m & 10) == 10 else 99) - 2.5:
                continue
            s = D < b
            if s.sum() < 8 or (~s).sum() < 8:
                continue
            hw = np.median(y[~s])
            for p in (0.17, 0.25, 0.33, 0.42, 0.5, 0.67, 0.83, 1.0):
                e = np.median(y[s] - p * D[s])
                r = np.minimum(np.where(s, np.abs(y - e - p * D), np.abs(y - hw)), CAPD).mean()
                if bst is None or r < bst[0]:
                    bst = (r, m, b, p, e, hw)
    if bst is None:
        return None
    now = np.minimum(np.abs(y - env(x, z, W, -1)), CAPD).mean()
    if DEBUG:
        print('band', j, bst, now)
    if bst[0] > now - 0.01:
        return None
    V = np.vstack([rest, bands(w, *bst[1:])])
    return score(X, Z, Y, V), V


def trysplit(X, Z, Y, W, j, lo, hi):
    cx, cz, w, d = W[j, :4]
    cand = None
    for ax, s in ((0, w), (1, d)):
        if s < 5.5:
            continue
        for f in np.arange(2.0, s - 1.9, max(1.0, s / 26)):
            if ax == 0:
                a1, b1 = (cx - w / 2 + f / 2, cz, f, d), (cx - w / 2 + f + (s - f) / 2, cz, s - f, d)
            else:
                a1, b1 = (cx, cz - d / 2 + f / 2, w, f), (cx, cz - d / 2 + f + (s - f) / 2, w, s - f)
            V = np.vstack([np.delete(W, j, 0), [[*a1, 0, 0, -1e9], [*b1, 0, 0, -1e9]]])
            for i in (len(V) - 2, len(V) - 1):
                O = env(X, Z, V, i)
                l, m, p_, e = best(X, Z, Y, O, *V[i, :4], PITCH[[1, 4, 6, 9, 12]], PEN, lo, hi, CAPD, 0.0)
                if l < 1e8:
                    V[i, 4:] = m, p_, e
            if (V[:, 6] < -1e8).any():
                continue
            l = score(X, Z, Y, V)
            if cand is None or l < cand[0]:
                cand = (l, V)
    return cand


def level(W):
    fl = [j for j in range(len(W)) if not int(W[j, 4])]
    g = {j: j for j in fl}

    def f(j):
        while g[j] != j:
            j = g[j]
        return j

    for a in fl:
        for b in fl:
            if a < b and abs(W[a, 6] - W[b, 6]) < 0.45 and abs(W[a, 0] - W[b, 0]) < (W[a, 2] + W[b, 2]) / 2 + 0.4 and abs(W[a, 1] - W[b, 1]) < (W[a, 3] + W[b, 3]) / 2 + 0.4:
                g[f(a)] = f(b)
    for r in {f(j) for j in fl}:
        m = [j for j in fl if f(j) == r]
        h = np.average(W[m, 6], weights=W[m, 2] * W[m, 3])
        for j in m:
            if abs(W[j, 6] - h) < 0.6:
                W[j, 6] = h
    return W


I = None


def dt_one(a):
    global I
    k, p, others = a
    D = prep(p, others)
    if D is None or D['roof'] is None:
        return dict(k=k, none=1)
    dx, dz = shift(D, others)
    poly = translate(D['poly'], dx, dz)
    ang = grain(np.array(poly.exterior.coords))
    base = dict(k=k, glo=D['glo'], ghi=D['ghi'], ref=D['ref'], dx=dx, dz=dz, ang=ang, area=poly.area)
    r = plan(D, poly, ang, others, 8)
    if r is None or not r[2]:
        return {**base, 'none': 1}
    cx, cz, R = r
    ca, sa = math.cos(-ang), math.sin(-ang)
    A = D['roof']
    x, z = A[:, 0] - cx, A[:, 1] - cz
    X0, Z0, Y0 = x * ca - z * sa, x * sa + z * ca, A[:, 2]
    ok = np.zeros(len(X0), bool)
    for q in R:
        ok |= (abs(X0 - q[0]) < q[2] / 2) & (abs(Z0 - q[1]) < q[3] / 2)
    X0, Z0, Y0, fl = X0[ok], Z0[ok], Y0[ok], D['flat'][ok]
    X, Z, Y = (X0[fl], Z0[fl], Y0[fl]) if fl.mean() > 0.4 else (X0, Z0, Y0)
    n = min(2200, max(700, int(poly.area * 1.6)))
    if len(X) > n:
        s = np.random.default_rng(1).choice(len(X), n, replace=False)
        X, Z, Y = X[s], Z[s], Y[s]
    X, Z, Y = (np.ascontiguousarray(v, dtype=float) for v in (X, Z, Y))
    lo, hi = D['glo'] + 1.9, max(D['glo'] + 3, min(D['ref'] + 22, np.percentile(Y, 99.5) + 0.5))
    W = solve(R, X, Z, Y, lo, hi, 2)
    S = score(X, Z, Y, W)
    t0 = time.time()
    cap = min(30, 8 + int(poly.area / 90))
    while len(W) < cap and time.time() - t0 < 14:
        E = env(X, Z, W, -1)
        res = np.minimum(np.abs(Y - E), CAPD)
        own = []
        for j in range(len(W)):
            inn = (abs(X - W[j, 0]) <= W[j, 2] / 2) & (abs(Z - W[j, 1]) <= W[j, 3] / 2)
            own.append(res[inn].sum())
        cand = None
        for j in np.argsort(own)[::-1][:4]:
            for c in (tryband(X, Z, Y, W, j, S), trysplit(X, Z, Y, W, j, lo, hi)):
                if c and (cand is None or c[0] < cand[0]):
                    cand = c
        if cand is None or cand[0] > S - 0.0035:
            break
        S, W = cand
    j = len(W) - 1
    while j >= 0 and len(W) > 1:
        V = np.delete(W, j, 0)
        O = env(X, Z, V, -1)
        inn = (abs(X - W[j, 0]) < W[j, 2] / 2) & (abs(Z - W[j, 1]) < W[j, 3] / 2)
        if inn.sum() == 0 or ((O[inn] > -1e8).mean() > 0.97 and score(X, Z, Y, V) < S + 0.001):
            W = V
            S = score(X, Z, Y, W)
        j -= 1
    W = tidy(X, Z, Y, W, lo)
    W = level(W)
    L, okk = loss(X, Z, Y, W, CAPD)
    # Machinery standing on flat roofs, and the parapet round them.
    units = []
    para = []
    E0 = env(X0, Z0, W, -1)
    up = Y0 - E0
    for w in W:
        if w[4] or w[2] * w[3] < 40:
            continue
        inn = (abs(X0 - w[0]) < w[2] / 2 - 0.9) & (abs(Z0 - w[1]) < w[3] / 2 - 0.9) & (abs(E0 - w[6]) < 0.05)
        edge = (abs(X0 - w[0]) < w[2] / 2 + 0.2) & (abs(Z0 - w[1]) < w[3] / 2 + 0.2) & ~((abs(X0 - w[0]) < w[2] / 2 - 0.7) & (abs(Z0 - w[1]) < w[3] / 2 - 0.7)) & (abs(E0 - w[6]) < 0.05)
        if edge.sum() > 12:
            e_ = up[edge]
            e_ = e_[(e_ > -0.1) & (e_ < 1.8)]
            if len(e_) > 8:
                para.append((float(np.percentile(e_, 80)), len(e_)))
        g = inn & (up > 0.45) & (up < 3.2)
        if g.sum() < 4:
            continue
        i = ((X0[g] - w[0] + w[2] / 2) / 0.5).astype(int)
        jj = ((Z0[g] - w[1] + w[3] / 2) / 0.5).astype(int)
        H = np.zeros((int(w[2] / 0.5) + 2, int(w[3] / 0.5) + 2))
        np.maximum.at(H, (i, jj), up[g])
        C_ = np.zeros_like(H)
        np.add.at(C_, (i, jj), 1)
        lab, nl = ndi.label(ndi.binary_closing(np.pad(H > 0, 2), iterations=1)[2:-2, 2:-2] | (H > 0), np.ones((3, 3)))
        for q in range(1, nl + 1):
            u, v = np.where(lab == q)
            m = C_[lab == q].sum()
            a_, b_ = (u.max() - u.min() + 1) * 0.5, (v.max() - v.min() + 1) * 0.5
            if m < 5 or not (0.9 <= a_ <= 7 and 0.9 <= b_ <= 7):
                continue
            units.append(
                (
                    m,
                    [
                        round(float(w[0] - w[2] / 2 + (u.min() + u.max() + 1) * 0.25), 1),
                        round(float(w[1] - w[3] / 2 + (v.min() + v.max() + 1) * 0.25), 1),
                        a_,
                        b_,
                        round(float(np.median(H[(lab == q) & (H > 0)])), 1),
                        round(float(w[6] - D['ref']), 2),
                    ],
                )
            )
    units = [u for _, u in sorted(units, key=lambda t: -t[0])[:14]]
    # Colour of each piece from the two aerial surveys, brightest half, so shade does not count.
    if I is None:
        I = [np.array(Image.open(WORK / f'ortho_{y}.png')) for y in (2018, 2021)]
    cols = []
    for j, w in enumerate(W):
        ix, iz = max(0, min(1.0, (w[2] - 1) / 2)), max(0, min(1.0, (w[3] - 1) / 2))
        gx, gz = (v.ravel() for v in np.meshgrid(np.arange(-w[2] / 2 + ix, w[2] / 2 - ix + 0.01, 0.6) + w[0], np.arange(-w[3] / 2 + iz, w[3] / 2 - iz + 0.01, 0.6) + w[1]))
        gx, gz = gx.astype(float), gz.astype(float)
        mine = env(gx, gz, W, j) <= w[6] + np.array([shape(int(w[4]), w[5], a_, b_, *w[:4]) for a_, b_ in zip(gx, gz)])
        gx, gz = gx[mine], gz[mine]
        c = []
        if len(gx) > 3:
            wx, wz = cx + gx * math.cos(ang) - gz * math.sin(ang), cz + gx * math.sin(ang) + gz * math.cos(ang)
            for im in I:
                q = im[np.clip((wz - OZ).astype(int), 0, im.shape[0] - 1), np.clip((wx - OX).astype(int), 0, im.shape[1] - 1)].astype(float)
                Lm = q.mean(1)
                gr = (q[:, 1] > q[:, 0] * 1.02) & (q[:, 1] > q[:, 2] * 1.06)
                s = (Lm > 60) & ~gr
                if s.sum() > 2:
                    q = q[s]
                    c.append(np.median(q[q.mean(1) >= np.percentile(q.mean(1), 45)], 0))
        cols.append(np.mean(c, 0).round().astype(int).tolist() if c else None)
    pa = float(np.average([a_ for a_, _ in para], weights=[b_ for _, b_ in para])) if para else None
    return {
        **base,
        'cx': cx,
        'cz': cz,
        'W': [[round(float(v), 2) for v in w[:4]] + [int(w[4]), round(float(w[5]), 3), round(float(w[6] - D['ref']), 2)] for w in W],
        'loss': float(L),
        'ok': float(okk),
        'units': units,
        'para': pa,
        'cols': cols,
    }


def go(a):
    try:
        return dt_one(a)
    except Exception:
        import traceback

        return dict(k=a[0], none=1, err=traceback.format_exc()[-300:])


if __name__ == '__main__':
    B = json.load(open(WORK / 'bld.json'))
    ks = [k for k, b in enumerate(B) if b['src'] == 'tile' and 20 < b['c'][0] < 1040 and -720 < b['c'][1] < -220]
    P = {k: Polygon(np.array(B[k]['p']).reshape(-1, 2)).buffer(0) for k in ks}
    jobs = sorted(((k, B[k]['p'], [P[j] for j in ks if j != k and P[j].distance(P[k]) < 6]) for k in ks), key=lambda j: -P[j[0]].area)
    with ProcessPoolExecutor(4) as ex:
        out = list(ex.map(go, jobs))
    json.dump(out, open(WORK / 'fitdt2.json', 'w'))
    ok = [r for r in out if 'W' in r]
    print(
        len(out),
        len(ok),
        np.percentile([r['loss'] for r in ok], [10, 50, 90]).round(3),
        np.percentile([r['ok'] for r in ok], [10, 50, 90]).round(2),
        'wings',
        np.percentile([len(r['W']) for r in ok], [10, 50, 90]),
        'units',
        sum(len(r['units']) for r in ok),
        'para',
        np.percentile([r['para'] for r in ok if r['para'] is not None], [10, 50, 90]).round(2),
    )
    print([(r['k'], r.get('err')) for r in out if 'W' not in r])
