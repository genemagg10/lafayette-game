"""Anchors the wires that hold up the last pole of each line.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/fixtures/stays.py [homes.json]      # after aside.py; safe to run again

The pull of a line is held at both of its ends by a wire that runs down to an anchor in the ground, away from the
line. Where the scan found the poles, it did not see those. So they go where a crew could have put them: in bare
ground, off the street, the sidewalk, paths, creeks, walls and trunks, turned a little or closer to the pole if need
be, and so that nobody drives or walks into the low end of the wire. Where there is no such place, there is none, as
on streets where the last pole is just thicker. `homes.json` says where the drives and front walks of the houses run,
as [[x, z, [x, z, x, z, width, skew] or 0, [x, z, x, z, width] or 0, ...]]. The game lays those while it runs.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'scripts/streets'), str(ROOT / 'scripts')]
import town  # noqa: E402
from drape import BACKS  # noqa: E402
from medians import OX, OZ, SIDE, TILES, read, rings  # noqa: E402
from patch import WIDE  # noqa: E402

FILE = ROOT / 'public/data/fixtures.json'
WATER = ROOT / 'public/data/water.json'
LEADS = np.arange(4.2, 2.1, -0.2)
"""Metres from the pole to the anchor, the usual first."""
TURNS = np.radians([0, 6, -6, 12, -12, 18, -18, 24, -24, 30, -30, 36, -36])
STEEP = 0.5
"""A turn of a radian costs as much as this many metres of lead."""
BELOW = 0.7
"""The wire hangs on the pole this far below its top."""
CAR, HEAD = 4.6, 2.5
"""Metres of room under the wire over a street, and over a sidewalk, a path or a drive."""
EDGE, WALK, WALL, TRUNK, BANK = 0.55, 0.3, 0.4, 0.6, 1.2
"""Metres from the anchor to the edge of the asphalt, to where people walk, to a wall, a trunk and a creek."""


def paved():
    """The sidewalks and the paths of all tiles."""
    out = []
    for path in sorted(TILES.glob('[0-9]*_[0-9]*.lft')):
        tile, org = read(path), np.array([OX, OZ]) + np.array(list(map(int, path.stem.split('_')))) * SIDE
        for ring in rings(tile):
            a, flags = tile['v'][ring] + org, tile['flags'][ring]
            b, both = np.roll(a, -1, 0), (flags >> 5 > 0) & (np.roll(flags, -1) >> 5 > 0)
            way = b - a
            long = np.hypot(*way.T)
            both &= long > 0.01
            away = np.stack([way[:, 1], -way[:, 0]], 1)[both] / long[both, None]
            back, wide = BACKS[flags[both] >> 2 & 7][:, None], WIDE[flags[both] >> 5][:, None]
            a, b = a[both], b[both]
            out.append(shapely.polygons(np.stack([a + away * back, b + away * back, b + away * (back + wide), a + away * (back + wide)], 1)))
        for _, wide, *steps in tile['paint'].get('trails', []):
            p = np.cumsum(np.reshape(steps, (-1, 2)), 0) / 100 + org
            if len(p) > 1:
                out.append(shapely.buffer(shapely.linestrings([p]), wide / 160))
    return np.concatenate(out)


def drives(path):
    """The drives and front walks of the houses."""
    out = []
    for _, _, drive, walk, *_ in json.JSONDecoder().raw_decode(Path(path).read_text())[0]:
        for one in (drive, walk):
            if one and np.hypot(one[2] - one[0], one[3] - one[1]) > 0.1:
                out.append(shapely.buffer(shapely.linestrings([one[:2], one[2:4]]), one[4] / 2, cap_style='flat'))
    return out


class Ground:
    """What lies where, asked for many places at once."""

    def __init__(self, homes):
        # Loaded late: aside.py reads all tiles.
        from aside import Rim
        self.rim, self.height = Rim(), town.Ground()
        self.walks = shapely.STRtree([*paved(), *(drives(homes) if homes else [])])
        x, z, _, thick, _ = town.trees()
        self.trunks = shapely.STRtree(shapely.points(x, z))
        creeks = [np.reshape(row['p'], (-1, 4)) for row in json.loads(WATER.read_text())['creeks']]
        self.creeks = shapely.STRtree([shapely.buffer(shapely.linestrings(p[:, :2]), p[:, 3].max() / 2) for p in creeks if len(p) > 1])

    def clear(self, tree, p, room):
        """Whether each place is at least this far from everything in a tree."""
        near = tree.query(shapely.points(p), 'dwithin', room)[0]
        out = np.ones(len(p), bool)
        out[near] = False
        return out


def anchor(ground, pole, high, way):
    """The best place for the anchor of a pole that is pulled away from `way`, or nothing."""
    turn, lead = (q.ravel() for q in np.meshgrid(TURNS, LEADS))
    c, s = np.cos(turn), np.sin(turn)
    there = pole + np.stack([way[0] * c - way[1] * s, way[0] * s + way[1] * c], 1) * lead[:, None]
    ok = ground.rim.off(*there.T) > EDGE
    ok &= ground.clear(ground.walks, there, WALK) & ground.clear(ground.trunks, there, TRUNK) & ground.clear(ground.creeks, there, BANK)
    ok &= (town.off_walls(*there.T) > WALL) & ~town.indoors(*there.T)
    for k in np.flatnonzero(ok)[np.argsort((LEADS[0] - lead + abs(turn) / STEEP)[ok], kind='stable')]:
        # From the anchor up, as far as anything could run into it.
        share = np.linspace(0.02, 1, 40)[:, None]
        p = there[k] + (pole - there[k]) * share
        foot, top = ground.height.at(*there[k]), ground.height.at(*pole) + high - BELOW
        over = foot + (top - foot) * share[:, 0] - ground.height.at(*p.T)
        low = p[over < CAR]
        if (ground.rim.off(*low.T) < 0.1).any() or (over < 0.1).any():
            continue
        if ground.clear(ground.walks, p[over < HEAD], 0.05).all():
            return there[k]
    return None


def main():
    text = FILE.read_text()
    held = json.loads(text)
    ground, out, moved = Ground(sys.argv[1] if len(sys.argv) > 1 else None), [], 0
    for n, line in enumerate(held['lines']):
        p = np.reshape(line, (-1, 3))
        for end, (last, before) in enumerate(((p[0], p[1]), (p[-1], p[-2]))):
            way = (last - before)[:2] / np.hypot(*(last - before)[:2])
            at = anchor(ground, last[:2], last[2], way)
            if at is None:
                print('  no room at', *last[:2].tolist())
                continue
            out.append([n, end, *np.round(at, 1).tolist()])
            moved += np.hypot(*(at - last[:2] - way * LEADS[0])) > 0.1
    print(len(out), 'of', len(held['lines']) * 2, 'ends of a line have a stay;', moved, 'of them turned aside or closer to the pole')
    held['stays'] = out
    FILE.write_text(json.dumps(held, separators=(',', ':'), ensure_ascii=False) + '\n' * text.endswith('\n'))


if __name__ == '__main__':
    main()
