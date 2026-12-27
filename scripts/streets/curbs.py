"""The curbs of the side streets, with their gutters and sidewalks: where they really are, and none where there are none.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/curbs.py          # after sidewalks.py, before marks.py

The first survey put a curb wherever the ground beside the asphalt lay higher than the asphalt. In the hills it does so
on one side of nearly every road, and where a real curb stands it often looked like level ground. So bits of curb and
sidewalk came and went along roads that never had any, and whole neighborhoods with curbs were without.

A real curb is easy to tell once enough of the 2018 scan is looked at together: the road dips to its gutter, the
gutter is of bright concrete, the ground steps up 8 to 13 cm within half a metre, and behind that it goes on nearly
level. A bank has no gutter and does not stop rising. For every five metres of every edge the scan's own points within
20 m along it were laid on top of each other and compared with 154 places that were looked at one by one, and then street
by street, since a street is built with curbs from end to end or without. Some 50 km have one: the Campolindo streets,
Silver Springs, Murray Lane, Saint Francis Drive, Mosswood Drive. The roads in the hills have none.

The same picture shows the sidewalks. Behind the curb a walk is a level shelf a little over a metre wide, and then the
ground goes on up or down.

`curbs.json` has a row for each piece of curb: the street, `face`, the line of the curb's face with the road on its
right, x and z in metres, and `walk`, how wide the sidewalk behind it is. Without `walk` the edge keeps what it has.
A `path` is the edge of a road with a strip of asphalt to walk on beyond its white line. The asphalt goes on to the
face of the curb, because the game draws the gutter on it. Everywhere else on side streets and on drives curbs and
sidewalks go. The main roads and downtown were traced curb by curb before and only get what was missing, and so do
parking lots and islands. It can be run again: then there is nothing left to pave or to take away.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely import LineString, Polygon, STRtree
from shapely.ops import substring, unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import CURB, SEAM, TILES, read, write  # noqa: E402
from patch import WIDE, Tile, area, parts  # noqa: E402
from sidewalks import PATH, WIDE as USUAL  # noqa: E402
from twolane import READ  # noqa: E402

CURBS = Path(__file__).with_name('curbs.json')
TRACED = {
    'Mount Diablo Boulevard': (-9999, 9999), '1st Street': (-9999, 9999), '2nd Street': (-9999, 9999), '3rd Street': (-9999, 9999),
    'Lafayette Circle': (-9999, 9999), 'Golden Gate Way': (-9999, 9999), 'Bart Busway': (-9999, 9999), 'Bart Way': (-9999, 9999),
    'Hough Avenue': (-9999, 9999), 'Pleasant Hill Road': (-9999, 9999), 'Deer Hill Road': (-9999, 9999),
    'Moraga Road': (-9999, 300), 'Oak Hill Road': (-700, 9999), 'Dewing Avenue': (-9999, 0),
}
"""Streets that keep the curbs they have, and from where to where, north to south."""
INSIDE, OUTSIDE = 2.3, 1.2
"""How many metres before a curb are paved, and how many behind it are not."""
TAPER, LEAST = 4, 1
"""Where a curb ends, the asphalt goes back to its old edge over this many metres, by this many."""
PIECE = 25
"""Metres of curb that are laid at a time."""
HAIR = 0.15
"""Gaps and scraps up to twice this wide are left alone: the points of the file do not lie closer than half a metre."""
PASSES = 5
"""How often a tile is gone over at most."""
ON = 0.35
"""A point of the edge this close to a line of the file lies on it."""
MOUTH = 0.6
"""Asphalt that goes on behind a curb over more metres than this is a drive."""
NEAR, FAR = 4, 16
"""An edge this many metres further out than its road is wide belongs to it, and a corner or a round end this far from its line."""
STALL, SHOP = 25, 50
"""A lane this many metres away from any parking stall and any shop is somebody's drive."""
BLOCK = 2500
"""A hole in the asphalt with more square metres than this is a block of houses and not an island."""


