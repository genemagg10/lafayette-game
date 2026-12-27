"""Takes the teeth out of the asphalt's edge.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/even.py          # after slits.py, before middles.py

Where the edge from one step meets that from another, it doubled back on itself for a metre, left a cut in the asphalt as
thin as a hair, or jumped a metre to the side. From the driver's place each of them is a brown notch in the road. Here
such cuts are paved, corners that sharp go, and an edge that jumps gets a few metres to go over to the other side. Curbs
keep their corners, because real ones have them. It can be run again: then it finds next to nothing.
"""
import numpy as np
from shapely import distance, points
from shapely.geometry import Polygon
from shapely.ops import unary_union

from curbs import sink
from medians import CURB, SIDE, TILES
from patch import Tile
from slits import LEAST, LONG, WIDE, narrow

CUT, HAIR = 12, 0.25
"""Metres. Bare ground as narrow as a slit is a cut in the edge if it is no longer than this and has no curb, or if it is as thin as a hair."""
TURN, TIP, BACK, NEAR = 100, 130, 170, 2.5
"""Degrees and metres. A corner this sharp, or this sharp at a curb, goes if its next corner is as near as this. One where the edge runs back on itself always goes."""
JUMP, WITHIN, ALONG, OVER = 0.6, 0.75, 5, 3
"""Metres. The edge jumps if it shifts by this much within so short a piece and runs on as before on both sides. It gets this much on each side to go over."""
CHANGE = 4
"""Square metres. Nothing that changes more of the street than this."""
STEP = 0.25


def cuts(tile, road):
    """Bare ground too narrow to stand on that pokes into the asphalt. Beside a curb it is an island or its tip."""
    ground = tile.frame.buffer(9, join_style='mitre').difference(road)
    at = [(points(c + tile.org), flags) for c, flags, _ in tile.rings]
    for g in narrow(ground, WIDE):
        if not (g.intersection(tile.frame).area > LEAST and LONG < g.length / 2 < CUT):
            continue
        curb = np.concatenate([flags[distance(p, g) < 0.15] & CURB for p, flags in at])
        if g.area / (g.length / 2) < HAIR or len(curb) and curb.mean() < 0.5:
            yield g.buffer(0.03, join_style='mitre')


def turns(c):
    """By how many degrees the edge turns at each of its points, and the length of the shorter side there."""
    a, b = c - np.roll(c, 1, 0), np.roll(c, -1, 0) - c
    turn = np.degrees(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1)))
    return np.abs(turn), np.minimum(np.hypot(*a.T), np.hypot(*b.T))


def without(c, gone):
    """An edge without some of its points, or None where that would cut into something else or change too much."""
    if (np.minimum(c[gone], SIDE - c[gone]) < 0.05).any() or (~gone).sum() < 4:
        return None
    was, now = Polygon(c), Polygon(c[~gone])
    return c[~gone] if was.is_valid and now.is_valid and was.symmetric_difference(now).area < CHANGE else None


def corners(c, flags, curb):
    """Takes out the corners where the edge doubles back on itself."""
    done = np.zeros(len(c), bool)
    while len(c) > 6:
        turn, short = turns(c)
        sharp = (turn > np.where(flags & CURB, TIP, TURN)) & ((short < NEAR) | (turn > BACK)) & ~done
        if not sharp.any():
            break
        k = int(np.argmax(turn * sharp))
        done[k] = True
        best, least = None, turn.sum() - 30
        for m in (k, (k + 1) % len(c), (k - 1) % len(c)):
            gone = np.arange(len(c)) == m
            left = without(c, gone)
            if left is not None and turns(left)[0].sum() < least:
                best, least = gone, turns(left)[0].sum()
        if best is not None:
            c, flags, curb = c[~best], flags[~best], curb[~best]
            done = np.zeros(len(c), bool)
    return c, flags, curb


def jumps(c):
    """Where the edge shifts to the side, in metres along it, the worst first. And how far along it each point is."""
    side = np.hypot(*(np.roll(c, -1, 0) - c).T)
    far = np.r_[0, np.cumsum(side)]
    at = np.arange(0, far[-1], STEP)
    p = np.column_stack([np.interp(at, far, np.r_[c[:, k], c[0, k]]) for k in (0, 1)])

    def way(a, b):
        d = np.roll(p, -round(b / STEP), 0) - np.roll(p, -round(a / STEP), 0)
        long = np.hypot(*d.T)
        return d / np.maximum(long, 1e-6)[:, None], long

    (a, la), (b, lb) = way(-ALONG, 0), way(WITHIN, WITHIN + ALONG)
    on, over = a + b, np.roll(p, -round(WITHIN / STEP), 0) - p
    on /= np.maximum(np.hypot(*on.T), 1e-6)[:, None]
    shift = np.abs(on[:, 0] * over[:, 1] - on[:, 1] * over[:, 0])
    shift[((a * b).sum(1) < 0.93) | (np.minimum(la, lb) < ALONG * 0.94)] = 0
    order = np.argsort(-shift)
    return at[order[:(shift > JUMP).sum()]] + WITHIN / 2, far


def smooth(c, flags, curb):
    """Lets the edge go over from one side to the other where it jumped."""
    done = []
    while len(c) > 8:
        found, far = jumps(c)
        for s in found:
            place = np.array([np.interp(s % far[-1], far, np.r_[c[:, k], c[0, k]]) for k in (0, 1)])
            if any(np.hypot(*(place - q)) < 2 for q in done):
                continue
            done.append(place)
            off = np.abs(far[:-1] - s)
            near = np.minimum(off, far[-1] - off) < OVER
            left = None if (flags[near] & CURB | flags[near] >> 5).any() else without(c, near)
            if left is not None and near.any():
                c, flags, curb = left, flags[~near], curb[~near]
                break
        else:
            break
    return c, flags, curb


def main():
    tiles = {p.stem: Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))}
    roads = {name: t.road() for name, t in tiles.items()}
    paved = sharp = shifted = changed = 0
    for name, tile in tiles.items():
        if not tile.rings:
            continue
        i, j = map(int, name.split('_'))
        near = tile.frame.buffer(9, join_style='mitre')
        here = [roads[k].intersection(near) for k in (f'{i + a}_{j + b}' for a in (-1, 0, 1) for b in (-1, 0, 1)) if k in roads]
        for cut in list(cuts(tile, unary_union([g.buffer(0.005, join_style='mitre') for g in here]))):
            tile.shape(add=cut, flag=None)
            paved += 1
        for n, ring in enumerate(tile.rings):
            one = corners(*ring)
            two = smooth(*one)
            sharp, shifted = sharp + len(ring[0]) - len(one[0]), shifted + len(one[0]) - len(two[0])
            tile.changed |= len(two[0]) < len(ring[0])
            tile.rings[n] = two
        if tile.save():
            sink(tile.path)
            changed += 1
    print(f'{paved} cuts paved, {sharp} sharp corners out, {shifted} points out where the edge jumped; {changed} tiles changed')


if __name__ == '__main__':
    main()
