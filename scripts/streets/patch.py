"""Repairs to the edges of the streets, before the sidewalks are measured.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/patch.py

Where a ramp of the freeway comes down to a street, the two surveys left wedges of bare ground between their
asphalt: those are paved. Scraps of asphalt right beside the freeway, which were the shadows of trees, go. One
ramp gets the island at its foot, and the boulevard its edge by the community garden. It can be run again: then it
finds nothing left to do.
"""
import sys
from pathlib import Path

import numpy as np
import triangle
from scipy.spatial import cKDTree
from shapely import STRtree, boundary, buffer, distance, points, polygons, segmentize
from shapely.geometry import LinearRing, Point, Polygon, box
from shapely.ops import unary_union
from shapely.validation import explain_validity

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, OX, OZ, SEAM, SIDE, TILES, read, rings, write  # noqa: E402
from ramps import Ramps, carve  # noqa: E402

PLAIN = 128
"""How light asphalt is that nobody has measured."""
REACH = 2.4
"""Two edges closer together than twice this, in metres, with a street on one side and a ramp on the other, are one road."""
WEDGE = 20
"""Larger gaps than this many square metres are real islands."""
SCRAP = 130
WALK = 1 << 5
"""The narrowest sidewalk of the file: 1.25 m."""
WIDE = np.array([0, 1.25, 1.5, 1.75, 2.25, 3, 4, 5])
BACKS = np.array([0, 1, 1.5, 2, 2.75])
"""The widths of a sidewalk that the file knows, and how far it stands back from the curb."""
SAME = 0.3
"""Metres. An edge that moved by less than this keeps its sidewalk as it is."""

# The island with the signals where the ramp from the freeway meets Pleasant Hill Road, in three pieces with the
# crosswalk between them. The scan has it on the ramp's own pavement.
CORNER = [
    [(2585.7, -926.4), (2589.0, -926.6), (2589.2, -923.4), (2585.8, -923.3)],
    [(2590.6, -927), (2596.4, -928.3), (2596.7, -927.3), (2591.7, -923.6), (2590.8, -923.8)],
    [(2585.4, -921.8), (2589.0, -921.5), (2586.4, -918.3), (2585.4, -918.7)],
]

# By the community garden a big tree hides the edge of the boulevard, and the survey led it round the tree, up to the
# raised beds. The scan shows the white line and the shoulder on both sides of it. What lies behind that is no road.
GARDEN = [(-1511.5, -161.9), (-1500.1, -154.3), (-1489.5, -147.3), (-1481.3, -142.1), (-1472.1, -135.6), (-1463, -129.1),
          (-1456.6, -124.3), (-1452, -128), (-1470, -143), (-1487, -154), (-1505, -165)]


def area(c):
    x, z = c.T
    return (np.roll(x, 1) * z - x * np.roll(z, 1)).sum() / 2


def thin(c, held, least=0.5):
    """Which points of a new ring to keep: the held ones, and others that do not crowd them or each other."""
    ok = held.copy()
    n = len(c)
    start = int(np.argmax(held))
    last = c[start]
    for i in (np.arange(1, n) + start) % n:
        if not held[i]:
            after = c[(i + np.arange(1, 8)) % n][held[(i + np.arange(1, 8)) % n]]
            ok[i] = np.hypot(*(c[i] - last)) > least and (np.hypot(*(after - c[i]).T) > least).all()
        if ok[i]:
            last = c[i]
    return ok


def behind(flags, moved):
    """The flags of an edge that moved out by this many metres. What is left of its sidewalk lies right at the curb."""
    left = np.where(flags >> 5, BACKS[(flags >> 2 & 7).clip(0, 4)] + WIDE[flags >> 5], 0) - moved
    left = flags & CURB | (np.searchsorted(WIDE, left + 0.05, 'right') - 1).clip(0, 7) << 5
    return np.where(moved < SAME, flags & ~SEAM, left)


def parts(shape):
    return [g for g in getattr(shape, 'geoms', [shape]) if g.geom_type == 'Polygon' and not g.is_empty]


