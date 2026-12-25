"""Laser points over any part of town, in game metres.

    pip install numpy laspy[lazrs]
    python3 scripts/forest/points.py x0 z0 x1 z1 out.npy

A row for each point: x, z, height above sea level, class (2 is ground), intensity, which return it
was and how many there were. From the USGS 3DEP scan CA_NoCAL_Wildfires_B5b_2018, public domain. A
square kilometre takes about ten seconds.
"""
import io
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import laspy
import numpy as np

SCAN = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/USGS_LPC_CA_NoCAL_Wildfires_B5b_2018/'
LAT, LON = 37.888, -122.125
NORTH = 111320
EAST = NORTH * math.cos(math.radians(LAT))
EARTH = 6378137


def get(path):
    for wait in range(6):
        try:
            return urllib.request.urlopen(SCAN + path, timeout=60).read()
        except Exception as error:
            last = error
            time.sleep(1 + wait)
    raise last


def mercator(x, z):
    lon, lat = LON + x / EAST, LAT - z / NORTH
    return EARTH * math.radians(lon), EARTH * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def main(x0, z0, x1, z1, out):
    west, north = mercator(x0, z0)
    east, south = mercator(x1, z1)
    bounds = json.loads(get('ept.json'))['bounds']

    def touches(name):
        depth, i, j, _ = map(int, name.split('-'))
        side = (bounds[3] - bounds[0]) / 2**depth
        left, low = bounds[0] + i * side, bounds[1] + j * side
        return left < east and left + side > west and low < north and low + side > south

    def points(name):
        block = laspy.read(io.BytesIO(get(f'ept-data/{name}.laz')))
        lon = np.degrees(np.asarray(block.x) / EARTH)
        lat = np.degrees(2 * np.arctan(np.exp(np.asarray(block.y) / EARTH)) - np.pi / 2)
        x, z = (lon - LON) * EAST, (LAT - lat) * NORTH
        ok = (x > x0) & (x < x1) & (z > z0) & (z < z1)
        rest = (block.z, block.classification, block.intensity, block.return_number, block.number_of_returns)
        return np.column_stack([x[ok], z[ok], *(np.asarray(q)[ok] for q in rest)]).astype(np.float32)

    found, todo = [], ['0-0-0-0']
    with ThreadPoolExecutor(24) as pool:
        while todo:
            pages = list(pool.map(lambda name: json.loads(get(f'ept-hierarchy/{name}.json')), todo))
            todo = []
            for page in pages:
                for name, count in page.items():
                    if touches(name):
                        (todo if count == -1 else found).append(name)
        every = np.concatenate(list(pool.map(points, found)))
    np.save(out, every)
    print(len(every), 'points')


if __name__ == '__main__':
    main(*map(float, sys.argv[1:5]), sys.argv[5])
