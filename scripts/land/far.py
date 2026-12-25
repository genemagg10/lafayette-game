"""Bake everything beyond the map's edge, out to 52 km: the shape of the hills and their colour from the air.

    pip install numpy opencv-python-headless pymupdf pyproj rasterio pillow
    python3 scripts/land/far.py <US Topo folder> <work folder>

The US Topo folder holds six 2021 GeoPDF maps from the USGS National Map: Briones Valley, Walnut Creek,
Clayton, Oakland East, Las Trampas Ridge and Diablo. Heights and satellite pictures are downloaded into
the work folder: Terrain Tiles from the AWS open data bucket, and Copernicus Sentinel-2 on four clear days.

Both results are laid out round the map's edge, columns by direction and rows by distance, each row a
little further than the last. Writes public/assets/land/far.lft, and far.png in the work folder. Turn that
into far.ktx2 with `basisu -ktx2 -q 160 -comp_level 1 -mipmap`.
"""

import gzip
import io
import math
import re
import struct
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import pymupdf
import rasterio
from PIL import Image
from pyproj import Transformer

TOPO, WORK = Path(sys.argv[1]), Path(sys.argv[2])
GAME = Path(__file__).resolve().parents[2] / "public"
LAT, LON = 37.888, -122.125
M_LAT = 111320.0
M_LON = M_LAT * math.cos(math.radians(LAT))
# The inner edge sits a little inside the map, so no gap shows between the two.
HALF_X, HALF_Z = 2899.2 - 16, 2226.4 - 16
REACH = 52000.0
ACROSS, OUT = 1024, 96
WIDE, HIGH = 4096, 1024
# Light bends round the earth a little, which makes it look this big.
EARTH = 7433000.0
SEA = 0.3

HEIGHTS = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium"
SATELLITE = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/10/S"
CLEAR_DAYS = (("20240816", "B"), ("20240702", "A"), ("20220812", "A"), ("20220906", "B"))
SHEETS = (("Briones_Valley", "Walnut_Creek", "Clayton"), ("Oakland_East", "Las_Trampas_Ridge", "Diablo"))
SHEET_DEGREES = 0.125
SHEET_WEST, SHEET_NORTH = -122.25, 38.0
FINE = 4.0
COARSE, COARSE_SIZE = 40.0, 2600


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 1e-9, None) ** (1 / 2.4) - 0.055)


LINEAR = linear(np.arange(256) / 255).astype(np.float32)


def edge(turn):
    """Distance from the middle of the map to its edge."""
    return np.minimum(HALF_X / np.maximum(np.abs(np.cos(turn)), 1e-6), HALF_Z / np.maximum(np.abs(np.sin(turn)), 1e-6))


def remap(image, x, y, border=cv2.BORDER_REPLICATE):
    return cv2.remap(image, x.astype(np.float32), y.astype(np.float32), cv2.INTER_LINEAR, borderMode=border)


# --- heights ---


