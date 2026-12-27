"""The town's own streets and ground, as the game has them, for the scripts that need to know where they are."""

import gzip
import json
import struct
from functools import lru_cache
from pathlib import Path

import numpy as np

PUBLIC = Path(__file__).resolve().parents[1] / "public"


def roads():
    """The rows of roads.json, with `p` as x and z in metres. `path` is true for a trail, `over` where it leaves the ground."""
    for row in json.loads((PUBLIC / "data/roads.json").read_text()):
        line = np.cumsum(np.array(row["p"]).reshape(-1, 2), axis=0) / 10
        yield {**row, "p": line, "path": "d" in row, "over": "y" in row}


def trees():
    """trees.lft: x, z, height and crown radius in metres, and the kind: oak, street, tall, conifer or shrub."""
    raw = gzip.decompress((PUBLIC / "assets/forest/trees.lft").read_bytes())
    count, cols, rows, square, step = struct.unpack("<IHHff", raw[4:20])
    each = np.frombuffer(raw, "<u2", cols * rows, 68)
    x, z, tall, wide, sort = np.frombuffer(raw, np.uint8, count * 5, 68 + cols * rows * 2).reshape(5, count)
    home = np.repeat(np.arange(cols * rows), each)
    return WEST + home % cols * square + x * step, NORTH + home // cols * square + z * step, tall * 0.2, wide * 0.08, sort >> 5


class Ground:
    """height.lft: the bare ground on a grid of about three metres. src/game/height.ts reads the same file."""

    def __init__(self):
        raw = gzip.decompress((PUBLIC / "assets/land/height.lft").read_bytes())
        self.cols, self.rows = struct.unpack("<HH", raw[4:8])
        self.west, self.north, self.wide, self.deep, low, step = struct.unpack("<6f", raw[12:36])
        # Steps from the plane through three neighbours, low bytes first.
        planes = np.frombuffer(raw, np.uint8, self.cols * self.rows * 2, 40).reshape(2, self.rows, self.cols).astype(np.int32)
        folded = planes[0] | planes[1] << 8
        steps = (folded >> 1) ^ -(folded & 1)
        self.heights = (np.cumsum(np.cumsum(steps, 0), 1) * step + low).astype(np.float32)

    def at(self, x, z):
        u = np.clip((np.asarray(x) - self.west) / self.wide * (self.cols - 1), 0, self.cols - 1.001)
        v = np.clip((np.asarray(z) - self.north) / self.deep * (self.rows - 1), 0, self.rows - 1.001)
        i, j = u.astype(int), v.astype(int)
        u, v = u - i, v - j
        near = self.heights[j, i] * (1 - u) + self.heights[j, i + 1] * u
        far = self.heights[j + 1, i] * (1 - u) + self.heights[j + 1, i + 1] * u
        return near * (1 - v) + far * v


WEST, NORTH, WIDE, DEEP = -2899.2, -2226.4, 5798.4, 4452.8
CELL = 0.5
TILE = 512


def _steps(raw, count):
    """Differences from one value to the next, small ones near zero, low bytes first."""
    v = raw[:count].astype(np.int32) | raw[count : count * 2].astype(np.int32) << 8
    return (v >> 1) ^ -(v & 1)


@lru_cache(1)
def asphalt():
    """Every street, driveway apron and parking lot as a picture, 255 on asphalt, half a metre a pixel."""
    import cv2

    seen = np.zeros((round(DEEP / CELL), round(WIDE / CELL)), np.uint8)
    side, fine = round(TILE / CELL), 8
    for file in sorted((PUBLIC / "assets/streets").glob("*_*.lft")):
        i, j = map(int, file.stem.split("_"))
        raw = np.frombuffer(gzip.decompress(file.read_bytes()), np.uint8)
        n, rims = struct.unpack("<HH", raw[4:8].tobytes())
        faces = struct.unpack("<I", raw[8:12].tobytes())[0]
        loops = struct.unpack("<H", raw[12:14].tobytes())[0]
        at = 16 + loops * 2
        x = np.cumsum(_steps(raw[at:], n)) / 50
        z = np.cumsum(_steps(raw[at + n * 2 :], n)) / 50
        at += n * 7 + rims
        a, b, c = (_steps(raw[at + faces * 2 * k :], faces) for k in range(3))
        a = np.cumsum(a)
        corner = np.stack([a, a + b, a + b + c], 1)
        # OpenCV fills every pixel a triangle touches, so it draws a finer picture first.
        near = np.zeros((side * fine,) * 2, np.uint8)
        for face in np.round(np.stack([x, z], 1)[corner] / CELL * fine * 16 - 8).astype(np.int32):
            cv2.fillConvexPoly(near, face, 255, cv2.LINE_8, 4)
        here = seen[j * side : (j + 1) * side, i * side : (i + 1) * side]
        here |= (cv2.resize(near, (side, side), interpolation=cv2.INTER_AREA)[: here.shape[0], : here.shape[1]] > 127).astype(np.uint8) * 255
    return seen


