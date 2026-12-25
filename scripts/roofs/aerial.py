"""
Cuts the aerial photograph out of the USGS topographic maps of one year and lays it on the game's
own metres: ortho_<year>.png, one pixel to the metre.

  python3 aerial.py 2018      (needs the four GeoPDF maps of that year in topo/)
"""

import json
import math
import re
import sys

import numpy as np
import pymupdf
from PIL import Image

from where import DATA, WORK

m = json.load(open(DATA / 'meta.json'))
t = m['terrain']
o = m['origin']
MLON = 111320 * math.cos(math.radians(o['lat']))


def lonlat(x, z):
    return o['lon'] + x / MLON, o['lat'] - z / 111320


def nums(s):
    return [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e-?\d+)?', s)]


RES = 1.0
W, H = int(t['sizeX'] / RES), int(t['sizeZ'] / RES)


def quad(f):
    d = pymupdf.open(f)
    pg = d[0]
    vp = d.xref_get_key(pg.xref, 'VP')[1]
    bb = nums(re.search(r'BBox\[([^\]]+)', vp).group(1))
    me = int(re.search(r'Measure (\d+)', vp).group(1))
    g = nums(d.xref_get_key(me, 'GPTS')[1])
    l = nums(d.xref_get_key(me, 'LPTS')[1])
    print(f[13:], bb, g, l)
    L = np.array(l).reshape(-1, 2)
    G = np.array(g).reshape(-1, 2)
    X = bb[0] + (bb[2] - bb[0]) * L[:, 0]
    Y = bb[1] + (bb[3] - bb[1]) * L[:, 1]
    # PDF y runs up; page y runs down
    A = np.c_[G[:, 1] - o['lon'], G[:, 0] - o['lat'], np.ones(len(G))]
    cx = np.linalg.lstsq(A, X, rcond=None)[0]
    cy = np.linalg.lstsq(A, Y, rcond=None)[0]
    names = {v['name']: k for k, v in d.get_ocgs().items()} if 0 else d.get_ocgs()
    on = [k for k, v in names.items() if v['name'].strip('\0') in ('Orthoimage', 'Images')]
    off = [k for k in names if k not in on]
    d.set_layer(-1, on=on, off=off, basestate='OFF')
    d = pymupdf.open('pdf', d.tobytes())
    pg = d[0]
    return d, pg, cx, cy


def sample(f, out, mask, box):
    d = pymupdf.open(f)
    _, pg, cx, cy = quad(f)
    pg = d[0]
    h = pg.rect.height
    w = pg.rect.width
    import io

    blocks = [b for b in pg.get_text('dict', flags=pymupdf.TEXT_PRESERVE_IMAGES)['blocks'] if b['type'] == 1 and b['width'] == 9600 and b['height'] < 100]
    y1 = max(b['bbox'][3] for b in blocks)
    k = 9600 / w
    im = np.zeros((int(y1 * k) + 60, 9600, 3), np.uint8)
    for b in blocks:
        a = np.array(Image.open(io.BytesIO(b['image'])).convert('RGB'))
        y = int(round(b['bbox'][1] * k))
        im[y : y + a.shape[0]] = a[::-1] if b['transform'][3] < 0 else a
    xs, zs = np.meshgrid((np.arange(W) + 0.5) * RES + t['originX'], (np.arange(H) + 0.5) * RES + t['originZ'])
    lon, lat = xs / MLON, -zs / 111320
    px = (cx[0] * lon + cx[1] * lat + cx[2]) * k
    py = (h - (cy[0] * lon + cy[1] * lat + cy[2])) * k
    LON, LAT = lon + o['lon'], lat + o['lat']
    sel = (LON >= box[0]) & (LON < box[2]) & (LAT >= box[1]) & (LAT < box[3])
    if not sel.any():
        return
    out[sel] = im[np.clip(py[sel].astype(int), 0, im.shape[0] - 1), np.clip(px[sel].astype(int), 0, 9599)]


y = sys.argv[1:]
out = np.zeros((H, W, 3), np.uint8)
for name, box in {
    'Walnut_Creek': (-122.125, 37.875, -122, 38),
    'Briones_Valley': (-122.25, 37.875, -122.125, 38),
    'Las_Trampas_Ridge': (-122.125, 37.75, -122, 37.875),
    'Oakland_East': (-122.25, 37.75, -122.125, 37.875),
}.items():
    import glob

    f = glob.glob(f'{WORK}/topo/CA_{name}_{y[0]}*.pdf')
    if f:
        sample(f[0], out, None, box)
Image.fromarray(out).save(WORK / f'ortho_{y[0]}.png')
Image.fromarray(out[1300:2000, 2700:3900]).save(WORK / f'crop_{y[0]}.png')
