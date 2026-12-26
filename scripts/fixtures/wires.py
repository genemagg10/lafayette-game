"""Overhead lines. Which streets have them, on which side and how high, comes from the laser scan: a wire shows as a
row of single hits hanging in the air. Under trees it does not show, so a line carries on between two places where it does."""

import math
from collections import defaultdict

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from shapely import LineString, contains_xy, prepare, unary_union

from town import freeway, indoors, off_street, roads, step_off

STREETS = ("primary", "secondary", "tertiary", "residential", "unclassified", "living_street")
SPAN = 43
STEP = 5
# A distribution line over the hills north of the freeway, on the open map as far as x 1235 and in the scan from there on.
ACROSS = [(2008, -2074), (1933, -2009), (1871, -1909), (1813, -1816), (1764, -1739), (1649, -1686), (1542, -1637), (1447, -1596), (1295, -1527), (1235, -1498), (825, -1318), (54, -979)]
# Buried, or never there.
BARE = ("Mount Diablo Boulevard",)


def chains():
    """Each street as one long line, from its blocks."""
    named = defaultdict(list)
    for row in roads():
        if row["t"] in STREETS and not row["path"] and not row["over"] and len(row["p"]) > 1:
            named[row["n"]].append((row["p"], row["w"]))
    for name, blocks in named.items():
        while blocks:
            line, wide = blocks.pop(max(range(len(blocks)), key=lambda i: len(blocks[i][0])))
            grew = True
            while grew:
                grew = False
                for i, (other, _) in enumerate(blocks):
                    for a, b in ((line, other), (line, other[::-1]), (other, line), (other[::-1], line)):
                        if math.dist(a[-1], b[0]) > 2.5:
                            continue
                        u, v = a[-1] - a[max(0, len(a) - 3)], b[min(2, len(b) - 1)] - b[0]
                        if u @ v > 0.3 * max(1e-6, np.hypot(*u) * np.hypot(*v)):
                            line = np.vstack([a, b[1:]])
                            blocks.pop(i)
                            grew = True
                            break
                    if grew:
                        break
            yield name, line, wide


