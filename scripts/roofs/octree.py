"""
Lists the blocks of the 2018 laser scan that cover the town, into scan-plan.json.

  python3 octree.py 14
"""

import json
import math
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from where import WORK

B = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/USGS_LPC_CA_NoCAL_Wildfires_B5b_2018/'


def get(u):
    for k in range(5):
        try:
            return urllib.request.urlopen(B + u, timeout=60).read()
        except Exception as e:
            err = e
    raise err


e = json.loads(get('ept.json'))
b = e['bounds']
R = 6378137


def merc(lat, lon):
    return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


x0, y0 = merc(37.868, -122.158)
x1, y1 = merc(37.908, -122.092)
W = b[3] - b[0]
want = {}
MAXD = int(sys.argv[1])


def hit(k):
    d, x, y, z = map(int, k.split('-'))
    s = W / 2**d
    X, Y = b[0] + x * s, b[1] + y * s
    return X < x1 and X + s > x0 and Y < y1 and Y + s > y0


todo = ['0-0-0-0']
with ThreadPoolExecutor(48) as p:
    while todo:
        res = list(p.map(lambda k: json.loads(get(f'ept-hierarchy/{k}.json')), todo))
        nxt = []
        for r in res:
            for k, n in r.items():
                if not hit(k):
                    continue
                if n == -1:
                    nxt.append(k)
                elif int(k.split('-')[0]) <= 14:
                    want[k] = n
        todo = [k for k in nxt if int(k.split('-')[0]) <= MAXD]
from collections import Counter

c = Counter()
t = Counter()
for k, n in want.items():
    c[int(k.split('-')[0])] += n
    t[int(k.split('-')[0])] += 1
print(sorted(c.items()), sorted(t.items()))
json.dump(want, open(WORK / 'scan-plan.json', 'w'))
