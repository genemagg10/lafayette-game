"""Lays the side streets as wide as they are, and where they are.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/sides.py         # after gaps.py, before fronts.py

Most side streets run under trees. The first survey kept what it saw of them between the leaves: half the width, a bite
out of an edge, or nothing, and then it went by the line of the map, which in the hills lies up to eight metres beside
the road. So both edges of all 160 km were measured again in the 2018 scan, metre by metre, by what asphalt is and earth
is not, dark and flat to a centimetre, both edges at once and as calm as a street is. Half of them were right to 40 cm.
Where they were not, `sides.json` has the difference, after a look at every place that was not clear. Each row has the name
of the street, if it has one, and

- `paved` and `bare`, outlines of what is asphalt and of what is not,
- `like`, a place on the old edge on the same side of the street, just before or after. The new edge gets the curb and
  the sidewalk from there. Without it, it is like the old edge that is nearest.

Where the middle of a street moves, its traffic moves along. It can be run again: then it finds nothing to do.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from abreast import FILE, file  # noqa: E402
from clear import STREET, along, guess, stops  # noqa: E402
from medians import SEAM, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from strips import spare  # noqa: E402

SIDES = Path(__file__).with_name('sides.json')
LEAST = 1.3
"""Square metres that are worth a change."""
SCRAP = 12
"""A piece of asphalt that a cut leaves by itself goes too, if it has fewer square metres than this."""
NEAR = 9
"""Metres from the line of a street to what changed on it."""
ACROSS = np.arange(-14, 14.01, 0.25)
LANE = 3.1
"""A lane runs no further from the middle of the street than this."""


def outline(row, key):
    return unary_union([Polygon(ring).buffer(0) for ring in row.get(key, [])])


def edges(tiles):
    """The points on the edges of all streets, to look up the kind of edge near a place."""
    places = np.vstack([c + tile.org for tile in tiles for c, _, _ in tile.rings])
    flags = np.concatenate([f for tile in tiles for _, f, _ in tile.rings]) & ~SEAM
    tree = cKDTree(places)
    return lambda at: int(flags[tree.query(at)[1]])


def pave(tiles, row, kind):
    """Paves what a row says. Gives back how many square metres that were."""
    shape, flag, sum_ = outline(row, 'paved'), kind(row['like']) if 'like' in row else None, 0
    for tile in tiles:
        if not tile.frame.intersects(shape):
            continue
        more = shape.intersection(tile.frame).difference(tile.road())
        if more.area > LEAST:
            sum_ += more.area
            for g in parts(more):
                tile.shape(add=g.buffer(0.1, join_style='mitre'), flag=flag)
    return sum_


def clear(tiles, row, kind, paved):
    """Takes away what a row says, and the scraps that this leaves. Gives back how many square metres that were."""
    shape, flag, sum_ = outline(row, 'bare'), kind(row['like']) if 'like' in row else None, 0
    for tile in tiles:
        if not tile.frame.intersects(shape):
            continue
        road = tile.road()
        less = shape.intersection(road)
        if less.area > LEAST:
            scraps = [g for g in parts(road.difference(shape)) if g.area < SCRAP and g.distance(shape) < 0.1 and not g.intersects(paved)]
            sum_ += less.area
            spare(tile, shape)
            tile.shape(cut=unary_union([shape, *(g.buffer(0.03) for g in scraps)]), flag=flag)
    return sum_


def middles(line, changed):
    """Where the asphalt of a street has its middle at each stop, in metres right of its line, and how wide it is there."""
    length, at = along(line)
    d = stops(length)
    here, right = at(d)
    q = here[:, None] + right[:, None] * ACROSS[None, :, None]
    on = town.off_street(q[..., 0], q[..., 1], open_air=True) <= 0
    spot, wide = np.zeros(len(d)), np.zeros(len(d))
    for k, row in enumerate(on):
        if changed.distance(LineString([here[k], here[k] + right[k] * 0.1])) > NEAR:
            continue
        ends = np.flatnonzero(np.diff(np.r_[0, row.astype(int), 0]))
        spans = [(ACROSS[a], ACROSS[b - 1]) for a, b in zip(ends[::2], ends[1::2]) if b - a > 8]
        if spans:
            a, b = min(spans, key=lambda s: max(s[0], -s[1], 0))
            spot[k], wide[k] = (a + b) / 2, b - a
    return spot, wide


def drive(rows):
    """Keeps the traffic in the middle of its half of each street that changed."""
    roads, moved = json.loads(FILE.read_text()), 0
    changed = {}
    for row in rows:
        changed.setdefault(row['name'], []).append(outline(row, 'paved').union(outline(row, 'bare')))
    changed = {name: unary_union(shapes) for name, shapes in changed.items()}
    for road in roads:
        if road['n'] not in changed or road.get('o') or 'y' in road or not STREET.match(road['t']):
            continue
        line = np.cumsum(np.array(road['p'], float).reshape(-1, 2), 0) / 10
        if len(line) < 2 or LineString(line).length < 12 or LineString(line).distance(changed[road['n']]) > NEAR:
            continue
        spot, wide = middles(line, changed[road['n']])
        # Where a side street or a lot comes in, the asphalt has no middle.
        sure = (wide > 0) & (wide < 1.35 * np.median(wide[wide > 0])) if wide.any() else wide > 0
        if sure.sum() < 2:
            continue
        old = np.array(road['l'], float).reshape(4, -1) / 10 if 'l' in road else np.repeat(np.array(guess(road), float)[:, None], len(wide), 1)
        if old.shape[1] != len(wide):
            continue
        off = np.minimum(LANE, wide / 4)
        new = np.array([file(o, v, sure) for o, v in zip(old, (spot + off, spot + off, off - spot, off - spot))])
        if np.abs(new - old).max() > 0.3:
            road['l'], moved = [int(v) for v in np.round(new * 10).ravel()], moved + 1
    FILE.write_text(json.dumps(roads, separators=(',', ':')))
    print(moved, 'stretches of street with their traffic moved')


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    rows, kind = json.loads(SIDES.read_text()), edges(tiles)
    on = [pave(tiles, row, kind) for row in rows]
    paved = unary_union([outline(row, 'paved') for row in rows])
    off = [clear(tiles, row, kind, paved) for row in rows]
    print(f'{sum(on):.0f} m2 paved, {sum(off):.0f} m2 cleared')
    print(sum(tile.save() for tile in tiles), 'tiles changed')
    # Traffic that has been put right already stays where it is.
    done = [row for row, more, less in zip(rows, on, off) if more or less]
    if done:
        town.asphalt.cache_clear()
        town._clearance.cache_clear()
        drive(done)


if __name__ == '__main__':
    main()
