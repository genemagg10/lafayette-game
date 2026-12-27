"""
Adds the buildings that no open map shows to homes.json, and the wings that a building lacked to
homes.json, halls.json and shops.json. Takes out the trees that were their roofs.

  python3 bake_houses.py && python3 bake_downtown.py && python3 bake_halls.py && python3 unseen.py

unseen.json has them the way houses.py writes a fit, with `as`: a home, a wing of what it touches, or a
hall, which halls.txt names and bake_halls.py builds. They were found by looking for even roofs in the scan
over ground that was bare in the game. Those with `since` went up after the scan, in that year, and were read
off the photograph of 2021. What is there already is left alone, so this can run twice. A house that halls.txt
has a line for goes. Afterwards scripts/streets/walls.py takes the asphalt out of them, and clear.py moves the
real trees that stood in their walls.
"""

import json
import math
import sys

import numpy as np
from shapely import Point, box, contains_xy, transform
from shapely.ops import unary_union
from shapely.strtree import STRtree

from bake_halls import UNMAPPED, raised, write
from bake_houses import hall, packed, plan, row, turn
from where import DATA, ground
from town import open_roof

sys.path.append(str(UNMAPPED.parents[1] / 'forest'))
import gaps  # noqa: E402

HOMES = DATA / 'homes.json'
OTHERS = (DATA / 'halls.json', DATA / 'shops.json')
CROWN = 1.0
"""A tree that rises less than this many metres over the roof it stands in is the roof itself."""


def world(x, z, yaw, points):
    """From the frame of a row to the map."""
    c, s = math.cos(yaw), math.sin(yaw)
    u, v = np.asarray(points, float).T
    return np.stack([x + c * u + s * v, z - s * u + c * v], 1)


def wings(home):
    """The corners of the wings in a row of homes.json, in metres."""
    return [[v / 10 for v in home[i : i + 4]] for i in range(5, len(home) - 6, 7)]


def cover(x, z, yaw, boxes):
    return unary_union([transform(box(*b), lambda p: world(x, z, yaw, p)) for b in boxes])


def floor(home):
    """Where Homes.settle in src/game/homes.ts puts the floor of a house."""
    x, z, yaw = home[:3]
    plans = wings(home)
    spots = [(x0 + (x1 - x0) * u, z0 + (z1 - z0) * v) for x0, z0, x1, z1 in plans for u in (0, 0.5, 1) for v in (0, 0.5, 1)]
    under = ground(*world(x, z, yaw, spots).T)
    x0, _, x1, z1 = plans[0]
    door = ground(*world(x, z, yaw, [((x0 + x1) / 2, z1 + 0.5)])[0])
    low, high = under.min(), under.max()
    return float(min(high + 0.16, max(low + (high - low) * 0.66 + 0.16, door + 0.12)))


def house(f):
    """A row of homes.json with its eaves where the scan has them, however the ground lies."""
    U = plan(f)
    f = {**f, 'W': [list(w) for w in f['W']]}
    off = f['ref'] + 0.16 - floor(row(f, U))
    for w in f['W']:
        w[6] += off
    return row(f, U)


def turned(f, x, z, yaw):
    """The wings of a fit in the frame of the row they join: middle, size, slopes, pitch and eaves."""
    c, s = math.cos(yaw), math.sin(yaw)
    q = round((yaw + f['ang']) / (math.pi / 2)) % 4
    out = []
    for u, v, w, d, mask, pitch, eave, *rest in f['W']:
        wx, wz = f['cx'] + u * math.cos(f['ang']) - v * math.sin(f['ang']) - x, f['cz'] + u * math.sin(f['ang']) + v * math.cos(f['ang']) - z
        _, _, w, d, mask = turn(0, 0, w, d, int(mask), q)
        out.append([c * wx - s * wz, s * wx + c * wz, w, d, mask, pitch, eave, *rest])
    return out


def join(home, f):
    """The house with the wings of a fit added, or None if they lie on another level."""
    new = turned(f, *home[:3])
    was = floor(home)
    grown = home + [v for w in new for v in packed(*w)]
    now = floor(grown)
    for i in range(9, len(home), 7):
        grown[i] = round(grown[i] + (was - now) * 20)
    for i, w in enumerate(new):
        eave = f['ref'] + 0.16 + w[6] - now
        if eave < 1.7:
            return None
        grown[len(home) + 7 * i + 4] = round(max(2.05, eave) * 20)
    return grown if abs(was - now) < 0.7 else None


def top(f, x, z):
    """How high the roof of a fit is over a place, and -inf beside it."""
    c, s = math.cos(f['ang']), math.sin(f['ang'])
    u, v = (x - f['cx']) * c + (z - f['cz']) * s, (z - f['cz']) * c - (x - f['cx']) * s
    high = -math.inf
    for mx, mz, w, d, mask, pitch, eave in f['W']:
        sides = [mz + d / 2 - v, mx + w / 2 - u, v - (mz - d / 2), u - (mx - w / 2)]
        if min(sides) > -0.2:
            high = max(high, eave + pitch * max(0, min((far for i, far in enumerate(sides) if mask >> i & 1), default=0)))
    return f['ref'] + high


