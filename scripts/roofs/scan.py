"""
Reads those blocks and keeps the points on and around buildings: near_pts.npy, in 16 m squares
indexed by near_idx.npy. About 30 million points, 700 MB, twenty minutes.
"""

import io
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import laspy
import numpy as np

from where import DATA, WORK

B = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/USGS_LPC_CA_NoCAL_Wildfires_B5b_2018/ept-data/'
m = json.load(open(DATA / 'meta.json'))
t = m['terrain']
o = m['origin']
MLON = 111320 * math.cos(math.radians(o['lat']))
R = 6378137
W, H = int(t['sizeX'] * 2), int(t['sizeZ'] * 2)


def get(k):
    for i in range(6):
        try:
            return urllib.request.urlopen(B + k + '.laz', timeout=60).read()
        except Exception as e:
            err = e
            time.sleep(1 + i)
    raise err


def work(keys):
    lab = np.load(WORK / 'near.npy', mmap_mode='r')
    res = []
    with ThreadPoolExecutor(16) as p:
        for raw in p.map(get, keys):
            las = laspy.read(io.BytesIO(raw))
            lon = np.degrees(np.asarray(las.x) / R)
            lat = np.degrees(2 * np.arctan(np.exp(np.asarray(las.y) / R)) - np.pi / 2)
            x = (lon - o['lon']) * MLON
            z = -(lat - o['lat']) * 111320
            i = ((x - t['originX']) * 2).astype(int)
            j = ((z - t['originZ']) * 2).astype(int)
            ok = (i >= 0) & (j >= 0) & (i < W) & (j < H)
            cl = np.asarray(las.classification)
            ok &= (cl != 7) & (cl != 18)
            i, j = i[ok], j[ok]
            keep = lab[j, i] > 0
            sel = np.flatnonzero(ok)[keep]
            r = np.zeros(len(sel), dtype=[('x', 'f4'), ('z', 'f4'), ('y', 'f4'), ('c', 'u1'), ('last', 'u1')])
            r['x'] = x[sel]
            r['z'] = z[sel]
            r['y'] = np.asarray(las.z)[sel]
            r['c'] = cl[sel]
            r['last'] = (np.asarray(las.return_number) == np.asarray(las.number_of_returns))[sel]
            res.append(r)
    return np.concatenate(res)


if __name__ == '__main__':
    plan = json.load(open(WORK / 'scan-plan.json'))
    keys = sorted(plan)
    n = int(sys.argv[1]) if len(sys.argv) > 1 else len(keys)
    keys = keys[:n]
    ch = [keys[i::24] for i in range(24)]
    t0 = time.time()
    with ProcessPoolExecutor(4) as p:
        out = np.concatenate(list(p.map(work, ch)))
    g = ((out['z'] - t['originZ']) // 16).astype(int) * 400 + ((out['x'] - t['originX']) // 16).astype(int)
    o = np.argsort(g, kind='stable')
    out = out[o]
    np.save(WORK / 'near_pts.npy', out)
    np.save(WORK / 'near_idx.npy', np.searchsorted(g[o], np.arange(400 * 300 + 1)))
    print(len(out), time.time() - t0)
