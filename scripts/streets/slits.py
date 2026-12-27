"""Closes the slits of asphalt between two islands, or between an island and the side of the street.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/slits.py          # after ramps.py, before middles.py

The edges of medians, sidewalks and streets come from different steps. Where two of them should have been one, a strip of
asphalt half a metre wide stayed between them, across the two halves of a median or behind the bed at the edge of a
lot. In the laser scan the ground goes on there. Whatever is too narrow to walk on is no asphalt here, and the edge runs
straight on past the place where it opened. An island that grew together is planted or paved as a whole. It can be run
again: then it finds next to nothing.
"""
import numpy as np
from shapely import distance, points
from shapely.geometry import Polygon
from shapely.ops import unary_union

from curbs import sink
from medians import CURB, SEAM, SIDE, TILES
from patch import Tile, area, parts
from strips import CONCRETE, LARGEST

WIDE, LONG, LEAST = 0.9, 0.5, 0.02
"""Metres and square metres. Asphalt narrower than this is a slit if it is at least so long and so large."""
MOUTH, REACH = 1.8, 2.5
"""A slit is closed out to where it is this wide, but no further from it than that."""
BEND = 1.2
"""Metres. Corners of the edge so close to where a slit opened go."""


def narrow(road, wide):
    """What is no wider than this in some asphalt."""
    return parts(road.difference(road.buffer(-wide / 2, join_style='mitre').buffer(wide / 2 + 0.02, join_style='mitre')))


def slits(road):
    """The slits in some asphalt, each with the wider part in front of it."""
    found = [g for g in narrow(road, WIDE) if g.area > LEAST and g.length / 2 > LONG]
    for slit in found:
        front = [g.intersection(slit.buffer(REACH)) for g in narrow(road.intersection(slit.buffer(REACH * 3)), MOUTH)]
        yield unary_union([slit, *(g for f in front for g in parts(f) if g.distance(slit) < 0.05)]).buffer(0.03, join_style='mitre')


def straighten(tile, slit):
    """Takes the corners out of the edge where a slit opened."""
    mouth = slit.boundary.intersection(tile.road().buffer(0.05))
    if mouth.is_empty:
        return
    for k, (c, flags, curb) in enumerate(tile.rings):
        seam = (np.minimum(c, SIDE - c) < 0.05).any(1)
        keep = seam | (distance(points(c + tile.org), mouth) > BEND)
        if keep.all() or keep.sum() < 4:
            continue
        was, now = Polygon(c), Polygon(c[keep])
        # Not where that would cut off a piece of the street, or run through something else.
        if now.is_valid and was.is_valid and was.symmetric_difference(now).area < 6:
            tile.rings[k] = c[keep], flags[keep], curb[keep]
            tile.changed = True


def whole(tile, slit):
    """Gives an island that grew together one kind of border, that of the most of it. One point with a sidewalk keeps the rest from being planted."""
    for c, flags, curb in tile.rings:
        if not -LARGEST < area(c) < 0 or not Polygon(c + tile.org).buffer(0.1).intersects(slit):
            continue
        walk = flags >> 5 > 0
        side = np.hypot(*(c - np.roll(c, -1, 0)).T)
        side = (side + np.roll(side, 1)) / 2
        if walk.any() and not walk.all():
            flags[:] = flags & SEAM | (CONCRETE if side[walk].sum() > side.sum() / 2 else CURB)
            curb[:] = 15


def main():
    tiles = {p.stem: Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))}
    roads = {name: t.road() for name, t in tiles.items()}
    count = closed = changed = 0
    for name, tile in tiles.items():
        i, j = map(int, name.split('_'))
        # With a rim of the tiles around it, or every street would end in a slit at the seam.
        near = tile.frame.buffer(9, join_style='mitre')
        here = [roads[k].intersection(near) for k in (f'{i + a}_{j + b}' for a in (-1, 0, 1) for b in (-1, 0, 1)) if k in roads]
        for slit in slits(unary_union([g.buffer(0.005, join_style='mitre') for g in here])):
            part = tile.road().intersection(slit)
            if part.area < 0.05:
                continue
            count, closed = count + 1, closed + part.area
            tile.shape(cut=slit, flag=None)
            straighten(tile, slit)
            whole(tile, slit)
        if tile.save():
            sink(tile.path)
            changed += 1
    print(f'{count} slits closed, {closed:.0f} m2; {changed} tiles changed')


if __name__ == '__main__':
    main()
