"""Puts a name sign wherever a street, a trail or a walk crosses a creek that has a name, in public/data/posts.json.

    pip install numpy scipy opencv-python-headless
    python3 scripts/streets/creeksigns.py            # safe to run again

The city's Creeks Committee chose 36 crossings for such signs, and a scout put up 21 of them beside walking paths
(lamorindaweekly.com, issues 1616 and 1803). Neither says which crossings or how the signs look, so where they stand
here is the best free spot beside each crossing. A row is x, z, the way the street runs in degrees, and the name.
"""

import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import PUBLIC, Ground, indoors, off_street, roads, trees  # noqa: E402

PIPE = 130
"""Metres a creek may be out of sight before it is another one."""
APART = 70
"""One sign is enough for crossings closer than this."""
CLEAR = 1.6
"""Metres to anything else on a post."""
UNFIT = [(305.6, -48.4), (2464.4, 1794.1)]
"""A driveway and a bank, which only the game knows about."""
PRIVATE = "Village Center"
"""The way through an office park, with sidewalks where a sign would stand."""
WALKS = ("path", "footway", "cycleway")
"""These count even without a name of their own."""


def decks():
    """Spots a metre apart all over the bridges of src/game/bridges.ts, and a step around them."""
    text = (PUBLIC.parent / "src/game/bridges.ts").read_text()
    for at, left, right in re.findall(r"at: \[([^]]*)\], left: \[(.*?)\]\], right: \[(.*?)\]\]", text):
        x, z, ux, uz = map(float, at.split(","))
        along, aside = np.array(json.loads(f"[{left}],{right}]]")).T
        for s in np.arange(along.min() - 1, along.max() + 1.5):
            for c in np.arange(aside.min() - 1, aside.max() + 1.5):
                yield x + ux * s - uz * c, z + uz * s + ux * c
    for line in re.findall(r"line: \[(\[.*?\])\], wide", text):
        line = np.array(json.loads(f"[{line}]"))
        for a, b in zip(line[:-1], line[1:]):
            side = np.array([a[1] - b[1], b[0] - a[0]]) / math.dist(a, b)
            for c in (-1, 1):
                yield from a + (b - a) * np.linspace(-0.1, 1.1, 40)[:, None] + side * c


def creeks():
    """Each creek with a name, piece by piece, and the straight way through the ground from one piece to the next."""
    rows = [(row["n"], np.array(row["p"]).reshape(-1, 4)) for row in json.loads((PUBLIC / "data/water.json").read_text())["creeks"] if row["n"]]
    for name, p in rows:
        yield name, p[:, :2], p[:, 3].max() / 2
        # It goes on ahead, and not where it came from.
        end, ahead = p[-1, :2], p[-1, :2] - p[max(-3, -len(p)), :2]
        rest = [q[0, :2] for other, q in rows if other == name and q is not p and (q[0, :2] - end) @ ahead > 0]
        if rest:
            start = min(rest, key=lambda start: math.dist(start, end))
            if math.dist(start, end) < PIPE:
                yield name, np.array([end, start]), p[-1, 3] / 2


def crossings(water):
    """Where they meet: the creek, the spot, the way the street runs there, and the row of the street."""
    for row in roads():
        if row["over"] or row["n"] == PRIVATE or row["t"].startswith("motorway") or not (row["n"] or row["t"] in WALKS):
            continue
        a, b = row["p"][:-1], row["p"][1:]
        low, high = row["p"].min(0), row["p"].max(0)
        for name, p, half in water:
            if (p.min(0) > high).any() or (p.max(0) < low).any():
                continue
            for c, d in zip(p[:-1], p[1:]):
                u, v, w = b - a, d - c, c - a
                turn = u[:, 0] * v[1] - u[:, 1] * v[0]
                turn = np.where(np.abs(turn) < 1e-9, 1e-9, turn)
                s = (w[:, 0] * v[1] - w[:, 1] * v[0]) / turn
                t = (w[:, 0] * u[:, 1] - w[:, 1] * u[:, 0]) / turn
                for k in np.flatnonzero((s >= 0) & (s < 1) & (t >= 0) & (t < 1)):
                    yield name, a[k] + u[k] * s[k], u[k] / math.hypot(*u[k]), half, row


def place(spot, way, half, row, beds, taken, ground):
    """The free place beside the street that is closest to the creek."""
    side = np.array([-way[1], way[0]])
    along, aside = np.meshgrid(np.arange(half + 2, half + 22), np.arange(row["w"] / 2 + 0.3, row["w"] / 2 + 9, 0.25))
    along, aside = np.concatenate([along * i for i in (1, -1, 1, -1)]).ravel(), np.concatenate([aside * j for j in (1, 1, -1, -1)]).ravel()
    at = np.round(spot + way * along[:, None] + side * aside[:, None], 1)
    edge = off_street(*at.T)
    # Not on an island: farther from the middle of the street the asphalt does not come back.
    beyond = off_street(*(at + side * np.sign(aside)[:, None] * 2.5).T)
    free = (edge >= 0.6) & (edge <= 2.4) & (beyond > 1.8) & (np.abs(ground.at(*at.T) - ground.at(*spot)) < 0.6)
    free &= (beds.query(at)[0] > half + 1.5) & (cKDTree(taken).query(at)[0] > CLEAR)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            free &= ~indoors(at[:, 0] + a, at[:, 1] + b)
    cost = np.where(free, np.abs(along) + 3 * np.abs(edge - 0.7), np.inf)
    k = int(cost.argmin())
    return at[k] if np.isfinite(cost[k]) else None


def main():
    file = PUBLIC / "data/posts.json"
    held = json.loads(file.read_text())
    fixtures = json.loads((PUBLIC / "data/fixtures.json").read_text())
    x, z, tall, _, _ = trees()
    taken = [np.stack([x, z], 1)]
    taken += [np.array([row[:2] for row in held[key]], float) for key in ("signals", "stops", "corners", "lamps", "seats", "pots")]
    taken.append(np.array([row[:2] for row in fixtures["stops"]], float))
    taken.append(np.array(fixtures["hydrants"]).reshape(-1, 2))
    taken += [np.array(line, float).reshape(-1, 3)[:, :2] for line in fixtures["lines"]]
    taken = np.concatenate([*taken, list(decks()), UNFIT])
    water, ground = list(creeks()), Ground()
    beds = cKDTree(np.concatenate([p[:-1] + (p[1:] - p[:-1]) * t for _, p, _ in water for t in np.linspace(0, 1, 5)[:, None]]))
    names = [name for name in held["names"] if not name.endswith(" Creek")]
    out, spots, bare = [], [], 0
    # Main streets first, so that they are the ones to keep their sign.
    rank = {"primary": 0, "secondary": 1, "tertiary": 2, "cycleway": 3}
    for name, spot, way, half, row in sorted(crossings(water), key=lambda c: rank.get(c[4]["t"], 4)):
        if any(other == name and math.dist(spot, there) < APART for other, there in spots):
            continue
        at = place(spot, way, half, row, beds, taken, ground)
        if at is None:
            bare += 1
            continue
        if name not in names:
            names.append(name)
        spots.append((name, spot))
        taken = np.concatenate([taken, at[None]])
        out.append([float(at[0]), float(at[1]), round(math.degrees(math.atan2(way[0], -way[1]))) % 360, names.index(name)])
    held["names"], held["creeks"] = names, out
    file.write_text(json.dumps(held, separators=(",", ":"), ensure_ascii=False))
    print(len(out), "signs at creeks,", bare, "crossings with no room for one")


if __name__ == "__main__":
    main()
