"""Grid the 2018 laser scan at one metre: the ground, what stands on it, and how leafy it is.

    python3 scan.py <work folder>

Writes ground.npy and above.npy (metres), hits.npy (points in each cell) and split.npy (those where the
pulse went on to hit something else, as it does through leaves). About 3 GB to download, ten minutes.
"""

import io
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import cv2
import laspy
import numpy as np

SCAN = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/USGS_LPC_CA_NoCAL_Wildfires_B5b_2018/"
LAT, LON = 37.888, -122.125
M_LAT = 111320
M_LON = M_LAT * math.cos(math.radians(LAT))
EARTH = 6378137
WEST, NORTH, W, H = -2899.2, -2226.4, 5799, 4453
WORKERS = 4


def get(path):
    for wait in range(6):
        try:
            return urllib.request.urlopen(SCAN + path, timeout=60).read()
        except Exception as e:
            error = e
            time.sleep(1 + wait)
    raise error


def blocks():
    """Names of the scan's blocks that touch the map."""

    def mercator(x, z):
        lon, lat = LON + x / M_LON, LAT - z / M_LAT
        return EARTH * math.radians(lon), EARTH * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))

    x0, y1 = mercator(WEST, NORTH)
    x1, y0 = mercator(-WEST, -NORTH)
    bounds = json.loads(get("ept.json"))["bounds"]

    def touches(name):
        depth, x, y, _ = map(int, name.split("-"))
        size = (bounds[3] - bounds[0]) / 2**depth
        left, low = bounds[0] + x * size, bounds[1] + y * size
        return left < x1 and left + size > x0 and low < y1 and low + size > y0

    found, todo = [], ["0-0-0-0"]
    with ThreadPoolExecutor(48) as pool:
        while todo:
            pages = pool.map(lambda name: json.loads(get(f"ept-hierarchy/{name}.json")), todo)
            todo = []
            for page in pages:
                for name, count in page.items():
                    if touches(name):
                        (todo if count == -1 else found).append(name)
    return sorted(found)


def grid(names):
    n = W * H
    top = np.full(n, -999, np.float32)
    ground, seen = np.zeros(n, np.float32), np.zeros(n, np.float32)
    hits, split = np.zeros(n, np.float32), np.zeros(n, np.float32)
    with ThreadPoolExecutor(12) as pool:
        for raw in pool.map(lambda name: get(f"ept-data/{name}.laz"), names):
            las = laspy.read(io.BytesIO(raw))
            lon = np.degrees(np.asarray(las.x) / EARTH)
            lat = np.degrees(2 * np.arctan(np.exp(np.asarray(las.y) / EARTH)) - np.pi / 2)
            i = np.floor((lon - LON) * M_LON - WEST).astype(np.int64)
            j = np.floor(-(lat - LAT) * M_LAT - NORTH).astype(np.int64)
            y = np.asarray(las.z).astype(np.float32)
            kind = np.asarray(las.classification)
            ok = (i >= 0) & (j >= 0) & (i < W) & (j < H) & (kind != 7) & (kind != 18) & (y > 0) & (y < 600)
            cell, y, kind = (j * W + i)[ok], y[ok], kind[ok]
            many = np.asarray(las.number_of_returns)[ok] > 1
            np.maximum.at(top, cell, y)
            earth = kind == 2
            ground += np.bincount(cell[earth], y[earth], n).astype(np.float32)
            seen += np.bincount(cell[earth], minlength=n).astype(np.float32)
            hits += np.bincount(cell, minlength=n).astype(np.float32)
            split += np.bincount(cell[many], minlength=n).astype(np.float32)
    return top, ground, seen, hits, split


def fill(value, weight):
    """Carry the ground in under trees and buildings from what lies around them."""
    levels = [(value * weight, weight)]
    while min(levels[-1][0].shape) > 4:
        a, b = levels[-1]
        h, w = a.shape
        size = (max(1, (w + 1) // 2), max(1, (h + 1) // 2))
        levels.append(tuple(cv2.resize(m, size, interpolation=cv2.INTER_AREA) for m in (a, b)))
    out = levels[-1][0] / np.maximum(levels[-1][1], 1e-6)
    for a, b in levels[-2::-1]:
        up = cv2.resize(out, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_LINEAR)
        k = np.minimum(1, b * 4)
        out = np.where(b > 0, (a / np.maximum(b, 1e-6)) * k + up * (1 - k), up)
    return out


if __name__ == "__main__":
    work = Path(sys.argv[1])
    names = blocks()
    print(len(names), "blocks")
    with ProcessPoolExecutor(WORKERS) as pool:
        parts = list(pool.map(grid, [names[k::WORKERS] for k in range(WORKERS)]))
    top = np.maximum.reduce([p[0] for p in parts]).reshape(H, W)
    ground, seen, hits, split = (sum(p[k] for p in parts).reshape(H, W) for k in range(1, 5))
    ground = fill(ground / np.maximum(seen, 1), (seen > 0).astype(np.float32)).astype(np.float32)
    np.save(work / "ground.npy", ground)
    np.save(work / "above.npy", np.clip(np.where(hits > 0, top - ground, 0), 0, 80).astype(np.float32))
    np.save(work / "hits.npy", hits)
    np.save(work / "split.npy", split)