def fell(fits, shelters, new):
    """
    The survey of the trees took some of these roofs for crowns. What does grow through a roof on posts steps out from
    under it, if there is room. Where a building went up after the scan, the trees of the scan are gone.
    """
    trees, head = gaps.load()
    x, z, tall = trees['x'], trees['z'], trees['tall'] * gaps.TALL
    keep = np.ones(len(x), bool)
    moved = 0
    for f in new:
        keep &= ~contains_xy(plan(f).buffer(0.5), x, z)
    for f in fits + shelters:
        U = plan(f).buffer(0.2)
        x0, z0, x1, z1 = U.bounds
        near = np.where((x > x0) & (x < x1) & (z > z0) & (z < z1))[0]
        for i in near[contains_xy(U, x[near], z[near])]:
            keep[i] &= float(ground(x[i], z[i])) + tall[i] - top(f, x[i], z[i]) > CROWN
            if keep[i] and f in shelters:
                edge = U.boundary.interpolate(U.boundary.project(Point(x[i], z[i])))
                away = math.hypot(edge.x - x[i], edge.y - z[i]) or 1
                x[i], z[i] = edge.x + (edge.x - x[i]) / away * 0.5, edge.y + (edge.y - z[i]) / away * 0.5
                keep[i] = not any(contains_xy(plan(w).buffer(0.3), x[i], z[i]) for w in fits)
                moved += keep[i]
    if moved or not keep.all():
        gaps.save({key: value[keep] for key, value in trees.items()}, head)
    print(int((~keep).sum()), 'trees were roofs or had to go,', moved, 'grew through one')


def shelter(r):
    """A row of halls.json the way houses.py writes a fit."""
    parts = [[(x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, mask, pitch, eave] for x0, z0, x1, z1, eave, mask, pitch, _ in r['wings']]
    return {'cx': r['x'], 'cz': r['z'], 'ang': -r['yaw'], 'ref': r['y'], 'W': parts}


def main():
    found = json.loads(UNMAPPED.read_text())
    todo = [f for f in found if f['as'] != 'hall']
    homes = json.loads(HOMES.read_text())
    named = [h for h in homes if hall(cover(*h[:3], wings(h)), h[:2])]
    homes = [h for h in homes if h not in named]
    others = [json.loads(path.read_text()) for path in OTHERS]
    # Everything that stands already: which list, which row, and what it covers.
    built = [(homes, i, cover(*h[:3], wings(h))) for i, h in enumerate(homes)]
    built += [(rows, i, cover(r['x'], r['z'], r['yaw'], [w[:4] for w in r['wings']])) for rows in others for i, r in enumerate(rows) if not open_roof(r)]
    tree = STRtree([b[2] for b in built])
    count = {'named in halls.txt': len(named), 'there already': 0, 'homes': 0, 'wings of homes': 0, 'wings of others': 0, 'on another level': 0}
    for f in todo:
        U = plan(f)
        near = [built[i] for i in tree.query(U.buffer(2))]
        if sum(b[2].intersection(U).area for b in near) > U.area * 0.6:
            count['there already'] += 1
            continue
        rows, i, _ = max(near, key=lambda b: b[2].buffer(1.4).intersection(U).area) if f['as'] == 'wing' else (homes, None, None)
        if i is None:
            homes.append(house(f))
            count['homes'] += 1
        elif rows is homes:
            grown = join(homes[i], f)
            if grown:
                homes[i] = grown
                count['wings of homes'] += 1
            else:
                homes.append(house(f))
                count['on another level'] += 1
        else:
            r = rows[i]
            new = raised(f, r.get('look', ''))
            c, s = math.cos(r['yaw']), math.sin(r['yaw'])
            for x0, z0, x1, z1, eave, mask, pitch, rgb in new:
                part = {**f, 'W': [[(x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, mask, pitch, eave]]}
                u, v, w, d, mask, pitch, eave = turned(part, r['x'], r['z'], r['yaw'])[0]
                r['wings'].append([round(u - w / 2, 1), round(v - d / 2, 1), round(u + w / 2, 1), round(v + d / 2, 1), round(eave + f['ref'] - r['y'], 2), mask, pitch, rgb])
            count['wings of others'] += 1
    HOMES.write_text('[\n' + ',\n'.join(json.dumps(h, separators=(',', ':')) for h in homes) + '\n]\n')
    for path, rows in zip(OTHERS, others):
        write(path, rows)
    print(count, len(homes), 'homes', HOMES.stat().st_size // 1024, 'KB')
    walled, open_ = ([shelter(r) for r in others[0] if open_roof(r) == posts] for posts in (False, True))
    fell(todo + walled, open_, [f for f in found if 'since' in f])


if __name__ == '__main__':
    main()
