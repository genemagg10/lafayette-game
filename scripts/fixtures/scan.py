"""Finds what hangs alone in the air in the laser scan, which is what a wire looks like, and what stands thin and tall.

    python3 scripts/forest/scan.py <work>
    python3 scripts/fixtures/scan.py <work>

The first leaves the ground at one metre in <work>/ground.npy. This one writes <work>/lone.npz: `hits` (x, z, height over the ground) and `columns` (x, z, height, how many of its metres
were hit, hits close beside it below the top)."""

import importlib.util
import io
import math
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))
from town import DEEP, NORTH, WEST, WIDE  # noqa: E402

spec = importlib.util.spec_from_file_location("forest_scan", HERE.parents[1] / "forest/scan.py")
forest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(forest)

POINT = np.dtype([("x", "<f4"), ("z", "<f4"), ("y", "<f4")])
SIDE = 512
MARGIN = 6
CPUS = 4


def fetch(job):
    """Download blocks of the scan and file their points by square."""
    import laspy

    worker, names, work = job
    with ThreadPoolExecutor(12) as pool:
        for raw in pool.map(lambda name: forest.get(f"ept-data/{name}.laz"), names):
            las = laspy.read(io.BytesIO(raw))
            lon = np.degrees(np.asarray(las.x) / forest.EARTH)
            lat = np.degrees(2 * np.arctan(np.exp(np.asarray(las.y) / forest.EARTH)) - np.pi / 2)
            x, z, y = (lon - forest.LON) * forest.M_LON, (forest.LAT - lat) * forest.M_LAT, np.asarray(las.z)
            kind = np.asarray(las.classification)
            ok = (x >= WEST) & (z >= NORTH) & (x < WEST + WIDE) & (z < NORTH + DEEP) & (kind != 7) & (kind != 18) & (y > 0) & (y < 600)
            points = np.empty(int(ok.sum()), POINT)
            points["x"], points["z"], points["y"] = x[ok], z[ok], y[ok]
            square = ((points["z"] - NORTH) // SIDE).astype(int) * 100 + ((points["x"] - WEST) // SIDE).astype(int)
            for key in np.unique(square):
                with open(work / f"{key // 100}_{key % 100}.{worker}", "ab") as out:
                    points[square == key].tofile(out)


def area(work, x0, z0, x1, z1):
    out = [np.empty(0, POINT)]
    for j in range(int((z0 - NORTH) // SIDE), int((z1 - NORTH) // SIDE) + 1):
        for i in range(int((x0 - WEST) // SIDE), int((x1 - WEST) // SIDE) + 1):
            for file in work.glob(f"{j}_{i}.*"):
                p = np.fromfile(file, POINT)
                out.append(p[(p["x"] >= x0) & (p["x"] < x1) & (p["z"] >= z0) & (p["z"] < z1)])
    return np.concatenate(out)


def ground(work, x, z):
    floor = np.load(work / "ground.npy", mmap_mode="r")
    u, v = np.clip(x - WEST - 0.5, 0, floor.shape[1] - 1.001), np.clip(z - NORTH - 0.5, 0, floor.shape[0] - 1.001)
    i, j = u.astype(int), v.astype(int)
    u, v = u - i, v - j
    near = floor[j, i] * (1 - u) + floor[j, i + 1] * u
    far = floor[j + 1, i] * (1 - u) + floor[j + 1, i + 1] * u
    return near * (1 - v) + far * v


def look(job):
    """One square: hits with next to nothing within three metres, and thin columns 8.5 to 15.5 m tall."""
    work, i, j = job
    x0, z0 = WEST + i * SIDE, NORTH + j * SIDE
    p = area(work / "points", x0 - MARGIN, z0 - MARGIN, x0 + SIDE + MARGIN, z0 + SIDE + MARGIN)
    h = p["y"] - ground(work, p["x"], p["z"])
    own = (p["x"] >= x0) & (p["x"] < x0 + SIDE) & (p["z"] >= z0) & (p["z"] < z0 + SIDE)

    cell = 0.5
    n = int((SIDE + 2 * MARGIN) / cell)
    u = np.minimum(((p["x"] - x0 + MARGIN) / cell).astype(int), n - 1)
    v = np.minimum(((p["z"] - z0 + MARGIN) / cell).astype(int), n - 1)
    count = np.zeros((n, n), np.float32)
    up = (h > 2.5) & (h < 22)
    np.add.at(count, (v[up], u[up]), 1)
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)).astype(np.float32)
    around = cv2.filter2D(count, -1, disc, borderType=cv2.BORDER_CONSTANT)[v, u]
    alone = own & (h > 5) & (h < 20) & (around <= 14)
    hits = np.c_[p["x"], p["z"], h][alone]

    tall = (h > 1.2) & (h < 18)
    at, high, mine = np.c_[p["x"], p["z"]][tall].astype(float), h[tall], own[tall]
    tree = cKDTree(at)
    tops = np.flatnonzero(mine & (high > 8.5) & (high < 15.5))
    tops = tops[tree.query_ball_point(at[tops], 3, return_length=True) < 60] if len(tops) else tops
    columns = []
    for top in tops:
        near = np.array(tree.query_ball_point(at[top], 3))
        if high[near].max() > high[top] + 1e-6:
            continue
        best = None
        for k in near[high[near] >= high[top] - 2.5]:
            close = near[np.hypot(*(at[near] - at[k]).T) < 0.45]
            score = (len(set(high[close].astype(int))), len(close), k)
            best = max(best, score) if best else score
        far = np.hypot(*(at[near] - at[best[2]]).T)
        low = ((far > 1) & (high[near] < high[top] - 2.2) & (high[near] > 2.5)).sum()
        columns.append((*at[best[2]], high[top], best[0], low))
    return hits, np.array(columns).reshape(-1, 5)


def main(work):
    work = Path(work)
    points = work / "points"
    if not points.exists():
        points.mkdir(parents=True)
        names = forest.blocks()
        with ProcessPoolExecutor(CPUS) as pool:
            list(pool.map(fetch, [(k, names[k::CPUS], points) for k in range(CPUS)]))
    squares = [(work, i, j) for j in range(math.ceil(DEEP / SIDE)) for i in range(math.ceil(WIDE / SIDE))]
    with ProcessPoolExecutor(CPUS) as pool:
        hits, columns = zip(*pool.map(look, squares))
    np.savez_compressed(work / "lone.npz", hits=np.vstack(hits).astype("f4"), columns=np.vstack(columns).astype("f4"))
    print(sum(map(len, hits)), "hits", sum(map(len, columns)), "columns")


if __name__ == "__main__":
    main(sys.argv[1])