class Heights:
    def __init__(self, zoom, reach):
        self.n = 2**zoom
        x0, y0 = self.tile(-reach, -reach)
        x1, y1 = self.tile(reach, reach)
        self.left, self.top = int(x0), int(y0)
        names = [(x, y) for y in range(int(y0), int(y1) + 1) for x in range(int(x0), int(x1) + 1)]
        folder = WORK / "heights"
        folder.mkdir(parents=True, exist_ok=True)

        def load(name):
            file = folder / f"{zoom}_{name[0]}_{name[1]}.png"
            if not file.exists():
                file.write_bytes(urllib.request.urlopen(f"{HEIGHTS}/{zoom}/{name[0]}/{name[1]}.png", timeout=60).read())
            a = cv2.imread(str(file))[..., ::-1].astype(np.float32)
            return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

        with ThreadPoolExecutor(24) as pool:
            tiles = list(pool.map(load, names))
        cols = int(x1) - int(x0) + 1
        self.map = np.maximum(np.vstack([np.hstack(tiles[i : i + cols]) for i in range(0, len(tiles), cols)]), 0)

    def tile(self, x, z):
        lon, lat = LON + x / M_LON, np.radians(LAT - z / M_LAT)
        return (lon + 180) / 360 * self.n, (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * self.n

    def at(self, x, z):
        u, v = self.tile(x, z)
        return remap(self.map, (u - self.left) * 256 - 0.5, (v - self.top) * 256 - 0.5)


def town_ground():
    """What ground.py packed: steps from the plane through three neighbours, low bytes first."""
    raw = gzip.decompress((GAME / "assets/land/height.lft").read_bytes())
    cols, rows = struct.unpack("<HH", raw[4:8])
    low, step = struct.unpack("<ff", raw[28:36])
    planes = np.frombuffer(raw, np.uint8, cols * rows * 2, 40).reshape(2, rows, cols).astype(np.int32)
    folded = planes[0] | planes[1] << 8
    steps = (folded >> 1) ^ -(folded & 1)
    return (np.cumsum(np.cumsum(steps, 0), 1) * step + low).astype(np.float32)


def heights():
    far, near = Heights(11, 62000), Heights(13, 16000)

    def height(x, z):
        k = np.clip((14500 - np.maximum(np.abs(x), np.abs(z))) / 2000, 0, 1)
        return near.at(np.clip(x, -15900, 15900), np.clip(z, -15900, 15900)) * k + far.at(x, z) * (1 - k)

    turn = np.arange(ACROSS) / ACROSS * 2 * np.pi
    row = np.arange(OUT) / (OUT - 1)
    rim = edge(turn)
    away = rim[None] * (REACH / rim[None]) ** row[:, None]
    # Each point takes the ridge that stands highest from the town's eye level, so no skyline is averaged away.
    top, middle = np.full((OUT, ACROSS), -9.0, np.float32), np.zeros((OUT, ACROSS), np.float32)
    turns = np.array([-0.4, 0, 0.4]) * 2 * np.pi / ACROSS
    rows = np.linspace(-0.5, 0.5, 9) / (OUT - 1)
    for dt in turns:
        for dv in rows:
            b = edge(turn + dt)[None]
            r = b * (REACH / b) ** np.clip(row + dv, 0, 1)[:, None]
            rise = height(r * np.cos(turn + dt)[None], r * np.sin(turn + dt)[None]) - r * r / (2 * EARTH)
            slope = (rise - 110) / r
            top = np.maximum(top, slope)
            middle += slope / (len(turns) * len(rows))
    up = (top * 0.72 + middle * 0.28) * away + 110

    # The first rows run into the town's own ground, just under it.
    town = town_ground()
    rows, cols = town.shape
    x, z = away[0] * np.cos(turn), away[0] * np.sin(turn)
    u, v = (x + 2899.2) / 5798.4 * (cols - 1), (z + 2226.4) / 4452.8 * (rows - 1)
    up += (remap(town, u[None], v[None])[0] - up[0])[None] * np.exp(-((away - away[0]) / 220.0))
    up[0] -= 1.5
    up = np.maximum(up, SEA - away * away / (2 * EARTH))

    # Stored as steps of 5 cm from the last height, low bytes first, which packs small.
    low = float(up.min()) - 1
    q = np.clip(np.round((up - low) * 20), 0, 65535).astype(np.int32)
    step = np.diff(q, axis=1, prepend=np.r_[[0], q[:-1, 0]].reshape(-1, 1)).astype("<i2")
    planes = np.frombuffer(step.tobytes(), np.uint8).reshape(-1, 2).T.tobytes()
    head = struct.pack("<4sHHffff", b"LFFR", ACROSS, OUT, HALF_X, HALF_Z, REACH, low)
    (GAME / "assets/land/far.lft").write_bytes(gzip.compress(head + planes, 9, mtime=0))
    print(f"heights from {up.min():.0f} to {up.max():.0f} m")


# --- colour ---


def numbers(s):
    return [float(v) for v in re.findall(r"-?\d*\.?\d+(?:e-?\d+)?", s)]


def sheet(name, col, row):
    """The aerial photograph out of one US Topo map, four metres to a pixel."""
    pdf = pymupdf.open(next(TOPO.glob(f"*{name}*.pdf")))
    page = pdf[0]
    port = pdf.xref_get_key(page.xref, "VP")[1]
    box = numbers(re.search(r"BBox\[([^\]]+)", port).group(1))
    measure = int(re.search(r"Measure (\d+)", port).group(1))
    earth = np.array(numbers(pdf.xref_get_key(measure, "GPTS")[1])).reshape(-1, 2)
    paper = np.array(numbers(pdf.xref_get_key(measure, "LPTS")[1])).reshape(-1, 2)
    a = np.c_[earth[:, 1] - LON, earth[:, 0] - LAT, np.ones(len(earth))]
    fit_x = np.linalg.lstsq(a, box[0] + (box[2] - box[0]) * paper[:, 0], rcond=None)[0]
    fit_y = np.linalg.lstsq(a, box[1] + (box[3] - box[1]) * paper[:, 1], rcond=None)[0]

    # The photograph is cut into strips. Other pictures on the page are smaller.
    found = page.get_text("dict", flags=pymupdf.TEXT_PRESERVE_IMAGES)["blocks"]
    strips = [b for b in found if b["type"] == 1 and b["height"] < 100 and b["width"] > 4000]
    wide = max(b["width"] for b in strips)
    strips = [b for b in strips if b["width"] == wide]
    k = wide / page.rect.width
    image = np.zeros((int(max(b["bbox"][3] for b in strips) * k) + 60, wide, 3), np.uint8)
    for b in strips:
        part = np.array(Image.open(io.BytesIO(b["image"])).convert("RGB"))
        y = int(round(b["bbox"][1] * k))
        image[y : y + part.shape[0]] = part[::-1] if b["transform"][3] < 0 else part

    w, h = int(round(SHEET_DEGREES * M_LON / FINE)), int(round(SHEET_DEGREES * M_LAT / FINE))
    lon = (np.arange(w) + 0.5) / w * SHEET_DEGREES + SHEET_WEST + col * SHEET_DEGREES - LON
    lat = (1 - (np.arange(h) + 0.5) / h) * SHEET_DEGREES + SHEET_NORTH - (row + 1) * SHEET_DEGREES - LAT
    lon, lat = np.meshgrid(lon, lat)
    x = (fit_x[0] * lon + fit_x[1] * lat + fit_x[2]) * k
    y = (page.rect.height - (fit_y[0] * lon + fit_y[1] * lat + fit_y[2])) * k
    soften = max(1, int(round((x[0, -1] - x[0, 0]) / w)))
    return remap(cv2.blur(image, (soften, soften)) if soften > 1 else image, x, y)


def aerial():
    """All six sheets as one picture, with the seams between them painted over."""
    image = LINEAR[np.vstack([np.hstack([sheet(n, c, r) for c, n in enumerate(line)]) for r, line in enumerate(SHEETS)])]
    h, w = image.shape[0] // len(SHEETS), image.shape[1] // len(SHEETS[0])
    for x in (w, w * 2):
        image[:, x - 3 : x + 3] = image[:, x - 9 : x - 3]
    image[h - 3 : h + 3] = image[h - 9 : h - 3]
    return image


def satellite():
    """The middle of four clear days, forty metres to a pixel."""
    span = COARSE_SIZE * COARSE
    corner = np.linspace(-span / 2, span / 2, 66)
    x, z = np.meshgrid(corner, corner)
    east, north = Transformer.from_crs(4326, 32610, always_xy=True).transform(LON + x / M_LON, LAT - z / M_LAT)
    g = (np.arange(COARSE_SIZE) + 0.5) / COARSE_SIZE * 65
    u, v = np.meshgrid(g, g)
    east, north = remap(east, u, v), remap(north, u, v)

    def scene(job):
        tile, day, craft = job
        name = f"S2{craft}_10S{tile}_{day}_0_L2A"
        with rasterio.open(f"/vsicurl/{SATELLITE}/{tile}/{day[:4]}/{int(day[4:6])}/{name}/TCI.tif") as file:
            a = file.read(out_shape=(3, 2745, 2745)).transpose(1, 2, 0)
            left, top = file.bounds.left, file.bounds.top
        px, py = (east - left) / 40 - 0.5, (top - north) / 40 - 0.5
        a = remap(a, np.clip(px, 0, 2744), py, cv2.BORDER_CONSTANT)
        a[(py <= 1) | (py >= 2743)] = 0
        return a

    days = []
    with ThreadPoolExecutor(8) as pool:
        scenes = list(pool.map(scene, [(tile, *day) for day in CLEAR_DAYS for tile in ("EG", "EH")]))
    for south, north in zip(scenes[::2], scenes[1::2]):
        days.append(np.where(south.sum(2, keepdims=True) > 0, south, north))
    return LINEAR[np.median(np.stack(days), 0).astype(np.uint8)]


def matched(coarse, fine):
    """The satellite's colours, brought to those of the aerial photograph where both see the same ground."""
    h, w = fine.shape[0] // 10, fine.shape[1] // 10
    small = cv2.resize(fine, (w, h), interpolation=cv2.INTER_AREA)
    x = (np.arange(w) + 0.5) * fine.shape[1] * FINE / w + (SHEET_WEST - LON) * M_LON
    z = (np.arange(h) + 0.5) * fine.shape[0] * FINE / h - (SHEET_NORTH - LAT) * M_LAT
    x, z = np.meshgrid(x, z)
    half = COARSE_SIZE * COARSE / 2
    same = remap(coarse, (x + half) / COARSE - 0.5, (z + half) / COARSE - 0.5)

    def terms(c):
        ones = np.ones(c.shape[:-1] + (1,), np.float32)
        return np.concatenate([c, np.sqrt(np.clip(c, 0, None)), c.mean(-1, keepdims=True) ** 2, ones], -1)

    soft = [cv2.GaussianBlur(a, (0, 0), 2).reshape(-1, 3)[::7] for a in (same, small)]
    out = np.clip(terms(coarse) @ np.linalg.lstsq(terms(soft[0]), soft[1], rcond=None)[0], 0.004, 0.8)
    # Past the satellite picture's eastern edge, carry on with the valley's own average.
    end = int((32000 + half) / COARSE)
    out[:, end:] = cv2.blur(out[:, end - 160 : end].mean(1, keepdims=True), (1, 81))
    return out.astype(np.float32)


def smaller(image, times):
    out = [image]
    for _ in range(times):
        h, w = out[-1].shape[:2]
        out.append(cv2.resize(out[-1], (w // 2, h // 2), interpolation=cv2.INTER_AREA))
    return out


def colours():
    fine = aerial()
    coarse = smaller(matched(satellite(), fine), 3)
    left, top = (SHEET_WEST - LON) * M_LON, -(SHEET_NORTH - LAT) * M_LAT
    span_x, span_z, half = fine.shape[1] * FINE, fine.shape[0] * FINE, COARSE_SIZE * COARSE / 2
    fine = smaller(fine, 6)
    turn = (np.arange(WIDE) + 0.5) / WIDE * 2 * np.pi
    rim = edge(turn)
    out = np.zeros((HIGH, WIDE, 3), np.float32)
    parts = 5
    for j in range(HIGH):
        for k in range(parts):
            r = rim * (REACH / rim) ** ((j + (k + 0.5) / parts) / HIGH)
            x, z = r * np.cos(turn), r * np.sin(turn)
            middle = float(np.median(r))
            covers = max(middle * 2 * np.pi / WIDE, middle * 2.9 / HIGH / parts)

            def look(levels, size, u, v):
                a = levels[int(np.clip(math.log2(max(covers, size) / size), 0, len(levels) - 1))]
                return remap(a, (u * a.shape[1] - 0.5)[None], (v * a.shape[0] - 0.5)[None])[0]

            near = look(fine, FINE, (x - left) / span_x, (z - top) / span_z)
            far = look(coarse, COARSE, (x + half) / (2 * half), (z + half) / (2 * half))
            inside = np.minimum(np.minimum(x - left, left + span_x - x), np.minimum(z - top, top + span_z - z))
            blend = np.clip(inside / 1500, 0, 1)[:, None]
            out[j] += (near * blend + far * (1 - blend)) / parts
    cv2.imwrite(str(WORK / "far.png"), (srgb(np.clip(out, 0, 1)) * 255 + 0.5).astype(np.uint8)[..., ::-1])


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    heights()
    colours()
