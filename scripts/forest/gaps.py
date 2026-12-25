"""Trees the first survey left out: those on the medians, and gaps along downtown's sidewalks.

    pip install numpy scipy shapely laspy[lazrs] pillow scikit-image
    python3 scripts/forest/gaps.py <map data>     # run once, after scripts/streets/medians.py

`survey.py` skipped whatever stood over a road, so every planted median in town came out bare. This
goes back to the same 2018 USGS scan, finds crowns with no tree under them, and adds them to
`trees.lft`. It takes out the few "trees" that were vines and umbrellas. `<map data>` holds `lidar/`
(heights at 1 m) and `buildings_mask.png`; the points over downtown are downloaded.
"""
import gzip
import json
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from skimage.segmentation import watershed

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/streets'))
import medians as streets  # noqa: E402

FILE = ROOT / 'public/assets/forest/trees.lft'
OX, OZ, SIDE = streets.OX, streets.OZ, streets.SIDE
TOWN = (20, -720, 1040, -220)
TALL, WIDE = 0.2, 0.08

# Vines on the plaza's two pergolas, the umbrellas and awnings on Plaza Way, and the theater's tower.
NOT_TREES = [
    [(563.6, -434.0), (569.4, -434.0), (570.6, -418.2), (570.4, -415.0), (565.6, -414.8)],
    [(600.6, -436.9), (607.6, -438.6), (608.8, -420.9), (603.0, -420.9)],
    [(582, -405.5), (601, -407), (613, -404.5), (627, -406.5), (628, -396), (582, -396)],
    [(631, -402), (648, -402), (648, -396), (640.5, -396), (640.5, -380), (631, -380)],
]
# Two trees in the strip by Moraga Road, whose crowns had been measured together with the pergola's
# vines: where they were, where they stand, how tall and how wide.
MOVED = [((565.5, -426.8), (564.2, -426.0), 8.4, 2.4), ((567.0, -419.2), (564.9, -419.2), 8.6, 2.2)]
# One of the plaza's planters touches the pergola's vines, so its tree is given by hand; a crown by the flagpole was the flag.
BY_HAND = [(572.3, -416.0, 4.4, 1.6)]
NOT_CROWNS = [(609.3, -427.2)]
# The plaza and the island beside it, where every small tree was checked against the points.
PLAZA = (562, -447, 632, -398)