def every(line, step=1.0):
    """Points along a line at even distances."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    keep = np.r_[True, np.diff(s) > 1e-6]
    s, line = s[keep], line[keep]
    t = np.arange(0, s[-1] + 1e-6, step)
    return np.c_[np.interp(t, s, line[:, 0]), np.interp(t, s, line[:, 1])]


def beside(line, hits):
    """Hits along a street: how far along, how far to its right, how high."""
    d = np.gradient(gaussian_filter1d(line, 6, axis=0, mode="nearest"), axis=0)
    d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
    right = np.c_[-d[:, 1], d[:, 0]]
    far, i = cKDTree(line).query(hits[:, :2], distance_upper_bound=13)
    ok = np.isfinite(far)
    i = i[ok]
    away = hits[ok, :2] - line[i]
    keep = np.abs((away * d[i]).sum(1)) < 3
    return i[keep], (away * right[i]).sum(1)[keep], hits[ok][keep, 2], right


def runs(name, line, wide, hits):
    """Where a street has wires: pieces of (position, height), along one side at a time."""
    n = len(line)
    if n < 45 or name in BARE and n < 200:
        return
    s, t, h, right = beside(line, hits)
    out = np.abs(t) > wide / 2 - 1.2
    s, t, h = s[out], t[out], h[out]
    if len(s) < 3:
        return
    # Hits in a row count for more than one alone, which may be a lamp or a flagpole.
    row = np.array([len(np.unique((s[(np.abs(s - a) < 22) & (np.abs(t - b) < 1.6)] // 2).astype(int))) for a, b in zip(s, t)])
    rows = len(np.unique((s[row >= 5] // 3).astype(int)))
    spots = len(np.unique((s // 14).astype(int)))
    if rows < 5 and (spots < 4 or spots / n * 1000 < 11):
        return
    if name in BARE:
        keep = row >= 5
        s, t, h, row = s[keep], t[keep], h[keep], row[keep]
        if not len(s):
            return
    weight = np.minimum(row, 6) ** 1.3
    order = np.argsort(s)
    s, t, h, weight = s[order], t[order], h[order], weight[order]
    reach = 150 if name in BARE else 330 if rows < 12 else 460
    cuts = np.flatnonzero(np.diff(s) > reach) + 1
    for part in np.split(np.arange(len(s)), cuts):
        a, b = max(0, s[part[0]] - 45), min(n - 1, s[part[-1]] + 45)
        if weight[part].sum() < 9 or b - a < 60:
            continue
        at = np.arange(a, b + 1e-6, STEP)
        # The side with more hits nearby, changing seldom.
        near = np.exp(-(((at[:, None] - s[part][None]) / 60) ** 2)) * weight[part]
        lead = (near * (t[part] > 0)).sum(1) - (near * (t[part] < 0)).sum(1)
        cost = np.zeros((len(at), 2))
        back = np.zeros((len(at), 2), int)
        for k in range(len(at)):
            gain = np.array([-lead[k], lead[k]]) / 10
            if k:
                stay, swap = cost[k - 1], cost[k - 1][::-1] - 9
                back[k] = np.where(stay >= swap, [0, 1], [1, 0])
                cost[k] = np.maximum(stay, swap) + gain
            else:
                cost[k] = gain
        side = [int(cost[-1].argmax())]
        for k in range(len(at) - 1, 0, -1):
            side.append(back[k][side[-1]])
        side = np.array(side[::-1]) * 2 - 1
        same = np.sign(t[part])[None] == side[:, None]
        w = near * same + 1e-9
        out = (w * np.abs(t[part])).sum(1) / w.sum(1)
        sure = np.clip((near * same).sum(1) / 4, 0, 1)
        out = np.clip(out * sure + (wide / 2 + 1.4) * (1 - sure), wide / 2 + 0.5, 11.5)
        # The power is on top. What hangs lower is the telephone.
        order = np.argsort(h[part])
        share = np.cumsum(w[:, order], 1) / w.sum(1)[:, None]
        high = h[part][order][np.minimum((share < 0.86).sum(1), len(part) - 1)] + 0.15
        high = np.clip(high * sure + 11.2 * (1 - sure), 10, 13.4)
        # One piece for each side, so the wires cross the street in one span.
        k = np.clip(at.astype(int), 0, n - 1)
        spot = line[k] + right[k] * (gaussian_filter1d(out, 4, mode="nearest") * side)[:, None]
        yield np.c_[spot, gaussian_filter1d(high, 6, mode="nearest")]


def poles(run, columns, lamps):
    """Poles under one run of wires, on the ones the scan saw where it saw any."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(run[:, :2], axis=0).T))]
    along = lambda d: np.array([np.interp(d, s, run[:, k]) for k in range(3)])
    seen = []
    for x, z, kind in [(x, z, 2) for x, z in lamps] + [(x, z, 1) for x, z in columns]:
        d = np.hypot(run[:, 0] - x, run[:, 1] - z)
        k = int(d.argmin())
        if d[k] < (3.2 if kind == 2 else 2.4):
            seen.append((s[k], x, z, kind))
    out, at = [], 0.0
    while True:
        near = [p for p in seen if abs(p[0] - at) < 15 and (not out or p[0] > out[-1][4] + 22)]
        if near:
            d, x, z, kind = max(near, key=lambda p: (p[3], -abs(p[0] - at)))
        else:
            (x, z, _), d, kind = along(at), at, 0
        if kind != 2:
            x, z = step_off(x, z, 0.55)
        out.append((x, z, along(d)[2], kind, d))
        if at >= s[-1] - 1:
            break
        at = d + SPAN
        if at > s[-1] - 14:
            at = s[-1]
        if at - d < 16:
            break
    return out


# How high the towers of the 115,000 volt line from Moraga stand, from the scan. Places are the open map's.
TALL = {-290: 22.3, -193: 22.8, -56: 22, 210: 38.5, 456: 25.6, 584: 27.8, 772: 22.7, 857: 21.9, 979: 22.5, 1151: 22.9, 1374: 24.6, 1536: 21.7, 1623: 24.9, 1716: 28.9, 1763: 24.9, 1948: 23.1, 1986: 25.4, 2214: 24.5, 2324: 24.5, 2562: 25.7, 2746: 31.7, 2952: 26}

