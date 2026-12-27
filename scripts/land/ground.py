"""Bake the colour of the ground: two aerial photos with trees, roofs, cars and shadows taken out.

    python3 scripts/land/ground.py <map data folder> <out folder>

The map data folder holds, one metre to a pixel over the whole map:
  ortho_2018.png, ortho_2021.png   public-domain USDA photos, from the USGS US Topo sheets
  lidar/above16.png                height of whatever stands on the ground, in centimetres
  lidar/trees_mask.png, lidar/buildings_mask.png
Writes ground.png (4096 wide), ground_s.png (2048 wide) and cover.lft (what kind of ground, 4 m cells).
Turn the pictures into public/assets/land/*.ktx2 with `basisu -ktx2 -q 110 -comp_level 1 -mipmap`.
"""
import gzip
import json
import struct
import sys
from pathlib import Path

import cv2
import numpy as np
import shapely
from scipy import ndimage as ndi

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import asphalt, freeway, roads  # noqa: E402

DATA, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAME = Path(__file__).resolve().parents[2] / "public/data"
WEST, NORTH, W, H = -2899.2, -2226.4, 5798, 4452

ramp = np.arange(256) / 255.0
LINEAR = np.where(ramp <= 0.04045, ramp / 12.92, ((ramp + 0.055) / 1.055) ** 2.4).astype(np.float32)


def srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)


def luma(c):
    return c @ np.array([0.3, 0.59, 0.11], np.float32)


def grown(mask, r):
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    return cv2.dilate(mask.astype(np.uint8), disc) > 0


def blur(a, sigma):
    return cv2.GaussianBlur(a.astype(np.float32), (0, 0), sigma)


def noise(size, seed):
    grid = np.random.default_rng(seed).normal(0, 1, (int(H / size) + 3, int(W / size) + 3)).astype(np.float32)
    n = cv2.resize(grid, (W, H), interpolation=cv2.INTER_CUBIC)
    return n / n.std()


def ramped(x, a, b):
    return np.clip((x - a) / (b - a), 0, 1)[..., None]


