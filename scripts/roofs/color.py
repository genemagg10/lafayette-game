"""
Adds the colour of each roof in fit2.json, from the brighter half of its pixels in two aerial
surveys, so that shade and trees do not count.

  python3 color.py $ROOFS/fit2.json
"""

import json
import math
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image

import houses
from where import WORK

I = [np.array(Image.open(WORK / f'ortho_{y}.png')) for y in (2018, 2021)]


def one(f):
    if 'W' not in f:
        return None
    W = np.array(f['W'], float)
    ca, sa = math.cos(f['ang']), math.sin(f['ang'])
    X = []
    Z = []
    for w in W:
        if min(w[2], w[3]) < 4:
            continue
        gx, gz = np.meshgrid(np.arange(-w[2] / 2 + 1.5, w[2] / 2 - 1.4, 0.75), np.arange(-w[3] / 2 + 1.5, w[3] / 2 - 1.4, 0.75))
        X.append(gx.ravel() + w[0])
        Z.append(gz.ravel() + w[1])
    if not X:
        w = W[0]
        X = [np.array([w[0]])]
        Z = [np.array([w[1]])]
    X, Z = np.concatenate(X), np.concatenate(Z)
    x, z = f['cx'] + X * ca - Z * sa, f['cz'] + X * sa + Z * ca
    out = []
    n = 0
    for im in I:
        i = np.clip((x - houses.OX).astype(int), 0, im.shape[1] - 1)
        j = np.clip((z - houses.OZ).astype(int), 0, im.shape[0] - 1)
        c = im[j, i].astype(float)
        L = c.mean(1)
        green = (c[:, 1] > c[:, 0] * 1.02) & (c[:, 1] > c[:, 2] * 1.06)
        ok = (L > 70) & ~green
        if ok.sum() < max(3, len(L) * 0.12):
            continue
        c = c[ok]
        L = L[ok]
        hi = L >= np.percentile(L, 45)
        out.append(np.median(c[hi], 0))
        n += ok.sum()
    if not out:
        return None
    return np.mean(out, 0).round().astype(int).tolist()


if __name__ == '__main__':
    F = json.load(open(sys.argv[1]))
    with ProcessPoolExecutor(4) as p:
        R = list(p.map(one, F, chunksize=100))
    for f, r in zip(F, R):
        f['rgb'] = r
    json.dump(F, open(sys.argv[1], 'w'))
    A = np.array([r for r in R if r])
    print(len(A), 'none', sum(r is None for r in R), np.percentile(A, [5, 25, 50, 75, 95], axis=0))
    import colorsys

    h = np.array([colorsys.rgb_to_hsv(*(a / 255)) for a in A])
    warm = (h[:, 1] > 0.22) & ((h[:, 0] < 0.09) | (h[:, 0] > 0.95))
    print('tile-like', warm.sum(), 'white', (A.min(1) > 195).sum())
    k = np.random.default_rng(2).permutation(len(A))[:600]
    o = np.sort(k)
    im = A[k][np.argsort(A[k].sum(1))].reshape(20, 30, 3).astype(np.uint8)
    Image.fromarray(im).resize((900, 600), 0).save(WORK / 'pal.png')