# Where a line crosses the freeway or the hills above it on taller poles: x, z and the height of its top wire. The scan
# shows these wires all the way across, and they hang highest at the poles.
HIGH = [
    [(724, -882, 14), (720.8, -807.6, 22.1), (728.8, -687.5, 21.2)],
    [(1161.8, -1020, 12.5), (1161.5, -984, 14.9), (1165.3, -892, 18.9), (1168.7, -777.5, 22), (1170, -746, 10.6)],
    [(-1112, -399.5, 14.8), (-1182, -268, 14)],
    [(-590, -681, 13.4), (-545, -699.5, 14), (-487, -723, 15.2), (-431, -746, 16)],
]


def towers(things):
    row = sorted((t["x"], t["z"]) for t in things if t["kind"] == "power_tower" and round(t["x"]) in TALL)
    return [round(float(v), 1) for x, z in row for v in (x, z, TALL[round(x)])]


def cut(row, far, shut):
    """A line in pieces that have no wire longer than `far`, and neither pole nor wire where it is shut."""
    pieces = [[]]
    for p in row:
        if contains_xy(shut, *p[:2]):
            continue
        last = pieces[-1][-1][:2] if pieces[-1] else p[:2]
        if math.dist(p[:2], last) > far or LineString([last, p[:2]]).intersects(shut):
            pieces.append([])
        pieces[-1].append(p)
    return [piece for piece in pieces if len(piece) > 1]


def wires(scan, posts):
    hits = scan["hits"]
    lamps = np.array([row[:2] for row in posts["lamps"] if row[3] != 1])
    signals = np.array([row[:2] for row in posts["signals"]])
    hits = hits[(hits[:, 2] > 7.4) & (hits[:, 2] < 15)]
    clear = np.minimum(cKDTree(lamps).query(hits[:, :2])[0], cKDTree(signals).query(hits[:, :2])[0]) > 2.6
    hits = hits[clear]
    c = scan["columns"]
    columns = [tuple(p[:2]) for p in c[(c[:, 3] >= 3) & (c[:, 4] <= 6) & (c[:, 2] > 8.5)]]
    lines, used = [], []
    for name, line, wide in chains():
        for run in runs(name, every(line), wide, hits):
            row = poles(run, columns, [tuple(p) for p in lamps])
            # Two streets side by side would each get a line along the same edge.
            row = [p for p in row if all(math.dist(p[:2], q) > 13 for q in used)]
            if len(row) < 2:
                continue
            used += [p[:2] for p in row]
            lines.append((name, row))
    path = every(np.array(ACROSS, float))
    hills = []
    for at in range(0, len(path), 62):
        # A step along where a house or a street is in the way.
        spots = [path[at + k] for k in (0, 9, -9, 18, -18) if 0 <= at + k < len(path)]
        hills += [(x, z, 10.8, 0, 0) for x, z in spots if off_street(x, z) > 1.5 and not indoors(x, z)][:1]
    lines.append(("across", hills))
    # Only the high ones cross the freeway: beside the others the scan has nothing in the air there, and no trees to hide it.
    shut = unary_union(freeway()).buffer(1)
    prepare(shut)
    out = [piece for name, row in lines for piece in cut(row, 160 if name == "across" else 78, shut)]
    for row in HIGH:
        row = [(*step_off(x, z, 0.8), h, 0, 0) for x, z, h in row]
        for piece in out:
            # The line along the street below ends at its last pole.
            ends = [end for end in (0, -1) if math.dist(piece[end][:2], row[-1][:2]) < 12]
            if ends:
                out.remove(piece)
                row = (piece[:-1] if ends[0] else piece[:0:-1]) + row[::-1]
                break
        out.append(row)
    for piece in out:
        # Nobody ends a line in the middle of a crossing.
        for end in (0, -1):
            if len(piece) > 2 and piece[end][3] != 2 and off_street(*piece[end][:2]) < -2:
                piece.pop(end)
    hung = [(x, z) for piece in out for x, z, _, kind, _ in piece if kind == 2]
    return [[round(float(v), 1) for p in piece for v in p[:3]] for piece in out], hung
