"""Traffic islands and medians, traced again from the height of the road.

    pip install numpy opencv-python-headless scipy shapely triangle pillow
    python3 scripts/streets/islands.py heights.npy ortho_2018.png ortho_2021.png

The first survey drew a rectangle round whatever stood higher on the asphalt than the 3 m ground does. On a narrow
street that is the crown of the road itself, so almost 190 planted beds stood in streets where nobody ever
built one, and long medians came out in pieces. This measures against the asphalt around each spot instead. A real island
has a curb: the height jumps by a hand's breadth along its edge. Islands without one go, unless both photographs show
a bed, and the others get the outline the scan saw.

`heights.npy` is a picture of the ground points of the 2018 USGS 3DEP scan (`CA_NoCAL_Wildfires_B5b_2018`), four
pixels a metre from the map's north-west corner: metres above the sea, 0 where no point fell.
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import binary_fill_holes, gaussian_filter1d, median_filter
from shapely import (STRtree, boundary, box, contains_xy, distance, get_coordinates, line_interpolate_point,
                     maximum_inscribed_circle, points)
from shapely.affinity import rotate, scale, translate
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from medians import CURB, OX, OZ, SIDE, TILES  # noqa: E402
from patch import WALK, Tile, area, parts  # noqa: E402
from town import open_roof  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
R = 0.25
"""Metres a pixel of the heights."""
RISE = 0.05
"""A curb is at least this high."""
LARGEST = 400
"""Islands over this many square metres are blocks, and right as they are."""
PASS = 2.4
"""A car needs this much road beside an island."""
SHARP = 0.6
"""Of the rise over two metres across a curb, this much is in the middle one. The crown of a road rises evenly."""
WIDE = [0, 1.25, 1.5, 1.75, 2.25, 3, 4, 5]
"""The widths of a sidewalk that a tile can hold."""

# Sidewalks level with the parking lot behind them, which the heights cannot show: the side of the street, then the
# side of the lot. The lamps of Golden Gate Way stand on them, by the Park Theater.
STRIPS = [
    [(633.4, -420.9), (643.0, -414.9), (653.7, -407.9), (660.6, -403.2), (662.0, -405.2), (655.1, -409.9), (644.3, -416.9),
     (634.6, -423.2), (633.7, -422.7)],
    [(666.2, -400.0), (670.6, -398.0), (671.4, -400.6), (667.1, -402.2)],
]
# The concrete under the pumps on the plaza's corner, which is no part of the bed beside it.
PUMPS = Polygon([(624.9, -443.9), (633.2, -445.5), (636.9, -430.2), (632.6, -427.6), (627.2, -431.1)])
# Planted strips level with the road, which only the eye finds in the photographs.
LEVEL = [(1310, -640), (2425, 216), (-1728, -1965)]
ROOT = Path(__file__).resolve().parents[2]


def sheet(y, w, spots, sigma):
    """The height of the road at some pixels: a curved sheet laid through the asphalt round each."""
    n = int(3 * sigma) + 1
    d = np.arange(-n, n + 1) / sigma
    g = np.exp(-d * d / 2)
    k = [g * d**i for i in range(5)]
    terms = [(0, 0), (1, 0), (0, 1), (2, 0), (1, 1), (0, 2)]
    seen = {}

    def moment(a, name, i, j):
        if (name, i, j) not in seen:
            seen[name, i, j] = cv2.sepFilter2D(a, cv2.CV_64F, k[i], k[j])[spots]
        return seen[name, i, j]

    left = np.empty((int(spots.sum()), 6, 6))
    right = np.empty((len(left), 6, 1))
    for a, (i, j) in enumerate(terms):
        right[:, a, 0] = moment(y * w, 'y', i, j)
        for b, (p, q) in enumerate(terms):
            left[:, a, b] = moment(w, 'w', i + p, j + q)
    # Where there is little to go by, the sheet stays flat.
    left += np.diag([1e-6, 0.02, 0.02, 0.4, 0.4, 0.4]) + left[:, :1, :1] * np.diag([0, 1e-4, 1e-4, 2e-3, 2e-3, 2e-3])
    return np.linalg.solve(left, right)[:, 0, 0]


def trace(job):
    """What stands on the asphalt of one tile, as shapes on the map with the sides of its pixels."""
    path, heights = job
    tile = Tile(Path(path))
    around, grid = 12, int(SIDE / R)
    pad = int(around / R)
    i0, j0 = (int(round(v / R)) for v in tile.org - [OX, OZ])
    scan = np.load(heights, mmap_mode='r')
    y = np.zeros((grid + 2 * pad,) * 2)
    a, b = max(0, j0 - pad), max(0, i0 - pad)
    cut = np.asarray(scan[a:j0 + grid + pad, b:i0 + grid + pad], float)
    y[a - j0 + pad:a - j0 + pad + cut.shape[0], b - i0 + pad:b - i0 + pad + cut.shape[1]] = cut
    # The road with its islands, but not the blocks between the streets. Next door the tile's own asphalt is enough.
    road = np.zeros(y.shape, np.uint8)
    pixel = lambda c: np.round(((c - tile.org) / R + pad) * 16 - 8).astype(np.int32)
    for c, _, _ in sorted(tile.rings, key=lambda r: -abs(area(r[0]))):
        size = area(c)
        if size > 0 or -size > LARGEST:
            cv2.fillPoly(road, [pixel(c + tile.org)], 1 if size > 0 else 0, cv2.LINE_8, 4)
    if not road.any():
        return []
    known = y != 0
    base = y[known & (road > 0)].mean() if (known & (road > 0)).any() else 0
    # The sheet is worked out at half a metre.
    half = lambda v: v.reshape(v.shape[0] // 2, 2, -1, 2).sum((1, 3))
    count = half((known & (road > 0)).astype(float))
    low = np.where(count > 0, half(np.where(known & (road > 0), y - base, 0)) / np.maximum(count, 1), 0)
    spots = half(road.astype(float)) > 0
    w = (count > 0).astype(float)
    level = np.zeros(low.shape)
    for sigma in (8, 6, 4.4, 4.4):
        level[spots] = sheet(low, w, spots, sigma)
        rise = low - level
        w = ((count > 0) & (rise < 0.025) & (rise > -0.1)).astype(float)
    level = cv2.resize(level, y.shape[::-1], interpolation=cv2.INTER_LINEAR) + base
    soft = lambda v: cv2.GaussianBlur(v, (0, 0), 1)
    here = (known & (road > 0)).astype(float)
    rise = soft(np.where(here > 0, np.clip(y - level, -0.3, 0.6), 0)) / np.maximum(soft(here), 1e-3)
    up = (rise > RISE) & (soft(here) > 0.05) & (road > 0)
    disc = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1,) * 2)
    up = cv2.morphologyEx(up.astype(np.uint8), cv2.MORPH_CLOSE, disc(2))
    # Under a bush no point reached the ground. With raised ground on most sides it is raised too.
    n, blind, stats, _ = cv2.connectedComponentsWithStats((~known & (road > 0)).astype(np.uint8), connectivity=4)
    for k in np.flatnonzero(stats[:, 4] > 12)[1:]:
        x, z, wide, deep, _ = stats[k]
        here = np.s_[max(0, z - 2):z + deep + 2, max(0, x - 2):x + wide + 2]
        spot = (blind[here] == k).astype(np.uint8)
        rim = cv2.dilate(spot, disc(2)) > spot
        if up[here][rim].mean() > 0.6:
            up[here] |= spot
    up = binary_fill_holes(up).astype(np.uint8)
    up = cv2.morphologyEx(up, cv2.MORPH_OPEN, disc(1))[pad:-pad, pad:-pad]
    out = []
    n, label, stats, _ = cv2.connectedComponentsWithStats(up, connectivity=4)
    for k in range(1, n):
        x, z, wide, deep, size = stats[k]
        seam = x == 0 or z == 0 or x + wide == grid or z + deep == grid
        if size * R * R < (0.3 if seam else 2):
            continue
        m = np.pad(label[z:z + deep, x:x + wide] == k, ((0, 0), (1, 1))).astype(np.int8)
        rows, at = np.nonzero(np.diff(m, axis=1))
        rows, start, stop = rows[::2] + z, at[::2] + x, at[1::2] + x
        px = lambda i: tile.org[0] + i * R
        pz = lambda j: tile.org[1] + j * R
        out.append(unary_union(box(px(start), pz(rows), px(stop), pz(rows + 1))))
    return out


def step(shape, scan):
    """How the height jumps along the edge of a shape: how much of it has a curb, the usual jump, and how sudden that is."""
    x0, z0, x1, z1 = shape.bounds
    i0, j0 = max(0, int((x0 - OX) / R) - 10), max(0, int((z0 - OZ) / R) - 10)
    y = np.asarray(scan[j0:int((z1 - OZ) / R) + 11, i0:int((x1 - OX) / R) + 11], np.float32)
    known = (y != 0).astype(np.float32)
    if known.sum() < 20:
        return 0, 0, 0
    base = y[known > 0].mean()
    soft = lambda v: cv2.GaussianBlur(v, (0, 0), 0.9)
    much = soft(known)
    y = soft(np.where(known > 0, y - base, 0)) / np.maximum(much, 1e-3)
    y[much < 0.04] = np.nan
    line = shape.exterior
    s = np.arange(0, line.length, 0.5)
    a = get_coordinates(line_interpolate_point(line, s))
    e = get_coordinates(line_interpolate_point(line, (s + 0.6) % line.length)) - get_coordinates(line_interpolate_point(line, (s - 0.6) % line.length))
    n = np.column_stack([e[:, 1], -e[:, 0]]) / np.maximum(np.hypot(*e.T), 1e-6)[:, None]
    if contains_xy(shape, *(a + n * 0.2).T).mean() > 0.5:
        n = -n

    def look(far):
        i, j = ((a + n * far - [OX, OZ]) / R).astype(int).T
        return y[np.clip(j - j0, 0, y.shape[0] - 1), np.clip(i - i0, 0, y.shape[1] - 1)]

    jump, far = look(-0.5) - look(0.5), look(-1) - look(1)
    ok = np.isfinite(jump)
    if ok.mean() < 0.5 or ok.sum() < 4:
        return 0, 0, 0
    share, usual = (jump[ok] > RISE).mean(), np.median(jump[ok])
    both = ok & np.isfinite(far)
    # Narrow islands fall off again within the metre, so theirs is never less sharp.
    sharp = usual / max(np.median(far[both]), 0.01) if both.sum() > 3 else 1
    return share, usual, sharp


def proof(shape, scan, raised):
    """How much of an island the scan saw, and how much of it stands above the road."""
    x, z = (np.arange(a + 0.5, b + 1) for a, b in zip(np.floor(shape.bounds[:2]), shape.bounds[2:]))
    x, z = (v.ravel() for v in np.meshgrid(x, z))
    inside = contains_xy(shape, x, z)
    i, j = ((np.column_stack([x, z])[inside] - [OX, OZ]) / R).astype(int).T
    saw = [np.any(scan[max(0, b - 2):b + 2, max(0, a - 2):a + 2]) for a, b in zip(i, j)]
    up = unary_union([raised.geometries[k] for k in raised.query(shape, predicate='intersects')])
    return np.mean(saw) if saw else 0, up.intersection(shape).area / shape.area


def even(v, soft):
    """A side of a median without its bumps."""
    n = min(len(v) - 1, 6)
    v = np.r_[np.full(n, v[:3].mean()), v, np.full(n, v[-3:].mean())]
    return gaussian_filter1d(median_filter(v, 5, mode='nearest'), soft)[n:-n]


def median(shape):
    """A long narrow island: two smooth sides and round ends. None if it is not one."""
    ring = np.array(shape.minimum_rotated_rectangle.exterior.coords)
    sides = np.diff(ring, axis=0)[:2]
    long = sides[np.hypot(*sides.T).argmax()]
    length = np.hypot(*long)
    wide = shape.area / length
    if length < 4 * wide or length < 6:
        return None
    u = long / length
    v = np.array([-u[1], u[0]])
    c = np.array(shape.centroid.coords[0])
    at = (get_coordinates(shape.exterior) - c) @ u
    s = np.linspace(at.min() + 0.4, at.max() - 0.4, max(6, int(np.ptp(at)) + 1))
    low, high, odd = np.empty(len(s)), np.empty(len(s)), 0
    for k, x in enumerate(s):
        cut = shape.intersection(LineString([c + u * x - v * 60, c + u * x + v * 60]))
        runs = [g for g in getattr(cut, 'geoms', [cut]) if g.length > 0]
        if not runs:
            return None
        run = max(runs, key=lambda g: g.length)
        low[k], high[k] = np.sort((get_coordinates(run) - c) @ v)[[0, -1]]
        odd += run.length < 0.7 * cut.length or run.length > 2 * wide
    # Two arms side by side, or a lump at one end, are no median.
    if odd > 0.2 * len(s):
        return None
    low, high = even(low, 2.5), even(high, 2.5)
    side = lambda t: c + u * s[:, None] + v * t[:, None]
    body = Polygon(np.vstack([side(low), side(high)[::-1]])).buffer(0)
    r = 0.45 * min(1.6, wide)
    return max(parts(body.buffer(-r, quad_segs=3).buffer(r, quad_segs=3)), key=lambda g: g.area, default=None)


def smooth(shape):
    """The outline without the steps of its pixels: straight where the curb is straight, round at its ends."""
    shape = max(parts(shape.buffer(-0.12).buffer(0.3).buffer(-0.18)), key=lambda g: g.area, default=shape)
    long = median(shape)
    if long:
        return long.simplify(0.05)
    frame = shape.minimum_rotated_rectangle
    if shape.area > 0.8 * frame.area:
        # A box, as wide and as long as the scan has it.
        whole = scale(frame, *[(shape.area / frame.area) ** 0.5] * 2)
    else:
        whole = shape.simplify(0.35)
    # Curbs are round at the corners.
    r = min(0.6, 0.8 * whole.area / whole.length)
    whole = max(parts(whole.buffer(-r, quad_segs=3).buffer(r, quad_segs=3)), key=lambda g: g.area, default=whole)
    return whole.simplify(0.05)


class Photo:
    """The two aerials: does something stand out from the asphalt round it?"""

    def __init__(self, files):
        self.files = [np.asarray(Image.open(f).convert('RGB')) for f in files]

    def look(self, shape):
        """For each year, how much its color differs from the road's, and how green it is."""
        x0, z0, x1, z1 = shape.bounds
        a, b = max(0, int(x0 - 4 - OX)), max(0, int(z0 - 4 - OZ))
        out = []
        for file in self.files:
            cut = file[b:int(z1 + 5 - OZ), a:int(x1 + 5 - OX)].astype(float)
            x, z = np.meshgrid(np.arange(cut.shape[1]) + a + 0.5 + OX, np.arange(cut.shape[0]) + b + 0.5 + OZ)
            inside = contains_xy(shape, x, z)
            far = distance(points(np.column_stack([x.ravel(), z.ravel()])), shape.exterior).reshape(x.shape)
            core = inside & (far > 0.45)
            if core.sum() < 2:
                core = far == np.where(inside, far, 0).max() if inside.any() else far == far.min()
            ring = ~inside & (far > 1) & (far < 3.6)
            c, r = np.median(cut[core], 0), np.median(cut[ring], 0)
            out.append((np.abs(c - r).mean(), c[1] - (c[0] + c[2]) / 2))
        return out