def fill(colour, weight, keep=1.3):
    """Spread colour from where it was seen into where it was not, smoothly at every scale."""
    levels = [(colour, weight)]
    while min(levels[-1][1].shape) > 2:
        c, w = levels[-1]
        size = ((c.shape[1] + 1) // 2, (c.shape[0] + 1) // 2)
        levels.append((cv2.resize(c, size, interpolation=cv2.INTER_AREA), cv2.resize(w, size, interpolation=cv2.INTER_AREA)))
    out = levels[-1][0] / np.maximum(levels[-1][1], 1e-6)[..., None]
    for c, w in reversed(levels[:-1]):
        up = cv2.resize(out, (w.shape[1], w.shape[0]), interpolation=cv2.INTER_LINEAR)
        k = np.clip(w * keep, 0, 1)[..., None]
        out = up * (1 - k) + c / np.maximum(w, 1e-6)[..., None] * k
    return out


def lakes():
    """The game's own water, as a mask."""
    mask = np.zeros((H, W), np.uint8)
    for b in json.loads((GAME / "water.json").read_text())["bodies"]:
        p = np.array(b["p"]).reshape(-1, 2) - [WEST, NORTH]
        cv2.fillPoly(mask, [np.round(p * 8).astype(np.int32)], 1, shift=3)
    return mask > 0


def streets():
    """The game's own asphalt, as a mask, and the lines of private drives where the survey saw none for the trees."""
    fixed = lambda line: np.round((line - [WEST, NORTH]) * 8).astype(np.int32)
    mask = cv2.resize(asphalt()[: 2 * H, : 2 * W], (W, H), interpolation=cv2.INTER_AREA)
    for part in shapely.get_parts(freeway()[0]):
        cv2.fillPoly(mask, [fixed(shapely.get_coordinates(ring)) for ring in shapely.get_rings(part)], 255, shift=3)
    near = grown(mask > 127, 2)
    for r in roads():
        if r["path"] or r["over"]:
            continue
        along = np.r_[0, np.cumsum(np.hypot(*np.diff(r["p"], axis=0).T))]
        line = np.stack([np.interp(np.arange(along[-1]), along, r["p"][:, k]) for k in (0, 1)], 1)
        x, z = (np.clip((line - [WEST, NORTH]).T, 0, [[W - 1], [H - 1]])).astype(int)
        for run in np.split(np.arange(len(line)), np.flatnonzero(np.diff(near[z, x])) + 1):
            if len(run) > 3 and not near[z[run[0]], x[run[0]]]:
                cv2.polylines(mask, [fixed(line[max(run[0] - 3, 0) : run[-1] + 4])], False, 255, round(r["w"]), cv2.LINE_8, 3)
    return mask > 127


# What six known things measure in the photo, and what they are on the ground. One matrix takes the haze out.
SEEN = [[0.355, 0.300, 0.249], [0.172, 0.198, 0.104], [0.300] * 3, [0.420, 0.360, 0.300], [0.060, 0.080, 0.062], [0.03, 0.04, 0.06], [0.55] * 3]
TRUE = [[0.430, 0.322, 0.158], [0.105, 0.166, 0.047], [0.285, 0.275, 0.255], [0.440, 0.335, 0.210], [0.040, 0.062, 0.022], [0, 0, 0], [0.52, 0.51, 0.49]]
HAZE = np.linalg.lstsq(np.c_[np.array(SEEN), np.ones(7)], np.array(TRUE), rcond=None)[0].astype(np.float32)


def clean(photo):
    c = np.clip(photo @ HAZE[:3] + HAZE[3], 0.008, 0.8)
    c[..., 1] = np.maximum(c[..., 1], c[..., 0] * 0.46)
    # Dry grass came out pink. Real red things (roofs, clay courts) keep their red.
    red = np.clip((c[..., 0] / np.maximum(c[..., 1], 0.01) - 1.55) / 0.3, 0, 1)
    c[..., 1] = np.maximum(c[..., 1], c[..., 0] * (0.785 - 0.30 * red))
    least = c[..., 0] * 0.395
    c[..., 2] = np.maximum(c[..., 2], np.minimum(least, least - (c[..., 1] - c[..., 0] * 0.80) * 0.55))
    return c


def main():
    a8 = cv2.imread(str(DATA / "ortho_2021.png"))[..., ::-1]
    b8 = cv2.imread(str(DATA / "ortho_2018.png"))[..., ::-1]
    # White gutters where the map sheets meet.
    gutter = (a8.min(2) > 238) | (b8.min(2) > 238)
    gutter[3672:3679] = True
    gutter[3672:, 2895:2906] = True
    gutter[:, 5188:5197] |= a8[:, 5188:5197].min(2) > 215
    now, then = LINEAR[a8], LINEAR[b8]
    above = cv2.imread(str(DATA / "lidar/above16.png"), cv2.IMREAD_UNCHANGED)[:H, :W] / np.float32(100)
    trees = cv2.imread(str(DATA / "lidar/trees_mask.png"), 0)[:H, :W] > 0
    houses = cv2.imread(str(DATA / "lidar/buildings_mask.png"), 0)[:H, :W] > 0
    street, water = streets(), lakes()
    # The photos lie up to a metre off, and what they show of a street is no color for the ground beside it.
    road = grown(street, 1)
    solid = grown(trees | houses | (above > 1.8), 1)
    bare = ~solid & ~water & ~grown(gutter, 1)
    open_ground = bare & ~road

    # The older photo was printed lighter. Match its tones to the newer one.
    for c in range(3):
        qa, qb = (np.percentile(p[..., c][open_ground][::50], [10, 50, 90]) for p in (now, then))
        then[..., c] = np.interp(then[..., c], [0, *qb, 1], [0, *qa, 1])
    now, then = clean(now), clean(then)

    near, bank = grown(solid, 8), grown(water, 10)

    def sort(photo):
        """Which pixels show growing ground, and which show paving. Shadows are neither."""
        light = luma(photo)
        w = open_ground.astype(np.float32)
        around = blur(light * w, 12) / np.maximum(blur(w, 12), 0.02)
        most, least = photo.max(2), photo.min(2)
        strong = (most - least) / np.maximum(most, 1e-3)
        dark = ((light < around * 0.56) & near) | (light < 0.055) | ((light < 0.12) & bank)
        blue = photo[..., 2] > photo[..., 0] * 1.22 + 0.01
        green = (2 * photo[..., 1] - photo[..., 0] - photo[..., 2]) / np.maximum(photo.sum(2), 0.02)
        lawn = (green > 0.10) & (light > 0.042) & ~blue
        grows = open_ground & ((~grown(dark, 1) & (strong > 0.34)) | lawn) & ~blue & (light < 0.6)
        paved = bare & ~dark & (strong <= 0.34) & (light > 0.07) & (light < 0.66) & ~blue
        return grows, paved

    grows_now, paved_now = sort(now)
    grows_then, paved_then = sort(then)
    w_now, w_then = grows_now.astype(np.float32), grows_then.astype(np.float32) * 0.7
    ground = fill(now * w_now[..., None] + then * w_then[..., None], w_now + w_then)

    # Paving seen in both years, and big enough to be a patio, a court or a lot.
    both = (paved_now & grown(paved_then, 1)) | (paved_then & grown(paved_now, 1))
    lots = cv2.morphologyEx((both & ~road).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    _, label, stats, _ = cv2.connectedComponentsWithStats(lots)
    lots = (stats[label, cv2.CC_STAT_AREA] > 24) & (label > 0)

    # What grows under trees nobody can see from the air: leaf litter in the woods, ivy and bark in the gardens.
    from_house = ndi.distance_transform_edt(~houses)
    crowns = blur(trees, 7)
    in_town = np.clip(1 - (from_house - 20) / 35, 0, 1).astype(np.float32)[..., None]
    mottle = blur(np.random.default_rng(1).normal(0, 1, (H, W)), 3.5)
    mottle /= mottle.std()
    ivy = np.clip(0.5 + mottle * 0.55, 0, 1)[..., None]
    bark = np.array([0.135, 0.098, 0.055], np.float32) * (1 - ivy) + np.array([0.080, 0.112, 0.036], np.float32) * ivy
    litter = np.array([0.215, 0.166, 0.088], np.float32) * (1 + 0.16 * np.clip(mottle, -1.5, 1.5)[..., None])
    under = litter * (1 - in_town) + bark * in_town

    # Gardens the photos cannot see into: lawn, bark and dry grass in patches, as gardens here are.
    known = np.clip(blur(np.clip(w_now + w_then, 0, 1), 5) * 3.2, 0, 1)
    z, x = np.mgrid[0:H, 0:W].astype(np.float32)
    x += WEST
    z += NORTH
    beds, dry = noise(13, 4) + 0.35 * noise(3.1, 5), noise(17, 6) + 0.35 * noise(3.7, 7)
    yard = np.array([0.110, 0.150, 0.050], np.float32) * (1 + 0.10 * noise(5, 8)[..., None])
    yard += (np.array([0.170, 0.120, 0.070], np.float32) - yard) * ramped(beds, 0.25, 0.5)
    yard += (np.array([0.300, 0.240, 0.130], np.float32) - yard) * ramped(dry, 0.75, 1.0)
    downtown = ((x > 20) & (x < 1040) & (z > -720) & (z < -220)) | (np.hypot(x - 32, z + 577) < 190)
    shops = np.clip(1 - cv2.distanceTransform((~downtown).astype(np.uint8), cv2.DIST_L2, 5) / 45, 0, 1)
    k = blur(np.clip(1 - (from_house - 26) / 14, 0, 1) * (1 - known) * (1 - shops), 1.5)[..., None] * 0.88
    ground = ground * (1 - k) + yard * k
    seen = lots | grows_now | grows_then
    k = blur(np.clip(crowns * 1.25 - 0.12, 0, 1) * np.where(seen, 0.25, 0.86), 1.2)[..., None]
    ground = ground * (1 - k) + under * k

    # Paving, with the cars, their shadows and the paint smoothed away. Between two lots there is more lot.
    w = ((paved_now * 1.0 + paved_then * 0.7) * ~grown(above > 0.6, 1)).astype(np.float32)
    both_years = np.minimum(now * paved_now[..., None] + then * paved_then[..., None] * 0.7, 0.5 * w.max())
    paving = cv2.medianBlur((srgb(np.clip(fill(both_years * ~grown(above > 0.6, 1)[..., None], w), 0, 1)) * 255).astype(np.uint8), 5)
    paving = blur(LINEAR[paving], 1.4)
    hard = lots | street
    joined = cv2.morphologyEx(hard.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0
    planted = cv2.morphologyEx((grows_now | grows_then).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    hard |= ((joined & ~planted & ~trees) | houses) & (shops > 0.5)
    k = blur(hard, 0.7)[..., None]
    ground = ground * (1 - k) + paving * k
    # Trees keep some of the sky off what is under and beside them.
    ground *= 1 - 0.26 * np.clip(blur(trees, 2.6), 0, 1)[..., None]
    print("lots", lots.mean().round(4), "paved", hard.mean().round(4), "middle colour", np.median(ground.reshape(-1, 3)[::97], 0).round(3))

    small = lambda a: cv2.resize(a.astype(np.float32), (W // 4, H // 4), interpolation=cv2.INTER_AREA)
    v = small(ground)
    green = (2 * v[..., 1] - v[..., 0] - v[..., 2]) / np.maximum(v.sum(2), 0.02)
    # 0 paved, 1 straw, 2 lawn, 3 litter: the numbers `Cover` has in src/game/ground.ts.
    kind = np.where(small(hard | houses) > 0.35, 0, np.where(green > 0.085, 2, np.where(luma(v) > 0.2, 1, 3))).astype(np.uint8)
    kind[small(water) > 0.3] = 0
    print("cover", np.bincount(kind.ravel()) / kind.size)
    head = struct.pack("<4sHH", b"LFCV", kind.shape[1], kind.shape[0])
    (OUT / "cover.lft").write_bytes(gzip.compress(head + kind.tobytes(), 9, mtime=0))
    for wide, deep, name in ((4096, 3144, "ground"), (2048, 1572, "ground_s")):
        img = cv2.resize(ground.astype(np.float32), (wide, deep), interpolation=cv2.INTER_AREA)
        img = np.clip(img + (img - blur(img, 1.1)) * 0.35, 0, 1)
        cv2.imwrite(str(OUT / f"{name}.png"), (srgb(img) * 255 + 0.5).astype(np.uint8)[..., ::-1])


main()
