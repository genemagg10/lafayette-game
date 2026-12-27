"""Keeps the way clear: lanes on the asphalt, and trunks and poles out of lanes, trails and walls.

    pip install numpy opencv-python-headless scipy shapely triangle
    python3 scripts/streets/clear.py           # safe to run again after any change to streets or trees

A lane that was measured, or guessed from the width of its street, can run over a curb where the street
narrows. Each point of it moves sideways by as little as puts a car's width of asphalt around it, and the whole
lane stays on one side of a median. A trunk or a pole in the way of a car, or of a bike on a trail, steps to
the nearest free ground, and so does one that stands on asphalt where an island used to be, on the freeway, or
under a bridge that it is too tall for. The scan saw a tree by its top, and a top can lean over a roof: a trunk that
came up in a house steps out of it. A parked car goes where a trunk or a post is left standing in it. In `roads.json`
only `l` changes, so the list of walked streets stays good.
"""
import gzip
import json
import re
import struct
import sys
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree

sys.path.append(str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import OX, OZ, SIDE, TILES, read, write  # noqa: E402

DATA = town.PUBLIC / "data"
TREES = town.PUBLIC / "assets/forest/trees.lft"
# From the middle of a lane to the curb, where there is room.
CLEAR = 1.25
# What a car and a bike need on each side, bumper and elbows included.
CAR, BIKE = 1.15, 0.7
STREET = re.compile("^(primary|secondary|tertiary|residential|unclassified|living_street)$")
# Trunk radius against crown radius, as in src/game/forest.ts.
TRUNK = np.array([0.1, 0.062, 0.088, 0.11, 0])


def along(p):
    """How far each point is from the start, and a function from metres to places and the way right."""
    run = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]

    def at(d):
        k = np.clip(np.searchsorted(run, d, "right"), 1, len(run) - 1)
        t = (p[k] - p[k - 1]) / np.maximum(run[k] - run[k - 1], 1e-6)[:, None]
        return p[k - 1] + t * (d - run[k - 1])[:, None], np.stack([-t[:, 1], t[:, 0]], 1)

    return run[-1], at


def on_map(q, rim=8):
    return (q[..., 0] > town.WEST + rim) & (q[..., 0] < town.WEST + town.WIDE - rim) & (q[..., 1] > town.NORTH + rim) & (q[..., 1] < town.NORTH + town.DEEP - rim)


def stops(length):
    """A lane has a value every ten metres and one at the end."""
    return np.append(np.arange(0, length, 10.0)[: max(1, int(np.ceil(length / 10 - 1e-9)))], length)


def guess(row):
    """Where the game puts the lanes of a street that has none in the file, right of the way they go."""
    if row.get("o"):
        return [-1.6, 1.6] if row["w"] > 6.4 else [0, 0]
    return [min(3.1, max(1.55, row["w"] * 0.25))] * 4


def through(spots, d, at):
    """The cheapest way along a street, one spot at each point. It drives over no median and through no house."""
    total, back = spots[0][:, 1], []
    for i in range(1, len(spots)):
        u, v = spots[i - 1][:, 0], spots[i][:, 0]
        t = np.array([0.2, 0.35, 0.5, 0.65, 0.8])
        middle, right = at(d[i - 1] + (d[i] - d[i - 1]) * t)
        off = u[:, None, None] * (1 - t) + v[None, :, None] * t
        q = middle + right * off[..., None]
        over = (town.off_street(q[..., 0], q[..., 1], open_air=True) > -0.8) & on_map(q)
        ways = total[:, None] + 0.3 * abs(u[:, None] - v[None]) + 6 * over.mean(-1)
        back.append(ways.argmin(0))
        total = ways.min(0) + spots[i][:, 1]
    k = int(total.argmin())
    path = [k]
    for step in back[::-1]:
        path.append(int(step[path[-1]]))
    return np.array([spots[i][k, 0] for i, k in enumerate(path[::-1])])