def lots():
    """Every third parking stall, and the shops, schools and offices."""
    stalls = []
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        tile = Tile(path)
        for x, z, dx, dz, sx, sz, row in tile.t['paint']['stalls']:
            k = np.arange(0, len(row), 3)[:, None]
            stalls.append(tile.org + ([x, z] + k * [sx, sz]) / 100)
    halls = [(row['x'], row['z']) for name in ('halls', 'shops') for row in json.loads((town.PUBLIC / f'data/{name}.json').read_text())]
    return cKDTree(np.vstack(stalls)), cKDTree(halls)


class Side:
    """Tells which points of the edges belong to a side street or a drive."""

    def __init__(self):
        self.rows = [row for row in town.roads() if not row['path'] and len(row['p']) > 1]
        self.lines = np.array([LineString(row['p']) for row in self.rows])
        self.half = np.array([row['w'] / 2 for row in self.rows])
        self.tree = STRtree(self.lines)
        self.stalls, self.halls = lots()
        self.laid = {row['road'] for row in json.loads(READ.read_text())}

    def road(self, q):
        """The row of the road that each place lies on, or -1."""
        p = shapely.points(q)
        k, row = self.tree.query(p, 'dwithin', FAR)
        away = shapely.distance(p[k], self.lines[row])
        named = np.array([bool(self.rows[r]['n']) for r in row])
        # A corner or the round end of a court goes to the nearest street with a name.
        cost = np.where(away - self.half[row] < NEAR, away - self.half[row], np.where(named, 100 + away, 1e9))
        out = np.full(len(q), -1)
        for i in np.lexsort((-cost, k)):
            if cost[i] < 1e9:
                out[k[i]] = row[i]
        return out

    def mine(self, q):
        """Whether the curbs of a place are all in the file, and whether its walks were laid by `sidewalks.py`."""
        mine, laid = np.zeros(len(q), bool), np.zeros(len(q), bool)
        for i, r in enumerate(self.road(q)):
            if r < 0:
                continue
            name, z = self.rows[r]['n'], q[i, 1]
            if name:
                a, b = TRACED.get(name, (1, 0))
                mine[i], laid[i] = not a < z < b, name in self.laid
            else:
                mine[i] = self.stalls.query(q[i])[0] > STALL and self.halls.query(q[i])[0] > SHOP
        return mine, laid


def band(line, wide):
    """The strip beside a line, on its right if `wide` is positive. A line that comes back to its start would be filled if it were done whole."""
    # On the map z goes south, so what is left of a line for shapely is right of it.
    pieces = [substring(line, a, min(a + PIECE + 1, line.length)) for a in np.arange(0, line.length, PIECE)]
    return [piece.buffer(wide, single_sided=True) for piece in pieces if piece.length > 0.1]


def ends(line, road):
    """The wedges of asphalt beyond the two ends of a curb. Without them the edge would step in by a metre."""
    p = np.array(line.coords)
    out = []
    for at, along in ((p[0], p[0] - p[1]), (p[-1], p[-1] - p[-2])):
        along = along / np.hypot(*along)
        right = np.array([-along[1], along[0]]) * (1 if at is not p[0] else -1)
        wedge = Polygon([at, at + along * TAPER + right * LEAST, at + along * TAPER + right * INSIDE, at + right * INSIDE])
        if wedge.difference(road).area < TAPER * LEAST:
            out.append(wedge)
    return out


def pave(tile, lines):
    """Asphalt up to the face of each curb, and none behind it. Gives back how many square metres came and went."""
    road = tile.road()
    front = unary_union([strip for line in lines for strip in band(line, INSIDE) + ends(line, road)])
    back = unary_union([strip for line in lines for strip in band(line, -OUTSIDE)]).difference(front.buffer(0.01))
    more = [g for g in parts(front.intersection(tile.frame).difference(road)) if g.buffer(-HAIR).area > HAIR]
    if more:
        tile.shape(add=unary_union(parts(unary_union([g.buffer(0.05, join_style='mitre') for g in more]).intersection(front))), flag=None)
    beyond = road.difference(back).difference(front.buffer(0.02))
    less = [g for g in parts(road.intersection(back)) if g.buffer(-HAIR).area > HAIR and g.buffer(0.03).intersection(beyond).area < 0.03 * MOUTH]
    if less:
        tile.shape(cut=unary_union(less), flag=None)
    return sum(g.area for g in more), sum(g.area for g in less)