def load():
    raw = gzip.decompress(FILE.read_bytes()) if FILE.read_bytes()[:2] == b'\x1f\x8b' else FILE.read_bytes()
    count, = struct.unpack_from('<I', raw, 4)
    cols, rows = struct.unpack_from('<HH', raw, 8)
    cell, pitch = struct.unpack_from('<ff', raw, 12)
    at = 68
    n = np.frombuffer(raw, np.uint8, cols * rows * 2, at).reshape(-1, 2).astype(int)
    n = n[:, 0] + n[:, 1] * 256
    at += cols * rows * 2
    dx, dz, tall, wide, sort = (np.frombuffer(raw, np.uint8, count, at + k * count).astype(int) for k in range(5))
    k = np.repeat(np.arange(cols * rows), n)
    x = OX + (k % cols) * cell + dx * pitch
    z = OZ + (k // cols) * cell + dz * pitch
    return dict(x=x, z=z, tall=tall, wide=wide, sort=sort), (raw[:4], cols, rows, cell, pitch, raw[20:68])


def save(t, head):
    magic, cols, rows, cell, pitch, palette = head
    i = np.floor((t['x'] - OX) / cell).astype(int)
    j = np.floor((t['z'] - OZ) / cell).astype(int)
    c = j * cols + i
    o = np.argsort(c, kind='stable')
    dx = np.round((t['x'] - OX - i * cell) / pitch).clip(0, 255)
    dz = np.round((t['z'] - OZ - j * cell) / pitch).clip(0, 255)
    n = np.bincount(c, minlength=cols * rows)
    out = magic + struct.pack('<IHHff', len(c), cols, rows, cell, pitch) + palette
    out += np.column_stack([n & 255, n >> 8]).astype(np.uint8).tobytes()
    for q in (dx, dz, t['tall'], t['wide'], t['sort']):
        out += np.asarray(q)[o].astype(np.uint8).tobytes()
    FILE.write_bytes(gzip.compress(out, 9, mtime=0))


def raster(polys, box, step):
    x0, z0, x1, z1 = box
    im = Image.new('L', (int((x1 - x0) / step), int((z1 - z0) / step)))
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([((x - x0) / step, (z - z0) / step) for x, z in p], fill=1)
    return np.asarray(im) > 0


def asphalt(box, step):
    """What the street files pave, and the islands in it."""
    x0, z0, x1, z1 = box
    out = np.zeros((int((z1 - z0) / step), int((x1 - x0) / step)), bool)
    isles = []
    for path in sorted(streets.TILES.glob('*_*.lft')):
        i, j = map(int, path.stem.split('_'))
        org = np.array([OX + i * SIDE, OZ + j * SIDE])
        if org[0] > x1 or org[1] > z1 or org[0] + SIDE < x0 or org[1] + SIDE < z0:
            continue
        t = streets.read(path)
        if not len(t['tri']):
            continue
        v = t['v'] + org
        out |= raster(v[t['tri']], box, step)
        for r in streets.rings(t):
            isles.append(v[r])
    return out, isles


def crowns(top, ok, seeds, x0, z0, step, least):
    """Middles of crowns no seed stands under: x, z, height, radius."""
    soft = nd.gaussian_filter(np.where(ok, top, 0), 0.8 / step)
    k = int(round(1.5 / step)) * 2 + 1
    peak = (nd.maximum_filter(soft, k) == soft) & (soft > least * 0.62) & ok
    lab, n = nd.label(peak)
    mid = np.array(nd.center_of_mass(peak, lab, range(1, n + 1))) if n else np.empty((0, 2))
    si = ((seeds[:, 1] - z0) / step).astype(int)
    sj = ((seeds[:, 0] - x0) / step).astype(int)
    into = (si >= 0) & (sj >= 0) & (si < top.shape[0]) & (sj < top.shape[1])
    mark = np.zeros(top.shape, int)
    mark[mid[:, 0].astype(int), mid[:, 1].astype(int)] = np.arange(1, n + 1)
    # A tree that is there already keeps its own crown.
    for a, b in zip(si[into], sj[into]):
        mark[max(0, a - 1):a + 2, max(0, b - 1):b + 2] = n + 1
    seg = watershed(-soft, mark, mask=(soft > 1.3) & ok)
    out = []
    for q in range(1, n + 1):
        m = seg == q if n < 40 else None
        if m is None:
            a, b = mid[q - 1].astype(int)
            w = int(9 / step)
            sl = (slice(max(0, a - w), a + w), slice(max(0, b - w), b + w))
            m = seg[sl] == q
            h = top[sl][m]
        else:
            h = top[m]
        if len(h) * step * step < 2.5:
            continue
        out.append((x0 + (mid[q - 1, 1] + 0.5) * step, z0 + (mid[q - 1, 0] + 0.5) * step, np.percentile(h, 97), np.sqrt(len(h) * step * step / np.pi)))
    return np.array(out).reshape(-1, 4)


def main(data):
    trees, head = load()
    at = np.column_stack([trees['x'], trees['z']])
    keep = np.ones(len(at), bool)
    for a, b, h, r in MOVED:
        d = np.hypot(*(at - a).T)
        k = d.argmin()
        assert d[k] < 1.2, (a, d[k])
        trees['x'][k], trees['z'][k] = b
        trees['tall'][k], trees['wide'][k] = round(h / TALL), round(r / WIDE)
        at[k] = b
    from matplotlib.path import Path as Shape
    for poly in NOT_TREES:
        inside = Shape(poly).contains_points(at)
        for _, b, _, _ in MOVED:
            inside &= np.hypot(*(at - b).T) > 0.1
        print('not trees:', [(round(x, 1), round(z, 1)) for x, z in at[inside]])
        keep &= ~inside
    at = at[keep]

    # Downtown, from the points themselves.
    points = Path('/tmp/downtown-points.npy')
    if not points.exists():
        subprocess.run([sys.executable, str(ROOT / 'scripts/forest/points.py'), *map(str, TOWN), str(points)], check=True)
    p = np.load(points)
    x0, z0, x1, z1 = TOWN
    step = 0.5
    shape = (int((z1 - z0) / step), int((x1 - x0) / step))
    ground = Image.open(data / 'lidar/ground16.png')
    ground = np.asarray(ground.crop((int(x0 - OX), int(z0 - OZ), int(x1 - OX) + 2, int(z1 - OZ) + 2))).astype(float) / 100
    fx, fz = OX + int(x0 - OX), OZ + int(z0 - OZ)
    level = nd.map_coordinates(ground, [p[:, 1] - fz - 0.5, p[:, 0] - fx - 0.5], order=1, mode='nearest')
    bare = p[:, 3] == 2
    high = p[:, 2] - level
    high -= np.median(high[bare])
    ok = (high > 0.5) & (high < 45)
    i = ((p[:, 0] - x0) / step).astype(int).clip(0, shape[1] - 1)
    j = ((p[:, 1] - z0) / step).astype(int).clip(0, shape[0] - 1)
    top = np.zeros(shape)
    np.maximum.at(top, (j[ok], i[ok]), high[ok])
    top = np.maximum(top, nd.grey_closing(top, 3) * (nd.maximum_filter(top, 3) > 0))
    built = np.asarray(Image.open(data / 'lidar/buildings_mask.png').convert('L').crop((int(x0 - OX), int(z0 - OZ), int(x0 - OX) + int(x1 - x0), int(z0 - OZ) + int(z1 - z0)))) > 0
    built = nd.binary_dilation(np.kron(built, np.ones((2, 2), bool)), iterations=1)
    paved, isles = asphalt(TOWN, step)
    fake = raster(NOT_TREES, TOWN, step)
    got = crowns(top, ~built & ~fake, at, x0, z0, step, 2.6)
    # On the street itself it was a truck, a wire or a signal, unless it leans out from the edge.
    far = nd.distance_transform_edt(paved) * step
    c = ((got[:, 1] - z0) / step).astype(int), ((got[:, 0] - x0) / step).astype(int)
    d, _ = cKDTree(at).query(got[:, :2])
    good = (got[:, 2] > 2.6) & (far[c] < 1.3) & (d > np.maximum(2.0, got[:, 3] * 0.8)) & (got[:, 3] > 0.8) & (got[:, 2] < 6 * got[:, 3] + 3)
    got = got[good]
    # A tree lets part of each pulse through to what is under it. Eaves, wires and signs do not.
    leaf = p[(high > 1.2) & (high < 45)]
    index = cKDTree(leaf[:, :2])
    airy, thick = [], []
    for x, z, h, r in got:
        q = leaf[index.query_ball_point((x, z), min(r, 3))]
        airy.append((q[:, 6] > 1).mean() if len(q) else 0)
        thick.append(len(q) / (np.pi * min(r, 3) ** 2))
    airy, thick = np.array(airy), np.array(thick)
    s, across = streets.along(got[:, :2])
    c = ((got[:, 1] - z0) / step).astype(int), ((got[:, 0] - x0) / step).astype(int)
    lab, n = nd.label(~paved)
    size = nd.sum(~paved, lab, range(n + 1)) * step * step
    island = size[lab[c]] < 900
    wall = nd.distance_transform_edt(~built)[c] * step
    shore = (np.abs(across) < 19) & (s > 30) & (s < 1080)
    in_plaza = (got[:, 0] > PLAZA[0]) & (got[:, 0] < PLAZA[2]) & (got[:, 1] > PLAZA[1]) & (got[:, 1] < PLAZA[3])
    street = shore & (np.abs(across) < 5)
    good = (airy > 0.3) & (thick > 2.2) & (island | street | in_plaza | (shore & (wall > 1.5) & (got[:, 3] > 1.3) & (airy > 0.5)))
    print('of', len(got), 'crowns: on islands', int((good & island).sum()), 'on the boulevard', int((good & shore & ~island).sum()))
    got = got[good]
    # Push the trunk off the asphalt.
    _, (jj, ii) = nd.distance_transform_edt(nd.binary_dilation(paved, iterations=1), return_indices=True)
    c = ((got[:, 1] - z0) / step).astype(int), ((got[:, 0] - x0) / step).astype(int)
    off = far[c] > 0
    got[off, 0] = x0 + (ii[c][off] + 0.5) * step
    got[off, 1] = z0 + (jj[c][off] + 0.5) * step
    print('downtown', len(got))

    # Everywhere else, only the islands and medians in the streets, at 1 m.
    above = Image.open(data / 'lidar/above16.png')
    walls = Image.open(data / 'lidar/buildings_mask.png').convert('L')
    more = []
    whole = (OX, OZ, OX + 12 * SIDE, OZ + 9 * SIDE)
    for path in sorted(streets.TILES.glob('*_*.lft')):
        i, j = map(int, path.stem.split('_'))
        org = np.array([OX + i * SIDE, OZ + j * SIDE])
        t = streets.read(path)
        if not len(t['tri']):
            continue
        box = (*org, *(org + SIDE))
        pad = raster((t['v'] + org)[t['tri']], box, 1.0)
        lab, n = nd.label(~pad)
        size = nd.sum(~pad, lab, range(n + 1))
        rim = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
        isle = np.isin(lab, [q for q in range(1, n + 1) if 8 < size[q] < 900 and q not in rim])
        if not isle.any():
            continue
        crop = (int(org[0] - OX), int(org[1] - OZ), int(org[0] - OX + SIDE), int(org[1] - OZ + SIDE))
        h = np.asarray(above.crop(crop)).astype(float) / 100
        b = np.asarray(walls.crop(crop)) > 0
        if h.shape != isle.shape:
            continue
        q = crowns(h, ~nd.binary_dilation(b), at, *org, 1.0, 3.0)
        if not len(q):
            continue
        c = (q[:, 1] - org[1]).astype(int), (q[:, 0] - org[0]).astype(int)
        near, _ = cKDTree(at).query(q[:, :2])
        inside = (q[:, 0] > TOWN[0]) & (q[:, 0] < TOWN[2]) & (q[:, 1] > TOWN[1]) & (q[:, 1] < TOWN[3])
        m = isle[c] & ~inside & (near > np.maximum(2.5, q[:, 3] * 0.8)) & (q[:, 2] > 3) & (q[:, 2] < 30) & (q[:, 3] > 1.2)
        more.append(q[m])
    more = np.vstack(more)
    print('islands elsewhere', len(more))

    got = got[np.hypot(got[:, 0:1] - np.array(NOT_CROWNS)[:, 0], got[:, 1:2] - np.array(NOT_CROWNS)[:, 1]).min(1) > 1]
    new = np.vstack([got, BY_HAND, more])
    # Kind and color from the nearest tree of about the same height that isn't a shrub.
    sort = trees['sort'][keep]
    tall = trees['tall'][keep] * TALL
    kinds = []
    index = cKDTree(at)
    for x, z, h, r in new:
        _, k = index.query((x, z), k=60)
        like = [q for q in k if abs(tall[q] - h) < 0.25 * h + 0.6 and sort[q] >> 4 < 8]
        kinds.append(sort[like[0]] if like else (2 << 4) | (sort[k[0]] & 15))
    out = dict(
        x=np.r_[at[:, 0], new[:, 0]],
        z=np.r_[at[:, 1], new[:, 1]],
        tall=np.r_[trees['tall'][keep], np.round(new[:, 2] / TALL).clip(1, 255)],
        wide=np.r_[trees['wide'][keep], np.round(new[:, 3] / WIDE).clip(10, 255)],
        sort=np.r_[sort, kinds],
    )
    save(out, head)
    print('trees', len(keep), '->', len(out['x']))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
