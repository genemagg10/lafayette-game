"""Closes the cracks between the tiles of the streets.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/seams.py          # after middles.py, before drape.py

Where two tiles meet, the asphalt of one often ended a few centimetres early, which showed as a pale hairline right
across the road, and in the middle of a sidewalk as a sliver of asphalt. Here both reach the seam, and both have the same
points on it, so that they also lie at the same height there. It can be run again: then it finds next to nothing.
"""
import numpy as np
from scipy.spatial import cKDTree
from shapely import set_precision
from shapely.geometry import LineString
from shapely.ops import unary_union

from drape import between
from medians import CURB, SEAM, SIDE, TILES, read, write
from patch import Tile, parts

CRACK = 0.4
"""Metres. What is narrower than this, on asphalt or between it, is no part of the street if it lies on a seam."""
NEAR = 0.25
"""Metres. Points of two tiles closer together than this are the same one."""


def slits(road, seam):
    """The narrow gaps in this asphalt that lie on the seam."""
    closed = road.buffer(CRACK / 2, join_style='mitre').buffer(-CRACK / 2, join_style='mitre')
    return [g for g in parts(closed.difference(road.buffer(0.001))) if g.area > 0.002 and g.distance(seam) < 0.01]


def alike(tile):
    """New points of an edge get the flag of the nearest old one."""
    c, flags = (np.concatenate(q) for q in list(zip(*tile.rings))[:2])
    tree = cKDTree(c + tile.org)
    return lambda places: flags[tree.query(places)[1]] & ~SEAM


def close(a, b, seam):
    """Fills the cracks between two tiles, and takes the slivers of asphalt out of what is not street. Gives back their area."""
    near = seam.buffer(1.5, cap_style='flat')
    road = unary_union([t.road().intersection(near).buffer(0.001, join_style='mitre') for t in (a, b)])
    done = [0.0, 0.0]
    for k, gaps in enumerate((slits(road, seam), slits(near.difference(road), seam))):
        for t in (a, b):
            for g in gaps:
                part = set_precision(g.buffer(0.03, join_style='mitre'), 0.02).intersection(t.frame)
                had = t.road().intersection(part).area
                more = part.area - had if not k else had
                if more > 0.004 and part.area > 0.05:
                    t.shape(**{'cut' if k else 'add': part}, flag=alike(t))
                    done[k] += more
    return done


def on(t, axis, at):
    """For each ring of a tile, which points lie on a seam, and which of those are a corner of the street there."""
    out = []
    for c, _, _ in t.rings:
        m = abs(c[:, axis] + t.org[axis] - at) < 0.005
        out.append((m, m & ~(np.roll(m, 1) & np.roll(m, -1))))
    return out


def places(t, axis, at, kind):
    """Where along a seam a tile has its points, or only its corners."""
    return np.unique(np.concatenate([(c + t.org)[m[kind], 1 - axis] for (c, _, _), m in zip(t.rings, on(t, axis, at))] or [[]]).round(2))


def match(a, b, axis, at):
    """Gives both tiles the same points on their seam. Says how many were new to one of them."""
    # Corners first: what is the same corner to both goes to the same place.
    mine, other = places(a, axis, at, 1), places(b, axis, at, 1)
    for (c, _, _), (_, corner) in zip(b.rings, on(b, axis, at)):
        for i in np.flatnonzero(corner) if len(mine) else ():
            s = c[i, 1 - axis] + b.org[1 - axis]
            to = mine[abs(mine - s).argmin()]
            if 0.005 < abs(to - s) < NEAR and other[abs(other - to).argmin()] == round(s, 2):
                c[i, 1 - axis] = to - b.org[1 - axis]
                b.changed = True
    # Then no point between them close to a corner of the other tile, or to one of its points.
    corners = np.union1d(mine, places(b, axis, at, 1))
    for t, taken in ((a, corners), (b, np.union1d(corners, places(a, axis, at, 0)))):
        for r, ((c, flags, low), (m, corner)) in enumerate(zip(t.rings, on(t, axis, at))):
            s = c[:, 1 - axis] + t.org[1 - axis]
            far = abs(s[:, None] - taken).min(1) if len(taken) else np.full(len(s), 9.0)
            drop = m & ~corner & (far < NEAR) & (far > 0.005)
            if drop.any() and len(c) - drop.sum() > 2:
                t.rings[r] = c[~drop], flags[~drop], low[~drop]
                t.changed = True

    count = 0
    spots = [places(t, axis, at, 0) for t in (a, b)]
    for t, others in ((a, spots[1]), (b, spots[0])):
        for r, ((c, flags, low), (m, _)) in enumerate(zip(t.rings, on(t, axis, at))):
            put = []
            for i in np.flatnonzero(m & np.roll(m, -1)):
                j = (i + 1) % len(c)
                p, q = (c[[i, j]] + t.org)[:, 1 - axis]
                here = others[(others > min(p, q) + 0.05) & (others < max(p, q) - 0.05)]
                put += [(i, abs(s - p) / abs(q - p), s) for s in (here if q > p else here[::-1])]
            if not put:
                continue
            new = np.zeros((len(put), 2))
            new[:, axis], new[:, 1 - axis] = at - t.org[axis], [s - t.org[1 - axis] for _, _, s in put]
            k = np.array([i for i, _, _ in put])
            after = (k + 1) % len(c)
            share = np.array([u for _, u, _ in put])
            t.rings[r] = (np.insert(c, k + 1, np.round(new * 50) / 50, 0),
                          np.insert(flags, k + 1, [between(int(flags[i]), int(flags[j]), u) for i, j, u in zip(k, after, share)]),
                          np.insert(low, k + 1, np.round(low[k] * (1 - share) + low[after] * share).astype(int)))
            t.changed = True
            count += len(put)
    return count