def flag(g):
    """An island with concrete from curb to curb."""
    inside = maximum_inscribed_circle(g).length
    return CURB | int(np.searchsorted(WIDE[1:], inside + 0.2).clip(0, 6) + 1) << 5


def clean(tile, isles):
    """No paint and no parked cars on the new islands."""
    paint, area_ = tile.t['paint'], unary_union(isles)
    on = lambda p, more=0: distance(points(np.reshape(p, (-1, 2)) + tile.org), area_) <= more
    before = [len(paint[k]) for k in ('lines', 'marks', 'cars')]
    lines = []
    for line in paint['lines']:
        c = np.cumsum(np.reshape(line[3:], (-1, 2)), 0)
        # A long line has few points, so it is asked every half metre.
        path = LineString(c / 100 + tile.org)
        left = path.difference(area_.buffer(0.1))
        if left.length > path.length - 0.3:
            lines.append(line)
            continue
        for g in getattr(left, 'geoms', [left]):
            if g.length > 2:
                q = np.round((get_coordinates(g) - tile.org) * 100).astype(int)
                lines.append([*line[:3], *q[0].tolist(), *np.diff(q, axis=0).ravel().tolist()])
    paint['lines'] = lines
    paint['marks'] = [m for m in paint['marks'] if not on(np.array(m[1:3]) / 100, 0.3)[0]]
    paint['cars'] = [m for m in paint['cars'] if not on(np.array(m[:2]) / 100, 0.6)[0]]
    for row in paint['stalls']:
        k = np.arange(len(row[6]))
        x, z = (row[0] + row[2] / 2) / 100 + row[4] / 1000 * k, (row[1] + row[3] / 2) / 100 + row[5] / 1000 * k
        row[6] = ''.join('0' if hit else was for was, hit in zip(row[6], on(np.column_stack([x, z]))))
    return [a - len(paint[k]) for a, k in zip(before, ('lines', 'marks', 'cars'))]