class Tile:
    """One tile of the streets, its rings as shapes on the map."""

    def __init__(self, path):
        self.path = path
        i, j = map(int, path.stem.split('_'))
        self.org = np.array([OX + i * SIDE, OZ + j * SIDE])
        self.frame = box(*self.org, *(self.org + SIDE))
        self.t = read(path)
        v, at = self.t['v'], list(rings(self.t))
        self.rings = [(v[r], self.t['flags'][r], self.t['curb'][r]) for r in at]
        self.changed = False

    def shapes(self):
        return [Polygon(c + self.org).buffer(0) for c, _, _ in self.rings]

    def road(self):
        """All of its asphalt."""
        shapes = self.shapes()
        out = [s for s, r in zip(shapes, self.rings) if area(r[0]) > 0]
        holes = [s for s, r in zip(shapes, self.rings) if area(r[0]) < 0]
        return unary_union([o.difference(unary_union([h for h in holes if h.area < o.area and h.intersects(o)])) for o in out])

    def drop(self, keep):
        rings = [r for r, k in zip(self.rings, keep) if k]
        self.changed |= len(rings) < len(self.rings)
        self.rings = rings

    def shape(self, add=None, cut=None, flag=0):
        """
        Asphalt added in one place or taken away in another. New points of the edge get this flag, that of the old
        edge if it is None, or what it says for places on the map if it is a function.
        """
        # The ground rises and falls along a straight edge, so that needs points too.
        change = segmentize(add or cut, 4).intersection(self.frame)
        if change.area < 0.05:
            return
        near = change.buffer(0.03)
        shapes = self.shapes()
        hit = [s.intersects(near) for s in shapes]
        way = [area(c) > 0 for c, _, _ in self.rings]
        # A hole that lies in a piece of asphalt which is itself in a hole is not met here.
        road = unary_union([s for s, h, w in zip(shapes, hit, way) if h and w])
        road = road.difference(unary_union([s for s, h, w in zip(shapes, hit, way) if h and not w]))
        road = road.union(change, grid_size=0.02) if add else road.difference(change, grid_size=0.02)
        # Where the tile has no asphalt yet, the edge is a plain curb.
        old = [r for r, h in zip(self.rings, hit) if h] or [(np.array([[-99.0, -99.0]]), np.array([CURB]), np.array([15]))]
        old = [np.concatenate(q) for q in zip(*old)]
        tree, edge = cKDTree(old[0]), unary_union([s.boundary for s, h in zip(shapes, hit) if h])
        fresh = []
        for g in parts(road):
            if g.area < 1:
                continue
            for ring, turn in ((g.exterior, 1), *((q, -1) for q in g.interiors if Polygon(q).area > 0.6)):
                c = np.round((np.array(ring.coords)[:-1] - self.org) * 50) / 50
                d, k = tree.query(c)
                same, seam = d < 0.011, (np.minimum(c, SIDE - c) < 0.05).any(1)
                # The next tile counts on the old points and on those at the seam.
                ok = thin(c, same | seam)
                c, k, same, seam = c[ok], k[ok], same[ok], seam[ok]
                if flag is None:
                    new, low = behind(old[1][k], distance(points(c + self.org), edge) if any(hit) else d[ok]), old[2][k]
                else:
                    new = flag(c + self.org) if callable(flag) else np.full(len(c), flag)
                    low = np.where(new & CURB, 15, 0)
                q = np.column_stack([c, np.where(same, old[1][k], new | seam * SEAM), np.where(same, old[2][k], low)])
                q = q if turn * area(c) > 0 else q[::-1]
                fresh.append((q[:, :2], q[:, 2].astype(int), q[:, 3].astype(int)))
        self.rings = [r for r, h in zip(self.rings, hit) if not h] + fresh
        self.changed = True

    def pinches(self):
        """Where two edges meet in a point. The mesher breaks on them."""
        lines = [LinearRing(c + self.org) for c, _, _ in self.rings]
        out = [lines[a].intersection(lines[b]).centroid for a, b in STRtree(lines).query(lines, predicate='intersects').T if a < b]
        for line in lines:
            if not line.is_simple:
                x, z = explain_validity(Polygon(line)).split('[')[1].rstrip(']').split()
                out.append(Point(float(x), float(z)))
        return out

    def save(self, more=()):
        """Meshes the asphalt inside its edges again. Its inner points stay where they are, and these places on the map join them."""
        if not self.changed and not len(more):
            return False
        for _ in range(5):
            if not (met := self.pinches()):
                break
            self.shape(cut=unary_union([p.buffer(0.5, quad_segs=2) for p in met]))
        # The mesher breaks on a point that comes twice in a row, too.
        self.rings = [tuple(q[(r[0] != np.roll(r[0], -1, 0)).any(1)] for q in r) for r in self.rings]
        t, org = self.t, self.org
        if not len(t['v']):
            t.update(v=np.full((4, 2), -99.0), edge=np.zeros(4, int), curb=np.zeros(4, int), tone=np.full(4, PLAIN))
        rim, flags, curb = (np.concatenate(q) for q in zip(*self.rings))
        lens = np.array([len(c) for c, _, _ in self.rings])
        first = np.r_[0, np.cumsum(lens)[:-1]]
        k = np.arange(len(rim))
        after = k + 1
        after[first + lens - 1] = first
        shapes = self.shapes()
        road = self.road()
        inner = np.vstack([t['v'][int(t['lens'].sum()):], *(np.round((q - org) * 50) / 50 for q in more)])
        inner = inner[distance(points(inner + org), road) < 1e-6]
        inner = inner[distance(points(inner + org), boundary(road)) > 0.3]
        # A point in every island: in its ring, on no asphalt.
        dry = [parts(s.difference(road)) for s, r in zip(shapes, self.rings) if area(r[0]) < 0]
        dry = [max(g, key=lambda q: q.area).representative_point().coords[0] for g in dry if g]
        mesh = dict(vertices=np.vstack([rim, inner]), segments=np.column_stack([k, after]))
        if dry:
            mesh['holes'] = np.array(dry) - org
        # Y keeps the edges as they are, because the neighbors in the file count on them.
        out = triangle.triangulate(mesh, 'pYYa22q12')
        p, tri = out['vertices'], out['triangles']
        assert np.allclose(p[:len(rim)], rim), 'the edge moved'
        p = np.vstack([rim, np.round(p[len(rim):] * 50) / 50])
        edge = np.minimum(np.round(distance(points(p + org), boundary(road)) * 20), 255)
        d, k = cKDTree(t['v']).query(p, k=4)
        # What `seams.py` found to be a corner of the other tile stays marked.
        edge[:len(rim)] = ((d[:, 0] < 0.005) & (t['edge'][k[:, 0]] == 1) & (k[:, 0] < t['lens'].sum()))[:len(rim)]
        w = 1 / (d + 0.05) ** 2
        tone = np.where(d[:, 0] < 0.005, t['tone'][k[:, 0]], np.round((t['tone'][k] * w).sum(1) / w.sum(1)))
        old = d[:, 0] < 0.005
        near = k[:, 0]
        d, k = cKDTree(rim).query(p, k=6)
        w = 1 / (d + 0.5) ** 2
        low = np.where(old, t['curb'][near], np.round((curb[k] * w).sum(1) / w.sum(1)))
        low[:len(rim)] = curb
        write(self.path, dict(v=p, lens=lens, edge=edge, curb=low, tone=tone, flags=flags, tri=tri, paint=t['paint']))
        return True


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    isle = [Polygon(q).buffer(-0.4).buffer(0.4, quad_segs=3) for q in CORNER]
    foot = unary_union(isle).convex_hull.buffer(0.9, quad_segs=2)
    if unary_union(polygons(Ramps().corners[:, :, :2])).intersection(unary_union(isle)).area > 1:
        carve(foot)
        for tile in tiles:
            if tile.frame.contains(foot):
                tile.shape(add=foot.buffer(0.06, join_style='mitre'))
                for q in isle:
                    tile.shape(cut=q, flag=CURB | 4 << 5)
    for tile in tiles:
        if tile.frame.contains(Polygon(GARDEN)) and tile.road().intersection(Polygon(GARDEN)).area > 3:
            tile.shape(cut=Polygon(GARDEN))
    ramps = unary_union(buffer(polygons(Ramps().corners[:, :, :2]), 0.01, quad_segs=1))
    around = ramps.buffer(12, quad_segs=2)

    scraps = 0
    for tile in tiles:
        keep = []
        for s, r in zip(tile.shapes(), tile.rings):
            lost = area(r[0]) > 0 and s.area < SCRAP and s.distance(ramps) < 1 and s.distance(tile.frame.exterior) > 0.06
            keep.append(not lost)
            scraps += lost
        tile.drop(keep)
    print(scraps, 'scraps beside the freeway are gone')

    road = unary_union([t.road().intersection(around) for t in tiles if t.frame.intersects(around)])
    both = unary_union([road, ramps])
    gaps = [g for g in parts(both.buffer(REACH).buffer(-REACH).difference(both.buffer(0.02)))
            if 0.6 < g.area < WEDGE and g.distance(road) < 0.05 and g.distance(ramps) < 0.05]
    for g in gaps:
        # It reaches a little over the edge of the street, so that the two become one.
        add = g.buffer(0.08, join_style='mitre').difference(ramps)
        print('  paved %.1f m2 at %.0f %.0f' % (g.area, *g.representative_point().coords[0]))
        for tile in tiles:
            if tile.frame.intersects(add):
                for q in parts(add):
                    tile.shape(add=q)

    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main()