@lru_cache(1)
def freeway():
    """Highway 24 and its ramps where they lie on the ground, and every bridge of it and of BART, as two shapes on the map."""
    import shapely

    file = json.loads(gzip.decompress((PUBLIC / "assets/streets/freeway.lft").read_bytes()))
    parts = [part for tile in file["tiles"] for part in tile["parts"]]

    def seen(rows):
        faces = []
        for row in rows:
            corner = np.cumsum(np.reshape(row["v"], (-1, 3)), 0)[:, :2] / 100 + [WEST, NORTH]
            faces.append(shapely.polygons(corner[np.cumsum(row["t"]).reshape(-1, 3)]))
        faces = np.concatenate(faces)
        # The sides of a bridge are nothing but lines from above.
        return shapely.union_all(faces[shapely.area(faces) > 0.001], grid_size=0.01)

    return seen([part for part in parts if not part["deck"]]), seen([part for part in parts if part["deck"]] + file["bart"])


def open_roof(row):
    """Whether a row of halls.json is a roof on posts, with no walls under it."""
    return row.get("look", "").startswith(("solar", "cover"))


@lru_cache(2)
def walls(houses=True):
    """Every building with its eaves, or only those that are not houses, as a picture like that of the asphalt. Not the
    roofs that stand on posts, over parked cars and the ways between classrooms."""
    import cv2

    seen = np.zeros((round(DEEP / CELL), round(WIDE / CELL)), np.uint8)
    plans = []
    for row in json.loads((PUBLIC / "data/homes.json").read_text()) if houses else []:
        plans.append((*row[:3], [[v / 10 for v in row[i : i + 4]] for i in range(5, len(row) - 6, 7)]))
    for name in ("halls", "shops"):
        rows = json.loads((PUBLIC / f"data/{name}.json").read_text())
        plans += [(row["x"], row["z"], row["yaw"], [w[:4] for w in row["wings"]]) for row in rows if not open_roof(row)]
    for x, z, yaw, wings in plans:
        c, s = np.cos(yaw), np.sin(yaw)
        for x0, z0, x1, z1 in wings:
            u, v = np.array([x0, x1, x1, x0]), np.array([z0, z0, z1, z1])
            dots = np.stack([x + c * u + s * v - WEST, z - s * u + c * v - NORTH], 1) / CELL
            cv2.fillConvexPoly(seen, np.round(dots * 16).astype(np.int32), 255, cv2.LINE_8, 4)
    return seen


def _seen(picture, x, z):
    i = np.clip(((np.asarray(x) - WEST) / CELL).astype(int), 0, picture.shape[1] - 1)
    j = np.clip(((np.asarray(z) - NORTH) / CELL).astype(int), 0, picture.shape[0] - 1)
    return picture[j, i]


def _edge(seen):
    """How many metres each pixel is from what a picture shows, less than nothing on it."""
    import cv2

    far = (cv2.distanceTransform(255 - seen, cv2.DIST_L2, 5) - cv2.distanceTransform(seen, cv2.DIST_L2, 5)) * CELL
    # That goes from the middle of one pixel to the middle of another, and the edge is halfway.
    return far - np.sign(far) * CELL / 2


def indoors(x, z):
    return _seen(walls(), x, z) > 0


@lru_cache(1)
def _outdoors():
    return _edge(walls())


def off_walls(x, z):
    """Metres to the eaves of the nearest building, less than nothing under them."""
    return _seen(_outdoors(), x, z)


@lru_cache(2)
def _clearance(open_air=False):
    return _edge(np.where(walls() > 0, np.uint8(0), asphalt()) if open_air else asphalt())


def off_street(x, z, open_air=False):
    """Metres to the nearest asphalt, less than nothing when standing on it. In the `open_air`, what lies under a roof does not count."""
    return _seen(_clearance(open_air), x, z)


def step_off(x, z, room):
    """The closest place out of doors at least `room` metres from any asphalt."""
    if off_street(x, z) >= room:
        return x, z
    turn = np.linspace(0, 2 * np.pi, 32, endpoint=False)
    for r in np.arange(0.25, 9, 0.25):
        u, v = x + np.sin(turn) * r, z - np.cos(turn) * r
        free = np.where(indoors(u, v), -1, off_street(u, v))
        if free.max() >= room:
            k = int(free.argmax())
            return float(u[k]), float(v[k])
    return x, z
