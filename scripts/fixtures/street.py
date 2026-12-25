"""Hydrants and bus stops, a step back from the asphalt."""

import math

import numpy as np
from scipy.spatial import cKDTree

from town import DEEP, NORTH, WEST, WIDE, off_street, roads, step_off

STREETS = ("primary", "secondary", "tertiary", "residential", "unclassified", "living_street")
APART = 135  # metres from one hydrant to the next, where the open map has none


def inside(x, z, edge=8):
    return WEST + edge < x < WEST + WIDE - edge and NORTH + edge < z < NORTH + DEEP - edge


def hydrants(things):
    """The ones on the open map first. Streets without any get one at every corner or so, as the fire code asks."""
    out = [step_off(t["x"], t["z"], 0.7) for t in things if t["kind"] == "fire_hydrant" and inside(t["x"], t["z"])]
    streets = [r for r in roads() if r["t"] in STREETS and not r["path"] and not r["over"]]
    ends = {}
    for row in streets:
        for p in (row["p"][0], row["p"][-1]):
            ends.setdefault((round(p[0]), round(p[1])), []).append(row)
    spots = []
    for row in streets:
        line = row["p"]
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
        corner = len(ends[(round(line[0][0]), round(line[0][1]))]) > 2
        for k, at in enumerate(np.arange(9 if corner else 25, s[-1] - 6, 45)):
            i = min(len(line) - 2, int(np.searchsorted(s, at, "right")) - 1)
            t = (at - s[i]) / max(1e-6, s[i + 1] - s[i])
            p, d = line[i] + (line[i + 1] - line[i]) * t, line[i + 1] - line[i]
            d = d / max(1e-6, np.hypot(*d))
            spots.append((0 if corner and k == 0 else 1, *(p + np.array([-d[1], d[0]]) * (row["w"] / 2 + 1.2))))
    for _, x, z in sorted(spots, key=lambda s: s[0]):
        x, z = step_off(x, z, 0.7)
        if inside(x, z) and 0.6 < off_street(x, z) < 3 and all(math.dist((x, z), p) > APART for p in out):
            out.append((x, z))
    return [round(float(v), 1) for p in out for v in p]


def stops(things):
    """x, z, the way the sign faces the road, 1 for a shelter, 2 for a bench, 0 for a sign alone, and the name. Where the
    survey saw no sidewalk, 4 more for a slab to wait on."""
    lines = [r for r in roads() if (r["t"] in STREETS or r["n"] == "Bart Busway") and not r["path"]]
    dots = np.vstack([r["p"] for r in lines])
    tree = cKDTree(dots)
    out = []
    for t in things:
        if t["kind"] != "bus_stop" or not inside(t["x"], t["z"]):
            continue
        x, z = t["x"], t["z"]
        # The middle of the street beside it, not of its closest corner.
        best = None
        for r in lines:
            a, b = r["p"][:-1], r["p"][1:]
            d = b - a
            u = np.clip((((x, z) - a) * d).sum(1) / np.maximum((d * d).sum(1), 1e-6), 0, 1)
            q = a + d * u[:, None]
            k = int(np.hypot(*(q - (x, z)).T).argmin())
            far = math.dist(q[k], (x, z))
            if best is None or far < best[0]:
                best = (far, q[k])
        px, pz = best[1]
        # The sign stands at the curb, wherever along the walk somebody put it on the map.
        for r in np.arange(0, 9, 0.2):
            u, v = x + (px - x) / best[0] * r, z + (pz - z) / best[0] * r
            if off_street(u, v) < 0.9:
                x, z = u, v
                break
        x, z = step_off(x, z, 0.75)
        face = round(math.degrees(math.atan2(px - x, z - pz))) % 360
        kind = 1 if "BART" in t["name"] or "Mount Diablo" in t["name"].split("&")[0] else 2 if tree.query((x, z))[0] < 40 and len(out) % 3 == 0 else 0
        out.append([round(float(x), 1), round(float(z), 1), face, kind + (4 if off_street(x, z) < 0.4 else 0), t["name"]])
    return out
