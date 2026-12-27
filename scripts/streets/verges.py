"""How wide the two-lane roads out of town really are: where their asphalt ends, and the grass or the curb begins.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/verges.py bright.npy heights.npy     # reads the edges into verges.json, along the lines of twolane.json
    python3 scripts/streets/verges.py                            # before marks.py: cuts the asphalt to them

The first survey often took the dusty shoulder of a country road for asphalt, and under trees it guessed. So these roads
came out up to four metres too wide, with edges that swing to and fro, and in some bends the asphalt stopped short of a
lane. In the scan asphalt is dark and earth is bright, wherever the ground lies open. Averaged over twelve metres of road
that shows where one ends and the other begins, and a curb shows as a step in the ground.

Only what is clearly wrong is changed: asphalt that goes more than half a metre too far, and asphalt that does not reach
the white line. Where a side street, a lot or a drive comes in, the edge swings out to meet it. It can be run again: then
it finds nothing to do. In `verges.json` there is a number for every metre of the yellow line, how far the asphalt goes to
the left and to the right of it in decimetres, and from where to where a curb stands. `bright.npy` is the same as for
twolane.py, and `heights.npy` holds the heights of the same points.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, uniform_filter1d
from shapely import STRtree, contains_xy
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import CURB, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from strips import spare  # noqa: E402
from twolane import ACROSS, EARTH, OFF, READ, SIDE, WHITE, Way, around, band, level, runs, shine, spot, through  # noqa: E402

EDGES = Path(__file__).with_name('verges.json')
BEYOND = np.round(np.arange(-2.4, 5.61, ACROSS), 1)
"""Where the asphalt can end, in metres beyond the edge of the lane."""
LANE = 1.7
"""No lane is narrower than this."""
SEEN = 0.1
"""How much of the ground has to show between the leaves."""
HIDDEN = 60
"""Metres of curb that a tree or a parked car can hide."""
WIDER, NARROW = 0.6, 0.35
"""Asphalt may go this much too far, and has to go this far beyond the white line."""
SHOULDER = 1.2
"""Asphalt that is missing is laid this far beyond the white line at most."""
BLEND = 8
"""Metres over which an edge moves from where it was to where it should be."""
OPEN = 4.5
"""Asphalt that goes on for longer than this beyond the edge is a side street or a lot."""
FLARE, SWING = 0.5, 0.06
"""How many metres an edge swings out for every metre of road to meet it, and how many elsewhere."""
CORNER, MOUTH, SCRAP = 1, 4, 15
"""Metres of asphalt that stay beside a side street and where a drive comes in, and how many square metres are only a scrap."""
NOTCH = 0.8
"""Half as wide as the narrowest bay in the edge that is worth cutting."""
LEAST = 2
"""Square metres that are worth a change."""
THREAD = 0.2
"""Half as wide as the narrowest strip of asphalt, or of ground, that stays."""


def steps(way, heights):
    """How high the ground steps up at each place, when what goes on at the same slope is taken off: a curb, but not a bank."""
    total, count = way.look(heights, (1, 1e9))
    lane = np.abs(OFF) < 2.5
    n, k = count[:, lane].sum(1), np.arange(len(total))
    ground = np.interp(k, k[n > 0], (total[:, lane].sum(1) / np.maximum(n, 1))[n > 0])
    total, count = around(total - count * gaussian_filter1d(ground, 3)[:, None], count)
    a, b, c, d = (band(total, count, at - wide, at + wide, 2) for at, wide in ((-1, 0.2), (-0.3, 0.1), (0.3, 0.1), (1, 0.2)))
    return uniform_filter1d(np.nan_to_num((c - b) - 0.43 * ((d - c) + (b - a))), 5, axis=0)


def edge(scan, ground, line, side):
    """Where the asphalt ends on one side, and whether a curb stands there."""
    total, count, lanes, bold = scan
    n, k = len(line), np.arange(len(line))
    fill = uniform_filter1d(uniform_filter1d(count.astype(float), 12, axis=0), 3, axis=1) / 4
    # The paint itself is bright too.
    paint = (np.abs(OFF[None] - line[:, None]) < 0.31) & (uniform_filter1d(bold[k, spot(line)].clip(-0.8, 2.5), 15) > 0.3)[:, None]
    total, count = around(np.where(paint, 0, total), np.where(paint, 0, count))
    off = line[:, None] + side * BEYOND[None]
    look = lambda a: a[k[:, None], spot(off)]
    rise = np.nan_to_num(look(band(total, count, side * 0.15, side * 1.2) - band(total, count, side * -1.2, side * -0.15))) / 1000
    here = look(band(total, count, -0.1, 0.1, 2)) - lanes[:, None] - EARTH
    # Under a thick tree the scan has few points, and those are dark on any ground.
    sure = np.where(np.isfinite(here) & (np.abs(off) < SIDE - 0.5), ((look(fill) - 0.08) / 0.06).clip(0, 1), 0)
    here = np.nan_to_num(here) / 1000
    earth, asphalt = 0.5 * here.clip(0, 4) * sure, 0.35 * (-here).clip(0, 3) * sure
    inside = np.cumsum(earth, 1) - earth
    rest = np.pad(np.cumsum(asphalt[:, ::-1], 1)[:, ::-1], ((0, 0), (0, 20)))
    outside = rest[:, :-20] - rest[:, 20:] + 0.08 * np.abs(BEYOND - 0.4)
    plain = inside - 0.7 * rise.clip(-1, 4) + outside
    step = side * look(ground)
    step = np.where(step >= np.maximum(np.roll(step, 1, 1), np.roll(step, -1, 1)) - 1e-9, step, 0.6 * step)
    # In front of a curb there may be a gutter.
    curb = np.pad(inside, ((0, 0), (7, 0)))[:, :-7] - 5 * ((step - 0.03) / 0.05).clip(-0.5, 1.2) + 0.5 * outside
    cost = np.where(side * off < LANE, 999, np.minimum(plain, curb))
    at = through(cost, [((a,), 0.8 * abs(a)) for a in range(-6, 7)])[:, 0]
    kerb = uniform_filter1d(((curb[k, at] < plain[k, at]) & (step[k, at] > 0.05)).astype(float), 9) > 0.5
    end = BEYOND[at]
    # Where hardly a point comes through the trees, the shoulder goes on as wide as before and after.
    reach = (BEYOND[None] > 0.2) & (BEYOND[None] < np.maximum(end, 1)[:, None] + 0.4)
    seen = np.zeros(n, bool)
    for a, b in runs(uniform_filter1d((look(fill) * reach).sum(1) / reach.sum(1), 5) > SEEN, 0, 6):
        seen[a:b] = True
    if seen.any():
        end, kerb = np.interp(k, k[seen], end[seen]), kerb & seen
    found = runs(kerb, 4, 8)
    for (_, a), (b, _) in zip(found, found[1:]):
        # A curb that ends and goes on at the same distance was hidden in between.
        if b - a < HIDDEN and abs(end[a - 1] - end[b]) < 0.6:
            straight = np.linspace(end[a - 1], end[b], b - a)
            kerb[a:b] |= end[a:b] < straight + 0.5
            end[a:b] = np.maximum(end[a:b], straight)
    return gaussian_filter1d(line + side * end, 1.5), kerb


def strand(row):
    """A line of the files."""
    return LineString(np.reshape(row, (-1, 2)))


def aside(way, line):
    """How far right of a road another line runs."""
    q = np.array([line.interpolate(line.project(Point(p))).coords[0] for p in way.p])
    return ((q - way.p) * way.right).sum(1)


def measure(bright, heights):
    rows = []
    for row in json.loads(READ.read_text()):
        way = Way(strand(row['middle']))
        total, count = way.look(bright)
        left, right = aside(way, strand(row['left'])), aside(way, strand(row['right']))
        scan = total, count, level(total, count, left, right), shine(total, count)[0]
        ground = steps(way, heights)
        out = {'road': row['road']}
        for name, line, side in (('left', left, -1), ('right', right, 1)):
            off, kerb = edge(scan, ground, line, side)
            out[name] = np.round(side * off * 10).astype(int).tolist()
            out[name + ' curb'] = [v for a, b in runs(kerb, 4, 8) for v in (int(a), int(b))]
        rows.append(out)
    EDGES.write_text('[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in rows) + '\n]\n')
    print(len(rows), 'stretches,', sum(len(r['left']) for r in rows), 'm')


def ends(way):
    """Where the asphalt of the game ends on both sides, going out from the yellow line."""
    q = way.p[:, None] + way.right[:, None] * OFF[None, :, None]
    on, middle, out = town.off_street(q[..., 0], q[..., 1], open_air=True) <= 0, len(OFF) // 2, []
    for side in (-1, 1):
        row = on[:, middle::side]
        out.append(side * np.where(row.all(1), SIDE, np.argmin(row, 1) * ACROSS))
    return out


def eased(v, by, far=12):
    """The lowest edge that lies outside another one all along and never swings faster than this."""
    pad = np.pad(v, far, mode='edge')
    return np.max([pad[far + r:len(v) + far + r] - by * abs(r) for r in range(-far, far + 1)], 0)


def wanted(now, edge, line):
    """Where one side should end, all of it in metres away from the yellow line."""
    k, line = np.arange(len(now)), line.copy()
    # Where the paint has worn off, the lane is as wide as before and after.
    for a, b in runs(np.isnan(line)):
        if a and b < len(line) and b - a < HIDDEN:
            line[a:b] = np.interp(k[a:b], [a - 1, b], [line[a - 1], line[b]])
    least = np.where(np.isfinite(line), line + NARROW, 0)
    real = np.maximum(edge, eased(least, SWING))
    # No more is paved than a lane and its shoulder.
    most = eased(np.fmax(line + SHOULDER, 3), SWING)
    real = np.where(real > now, np.maximum(now, np.minimum(real, most)), real)
    far, mouth = now - real, np.zeros(len(now), bool)
    for a, b in runs(far > OPEN):
        mouth[a:b] = now[a:b].max() > SIDE - 0.3
    wrong = ~mouth & ((far > WIDER) | (far < -WIDER) | (now < least - 0.1))
    # What lies between two wrong places goes along, and the change begins and ends little by little.
    share = np.zeros(len(now))
    for a, b in runs(wrong, 2 * BLEND):
        share = np.maximum(share, 1 - np.maximum(np.maximum(a - k, k - b + 1), 0) / BLEND)
    want = np.where(mouth, now, now + share * (real - now))
    return np.where(want < now, np.minimum(now, eased(want, FLARE)), want)


def zone(way, inner, outer, side):
    """The ground between two edges, as shapes, where there is any."""
    out = []
    for a, b in runs(np.abs(outer - inner) > 0.12, 2, 3):
        ring = np.vstack([way.at(side * inner)[a:b], way.at(side * outer)[a:b][::-1]])
        out += [g for g in parts(Polygon(ring).buffer(0)) if g.area > 0.5]
    return out


def lines():
    """The white lines of every road, as `marks.py` lays them."""
    return [[strand(line) for style, *line in row['lines'] if style == WHITE] for row in json.loads(READ.read_text())]


def beside(way, white, side):
    """How far from the yellow line the white one runs, where there is one."""
    out = np.full(len(way.p), np.nan)
    for line in white:
        off = side * aside(way, line)
        near = np.array([line.distance(Point(p)) for p in way.p])
        here = (off > 1.5) & (off < SIDE) & (np.abs(near - off) < 0.2)
        out[here] = off[here]
    return out


def thin(ground, near):
    """What of a shape is too narrow to stand by itself: the threads that cutting along an older edge leaves."""
    return ground.difference(ground.buffer(-THREAD, join_style='mitre').buffer(THREAD + 0.02, join_style='mitre')).intersection(near)


def joined(road, less, middles):
    """The same cut, but a side street or a drive that comes in at a slant stays joined to the road. Scraps go too."""
    for g in parts(road.difference(less)):
        if g.distance(less) < 0.1 and not g.intersects(middles):
            less = less.union(g.buffer(0.03)) if g.area < SCRAP else less.difference(g.buffer(MOUTH))
    return less


def plan():
    """What to pave and what to take away along all the roads, and where a curb stands."""
    cut, add, curbs = [], [], []
    streets = [(r['n'], LineString(r['p']).buffer(r['w'] / 2 + CORNER)) for r in town.roads() if not r['path'] and not r['over']]
    tree = STRtree([shape for _, shape in streets])
    for row, road, white in zip(json.loads(EDGES.read_text()), json.loads(READ.read_text()), lines()):
        way = Way(strand(road['middle']))
        for name, side, now in zip(('left', 'right'), (-1, 1), ends(way)):
            now = side * now
            want = wanted(now, np.array(row[name]) / 10, beside(way, white, side))
            # A little over the old edge, so that nothing is left of it.
            for g in zone(way, want, np.where(want < now - 0.1, now + 0.4, want), side):
                cut.append(g.difference(unary_union([streets[k][1] for k in tree.query(g) if streets[k][0] != row['road']])))
            add += zone(way, np.where(want > now + 0.05, now - 0.4, want), want, side)
            for a, b in np.reshape(row[name + ' curb'], (-1, 2)):
                curbs.append(LineString(way.at(side * want)[a:b + 1]))
    return unary_union(cut), unary_union(add), unary_union(curbs).buffer(0.4)


def pave(tiles, more):
    """Paves what is missing between the lines. Gives back how much that was."""
    on = 0
    for tile in tiles:
        road = tile.road()
        here = unary_union([g for g in parts(more.intersection(tile.frame)) if g.difference(road).area > 0.5])
        if here.is_empty:
            continue
        here = unary_union([here, thin(tile.frame.buffer(1).difference(road.union(here)), here.buffer(1)).buffer(0.03)])
        on += here.difference(road).area
        for g in parts(here):
            tile.shape(add=g, flag=None)
    return on


def clear(tiles, less, curbs, middles):
    """Takes away what goes too far. Gives back how much that was."""
    off = 0
    for tile in tiles:
        road = tile.road()
        real = lambda zone: unary_union([g for g in parts(zone) if g.intersection(road).area > LEAST])
        here = joined(road, real(less.intersection(tile.frame)), middles)
        rest = road.difference(here)
        here = real(here.difference(rest.buffer(NOTCH).buffer(-NOTCH)))
        if here.is_empty:
            continue
        here = unary_union([here, thin(road.difference(here), here.buffer(1)).buffer(0.03)])
        off += here.intersection(road).area
        spare(tile, here)
        tile.shape(cut=here, flag=lambda q: np.where(contains_xy(curbs, *q.T), CURB, 0))
    return off


def main():
    middles = unary_union([strand(road['middle']) for road in json.loads(READ.read_text())])
    on, off, touched = 0, 0, set()
    # What is missing comes first, and what goes too far only shows when that is there.
    while True:
        tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
        less, more, curbs = plan()
        paved = pave(tiles, more)
        gone = 0 if paved else clear(tiles, less, curbs, middles)
        touched |= {t.path for t in tiles if t.save()}
        if not paved and not gone:
            break
        on, off = on + paved, off + gone
        town.asphalt.cache_clear()
        town._clearance.cache_clear()
    print(f'{on:.0f} m2 more asphalt under the lines, {off:.0f} m2 off the verges')
    print(len(touched), 'tiles changed')


if __name__ == '__main__':
    if len(sys.argv) > 1:
        measure(*(np.load(p, mmap_mode='r') for p in sys.argv[1:3]))
    else:
        main()
