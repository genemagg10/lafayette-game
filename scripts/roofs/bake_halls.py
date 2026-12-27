"""
Writes public/data/halls.json: every building outside downtown that is not a house, and the ones downtown
that no map shows. halls.txt says which they are and what they look like; the shapes come from the fits in
fit2.json and unseen.json. The row format is in src/game/shops.ts, with the look and the names on the front added.
"""

import json
import math
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image

from where import DATA, WORK, ground, meta

# The hotel is a ring round two courts under a mansard, which one roof to a wing cannot say. Read off the scan
# by hand: x, z, yaw and wings of x0, z0, x1, z1, eave, slopes, pitch.
BY_HAND = {
    (2110.5, -891.3): (
        2110.0, -890.0, 0.08,
        [
            [-26.5, -38.5, -21.7, 41.5, 8.6, 13, 0.98],
            [20.4, -38.5, 25.2, 41.5, 8.6, 7, 0.98],
            [-26.5, -38.5, 25.2, -33.7, 8.6, 14, 0.98],
            [-26.5, 36.7, 25.2, 41.5, 8.6, 11, 0.98],
            [-21.7, -33.7, -8.6, 36.7, 9.9, 2, 0.24],
            [6.4, -33.7, 20.4, 36.7, 9.9, 8, 0.23],
            [-21.7, -33.7, 20.4, -25.2, 9.9, 1, 0.38],
            [-21.7, 21.6, 20.4, 36.7, 9.9, 4, 0.21],
            [-21.7, -10.4, 20.4, 9.0, 9.9, 5, 0.42],
        ],
    ),
    # Offices on Old Tunnel Road: a gable to the north and a flat roof to the south.
    (2728.9, -892.6): (2727.5, -893.0, 0, [[-4.6, -6.3, 6.1, 19.5, 3.6, 0, 0], [-5.4, -21, 4, -6.3, 2.5, 10, 0.33]]),
    # Town houses by the Lafayette Park Hotel, one gable all along with a dip after every few doors.
    (2076.0, -733.4): (
        2065.0, -736.0, -0.2705,
        [
            [-34, -7.3, -21.5, 6.6, 6.4, 5, 0.32],
            [-18.5, -7.3, -1.5, 6.6, 6.4, 5, 0.32],
            [1.5, -7.3, 21.5, 6.6, 6.4, 5, 0.32],
            [25, -7.3, 34, 6.6, 6.4, 5, 0.32],
            [-34, -5.8, 34, 5.2, 6.2, 5, 0.32],
        ],
    ),
}
LIST = Path(__file__).with_name('halls.txt')
# Roofs of the scan that no open map shows; see unseen.py.
UNMAPPED = Path(__file__).with_name('unseen.json')
OX, OZ = meta['terrain']['originX'], meta['terrain']['originZ']
# What went up after the scan of 2018 stands on bare ground in it.
UNSEEN = 3.2


def listed():
    """Coordinates, look and names of each line."""
    for line in LIST.read_text().splitlines():
        if not line or line[0] == '#':
            continue
        at, look, *names = (part.strip() for part in line.split('|'))
        yield [float(v) for v in at.split()], look, [n.strip() for n in names[0].split(';')] if names else []


def spots(w, inset=1.5, step=0.75):
    """A grid over one wing, kept off its edges."""
    x, z, ww, d = w[:4]
    a, b = max(0.1, ww / 2 - inset), max(0.1, d / 2 - inset)
    u, v = np.meshgrid(np.arange(-a, a + 0.01, step), np.arange(-b, b + 0.01, step))
    return u.ravel() + x, v.ravel() + z


@lru_cache(1)
def photos():
    return [np.array(Image.open(WORK / f'ortho_{y}.png')) for y in (2018, 2021)]


@lru_cache(1)
def above():
    """Highest thing over each square metre of ground, in metres."""
    return np.array(Image.open(WORK / 'above16.png')).astype(float) / 100


def world(f, u, v):
    c, s = math.cos(f['ang']), math.sin(f['ang'])
    return f['cx'] + u * c - v * s, f['cz'] + u * s + v * c


def pixels(im, x, z):
    return im[np.clip((z - OZ).astype(int), 0, im.shape[0] - 1), np.clip((x - OX).astype(int), 0, im.shape[1] - 1)]


def tint(f, w):
    found = []
    # What went up after the scan is only in the later photograph.
    for im in photos()[1 if 'since' in f else 0 :]:
        c = pixels(im, *world(f, *spots(w))).astype(float)
        green = (c[:, 1] > c[:, 0] * 1.02) & (c[:, 1] > c[:, 2] * 1.06)
        c = c[(c.mean(1) > 60) & ~green]
        if len(c) > 2:
            found.append(np.median(c[c.mean(1) >= np.percentile(c.mean(1), 45)], 0))
    return np.mean(found, 0).round().astype(int).tolist() if found else f.get('rgb')


def packed(rgb):
    return rgb[0] << 16 | rgb[1] << 8 | rgb[2]


