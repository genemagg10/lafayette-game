"""
Writes public/data/shops.json from the downtown fits. The row format is in src/game/shops.ts.
"""

import json
import math

import numpy as np

from where import DATA, WORK, ground

# Read off the scan by hand where one roof per band was too coarse: x0, z0, x1, z1, eave, slopes, pitch.
BY_HAND = {
    7841: [
        [-38.5, 15, -26.2, 20.6, 1.75, 1, 0.35],
        [-26.2, 14, -14.2, 26, 6.75, 15, 0.26],
        [-14.2, 16.5, 17, 25, 1.5, 1, 0.383],
        [17, 16.2, 35, 25.9, 2.25, 1, 0.39],
        [34.2, 16, 42.6, 24.8, 6.1, 15, 0.25],
    ]
}
B = json.load(open(WORK / 'bld.json'))
F = json.load(open(WORK / 'fitdt2.json'))
out = []
for f in sorted(F, key=lambda f: f['k']):
    if 'W' not in f:
        print('none', f['k'])
        continue
    c = B[f['k']]['c']
    W = []
    ca, sa = math.cos(f['ang']), math.sin(f['ang'])

    def low(x, z, ww, d, m):
        P = []
        for bit, (a, b) in {1: ((-1, 1), (1, 1)), 2: ((1, -1), (1, 1)), 4: ((-1, -1), (1, -1)), 8: ((-1, -1), (-1, 1))}.items():
            if m & bit:
                P += [(x + ww / 2 * (a[0] + (b[0] - a[0]) * t), z + d / 2 * (a[1] + (b[1] - a[1]) * t)) for t in (0.1, 0.5, 0.9)]
        u, v = map(np.array, zip(*P))
        return float(np.median(ground(f['cx'] + u * ca - v * sa, f['cz'] + u * sa + v * ca))) - f['ref']

    for w, rgb in zip(f['W'], f['cols']):
        x, z, ww, d, m, p, e = w
        # A flat roof falls a little to its drains. Pale and nearly level, it is one of those and not a gable.
        if m in (5, 10) and p < 0.15 and rgb and min(rgb) > 150 and max(rgb) - min(rgb) < 30:
            e, m, p = e + p * (ww if m == 10 else d) / 4, 0, 0
        if m:
            run = min((ww / 2 if (m & 10) == 10 else ww) if m & 10 else 1e9, (d / 2 if (m & 5) == 5 else d) if m & 5 else 1e9)
            top = e + p * run
            g = low(x, z, ww, d, m)
            if top - g < 2.6:
                continue
            if e < g + 2.65:
                e2 = max(e, min(g + 2.65, top - 0.12 * run))
                p = (top - e2) / run
                e = e2
            if e < g + 2.2:
                continue
        elif e < 2.3:
            continue
        W.append([round(x - ww / 2, 1), round(z - d / 2, 1), round(x + ww / 2, 1), round(z + d / 2, 1), round(e, 2), m, round(p, 2) if m else 0, (rgb[0] << 16 | rgb[1] << 8 | rgb[2]) if rgb else 0])
    if f['k'] in BY_HAND:
        mine = BY_HAND[f['k']]
        tint = next(w[7] for w in W if w[5])
        W = [w for w in W if not w[5]] + [m + [tint] for m in mine]
    if not W:
        print('empty', f['k'])
        continue
    W.sort(key=lambda w: -(w[2] - w[0]) * (w[3] - w[1]))
    para = f['para']
    para = 0.6 if para is None else min(1.3, max(0.35, para + 0.15))
    out.append(
        dict(
            at=[round(v, 1) for v in c],
            x=round(f['cx'], 1),
            z=round(f['cz'], 1),
            y=round(f['ref'], 2),
            yaw=round(-f['ang'], 4),
            rim=round(para, 2),
            wings=W,
            plant=[[u[0], u[1], u[2], u[3], max(0.6, min(2.6, u[4])), u[5]] for u in f['units'] if u[5] > 2.5],
        )
    )
json.dump(out, open(DATA / 'shops.json', 'w'), separators=(',', ':'))
s = open(DATA / 'shops.json').read().replace('},{"at"', '},\n{"at"')
open(DATA / 'shops.json', 'w').write(s + '\n')
print(len(out), sum(len(o['wings']) for o in out), len(s) // 1024, 'KB')
