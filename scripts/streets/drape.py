"""Lays the asphalt closer to the ground.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/drape.py

The asphalt is a sheet of triangles with its corners on the ground, and the ground is a grid of 3 m cells. Where that is
uneven, a crest between the corners of a large triangle came through the asphalt, as patches of grass on a driveway,
and a long straight edge cut through a bump or hung over a dip, with its curb and sidewalk. Here such triangles get
another corner, right on the crest, and such edges another point. The paint lies on the asphalt in the same way, only
a centimetre above it, so where a line runs over a crest it gets a point there too, and where one ran on over the curb
and the grass it is cut off at the edge. Nobody paints a gutter either: a line along one moves onto the asphalt, and a
short one that has nothing else was the bright concrete itself, taken for paint. It can be run again: then it finds
little left to do.
"""
import sys
from pathlib import Path

import numpy as np
from shapely import STRtree, get_coordinates, linestrings, points, polygons
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import CURB, SEAM, TILES, read, write  # noqa: E402
from patch import WIDE, Tile  # noqa: E402
from strips import rest  # noqa: E402

BACKS, TAR = np.array([0, 1, 1.5, 2, 2.75, 0.1, 0.8, 1.5]), 5
"""How far a sidewalk stands back from the curb. From the sixth on it is a path of old asphalt. As in `pavement.ts`."""
LIMIT = 0.2
"""Metres. Beside a curb the asphalt lies 0.13 below the ground anyway, and the game draws the ground 0.3 lower."""
BEND = 0.08
"""Metres that an edge may lie above or below the ground."""
STEP = 0.5
APART = 0.6
"""Metres between two new corners."""
REACH, COAT = 1.8, 0.008
"""A line of paint has a point at least this often in `paint.ts`, and may lie this far under the asphalt between two of them."""
ACROSS = (5, 6, 7, 8)
"""Stop bars and crossings end at the edge of the asphalt."""
BESIDE = 0.25
"""Any other line may lie this many metres beside it."""
PAN, EASE = 0.45, 0.12
"""How wide the gutter is, with a little asphalt beside it, and by how much a line that moves off it may turn, sideways by the metre."""
SCRAP, ALONG = 8, 0.85
"""A line on the gutter is concrete if it is shorter than this, and runs along the curb if the cosine between them is more than that."""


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
        a, b = a >> 2 & 7, b >> 2 & 7
        # Where concrete goes over into a path of old asphalt, it is what the nearer end is.
        alike = np.arange(8) // TAR == (a if t < 0.5 else b) // TAR
        back = BACKS[a] * (1 - t) + BACKS[b] * t
        flags |= int(abs(WIDE[1:] - wide).argmin() + 1) << 5 | int(np.where(alike, abs(BACKS - back), 9).argmin()) << 2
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


def heights(t, org, ground):
    """The corners of the asphalt. As in pavement.ts: down at the curb, and a little higher in the middle of the street."""
    return ground.at(*(t['v'] + org).T) - (t['curb'] / 15 * 0.13 - 0.02 * np.minimum(3.6, t['edge'] / 20))


def crests(tile, ground):
    """The highest place of the ground over each triangle, and how far it stands above the asphalt."""
    t = tile.t
    v, tri = t['v'] + tile.org, t['tri']
    y = heights(t, tile.org, ground)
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


def trim(path, freeway):
    """Cuts off what is painted beside the asphalt. Gives back how many metres."""
    tile = Tile(path)
    road = unary_union([tile.road(), freeway.intersection(tile.frame)])
    off, far = (tile.frame.difference(road.buffer(d)) for d in (0.03, BESIDE))
    lines, gone = [], 0
    for row in tile.t['paint']['lines']:
        left = rest(row, tile.org, off if row[0] & 15 in ACROSS else far, 1)
        cut = np.hypot(*np.reshape(row[5:], (-1, 2)).T).sum() - sum(np.hypot(*np.reshape(one[5:], (-1, 2)).T).sum() for one in left)
        # Steps of whole centimetres add up to a little more or less than the line.
        lines += left if cut > 10 else [row]
        gone += cut / 100 if cut > 10 else 0
    if gone:
        tile.t['paint']['lines'] = lines
        write(path, tile.t)
    return gone