def keep_lanes(row, line):
    length, at = along(line)
    if length < 12:
        return False
    ways = 2 if row.get("o") else 4
    d = stops(length)
    if "l" in row:
        lanes = np.array(row["l"], float).reshape(ways, -1) / 10
        d = np.append(np.arange(lanes.shape[1] - 1) * 10.0, length)
    else:
        lanes = np.repeat(np.array(guess(row), float)[:, None], len(d), 1)
    before = lanes.copy()
    # Across the street, and halfway to the points before and after.
    across = np.arange(-15, 15.01, 0.25)
    room = np.full((len(d), len(across)), np.inf)
    for ahead in range(-5, 6):
        spot, right = at(np.clip(d + ahead, 0, length))
        q = spot[:, None] + right[:, None] * across[None, :, None]
        room = np.minimum(room, np.where(on_map(q), -town.off_street(q[..., 0], q[..., 1], open_air=True), 9))
    spans = []
    for i in range(len(d)):
        paved = room[i] > 0.1
        starts = np.where(np.diff(np.r_[0, paved.astype(int)]) == 1)[0]
        ends = np.where(np.diff(np.r_[paved.astype(int), 0]) == -1)[0]
        spans.append([(across[a], across[b]) for a, b in zip(starts, ends) if across[b] - across[a] > 1.5])
    for way in range(ways):
        side = 1 if way < 2 else -1
        # Where it could go at each point, and what that costs: a step aside, or a change of road.
        spots = []
        for i in range(len(d)):
            want = lanes[way, i] * side
            free = room[i, int(np.argmin(abs(across - want)))] >= CLEAR - 0.2
            # Far off its own street, a measured lane means nothing.
            if not free and abs(want) > row["w"] / 2 + 3:
                want = guess(row)[way] * side
            here = []
            for s0, s1 in spans[i]:
                a, b = s0 + CLEAR, s1 - CLEAR
                spot = want if free and s0 <= want <= s1 else (a + b) / 2 if a > b else min(max(want, a), b)
                here.append((spot, abs(spot - want) + 0.2 * max(s0, -s1, 0)))
            spots.append(np.array(here or [(want, 0)]))
        lanes[way] = through(spots, d, at) * side
    if np.abs(lanes - before).max() < 0.2:
        return False
    row["l"] = [int(v) for v in np.round(lanes * 10).ravel()]
    return True


def ways(rows):
    """Points every half metre down the middle of whatever is driven, and of whatever is ridden."""
    car, bike = [], []
    for row, line in rows:
        if "y" in row and not row["t"].startswith("motorway"):
            continue
        length, at = along(line)
        d = np.arange(0, length, 0.5)
        if not len(d):
            continue
        spot, right = at(d)
        if row["t"].startswith("motorway"):
            # All of the freeway and its ramps, but for the edge lines.
            car += [spot + right * off for off in np.linspace(1 - row["w"] / 2, row["w"] / 2 - 1, max(2, round(row["w"] / 1.5)))]
            continue
        if row["t"] == "service":
            car.append(spot)
        elif STREET.match(row["t"]):
            if "l" in row:
                n = 2 if row.get("o") else 4
                lanes = np.array(row["l"], float).reshape(n, -1) / 10
                s = np.append(np.arange(lanes.shape[1] - 1) * 10.0, length)
                offs = [np.interp(d, s, lane) for lane in lanes]
            else:
                offs = [np.full(len(d), v) for v in guess(row)]
            car += [spot + right * (off * (1 if k < 2 else -1))[:, None] for k, off in enumerate(offs)]
        elif row["t"] in ("path", "track", "cycleway", "footway"):
            bike.append(spot)
    return np.concatenate(car), np.concatenate(bike)