def main(heights, *photos):
    paths = sorted(TILES.glob('[0-9]*_[0-9]*.lft'))
    with ProcessPoolExecutor(4) as pool:
        found = [g for tile in pool.map(trace, [(str(p), heights) for p in paths]) for g in tile]
    # Pieces of one island on two tiles share the seam between them.
    found = [g for g in parts(unary_union(found)) if 2.5 < g.area < 900]
    print(len(found), 'things stand on the asphalt')
    scan, photo = np.load(heights, mmap_mode='r'), Photo(photos)
    tiles = [Tile(p) for p in paths]

    # Everything the streets end at: their own edges, and the blocks between them.
    edges, holes = [], []
    for tile in tiles:
        inner = tile.frame.buffer(-0.06)
        for k, (s, r) in enumerate(zip(tile.shapes(), tile.rings)):
            if area(r[0]) > 0 or s.area > LARGEST:
                edges.append(s.exterior.intersection(inner) if s.geom_type == 'Polygon' else boundary(s))
            else:
                holes.append((tile, k, s, bool((r[1] >> 5).any())))
    near = STRtree(edges)
    axes, lanes = [], []
    for row in json.loads((ROOT / 'public/data/roads.json').read_text()):
        line = LineString(np.cumsum(np.reshape(row['p'], (-1, 2)), 0) / 10)
        if row['t'] in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified'):
            axes.append(line)
        if row['t'] in ('tertiary', 'residential', 'unclassified', 'service'):
            lanes.append(line)
    streets, ways = STRtree(axes), STRtree(lanes)
    # Cars park under roofs on posts, where the scan saw no ground.
    decks = []
    for hall in json.loads((ROOT / 'public/data/halls.json').read_text()):
        if open_roof(hall):
            decks += [translate(rotate(box(*w[:4]), -hall['yaw'], (0, 0), True), *hall['at']) for w in hall['wings']]
    decks = unary_union(decks).buffer(1)

    def room(g):
        """The way from the edge of an island to what the street ends at: along all of it, and on its tighter side."""
        along = get_coordinates(line_interpolate_point(g.exterior, np.arange(0, g.length, 0.5)))
        free = near.query_nearest(points(along), return_distance=True, all_matches=False)[1]
        ring = np.diff(np.array(g.minimum_rotated_rectangle.exterior.coords), axis=0)[:2]
        u = ring[np.hypot(*ring.T).argmax()]
        side = (along - g.centroid.coords[0]) @ [-u[1], u[0]] > 0
        return free, min(np.percentile(free[k], 30) if k.any() else 0 for k in (side, ~side))

    def middle(g, far=0.3):
        return any(axes[k].distance(g) < far for k in streets.query(g.buffer(far + 0.2)))

    def blocks(g, free):
        """In the way: on the middle of a street, and no car could get past."""
        return middle(g) and np.percentile(free, 40) < PASS - 0.2

    def open_up(g):
        """An island a driveway runs across is two."""
        for k in ways.query(g, predicate='intersects'):
            over = lanes[k].intersection(g).length
            ends = distance(points(np.array(lanes[k].coords)[[0, -1]]), g)
            if 1 < over < 9 and g.length > 5 * over and ends.min() > 0:
                left = g.difference(lanes[k].buffer(PASS, cap_style='flat'))
                # Not one that runs along it.
                g = left if left.area > 0.5 * g.area else g
        return [q for q in parts(g) if q.area > 2.5]

    def verge(free):
        """The bank beside a street that was drawn too wide."""
        return (free < 0.8).mean() > 0.2

    real, sure = [], []
    for g in found:
        free, tight = room(g)
        if verge(free) or blocks(g, free):
            continue
        share, jump, sharp = step(g, scan)
        if share < 0.55 or jump < RISE:
            continue
        # What the first survey did not have must be clearer than what it had.
        clear = jump > 0.07 and share > 0.7 and g.area > (12 if middle(g) else 8) or jump > 0.1 and share > 0.85 and not middle(g) and g.area > 5
        clear &= tight > PASS and (sharp > SHARP or jump > 0.12)
        for q in open_up(smooth(g.difference(PUMPS))):
            # Without the notches that are too narrow for a curb.
            real.append(max(parts(q.buffer(1.2, quad_segs=3).buffer(-1.2, quad_segs=3).simplify(0.05)), key=lambda p: p.area))
            sure.append(clear and q.area > (0.8 if q.area < 30 else 0.55) * q.convex_hull.area)
    print(len(real), 'of them have a curb all round')

    tree, raised = STRtree(real), STRtree(found)
    used, bed, part = (np.zeros(len(real), bool) for _ in range(3))
    gone, kept, same = [], 0, 0
    for tile, k, s, walk in holes:
        free = room(s)[0] if s.geom_type == 'Polygon' else np.zeros(1)
        share, jump, _ = step(s, scan) if s.geom_type == 'Polygon' else (0, 0, 0)
        saw, up = proof(s, scan, raised)
        (c18, g18), (c21, g21) = photo.look(s)
        shown = min(c18, c21) > 9 or min(g18, g21) > (8 if min(c18, c21) > 6 else 10) or min(g18, g21) > 6 and max(g18, g21) > 12
        # Trucks may roll over the low ring of concrete round a roundabout's middle: that is no higher than a crown.
        ring = s.area > 150 and 4 * np.pi * s.area > 0.9 * s.length**2
        # An island that neither the scan nor the photographs deny stays.
        proven = share > 0.55 and jump > RISE or shown or up > 0.45 or saw < 0.6 and not decks.intersects(s)
        proven |= ring or any(s.distance(Point(p)) < 3 for p in LEVEL)
        fits = not verge(free) and not blocks(s, free)
        stands = proven and fits
        over = [q for q in tree.query(s) if real[q].intersection(s).area > 0.25 * min(s.area, real[q].area)]
        # A small island does not make a long hump one.
        over = [q for q in over if sure[q] or fits and real[q].area < 3 * s.area]
        if over:
            all_ = unary_union([real[q] for q in over])
            right = ring or share > 0.85 and jump > 0.07 and all_.area < 0.85 * s.area
            if not stands or all_.intersection(s).area > 0.45 * s.area and not right:
                gone.append((tile, k))
                for q in over:
                    used[q] = True
                    bed[q] |= not walk
                same += 1
                continue
            # Only a corner of it stood out in the scan.
            part[over] = True
        if stands:
            kept += 1
        else:
            gone.append((tile, k))
    take = used | (np.array(sure) & ~part)
    print(len(holes), 'islands before:', same, 'get the outline of the scan,', kept, 'stay as they are,', len(gone) - same, 'were never there')
    print((take & ~used).sum(), 'islands are new')
    for tile in tiles:
        lost = {k for t, k in gone if t is tile}
        if lost:
            tile.drop([k not in lost for k in range(len(tile.rings))])
    isles = [(g, CURB if planted else flag(g)) for g, planted, ok in zip(real, bed, take) if ok]
    # A gap keeps a strip from becoming one with the bed beside it.
    apart = unary_union([g for g, _ in isles]).buffer(0.4)
    isles += [(max(parts(Polygon(q).difference(apart)), key=lambda g: g.area), CURB | WALK) for q in STRIPS]
    swept = np.zeros(3, int)
    for tile in tiles:
        here = [(q, f) for g, f in isles if tile.frame.intersects(g) for q in parts(g.intersection(tile.frame))]
        for q, f in here:
            tile.shape(cut=q, flag=f)
        if here:
            swept += clean(tile, [q for q, _ in here])
    print('off the islands: %d lines, %d arrows and words, %d parked cars' % tuple(swept))
    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main(*sys.argv[1:])
