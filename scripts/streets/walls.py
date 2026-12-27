"""Takes the asphalt out from under buildings that the survey of the streets did not know.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/walls.py      # after scripts/roofs/unseen.py

No open map shows the buildings of `scripts/roofs/unseen.json`, so the first survey paved through some of them. A
house gets a strip of garden round it, and a shop or a school stands right at the edge of its lot. Cars still park
under a roof on posts. It can be run again: then it finds nothing left to do.
"""
import json
import math
import sys
from pathlib import Path

from shapely.geometry import Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from medians import TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from town import open_roof  # noqa: E402

GARDEN = 1.0
"""Metres of ground round a house."""
EDGE = 0.15
LEAST = 2.0
"""Less asphalt than this many square metres is the end of a drive in front of a garage."""


def plan(fit):
    """What the wings of a building cover."""
    c, s = math.cos(fit['ang']), math.sin(fit['ang'])
    boxes = []
    for x, z, w, d, *_ in fit['W']:
        corners = [(x + i * w / 2, z + j * d / 2) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        boxes.append(Polygon([(fit['cx'] + u * c - v * s, fit['cz'] + u * s + v * c) for u, v in corners]))
    return unary_union(boxes)


def main():
    halls = json.loads((ROOT / 'public/data/halls.json').read_text())
    posts = {tuple(hall['at']) for hall in halls if open_roof(hall)}
    zones = []
    for fit in json.loads((ROOT / 'scripts/roofs/unseen.json').read_text()):
        if (round(fit['cx'], 1), round(fit['cz'], 1)) not in posts:
            zones.append((plan(fit), EDGE if fit['as'] == 'hall' else GARDEN))
    gone = 0
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        tile = Tile(path)
        road = tile.road()
        cut = [walls.buffer(edge, join_style='mitre') for walls, edge in zones if walls.intersects(tile.frame) and walls.intersection(road).area > LEAST]
        if not cut:
            continue
        cut = unary_union(cut)
        # What is left of a lot in a corner between two walls is no lot.
        rest = [g for g in parts(road.difference(cut)) if g.area < 12 and g.distance(cut) < 0.1]
        tile.shape(cut=unary_union([cut, *(g.buffer(0.05) for g in rest)]))
        tile.save()
        gone += road.area - tile.road().area
    print(f'{gone:.0f} m2 of asphalt taken out of buildings')


if __name__ == '__main__':
    main()