class Way:
    """Metres from the middle of the nearest lane or trail, less what goes along it needs, and where nothing can stand."""

    def __init__(self, car, bike):
        import cv2

        self.cell = 0.125
        self.cv2 = cv2
        self.sets = [(self.sort(car), CAR), (self.sort(bike), BIKE)]
        self.road, self.over = (shape.buffer(0.5) for shape in town.freeway())
        shapely.prepare([self.road, self.over])

    @staticmethod
    def sort(points):
        cells = {}
        for key, q in zip(map(tuple, np.floor(points / 8).astype(int)), points):
            cells.setdefault(key, []).append(q)
        return {key: np.array(list_) for key, list_ in cells.items()}

    def room(self, x, z):
        best = np.full(np.shape(x), np.inf)
        i, j = int(np.floor(np.mean(x) / 8)), int(np.floor(np.mean(z) / 8))
        for cells, need in self.sets:
            near = [cells[i + a, j + b] for a in (-1, 0, 1) for b in (-1, 0, 1) if (i + a, j + b) in cells]
            if near:
                q = np.concatenate(near)
                best = np.minimum(best, np.hypot(np.asarray(x)[..., None] - q[:, 0], np.asarray(z)[..., None] - q[:, 1]).min(-1) - need)
        return best

    def shut(self, x, z, tall):
        """Whether a place is on the freeway, or under one of its bridges and too low for something tall."""
        return shapely.contains_xy(self.road, x, z) | tall & shapely.contains_xy(self.over, x, z)

    def step(self, x, z, r, reach=4.5, snap=None, dry=False, tall=True):
        """The nearest free place for something `r` across its middle, the same place if it is free, or nothing.

        With `dry` no asphalt is free, lane or not."""
        inside = bool(town.indoors(x, z))
        if self.room(np.array([x]), np.array([z]))[0] >= r and not (dry and town.off_street(x, z) < -0.3) and not inside and not self.shut(x, z, tall):
            return x, z
        turn = np.linspace(0, 2 * np.pi, 32, endpoint=False)
        # With some air to the curb and to the wall. Out of a house, anywhere between the two.
        for curb, wall in ((min(r, 0.4), r + 0.2), (0, 0))[: 1 + inside]:
            for out in np.arange(0.25, reach, 0.25):
                u, v = x + np.sin(turn) * out, z - np.cos(turn) * out
                if snap:
                    u, v = snap(u, v)
                ok = (self.room(u, v) >= r) & (town.off_street(u, v) > curb) & (town.off_walls(u, v) > wall) & ~self.shut(u, v, tall)
                if ok.any():
                    k = int(np.argmax(np.where(ok, town.off_street(u, v), -np.inf)))
                    return float(u[k]), float(v[k])
        return None


def clear_trees(way):
    raw = bytearray(gzip.decompress(TREES.read_bytes()))
    count, cols, rows, square, step = struct.unpack("<IHHff", raw[4:20])
    at = 20 + 48
    each = np.frombuffer(raw, "<u2", cols * rows, at).copy()
    at += cols * rows * 2
    kept = np.frombuffer(bytes(raw[at:]), np.uint8).reshape(5, count).copy()
    home = np.repeat(np.arange(cols * rows), each)
    west, north = town.WEST + home % cols * square, town.NORTH + home // cols * square
    x, z = west + kept[0] * step, north + kept[1] * step
    crown = kept[3] * 0.08
    trunk = TRUNK[kept[4] >> 5] * crown
    walled = town.indoors(x, z)
    gone = np.zeros(count, bool)
    moved = 0
    for i in np.where((trunk > 0) | walled)[0]:
        # Kept in quarter metres from the corner of its own square.
        snap = lambda u, v: (west[i] + np.clip(np.round((u - west[i]) / step), 0, 255) * step, north[i] + np.clip(np.round((v - north[i]) / step), 0, 255) * step)  # noqa: B023, E731
        spot = way.step(x[i], z[i], trunk[i], reach=max(4.5, crown[i]) if walled[i] else 4.5, snap=snap, dry=True)
        if spot is None:
            # Far out on a parking lot it stays, if nobody drives there.
            gone[i] = way.step(x[i], z[i], trunk[i], reach=0) is None
        elif spot != (x[i], z[i]):
            kept[0, i], kept[1, i] = round((spot[0] - west[i]) / step), round((spot[1] - north[i]) / step)
            moved += 1
    kept = kept[:, ~gone]
    head = struct.pack("<4sIHHff", bytes(raw[:4]), kept.shape[1], cols, rows, square, step) + bytes(raw[20:68])
    TREES.write_bytes(gzip.compress(head + np.bincount(home[~gone], minlength=cols * rows).astype("<u2").tobytes() + kept.tobytes(), 9, mtime=0))
    print(moved, "trees moved,", int(gone.sum()), "dropped")


