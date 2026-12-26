"""Make the game's tree files: ten meshes, near and far, their leaves and bark, and pictures for the distance.

    python3 bake.py <ez-tree textures> <work folder>

Needs leaves.png from leaves.py. Writes models.lft, leafa.webp, bark.webp and farn.webp, and the
pictures leaf.png and far.png. Those two stay packed on the graphics card. Turn each into .ktx2 in public/assets/forest with
`toktx --t2 --encode etc1s --clevel 3 --qlevel 180 --genmipmap --assign_oetf srgb far.ktx2 far.png` (255 for leaf).
"""

import gzip
import struct
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from mesh import grow, unit
from raster import linear, srgb, view

SOURCE, WORK = Path(sys.argv[1]), Path(sys.argv[2])
OUT = Path(__file__).resolve().parents[2] / "public/assets/forest"
MODELS = [(name, seed) for name in ("oak", "street", "tall", "conifer", "shrub") for seed in (1, 2)]
TURNS, RISES = 8, (4, 30, 62)
FRAME, ACROSS = 128, 16
# Pictures are stored brighter than life, where eight bits hold more. The game's tint takes it out again.
GAIN = 2.4
VERTEX = np.dtype([("p", "<i2", 3), ("ao", "u1"), ("leaf", "u1"), ("n", "i1", 3), ("pad", "u1"), ("uv", "<u2", 2)])


def bleed(rgb, cover):
    """Carry colour out past the edge of the leaves, so a blurred copy never picks up the background."""
    weight = (cover > 0.02).astype(np.float32) * cover
    levels = [(rgb * weight[..., None], weight)]
    while min(levels[-1][1].shape) > 1:
        levels.append(tuple(cv2.resize(m, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA) for m in levels[-1]))
    out = levels[-1][0] / np.maximum(levels[-1][1], 1e-6)[..., None]
    for colour, w in reversed(levels[:-1]):
        up = cv2.resize(out, (w.shape[1], w.shape[0]), interpolation=cv2.INTER_LINEAR)
        k = np.clip(w * 4, 0, 1)[..., None]
        out = up * (1 - k) + colour / np.maximum(w, 1e-6)[..., None] * k
    return out


def save(name, a, quality):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save((OUT if quality else WORK) / name, **({"quality": quality, "method": 6} if quality else {}))


sheet = np.asarray(Image.open(WORK / "leaves.png")).astype(np.float32) / 255
sheet = np.concatenate([linear(sheet[..., :3]), sheet[..., 3:]], -1).astype(np.float32)
bark = np.asarray(Image.open(SOURCE / "bark.jpg").convert("RGB").resize((256, 256))).astype(np.float32) / 255
bark = linear(bark).astype(np.float32)
bark *= 0.115 / bark.mean() * np.array([1.12, 1.0, 0.88], np.float32)

# Every mesh is stored one unit tall and one unit wide, and stretched to each real tree.
trees = [(grow(name, seed, True), grow(name, seed, False)) for name, seed in MODELS]
sizes = []
for near, far in trees:
    leaf = near.p[near.kind > 0.5]
    tall = near.p[:, 1].max()
    wide = np.percentile(np.hypot(leaf[:, 0], leaf[:, 2]), 88)
    sizes.append((tall, wide, np.hypot(near.p[:, 0], near.p[:, 2]).max() / wide))
    for m in (near, far):
        m.unit = m.p / np.array([wide, tall, wide])

rows = -(-len(MODELS) * len(RISES) * TURNS // ACROSS)
colour = np.zeros((rows * FRAME, ACROSS * FRAME, 3), np.float32)
facing = np.zeros_like(colour)
cover = np.zeros(colour.shape[:2], np.float32)
half = cv2.resize(sheet, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)


def picture(j):
    which, rise, turn = j // (TURNS * len(RISES)), np.radians(RISES[j // TURNS % len(RISES)]), j % TURNS
    tall, wide, spread = sizes[which]
    half_w = wide * spread * 1.04
    half_h = (tall * 0.5 * np.cos(rise) + wide * spread * np.sin(rise)) * 1.04
    return j, *view(trees[which][0], turn / TURNS * 2 * np.pi, rise, FRAME, half_w, half_h, tall / 2, half, bark, 4, 0.33)


with ThreadPoolExecutor(4) as pool:
    for j, c, n, a in pool.map(picture, range(len(MODELS) * len(RISES) * TURNS)):
        y, x = j // ACROSS * FRAME, j % ACROSS * FRAME
        part = slice(y, y + FRAME), slice(x, x + FRAME)
        a = a.astype(np.float32)
        n[..., 1] = np.maximum(n[..., 1], 0.02)
        colour[part] = bleed(c.astype(np.float32), a)
        facing[part] = bleed(unit(n).astype(np.float32), a)
        cover[part] = a
save("far.png", srgb(colour * GAIN), None)
save("farn.webp", np.stack([facing[..., 0] * 0.5 + 0.5, facing[..., 2] * 0.5 + 0.5, cover], -1), 72)

# The cut-out goes in a picture of its own, so neither spoils the other.
cell = 512
leaf = np.zeros((*sheet.shape[:2], 3), np.float32)
for y in range(0, sheet.shape[0], cell):
    for x in range(0, sheet.shape[1], cell):
        part = slice(y, y + cell), slice(x, x + cell)
        leaf[part] = bleed(sheet[part][..., :3], sheet[part][..., 3])
save("leaf.png", srgb(cv2.resize(leaf, (1536, 768), interpolation=cv2.INTER_AREA) * GAIN), None)
save("leafa.webp", cv2.resize(sheet[..., 3], (1536, 768), interpolation=cv2.INTER_AREA), 60)
save("bark.webp", srgb(bark * GAIN), 72)

head = struct.pack("<4sHH", b"LFTR", len(MODELS), TURNS)
body = b""
for pair, (_, wide, spread) in zip(trees, sizes):
    for m in pair:
        v = np.zeros(len(m.p), VERTEX)
        v["p"] = np.round(np.clip(m.unit, -3.9, 3.9) * 8000)
        v["ao"] = np.round(m.ao * 255)
        v["leaf"] = (m.kind > 0.5) * 255
        v["n"] = np.round(unit(m.n) * 127)
        # Bark repeats, so it is stored at an eighth.
        v["uv"] = np.round(np.clip(np.where(m.kind[:, None] < 0.5, m.uv / 8, m.uv), 0, 1) * 65535)
        head += struct.pack("<IIff", len(m.p), m.idx.size, wide, spread)
        for block in (v.tobytes(), m.idx.astype("<u2").tobytes()):
            body += block + b"\0" * (-len(block) % 4)
(OUT / "models.lft").write_bytes(gzip.compress(head + body, 9, mtime=0))
for (name, seed), pair in zip(MODELS, trees):
    print(name, seed, [len(m.idx) for m in pair], "triangles")