def mark(tile, old, faces, tree, side):
    """The flags of every point of the edges: a curb along the lines of the file, and none elsewhere on side streets."""
    before, was = old
    for n, (c, flags, low) in enumerate(tile.rings):
        q = c + tile.org
        new, sunk = flags.copy(), low.copy()
        if not -BLOCK < area(c) < 0:
            mine, laid = side.mine(q)
            # A sidewalk right beside the road has a curb.
            stays = laid & (flags >> 5 > 0) & (flags >> 2 & 7 == 0)
            new = np.where(mine, np.where(stays, flags, np.where(laid, flags & ~CURB, flags & SEAM)), flags)
        at, k = tree.query_nearest(shapely.points(q), max_distance=ON, all_matches=False)
        for i, row in zip(at, k):
            walk, path = faces[row].get('walk'), 'path' in faces[row]
            kind = was[before.query(q[i])[1]] & ~(CURB | SEAM) if walk is None else int(np.searchsorted(WIDE, walk)) << 5
            new[i] = flags[i] & SEAM | (PATH[0.1] << 2 | USUAL << 5 if path else CURB | kind)
        sunk = np.where(new & CURB != flags & CURB, np.where(new & CURB, 15, 0), low)
        if (new != flags).any() or (sunk != low).any():
            tile.rings[n], tile.changed = (c, new, sunk), True


def sink(path):
    """How far the asphalt inside lies below the ground: like the nearest points of its edge."""
    t = read(path)
    n = int(t['lens'].sum())
    if n == len(t['v']):
        return
    d, k = cKDTree(t['v'][:n]).query(t['v'][n:], k=min(6, n))
    w = 1 / (d + 0.5) ** 2
    low = np.round((t['curb'][k] * w).sum(1) / w.sum(1)).astype(t['curb'].dtype)
    if (low != t['curb'][n:]).any():
        t['curb'] = np.r_[t['curb'][:n], low]
        write(path, t)


def curbed(tiles):
    """Kilometres of edge with a curb, and with a sidewalk."""
    long = np.zeros(2)
    for tile in tiles:
        for c, f, _ in tile.rings:
            both, step = f & np.roll(f, -1), np.hypot(*(np.roll(c, -1, 0) - c).T)
            both = np.where(both & SEAM, 0, both)
            walk = np.minimum(f >> 5, np.roll(f, -1) >> 5) > 0
            long += step[both & CURB > 0].sum() / 1000, step[walk].sum() / 1000
    return long


def main():
    faces = json.loads(CURBS.read_text())
    lines = np.array([LineString(np.reshape(row.get('face') or row['path'], (-1, 2))) for row in faces])
    tree, side = STRtree(lines), Side()
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    had, on, off = curbed(tiles), 0, 0
    for tile in tiles:
        if not tile.rings:
            continue
        old = cKDTree(np.vstack([c + tile.org for c, _, _ in tile.rings])), np.concatenate([f for _, f, _ in tile.rings])
        here = [lines[k] for k in tree.query(tile.frame, 'dwithin', INSIDE) if 'face' in faces[k]]
        # Taking a scrap away can set another one free.
        for _ in range(PASSES if here else 0):
            more, less = pave(tile, here)
            on, off = on + more, off + less
            if not more + less:
                break
        mark(tile, old, faces, tree, side)
    print(f'{on:.0f} m2 paved up to a curb, {off:.0f} m2 taken away behind one')
    print('curbs %.1f km, before %.1f; sidewalks %.1f km, before %.1f' % (*np.stack([curbed(tiles), had], 1).ravel(),))
    changed = [tile for tile in tiles if tile.save()]
    for tile in tiles:
        sink(tile.path)
    print(len(changed), 'tiles changed')


if __name__ == '__main__':
    main()