def clear_posts(way):
    moved = 0
    places = {"posts": (("signals", 0, 1), ("stops", 0, 1), ("corners", 0, 1), ("lamps", 0, 1)), "fixtures": (("lines", 0, 3), ("grid", 0, 3), ("hydrants", 0, 2))}
    for name, lists in places.items():
        file = DATA / f"{name}.json"
        text = file.read_text()
        held = json.loads(text)
        for what, first, stride in lists:
            flat = not isinstance(held[what][0], list)
            for item in [held[what]] if flat else held[what]:
                for k in range(first, len(item), stride) if name == "fixtures" else [first]:
                    if abs(item[k]) > -town.WEST or abs(item[k + 1]) > -town.NORTH:
                        continue  # beyond the edge of the map, where the power line goes on
                    # Lamps may stand out on a parking lot, but not in a gutter.
                    dry = what != "lamps" or town.off_street(item[k], item[k + 1]) > -1.5
                    tall = what not in ("stops", "corners", "hydrants")
                    spot = way.step(item[k], item[k + 1], 0.2, reach=20, dry=dry, tall=tall)
                    if spot is None:
                        print("no room for", what, item[k : k + 2])
                    elif spot != (item[k], item[k + 1]):
                        if what == "signals":
                            # The arm reaches out to the left of the traffic, to where it did before.
                            turn = np.radians(item[2])
                            item[3] = round(max(3.0, item[3] - (item[0] - spot[0]) * np.cos(turn) - (item[1] - spot[1]) * np.sin(turn)), 1)
                        item[k], item[k + 1] = round(spot[0], 1), round(spot[1], 1)
                        moved += 1
        file.write_text(json.dumps(held, separators=(",", ":"), ensure_ascii=False) + "\n" * text.endswith("\n"))
    print(moved, "posts and poles moved")


def clear_cars():
    """The survey saw some cars and some trunks in the same place. The trunk stays."""
    trees = np.column_stack(town.trees()[:2])
    posts, fixtures = (json.loads((DATA / f"{name}.json").read_text()) for name in ("posts", "fixtures"))
    poles = [row[:2] for what in ("signals", "stops", "corners", "lamps") for row in posts[what]]
    poles += [line[k : k + 2] for line in fixtures["lines"] for k in range(0, len(line), 3)]
    things = cKDTree(np.vstack([trees, poles]))
    gone = 0
    for path in sorted(TILES.glob("[0-9]*_[0-9]*.lft")):
        tile = read(path)
        west, north = (corner + int(n) * SIDE for corner, n in zip((OX, OZ), path.stem.split("_")))

        def free(car):
            place = np.array([west, north]) + np.array(car[:2]) / 100  # noqa: B023
            by = things.data[things.query_ball_point(place, 2.8)] - place
            turn = np.radians(car[2])
            return not (abs(by @ [np.cos(turn), np.sin(turn)]) < 1.05)[abs(by @ [np.sin(turn), -np.cos(turn)]) < 2.45].any()

        kept = [car for car in tile["paint"]["cars"] if free(car)]
        if len(kept) < len(tile["paint"]["cars"]):
            gone += len(tile["paint"]["cars"]) - len(kept)
            tile["paint"]["cars"] = kept
            write(path, tile)
    print(gone, "parked cars stood in a trunk or a post")


def main():
    file = DATA / "roads.json"
    rows = json.loads(file.read_text())
    lines = [np.cumsum(np.array(row["p"], float).reshape(-1, 2), 0) / 10 for row in rows]
    count = sum(keep_lanes(row, line) for row, line in zip(rows, lines) if STREET.match(row["t"]) and "y" not in row and row["w"] >= 6)
    file.write_text(json.dumps(rows, separators=(",", ":")))
    print(count, "streets with a lane moved back onto the asphalt")
    way = Way(*ways(list(zip(rows, lines))))
    clear_trees(way)
    clear_posts(way)
    clear_cars()


if __name__ == "__main__":
    main()