def level(tiles):
    """
    Both tiles lie at the same height on their seam: 13 cm below the ground between two curbs, level with it where there
    are none, as the edges near by say. The end of a curb lies as low as the rest of it.
    """
    spots, low, ends = [], [], []
    for t in tiles:
        for c, flags, old in t.rings:
            on, curb = (np.minimum(c, SIDE - c) < 0.005).any(1), flags & CURB > 0
            end = on & curb & np.logical_or.reduce([~np.roll(on, k) & np.roll(curb, k) for k in (1, -1)])
            spots.append((c + t.org)[~on])
            low.append(old[~on])
            ends.append((c + t.org)[end])
    tree, tips, low = cKDTree(np.concatenate(spots)), cKDTree(np.concatenate(ends)), np.concatenate(low)
    count = 0
    for t in tiles:
        for r, (c, flags, old) in enumerate(t.rings):
            on = np.flatnonzero((np.minimum(c, SIDE - c) < 0.005).any(1))
            if not len(on):
                continue
            d, k = tree.query(c[on] + t.org, k=6)
            w = 1 / (d + 0.5) ** 2
            new = old.copy()
            new[on] = np.where(tips.query(c[on] + t.org)[0] < 0.06, 15, np.round((low[k] * w).sum(1) / w.sum(1)))
            count += (abs(new - old) > 5).sum()
            t.changed |= (new != old).any()
            t.rings[r] = c, flags, new
    return count


def mark(t, beside):
    """
    The game lets the asphalt rise a little to the middle of the street, and on a seam only the file knows where the
    corners of the other tile are. Marks those, and says whether any was new.
    """
    file, spots = read(t.path), []
    for other, axis, at in beside:
        s = places(other, axis, at, 1)
        spots.append(np.insert(s[:, None], axis, at, 1))
    rim = int(file['lens'].sum())
    if not rim or not sum(map(len, spots)):
        return False
    here = cKDTree(np.concatenate(spots)).query(file['v'][:rim] + t.org)[0] < 0.011
    if (file['edge'][:rim] == here).all():
        return False
    file['edge'][:rim] = here
    write(t.path, file)
    return True


def main():
    tiles = {tuple(map(int, p.stem.split('_'))): Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))}
    seams = [(t, tiles[i + (1 - axis), j + axis], axis) for (i, j), t in tiles.items() for axis in (0, 1) if (i + (1 - axis), j + axis) in tiles]
    filled = taken = points = 0
    for a, b, axis in seams:
        x, z = b.org
        more = close(a, b, LineString([(x, z), (x + SIDE, z) if axis else (x, z + SIDE)]))
        filled += more[0]
        taken += more[1]
    for a, b, axis in seams:
        points += match(a, b, axis, b.org[axis])
    steps = level(tiles.values())
    print(f'{filled:.1f} m2 of cracks filled, {taken:.1f} m2 of slivers gone, {points} points more on the seams, {steps} of them too high or too low')
    changed = {t.path for t in tiles.values() if t.save()}
    for t in tiles.values():
        if mark(t, [(b if t is a else a, axis, b.org[axis]) for a, b, axis in seams if t is a or t is b]):
            changed.add(t.path)
    print(len(changed), 'tiles changed')


if __name__ == '__main__':
    main()
