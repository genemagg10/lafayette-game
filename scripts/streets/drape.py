"""Lays the asphalt closer to the ground.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/drape.py

The asphalt is a sheet of triangles with its corners on the ground, and the ground is a grid of 3 m cells. Where that is
uneven, a crest between the corners of a large triangle came through the asphalt, as patches of grass on a driveway,
and a long straight edge cut through a bump or hung over a dip, with its curb and sidewalk. Here such triangles get
another corner, right on the crest, and such edges another point. It can be run again: then it finds little left to do.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import CURB, SEAM, TILES  # noqa: E402
from patch import BACKS, WIDE, Tile  # noqa: E402

LIMIT = 0.2
"""Metres. Beside a curb the asphalt lies 0.13 below the ground anyway, and the game draws the ground 0.3 lower."""
BEND = 0.08
"""Metres that an edge may lie above or below the ground."""
STEP = 0.5
APART = 0.6
"""Metres between two new corners."""


def grid(n):
    """Shares of the three corners for places all over a triangle."""
    i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1))
    ok = i + j <= n
    return np.column_stack([1 - (i[ok] + j[ok]) / n, i[ok] / n, j[ok] / n])


def between(a, b, t):
    """The flags of a point between two others. A curb or a sidewalk needs both ends, and so does a seam."""
    flags = a & b & (CURB | SEAM)
    if a >> 5 and b >> 5:
        wide = WIDE[a >> 5] * (1 - t) + WIDE[b >> 5] * t
        back = BACKS[a >> 2 & 7] * (1 - t) + BACKS[b >> 2 & 7] * t
        flags |= int(abs(WIDE[1:] - wide).argmin() + 1) << 5 | int(abs(BACKS - back).argmin()) << 2
    return flags


def bend(tile, ground):
    """Puts another point into every edge that leaves the ground, where it is farthest from it. Gives back how many."""
    count = 0
    share = np.linspace(0, 1, 25)
    for r, (c, flags, low) in enumerate(tile.rings):
        after = np.roll(c, -1, 0)
        # Both tiles at a seam look at an edge from the same end, or they would split it in two places.
        turn = (c[:, 0] > after[:, 0]) | ((c[:, 0] == after[:, 0]) & (c[:, 1] > after[:, 1]))
        a, b = np.where(turn[:, None], after, c), np.where(turn[:, None], c, after)
        p = a[:, None] + (b - a)[:, None] * share[:, None]
        h = ground.at(p[..., 0] + tile.org[0], p[..., 1] + tile.org[1])
        off = abs(h - h[:, :1] - (h[:, -1:] - h[:, :1]) * share)
        off[np.hypot(*(p - a[:, None]).transpose(2, 0, 1)) < APART] = 0
        off[np.hypot(*(p - b[:, None]).transpose(2, 0, 1)) < APART] = 0
        most = off.argmax(1)
        bad = np.flatnonzero(off.max(1) > BEND)
        if not len(bad):
            continue
        t = np.where(turn, 1 - share[most], share[most])[bad]
        k = (bad + 1) % len(c)
        new = [np.round(p[bad, most[bad]] * 50) / 50, [between(int(flags[i]), int(flags[j]), u) for i, j, u in zip(bad, k, t)],
               np.round(low[bad] * (1 - t) + low[k] * t).astype(int)]
        tile.rings[r] = tuple(np.insert(old, bad + 1, one, 0) for old, one in zip((c, flags, low), new))
        count += len(bad)
    tile.changed |= count > 0
    return count


def crests(tile, ground):
    """The highest place of the ground over each triangle, and how far it stands above the asphalt."""
    t = tile.t
    v, tri = t['v'] + tile.org, t['tri']
    # As in pavement.ts: down at the curb, and a little higher in the middle of the street.
    y = ground.at(*v.T) - (t['curb'] / 15 * 0.13 - 0.02 * np.minimum(3.6, t['edge'] / 20))
    p = v[tri]
    wide = np.hypot(*np.moveaxis(p - np.roll(p, 1, 1), 2, 0)).max(1)
    n = np.clip(np.ceil(wide / STEP), 2, 40).astype(int)
    top, spot = np.zeros(len(tri)), np.zeros((len(tri), 2))
    for k in np.unique(n):
        here, share = np.flatnonzero(n == k), grid(k)
        for some in np.array_split(here, len(here) * len(share) // 1000000 + 1):
            q = np.einsum('sc,tcd->tsd', share, p[some])
            over = ground.at(q[..., 0], q[..., 1]) - np.einsum('sc,tc->ts', share, y[tri[some]])
            most = over.argmax(1)
            top[some], spot[some] = over[np.arange(len(some)), most], q[np.arange(len(some)), most]
    return top, spot


def main():
    ground = town.Ground()
    before = after = added = points = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        for turn in range(12):
            tile = Tile(path)
            while (more := bend(tile, ground)):
                points += more
            if tile.save():
                tile = Tile(path)
            top, spot = crests(tile, ground)
            bad = np.flatnonzero(top > LIMIT)
            if not turn:
                before += len(bad)
            left = len(bad)
            new = []
            for k in bad[np.argsort(-top[bad], kind='stable')]:
                if all(np.hypot(*(spot[k] - q)) > APART for q in new):
                    new.append(spot[k])
            if not new:
                break
            old = path.read_bytes()
            tile.save([np.array(new)])
            if path.read_bytes() == old:
                break
            added += len(new)
        after += left
    print(points, 'points more on the edges')
    print(before, 'triangles had ground more than', LIMIT, 'm above them,', after, 'still have;', added, 'corners more')


if __name__ == '__main__':
    main()