def drawn(x1, z1, x2, z2, wide, tall=0, look=''):
    """A long building given by its middle line. Its roof is read off the heights along it."""
    long = math.hypot(x2 - x1, z2 - z1)
    f = {'cx': (x1 + x2) / 2, 'cz': (z1 + z2) / 2, 'ang': math.atan2(z2 - z1, x2 - x1)}
    u, v = spots([0, 0, long, wide], 1, 0.5)
    h = pixels(above(), *world(f, u, v))
    edge, mid = (float(np.median(h[s])) for s in (abs(v) > wide / 2 - 2.2, abs(v) < 1.2))
    pitch, eave = (mid - edge) / max(1, wide / 2 - 1.6), max(edge, 2.8)
    if mid < 2.2:
        pitch, eave = 0, UNSEEN
    if tall:
        pitch, eave = 0, tall
    if look == 'solar':
        eave, pitch = float(np.median(h[h > 2.5])) if (h > 2.5).any() else 4.2, 0
    gable = pitch > 0.07
    f['ref'] = float(np.median(ground(*world(f, u, v))))
    f['W'] = [[0, 0, long, wide, 5 if gable else 0, min(pitch, 0.4) if gable else 0, eave - (pitch * 1.6 if gable else 0)]]
    return f


def low(f, w):
    """The ground under the sides that slope."""
    x, z, ww, d, m = w[:5]
    rim = []
    for bit, a, b in ((1, (-1, 1), (1, 1)), (2, (1, -1), (1, 1)), (4, (-1, -1), (1, -1)), (8, (-1, -1), (-1, 1))):
        if int(m) & bit:
            rim += [(x + ww / 2 * (a[0] + (b[0] - a[0]) * t), z + d / 2 * (a[1] + (b[1] - a[1]) * t)) for t in (0.1, 0.5, 0.9)]
    u, v = map(np.array, zip(*rim))
    return float(np.median(ground(*world(f, u, v)))) - f['ref']


def raised(f, look=''):
    """The wings of a fit as the game wants them, each with its color. None that would be too low to stand in."""
    wings = []
    for w in f['W']:
        x, z, ww, d, m, p, e = w
        m = int(m)
        rgb = tint(f, w) or [150, 148, 142]
        # A flat roof falls a little to its drains. Pale and nearly level, it is one of those and not a gable.
        if m and p < 0.15 and min(rgb) > 150 and max(rgb) - min(rgb) < 30 and look != 'solar':
            run = (ww if (m & 10) != 10 else ww / 2) if m & 10 else (d if (m & 5) != 5 else d / 2)
            m, p, e = 0, 0, e + p * run / 2
        if look.startswith('cover'):
            m, p, e = 0, 0, max(e, 2.3)
        elif m:
            run = min((ww / 2 if (m & 10) == 10 else ww) if m & 10 else 1e9, (d / 2 if (m & 5) == 5 else d) if m & 5 else 1e9)
            top, g = e + p * run, low(f, w)
            if top - g < 2.6:
                continue
            if e < g + 2.65:
                lifted = max(e, min(g + 2.65, top - 0.12 * run))
                p, e = (top - lifted) / run, lifted
            if e < g + 2.2:
                continue
        elif e < 2.3:
            continue
        wings.append([round(x - ww / 2, 1), round(z - d / 2, 1), round(x + ww / 2, 1), round(z + d / 2, 1), round(e, 2), m, round(p, 2) if m else 0, packed(rgb)])
    return wings


def main():
    fits = [f for name in (WORK / 'fit2.json', UNMAPPED) for f in json.load(open(name)) if 'W' in f]
    middles = np.array([(f['cx'], f['cz']) for f in fits])
    out = []
    for at, look, names in listed():
        if look in ('gone', 'canopy'):
            continue
        if len(at) > 4:
            f = drawn(*at, look=look)
        else:
            away = np.hypot(*(middles - at).T)
            if away.min() > 0.3:
                raise SystemExit(f'No fit at {at}')
            f = fits[int(away.argmin())]
        mine = BY_HAND.get((round(f['cx'], 1), round(f['cz'], 1)))
        row = {'at': [round(f['cx'], 1), round(f['cz'], 1)], 'x': round(f['cx'], 1), 'z': round(f['cz'], 1), 'y': round(f['ref'], 2), 'yaw': round(-f['ang'], 4), 'rim': 0.6, 'wings': [], 'plant': [], 'look': look}
        if mine:
            row |= {'at': at, 'x': mine[0], 'z': mine[1], 'yaw': mine[2], 'wings': [w + [packed(f['rgb'])] for w in mine[3]]}
            if names:
                row['signs'] = names
            out.append(row)
            continue
        wings = raised(f, look)
        if not wings:
            # Trees over it, or too low to be right: the biggest piece, at one storey.
            w = max(f['W'], key=lambda w: w[2] * w[3])
            wings.append([round(w[0] - w[2] / 2, 1), round(w[1] - w[3] / 2, 1), round(w[0] + w[2] / 2, 1), round(w[1] + w[3] / 2, 1), 3.4, 0, 0, packed(tint(f, w) or [150, 148, 142])])
            print('one storey at', at, look)
        wings.sort(key=lambda w: -(w[2] - w[0]) * (w[3] - w[1]))
        row['wings'] = wings
        if names:
            row['signs'] = names
        out.append(row)
    write(DATA / 'halls.json', out)
    print(len(out), 'buildings', sum(len(o['wings']) for o in out), 'wings', (DATA / 'halls.json').stat().st_size // 1024, 'KB')


def write(path, rows):
    text = json.dumps(rows, separators=(',', ':'), ensure_ascii=False).replace('},{"at"', '},\n{"at"')
    path.write_text(text + '\n')


if __name__ == '__main__':
    main()