def swept(path):
    """Moves the lines that run along a gutter onto the asphalt, and drops the scraps. Gives back how many of each."""
    tile = Tile(path)
    a, b = [np.concatenate(q) for q in zip(*((c, np.roll(c, -1, 0)) for c, _, _ in tile.rings))] if tile.rings else (np.empty((0, 2)),) * 2
    curb = np.concatenate([flags & np.roll(flags, -1) & CURB > 0 for _, flags, _ in tile.rings]) if tile.rings else np.empty(0, bool)
    a, b = a[curb], b[curb]
    if not len(a):
        return 0, 0
    way = (b - a) / np.maximum(np.hypot(*(b - a).T), 1e-6)[:, None]
    tree, lines, moved, gone = STRtree(linestrings(np.stack([a, b], 1))), [], 0, 0
    for row in tile.t['paint']['lines']:
        p = np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100
        if row[0] & 15 in ACROSS or len(p) < 2:
            lines.append(row)
            continue
        # A point every metre or so, with those that are there.
        q = np.vstack([p[:1], *(u + (v - u) * (np.arange(1, n + 1) / n)[:, None] for u, v in zip(p, p[1:]) for n in [max(1, round(np.hypot(*(v - u))))])])
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
        run = np.gradient(q, axis=0)
        run /= np.maximum(np.hypot(*run.T), 1e-6)[:, None]
        k = tree.nearest(points(q))
        t = ((q - a[k]) * way[k]).sum(1)
        into = np.column_stack([-way[k][:, 1], way[k][:, 0]])
        far = ((q - a[k]) * into).sum(1)
        beside = (t > -0.1) & (t < np.hypot(*(b[k] - a[k]).T) + 0.1) & (abs((run * way[k]).sum(1)) > ALONG)
        short = np.where(beside & (far > -PAN), np.maximum(0, PAN + row[1] / 100 - far), 0)
        if (short > 0.02).sum() < 2:
            lines.append(row)
        elif s[-1] < SCRAP and (short > 0).mean() > 0.6:
            gone += 1
        else:
            # The way back to where it was is a gentle one.
            ease = short[None] - EASE * abs(s[:, None] - s[None])
            q = q + into[ease.argmax(1)] * np.maximum(0, ease.max(1))[:, None]
            q = np.round(get_coordinates(linestrings(q).simplify(0.01)) * 100).astype(int)
            lines.append([*row[:3], *q[0].tolist(), *np.diff(q, axis=0).ravel().tolist()])
            moved += 1
    if moved or gone:
        tile.t['paint']['lines'] = lines
        write(path, tile.t)
    return moved, gone


def coat(path, org, ground):
    """Puts another point into every line of paint where the asphalt rises over it. Gives back how many."""
    t = read(path)
    if not len(t['tri']) or not t['paint']['lines']:
        return 0
    v, y = t['v'], heights(t, org, ground)
    tree = STRtree(polygons(v[t['tri']]))

    def asphalt(p):
        k, q = tree.query(points(p), 'intersects')
        a, b, c = np.moveaxis(v[t['tri'][q]], 1, 0)
        cross = lambda m, n: m[:, 0] * n[:, 1] - m[:, 1] * n[:, 0]
        whole = cross(b - a, c - a)
        u, w = cross(p[k] - a, c - a) / whole, cross(b - a, p[k] - a) / whole
        out = np.full(len(p), np.nan)
        out[k] = ((1 - u - w)[:, None] * y[t['tri'][q]][:, :1] + u[:, None] * y[t['tri'][q]][:, 1:2] + w[:, None] * y[t['tri'][q]][:, 2:])[:, 0]
        return out

    count = 0
    open_rows = range(len(t['paint']['lines']))
    for _ in range(4):
        spots, where = [], []
        for r in open_rows:
            row = t['paint']['lines'][r]
            p = np.cumsum(np.reshape(row[3:], (-1, 2)), 0) / 100
            # A crossing lies on its two edges, any other line on its middle.
            sides = (-row[1] / 100, row[1] / 100) if row[1] > 40 else (0,)
            for k, (a, b) in enumerate(zip(p, p[1:])):
                long = np.hypot(*(b - a))
                if long < 0.3:
                    continue
                n = int(np.ceil(long / REACH))
                right = np.array([a[1] - b[1], b[0] - a[0]]) / long
                share = np.linspace(0, 1, n * 12 + 1)[:, None]
                for side in sides:
                    spots.append(a + (b - a) * share + right * side)
                    where.append((r, k, n))
        if not spots:
            break
        h = np.split(asphalt(np.vstack(spots)), np.cumsum([len(q) for q in spots])[:-1])
        more = {}
        for (r, k, n), here in zip(where, h):
            span = np.append(here[:-1].reshape(n, 12), here[12::12, None], 1)
            over = np.nan_to_num(span - span[:, :1] - (span[:, -1:] - span[:, :1]) * np.linspace(0, 1, 13))
            step = int(over.max(1).argmax())
            if over[step].max() > max(COAT, more.get((r, k), (0, 0))[0]):
                more[r, k] = over[step].max(), (step + over[step].argmax() / 12) / n
        if not more:
            break
        for (r, k), (_, share) in sorted(more.items(), reverse=True):
            row = t['paint']['lines'][r]
            i = 3 + 2 * (k + 1)
            dx, dz = row[i], row[i + 1]
            x, z = round(dx * share), round(dz * share)
            row[i:i + 2] = [x, z, dx - x, dz - z]
        open_rows = sorted({r for r, _ in more})
        count += len(more)
    if count:
        write(path, t)
    return count


def main():
    ground, freeway = town.Ground(), unary_union(town.freeway())
    before = after = added = edges = paint = gone = aside = scraps = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        for turn in range(12):
            tile = Tile(path)
            while (more := bend(tile, ground)):
                edges += more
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
        gone += trim(path, freeway)
        some, few = swept(path)
        aside, scraps = aside + some, scraps + few
        paint += coat(path, tile.org, ground)
    print(edges, 'points more on the edges')
    print(before, 'triangles had ground more than', LIMIT, 'm above them,', after, 'still have;', added, 'corners more')
    print(f'{gone:.0f} m of paint beside the asphalt gone,', paint, 'points more on lines of paint')
    print(aside, 'lines moved off a gutter,', scraps, 'were nothing else')


if __name__ == '__main__':
    main()
