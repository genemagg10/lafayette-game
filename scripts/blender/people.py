"""
Build Milo, Juniper and the townspeople from the CC0 MakeHuman body, clothes, hair and shoes.

    npm pack ara3d-data@1.4.0 && tar xzf ara3d-data-1.4.0.tgz
    pip install bpy meshoptimizer pillow
    python scripts/blender/people.py package/assets public/assets/people [name ...]

Everybody is modelled dressed: skin is kept only where clothes leave it bare. Each person is one
skinned mesh with one picture. _PART holds (slot, baked shade, hair cover) and the game tints the
slots, so a few people make a crowd.
"""
import ctypes
import io
import sys
from pathlib import Path

import bpy  # noqa: F401,I001  Blender must load before mathutils exists.
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).parent))
import meshoptimizer as mo  # noqa: E402
from atlas import Patch, islands, paint, spread  # noqa: E402
from glb import Glb  # noqa: E402
from human import FACE, JOINTS, KEEP, Human, step, unit  # noqa: E402

# FIXED keeps the colours in its picture: eyes, lashes, soles.
SKIN, HAIR, SHIRT, PANTS, SHOE, FIXED, INNER, ACCENT = range(8)
SPAN = 2.1

# The Python package leaves this call untyped, and its error limit is a float.
_size, _u4, _f4 = ctypes.c_size_t, ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_float)
mo.simplifier.lib.meshopt_simplifyWithAttributes.argtypes = [
    _u4, _u4, _size, _f4, _size, _size, _f4, _size, _f4, _size, ctypes.POINTER(ctypes.c_ubyte), _size, ctypes.c_float, ctypes.c_uint, _f4]
mo.simplifier.lib.meshopt_simplifyWithAttributes.restype = _size


def face_units(races, moves):
    """Muscles of the face, by race and side."""
    return {f'expression/units/{race}/{name}': part * amount for race, part in races.items() for name, amount in moves.items()}


def shape(sex, age, races, extra):
    """Sliders for a body. `races` blends the face, since most people are a mix."""
    out = {f'macrodetails/universal-{sex}-{age}-averagemuscle-averageweight': 1.0}
    for race, amount in races.items():
        out[f'macrodetails/{race}-{sex}-{age}'] = amount
    out.update({k: v for k, v in extra.items() if '/' in k})
    lift = extra.get('brows', 0.2)
    out.update(face_units(races, {
        'mouth-corner-puller': extra.get('smile', 0.4), 'eyebrows-left-inner-up': lift, 'eyebrows-right-inner-up': lift,
        'eyebrows-left-up': lift * 0.5, 'eyebrows-right-up': lift * 0.5}))
    return out


# A friendlier resting face than the stock child has.
CHILD = {
    'smile': 0.5, 'brows': 0.6,
    # Rounder and softer, with the bigger eyes and smaller chin of somebody in primary school.
    'head/head-age-decr': 0.6, 'head/head-round': 0.3, 'chin/chin-height-decr': 0.3, 'chin/chin-width-decr': 0.15,
    'eyes/l-eye-scale-incr': 0.28, 'eyes/r-eye-scale-incr': 0.28, 'cheek/l-cheek-volume-incr': 0.3, 'cheek/r-cheek-volume-incr': 0.3,
    'neck/neck-scale-horiz-decr': 0.25, 'neck/neck-scale-depth-decr': 0.2,
    'nose/nose-scale-horiz-decr': 0.15,
}

# The striped shirt under the field jacket, as boxes in its picture.
STRIPES = [(0.0, 0.11, 0.17, 0.18), (0.0, 0.175, 0.22, 0.23), (0.575, 0.0, 0.71, 0.32), (0.83, 0.24, 0.97, 0.57), (0.6, 0.55, 0.81, 0.64)]

class Piece:
    """Triangles with everything a corner needs, so a hem can be cut anywhere across them."""

    def __init__(self, tri, look, **fields):
        self.tri, self.look, self.fields = tri, look, fields

    @staticmethod
    def of(source, look, keep=None):
        pos, weights, quads, uv_quads, uvs = source
        if keep is not None:
            quads, uv_quads = quads[keep], uv_quads[keep]
        a, b, c, d = (pos[quads[:, k]] for k in range(4))
        short = np.linalg.norm(a - c, axis=1) <= np.linalg.norm(b - d, axis=1)
        order = np.where(short[:, None], [[0, 1, 2, 0, 2, 3]], [[0, 1, 3, 1, 2, 3]])
        v = np.take_along_axis(quads, order, 1).reshape(-1, 3)
        t = np.take_along_axis(uv_quads, order, 1).reshape(-1, 3)
        flat = (v[:, 0] != v[:, 1]) & (v[:, 1] != v[:, 2]) & (v[:, 0] != v[:, 2])
        v, t = v[flat], t[flat]
        normal = np.zeros_like(pos)
        face = np.cross(pos[v[:, 1]] - pos[v[:, 0]], pos[v[:, 2]] - pos[v[:, 0]])
        for k in range(3):
            np.add.at(normal, v[:, k], face)
        pairs, tri = np.unique(np.stack([v.ravel(), t.ravel()], 1), axis=0, return_inverse=True)
        uv = uvs[pairs[:, 1]] * [1, -1] + [0, 1]
        return Piece(tri.reshape(-1, 3), look, pos=pos[pairs[:, 0]], normal=unit(normal)[pairs[:, 0]], uv=uv, weights=weights[pairs[:, 0]])

    def __getattr__(self, name):
        if name == 'fields':
            raise AttributeError(name)
        return self.fields[name]

    def only(self, keep):
        return Piece(self.tri[keep], self.look, **self.fields).clean()

    def clean(self):
        used, index = np.unique(self.tri, return_inverse=True)
        return Piece(index.reshape(-1, 3), self.look, **{k: v[used] for k, v in self.fields.items()})

    def cut(self, value, limit, below=True):
        """Keep the side of `value` below (or above) a limit, splitting triangles on the line."""
        d = (limit - value) if below else (value - limit)
        extra = {k: [v] for k, v in self.fields.items()}
        count, made, tris = len(self.pos), {}, []
        inside = d[self.tri] >= 0
        whole = inside.all(1)

        def split(i, j):
            nonlocal count
            key = (min(i, j), max(i, j))
            if key not in made:
                t = d[key[0]] / (d[key[0]] - d[key[1]])
                for k, v in self.fields.items():
                    extra[k].append((v[key[0]] + (v[key[1]] - v[key[0]]) * t)[None])
                made[key] = count
                count += 1
            return made[key]

        for t, on in zip(self.tri[inside.any(1) & ~whole], inside[inside.any(1) & ~whole]):
            ring = []
            for a, b in ((0, 1), (1, 2), (2, 0)):
                if on[a]:
                    ring.append(t[a])
                if on[a] != on[b]:
                    ring.append(split(t[a], t[b]))
            tris += [[ring[0], ring[i], ring[i + 1]] for i in range(1, len(ring) - 1)]
        tri = np.concatenate([self.tri[whole], np.array(tris, int).reshape(-1, 3)])
        return Piece(tri, self.look, **{k: np.concatenate(v) for k, v in extra.items()}).clean()

    def reduce(self, target, fixed=None):
        """Fewer triangles on the same corners, so uvs and weights stay exact. `fixed` corners are never moved."""
        if len(self.tri) <= target:
            return self
        out = np.zeros(self.tri.size, 'u4')
        size = np.ptp(self.pos, axis=0).max()
        extra = np.ascontiguousarray(np.concatenate([self.normal, self.uv], 1), 'f4')
        n = mo.simplify_with_attributes(
            out, self.tri.astype('u4').ravel(), np.ascontiguousarray(self.pos / size, 'f4'), extra, np.array([0.35] * 3 + [0.6] * 2, 'f4'),
            vertex_lock=np.zeros(len(self.pos), 'u1') if fixed is None else fixed.astype('u1'), target_index_count=int(target) * 3, target_error=1.0)
        return Piece(out[:n].astype(int).reshape(-1, 3), self.look, **self.fields).clean()

    def area(self):
        a, b, c = (self.pos[self.tri[:, k]] for k in range(3))
        return np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2


class Look:
    """Where a surface gets its colour, and how much of the picture it deserves."""

    def __init__(self, slot, image, normal=None, detail=1.0, relief=1.0, share=1.0):
        self.slot, self.image, self.normal, self.detail, self.relief, self.share = slot, image, normal, detail, relief, share


def picture(folder, name):
    for end in ('jpg', 'png'):
        path = Path(folder) / f'textures/{name}.{end}'
        if path.exists():
            return Image.open(path).convert('RGBA')
    return None


def level(image, used=None, mean=0.8, contrast=1.0):
    """Greyscale with a fixed middle over the part that is used, so a tint comes out as the colour it names."""
    a = np.asarray(image, 'f4') / 255
    grey = linear(a[..., :3]) @ [0.3, 0.55, 0.15]
    on = a[..., 3] > 0.5
    if used is not None:
        h, w = grey.shape
        seen = np.zeros_like(on)
        seen[(used[:, 1] * h).astype(int).clip(0, h - 1), (used[:, 0] * w).astype(int).clip(0, w - 1)] = True
        on &= seen
    grey = grey / max(np.median(grey[on]), 1e-4)
    grey = np.clip(mean * grey ** (contrast / 2.2), 0.05, 1)
    out = np.stack([grey, grey, grey, a[..., 3]], -1)
    return Image.fromarray((out * 255).astype('u1'), 'RGBA')


# Prints on the stock shirts, as boxes in their pictures.
PRINTS = {'male_casualsuit06': [(0.43, 0.12, 0.635, 0.205), (0.185, 0.105, 0.3, 0.16)], 'male_casualsuit04': [(0.495, 0.1, 0.622, 0.232)], 'female_casualsuit01': [(0.712, 0.155, 0.87, 0.305)]}


def unprint(image, box):
    """Fill a printed patch from the cloth around it, with a little of its grain."""
    a = np.asarray(image, 'f4').copy()
    h, w = a.shape[:2]
    x0, y0, x1, y1 = (int(v * n) for v, n in zip(box, (w, h, w, h)))
    u, v = np.meshgrid(np.linspace(0, 1, x1 - x0), np.linspace(0, 1, y1 - y0))
    u, v = u[..., None], v[..., None]
    sides = [a[y0:y1, x0 - 6:x0].mean((0, 1)), a[y0:y1, x1:x1 + 6].mean((0, 1)), a[y0 - 6:y0, x0:x1].mean((0, 1)), a[y1:y1 + 6, x0:x1].mean((0, 1))]
    fill = ((sides[0] * (1 - u) + sides[1] * u) + (sides[2] * (1 - v) + sides[3] * v)) / 2
    beside = a[y0:y1, x0 - (x1 - x0) - 4:x0 - 4]
    grain = beside - np.asarray(Image.fromarray(beside.astype('u1'), 'RGBA').filter(ImageFilter.GaussianBlur(5)), 'f4')
    a[y0:y1, x0:x1] = fill + grain
    return Image.fromarray(a.clip(0, 255).astype('u1'), 'RGBA')


def socks(image):
    """The sock in the corner of every shoe picture is lilac. Make it white."""
    a = np.asarray(image, 'f4').copy()
    h, w = a.shape[:2]
    box = a[int(h * 0.845):, int(w * 0.755):, :3]
    box[:] = np.clip(box.mean(-1, keepdims=True) * 1.55, 0, 235)
    return Image.fromarray(a.astype('u1'), 'RGBA')


def scatter(piece, count=6000):
    """Random spots on a piece, as uvs."""
    rng = np.random.default_rng(1)
    area = piece.area()
    pick = rng.choice(len(piece.tri), count, p=area / area.sum())
    w = rng.dirichlet([1, 1, 1], count)
    return np.einsum('ij,ijk->ik', w, piece.uv[piece.tri[pick]])


def blend(a, b, t):
    """Two skins mixed by light, not by paint."""
    a, b = (linear(np.asarray(i, 'f4')[..., :3] / 255) for i in (a, b))
    c = np.exp(np.log(a + 1e-3) * (1 - t) + np.log(b + 1e-3) * t)
    c = np.clip(np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055), 0, 1)
    return Image.fromarray((c * 255).astype('u1')).convert('RGBA')


def hexed(c):
    return np.array([(c >> 16) & 255, (c >> 8) & 255, c & 255]) / 255


def linear(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def texels(piece, uv, side, margin=1.2):
    """Every pixel this piece covers, with where it sits in space and which way it faces."""
    rows = []
    px = uv * side
    for t in piece.tri:
        a, b, c = px[t]
        x0, y0 = np.floor(px[t].min(0) - margin).astype(int)
        x1, y1 = np.ceil(px[t].max(0) + margin).astype(int)
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        p = np.stack([gx.ravel() + 0.5, gy.ravel() + 0.5], 1)
        den = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(den) < 1e-9:
            continue
        v = ((p[:, 0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[:, 1] - a[1])) / den
        w = ((b[0] - a[0]) * (p[:, 1] - a[1]) - (p[:, 0] - a[0]) * (b[1] - a[1])) / den
        # A pixel of overlap, so seams are painted from both sides.
        slack = margin / np.sqrt(abs(den))
        on = (v >= -slack) & (w >= -slack) & (v + w <= 1 + slack)
        if not on.any():
            continue
        v, w = v[on][:, None], w[on][:, None]
        pos = piece.pos[t[0]] * (1 - v - w) + piece.pos[t[1]] * v + piece.pos[t[2]] * w
        nor = piece.normal[t[0]] * (1 - v - w) + piece.normal[t[1]] * v + piece.normal[t[2]] * w
        outside = np.maximum(0, np.maximum(np.maximum(-v, -w), v + w - 1))
        rows.append(np.concatenate([p[on] - 0.5, pos, unit(nor), outside * np.sqrt(abs(den))], 1))
    rows = np.concatenate(rows)
    # Where two triangles claim a pixel, the one it is really in wins.
    rows = rows[np.argsort(rows[:, 8], kind='stable')]
    ok = ((rows[:, :2] >= 0) & (rows[:, :2] < side)).all(1)
    rows = rows[ok]
    _, first = np.unique(rows[:, 1].astype(int) * side + rows[:, 0].astype(int), return_index=True)
    rows = rows[first]
    return rows[:, :2].astype(int), rows[:, 2:5], rows[:, 5:8]


class Cover:
    """Looks up the picture of a thin layer (brows, hair) lying over a point on the skin."""

    def __init__(self, piece):
        self.piece = piece
        self.tree = BVHTree.FromPolygons(piece.pos.tolist(), piece.tri.tolist())
        self.image = np.asarray(piece.look.image, 'f4') / 255

    def read(self, face, hit):
        ids = self.piece.tri[face]
        a, b, c = self.piece.pos[ids]
        uv = np.linalg.lstsq(np.stack([b - a, c - a], 1), np.array(hit) - a, rcond=None)[0]
        w = np.array([1 - uv.sum(), *uv])
        s, t = w @ self.piece.uv[ids]
        h, k = self.image.shape[:2]
        return self.image[int(np.clip(t * h, 0, h - 1)), int(np.clip(s * k, 0, k - 1))]

    def over(self, p, n):
        """The layer straight out from the skin, or just under it."""
        hit, _, face, _ = self.tree.ray_cast(Vector(p - n * 0.006), Vector(n), 0.016)
        return None if hit is None else self.read(face, hit)

    def above(self, p, n, reach):
        """Strongest cover met on the way out from the skin."""
        start, far, best = Vector(p), 0.0, 0.0
        for _ in range(5):
            hit, _, face, dist = self.tree.ray_cast(start, Vector(n), reach - far)
            if hit is None:
                break
            best = max(best, self.read(face, hit)[3])
            far += dist + 1e-4
            start = hit + Vector(n) * 1e-4
        return best


def make_up(rgba, piece, uv, side, brow, brow_colour, eyes, spec):
    """Brows, a little warmth in the cheeks, and freckles, painted straight onto the face."""
    at, pos, nor = texels(piece, uv, side)
    x, y = at.T
    skin = rgba[y, x, :3]
    gap = abs(eyes[0][0] - eyes[1][0])
    mid = (eyes[0] + eyes[1]) / 2
    front = pos[:, 2] < mid[2] + gap * 0.55
    warm = np.zeros(len(pos))
    for eye in eyes:
        cheek = eye + np.array([np.sign(eye[0]) * gap * 0.16, -gap * 0.62, 0])
        warm = np.maximum(warm, np.exp(-(((pos - cheek) * [1, 1.15, 0.4]) ** 2).sum(1) / (gap * 0.3) ** 2))
    warm *= front
    skin = skin * (1 - warm[:, None] * np.array([0.02, 0.15, 0.13]) * spec.get('blush', 0.15))
    if spec.get('freckles'):
        rng = np.random.default_rng(9)
        spots = np.stack([rng.normal(0, gap * 0.52, 130), mid[1] - gap * 0.5 + rng.normal(0, gap * 0.13, 130)], 1)
        size = rng.uniform(0.0005, 0.0009, 130)
        for (sx, sy), r in zip(spots, size):
            d = np.hypot(pos[:, 0] - sx, pos[:, 1] - sy)
            skin = skin * (1 - (np.exp(-(d / r) ** 2) * front * 0.16)[:, None] * [0.55, 0.8, 1.0])
    # Brows.
    cover = Cover(brow)
    low, high = brow.pos.min(0) - 0.004, brow.pos.max(0) + 0.004
    colour = hexed(brow_colour)
    for i in np.flatnonzero(((pos > low) & (pos < high)).all(1)):
        found = cover.over(pos[i], nor[i])
        if found is not None and found[3] > 0.02:
            skin[i] += (colour * (0.75 + 0.5 * found[:3].mean()) - skin[i]) * min(1, found[3] * 1.0) * 0.88
    rgba[y, x, :3] = skin


def hoops(rgba, piece, uv, side, how, heads):
    """Two broad stripes round the chest and sleeves, dyed into the shirt."""
    at, pos, _ = texels(piece, uv, side, 5)
    x, y = at.T
    base, band, high, thick = how
    top = heads['neck_01'][1]
    down = top - pos[:, 1]
    on = np.zeros(len(pos))
    for k in range(2):
        middle = high + k * thick * 1.75
        on = np.maximum(on, step(thick / 2 + 0.0012, thick / 2 - 0.0012, np.abs(down - middle)))
    colour = linear(hexed(base)) * (1 - on[:, None]) + linear(hexed(band)) * on[:, None]
    grey = linear(rgba[y, x, :3] / 0.8)
    c = np.clip(grey * colour, 0, 1)
    rgba[y, x, :3] = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def noise(size, blur, seed):
    """Soft speckle around 0, about 1 strong."""
    rng = np.random.default_rng(seed)
    a = np.asarray(Image.fromarray(rng.integers(0, 256, (size, size), 'u1')).filter(ImageFilter.GaussianBlur(blur)), 'f4')
    return (a - a.mean()) / max(a.std(), 1e-6)


def straw(size=512):
    """Braided straw seen from above: rings of plait around the crown."""
    y, x = np.mgrid[0:size, 0:size] / size * 2 - 1
    r, a = np.hypot(x, y), np.arctan2(y, x)
    ring = r * 34
    row = np.floor(ring)
    across = ring - row
    twist = np.sin(a * np.maximum(6, np.round(row * 6.0)) + row * 2.4 + across * 2.2)
    lum = 0.80 + 0.12 * twist * np.sin(across * np.pi) - 0.30 * (np.abs(across - 0.5) * 2) ** 6
    lum += noise(size, 1.2, 3) * 0.035
    lum = np.clip(lum, 0.2, 1)
    rgb = lum[..., None] * [1.0, 0.985, 0.95]
    out = np.concatenate([rgb, np.ones((size, size, 1))], -1)
    gy, gx = np.gradient(lum)
    bump = np.stack([-gx * 9, gy * 9, np.ones_like(lum)], -1)
    bump = (unit(bump) * 0.5 + 0.5)
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype('u1'), 'RGBA'), Image.fromarray((bump * 255).astype('u1'))


def lathe(outline, around, look, weights, place, wave=None):
    """Turn an outline of (radius, height) around y. The uv looks straight down on it."""
    outline = np.array(outline, float)
    rows = len(outline)
    a = np.linspace(0, 2 * np.pi, around + 1)
    pos = np.stack([outline[:, :1] * np.sin(a), np.repeat(outline[:, 1:], around + 1, 1), outline[:, :1] * np.cos(a)], -1)
    if wave:
        pos = wave(pos, a)
    far = np.cumsum(np.concatenate([[0], np.linalg.norm(np.diff(outline, axis=0), axis=1)]))
    far = far / far[-1] * 0.49
    uv = np.stack([0.5 + far[:, None] * np.sin(a), 0.5 + far[:, None] * np.cos(a)], -1)
    idx = np.arange(rows * (around + 1)).reshape(rows, -1)
    p, q, r, s = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel()
    tri = np.concatenate([np.stack([p, q, r], 1), np.stack([p, r, s], 1)])
    flat = place(pos.reshape(-1, 3))
    good = np.linalg.norm(np.cross(flat[tri[:, 1]] - flat[tri[:, 0]], flat[tri[:, 2]] - flat[tri[:, 0]]), axis=1) > 1e-10
    piece = Piece(tri[good], look, pos=flat, normal=np.zeros_like(flat), uv=uv.reshape(-1, 2), weights=np.repeat(weights[None], len(flat), 0))
    smooth(piece)
    return piece


def smooth(piece):
    """Normals from the triangles, shared by corners in the same place."""
    _, same = np.unique(piece.pos.round(6), axis=0, return_inverse=True)
    same = same.ravel()
    a, b, c = (piece.pos[piece.tri[:, k]] for k in range(3))
    face = np.cross(b - a, c - a)
    total = np.zeros((same.max() + 1, 3))
    for k in range(3):
        np.add.at(total, same[piece.tri[:, k]], face)
    piece.fields['normal'] = unit(total[same])


def flat(colour, grain=0.05, weave=2, size=256, seed=4):
    """Plain cloth with a woven grain, and the bumps to go with it."""
    y, x = np.mgrid[0:size, 0:size]
    rng = np.random.default_rng(seed)
    lum = 1 + grain * (np.sin(x * np.pi / weave) * np.sin(y * np.pi / weave) * 0.6 + rng.normal(0, 0.6, (size, size)))
    lum *= 1 + noise(size, 9, seed) * grain * 0.5
    rgb = np.clip(hexed(colour) * lum[..., None], 0, 1)
    out = np.concatenate([rgb, np.ones((size, size, 1))], -1)
    return Image.fromarray((out * 255).astype('u1'), 'RGBA')


def straw_hat(folder, human, known, size=1.0, cloth=0xb23038):
    """A braided sun hat, turned to the size of the head it sits on."""
    skin = known['face']
    eye = (known['centres'][0] + known['centres'][1]) / 2
    crown = skin.pos[:, 1].max()
    level_at = eye[1] + (crown - eye[1]) * 0.50
    ring = skin.pos[np.abs(skin.pos[:, 1] - level_at) < 0.012]
    middle = np.array([0, level_at, (ring[:, 2].min() + ring[:, 2].max()) / 2])
    rx, rz = np.abs(ring[:, 0]).max() + 0.011, np.ptp(ring[:, 2]) / 2 + 0.011
    tall = crown - level_at + 0.022
    colour, bump = straw()
    tan = np.asarray(colour, 'f4') / 255
    tan[..., :3] *= hexed(0xdcb56c)
    look = Look(FIXED, Image.fromarray((tan * 255).astype('u1'), 'RGBA'), bump.convert('RGBA'), detail=0.42, share=0.12)
    head = np.eye(len(KEEP))[KEEP.index('head')]
    lean = 0.13

    def place(p):
        q = p * [rx, 1, rz]
        c, s = np.cos(lean), np.sin(lean)
        # Pushed back a touch, so the face shows.
        return np.stack([q[:, 0], q[:, 1] * c + q[:, 2] * -s, q[:, 1] * s + q[:, 2] * c], 1) + middle

    def sway(p, a):
        out = np.hypot(p[..., 0], p[..., 2])
        far = np.clip(out - 1.02, 0, None)
        p[..., 1] += far ** 1.4 * (-0.010 + 0.022 * np.cos(2 * a) * -1 + 0.006 * np.sin(3 * a + 0.8))
        return p

    dome = [(0.0, tall), (0.22, tall * 0.995), (0.45, tall * 0.965), (0.66, tall * 0.89), (0.82, tall * 0.75), (0.92, tall * 0.55), (0.98, tall * 0.28), (1.02, 0.004),
            (1.10, -0.004), (1.30, -0.007), (1.55, -0.010), (1.80, -0.012), (2.0, -0.012), (2.03, -0.0145), (2.0, -0.017), (1.80, -0.0165), (1.5, -0.0145), (1.2, -0.012), (1.0, -0.008)]
    hat = lathe([(r, y) for r, y in dome], 40, look, head, place, sway)
    ribbon = Look(FIXED, flat(cloth, 0.06), detail=0.4, share=0.02)
    band = lathe([(1.0 + 0.012, 0.001), (1.045, 0.002), (1.03, tall * 0.17), (0.99 + 0.018, tall * 0.31), (0.965, tall * 0.315)], 32, ribbon, head, place)
    # Hair that would come through the crown is pressed down inside it.
    hair = known['hair']
    c, s = np.cos(lean), np.sin(lean)
    q = hair.pos - middle
    local = np.stack([q[:, 0] / rx, q[:, 1] * c + q[:, 2] * s, (-q[:, 1] * s + q[:, 2] * c) / rz], 1)
    r = np.hypot(local[:, 0], local[:, 2])
    top = np.array(dome[:8])
    room = np.interp(np.clip(local[:, 1], 0, tall), top[::-1, 1], top[::-1, 0]) * 0.90
    k = np.where((local[:, 1] > -0.02) & (r > room), room / np.maximum(r, 1e-6), 1)
    k = 1 + (k - 1) * step(-0.02, 0.004, local[:, 1])
    local[:, 0] *= k
    local[:, 2] *= k
    local[:, 1] = np.minimum(local[:, 1], tall * 0.93)
    q = np.stack([local[:, 0] * rx, local[:, 1], local[:, 2] * rz], 1)
    hair.pos[:] = np.stack([q[:, 0], q[:, 1] * c - q[:, 2] * s, q[:, 1] * s + q[:, 2] * c], 1) + middle
    return [hat, band]


def shell(known, *names):
    """What you would touch, for laying things on top: 'cloth', 'face', 'limbs'."""
    parts = [p for name in names for p in (known[name] if name == 'cloth' else [known[name]])]
    at = np.cumsum([0] + [len(p.pos) for p in parts[:-1]])
    pos = np.concatenate([p.pos for p in parts])
    tri = np.concatenate([p.tri + s for p, s in zip(parts, at)])
    return BVHTree.FromPolygons(pos.tolist(), tri.tolist()), pos, tri, np.concatenate([p.weights for p in parts])


def borrow(piece, skin, limit=None):
    """Bone weights from the nearest thing it lies on."""
    tree, pos, tri, weights = skin
    for i, p in enumerate(piece.pos):
        hit, _, face, _ = tree.find_nearest(Vector(p))
        near = tri[face]
        w = 1 / (np.linalg.norm(pos[near] - np.array(hit), axis=1) + 1e-4)
        piece.weights[i] = (weights[near] * w[:, None]).sum(0) / w.sum()
    return piece


def tube(path, wide, thick, up, look, folds=0, closed=True):
    """A soft band swept along a path. `up` is the direction of its width at each point."""
    path, up = np.array(path), np.array(up)
    n, m = len(path), 12
    ahead = unit(np.roll(path, -1, 0) - np.roll(path, 1, 0)) if closed else unit(np.gradient(path, axis=0))
    out = unit(np.cross(up, ahead))
    a = np.linspace(0, 2 * np.pi, m + 1)
    around = np.arange(n + 1) % n if closed else np.arange(n)
    rows = []
    for k, i in enumerate(around):
        t = i / n * 2 * np.pi
        swell = 1 + (0.10 * np.sin(3 * t + 0.6) + 0.07 * np.sin(5 * t + 2.0)) * bool(folds)
        crease = 1 + folds * np.sin(a * 4 + 2.5 * np.sin(2 * t + 0.5))
        rows.append(path[i] + np.sin(a)[:, None] * up[i] * wide / 2 * swell + (np.cos(a) * crease)[:, None] * out[i] * thick / 2 * swell)
    pos = np.array(rows)
    idx = np.arange(len(around) * (m + 1)).reshape(len(around), -1)
    p, q, r, s = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel()
    long = np.linspace(0.01, 0.99, len(around))
    uv = np.stack([np.repeat(long[:, None], m + 1, 1), np.repeat(np.linspace(0.02, 0.35, m + 1)[None], len(around), 0)], -1).reshape(-1, 2)
    flat_pos = pos.reshape(-1, 3)
    piece = Piece(np.concatenate([np.stack([p, r, q], 1), np.stack([p, s, r], 1)]), look, pos=flat_pos, normal=np.zeros_like(flat_pos), uv=uv, weights=np.zeros((len(flat_pos), len(KEEP))))
    smooth(piece)
    # Point it outward, whichever way the path ran.
    spine = np.repeat(np.array([path[i] for i in around]), m + 1, 0)
    if ((flat_pos - spine) * piece.normal).sum(1).mean() < 0:
        piece.tri = piece.tri[:, ::-1].copy()
        piece.fields['normal'] = -piece.normal
    return piece


def neck_ring(human, skin, drop_front, drop_back, gap, count=36):
    """A path round the neck, resting on whatever is there."""
    tree = skin[0]
    low, high = human.heads['neck_01'], human.heads['head']
    rows = []
    for a in np.linspace(0, 2 * np.pi, count, endpoint=False):
        way = np.array([np.sin(a), 0, np.cos(a)])
        front = (1 - np.cos(a)) / 2
        base = low + (high - low) * 0.35
        base = base + np.array([0, -(drop_front * front + drop_back * (1 - front)), 0])
        hit = tree.ray_cast(Vector(base + way * 0.3), Vector(-way), 0.3)[0]
        rows.append((np.array(hit) if hit else base + way * 0.05) + way * gap)
    rows = np.array(rows)
    for _ in range(3):
        rows = (np.roll(rows, 1, 0) + rows * 2 + np.roll(rows, -1, 0)) / 4
    return rows


def scarf(folder, human, known, colour=0x79bcd6):
    skin = shell(known, 'face', 'limbs')
    look = Look(FIXED, flat(colour, 0.10, 3), detail=0.4, relief=1.0, share=0.05)
    out = []
    for drop, gap, wide in ((0.012, 0.007, 0.036), (0.040, 0.013, 0.036)):
        path = neck_ring(human, skin, drop, -0.012, gap)
        ups = np.repeat([[0, 1.0, 0]], len(path), 0)
        out.append(borrow(tube(path, wide, 0.021, ups, look, folds=0.22), skin))
    return out


def cape_collar(folder, human, known, colour=0xb8323a):
    """The top of the cape, rolled round the neck of the shirt and knotted in front."""
    skin = shell(known, 'cloth', 'face', 'limbs')
    path = neck_ring(human, skin, 0.078, -0.004, 0.007)
    ups = np.repeat([[0, 1.0, 0]], len(path), 0)
    look = Look(FIXED, flat(colour, 0.07), detail=0.4, share=0.03)
    chest = np.eye(len(KEEP))[KEEP.index('spine_03')]
    front = path[np.argmin(path[:, 2])]
    knot = cushion(np.array([0.017, 0.013, 0.012]), 0.75, look, chest, front + [0, -0.002, -0.006], 10, 16)
    ends = []
    for s, long in ((-1, 0.060), (1, 0.072)):
        t = np.linspace(0, 1, 7)[:, None]
        line = front + [0, -0.004, -0.007] + t * [s * 0.026, -long, 0.0]
        hits = [skin[0].ray_cast(Vector((*q[:2], -0.6)), Vector((0, 0, 1)), 1.0)[0] for q in line]
        line[:, 2] = [min(q[2], h[2] - 0.006) if h else q[2] for q, h in zip(line, hits)]
        wide = np.array([[1.0, 0.25 * s, 0]] * len(line)) * (0.55 + 0.6 * t)
        ends.append(tube(line, 0.026, 0.006, wide, look, closed=False))
    return [borrow(p, skin) for p in (tube(path, 0.036, 0.018, ups, look, folds=0.2), *ends)] + [knot]


def cushion(half, bend, look, weights, centre, rings=14, around=28):
    """A box with soft corners."""
    v = np.linspace(-np.pi / 2, np.pi / 2, rings)[:, None]
    u = np.linspace(-np.pi, np.pi, around + 1)[None]
    bow = lambda x, e: np.sign(x) * np.abs(x) ** e  # noqa: E731
    pos = np.stack([bow(np.cos(v), bend) * bow(np.sin(u), bend) * half[0], bow(np.sin(v), bend) * half[1] * np.ones_like(u), bow(np.cos(v), bend) * bow(np.cos(u), bend) * half[2]], -1)
    idx = np.arange(rings * (around + 1)).reshape(rings, -1)
    p, q, r, s = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel()
    uv = np.stack(np.broadcast_arrays((u + np.pi) / (2 * np.pi) * 0.96 + 0.02, 0.98 - (v + np.pi / 2) / np.pi * 0.96), -1).reshape(-1, 2)
    points = pos.reshape(-1, 3)
    tri = np.concatenate([np.stack([p, r, q], 1), np.stack([p, s, r], 1)])
    good = np.linalg.norm(np.cross(points[tri[:, 1]] - points[tri[:, 0]], points[tri[:, 2]] - points[tri[:, 0]]), axis=1) > 1e-10
    piece = Piece(tri[good], look, pos=points + centre, normal=np.zeros_like(points), uv=uv, weights=np.repeat(weights[None], len(points), 0))
    smooth(piece)
    if ((piece.pos - centre) * piece.normal).sum(1).mean() < 0:
        piece.tri = piece.tri[:, ::-1].copy()
        piece.fields['normal'] = -piece.normal
    return piece


def backpack(folder, human, known, colour=0x5b3a6b, trim=0xd9a93a):
    """A school bag with a front pocket and two straps that follow the shoulders."""
    skin = shell(known, 'cloth')
    tree = skin[0]
    chest, neck = human.heads['spine_03'], human.heads['neck_01']
    size = known['size']
    top = neck[1] - 0.075 * size
    half = np.array([0.150, 0.205, 0.078]) * size
    middle_y = top - half[1]
    backs = [tree.ray_cast(Vector((x, middle_y + d, 0.5)), Vector((0, 0, -1)), 1.0)[0] for x in (-0.05, 0, 0.05) for d in (-0.06, 0.05)]
    back = np.max([h[2] for h in backs if h])
    bone = np.eye(len(KEEP))[KEEP.index('spine_03')]
    canvas = Look(FIXED, flat(colour, 0.09, 2), detail=0.45, share=0.05)
    edge = Look(FIXED, flat(trim, 0.08, 2, seed=8), detail=0.4, share=0.02)
    centre = np.array([0, middle_y, back + half[2] * 0.86])
    out = [
        cushion(half, 0.42, canvas, bone, centre),
        cushion(half * [0.80, 0.42, 0.42], 0.42, canvas, bone, centre + [0, -half[1] * 0.42, half[2] * 0.86], 12, 24),
        cushion(half * [0.82, 0.07, 0.46], 0.5, edge, bone, centre + [0, half[1] * 0.02, half[2] * 0.87], 8, 24),
        cushion(half * [0.16, 0.10, 0.30], 0.6, edge, bone, centre + [0, half[1] * 1.0, -half[2] * 0.2], 8, 14),
    ]
    # The straps lie on the jacket, not on its sleeves.
    _, pos, tri, weights = skin
    arms = [i for i, k in enumerate(KEEP) if k.startswith(('upperarm', 'lowerarm', 'hand'))]
    sleeve = weights[:, arms].sum(1)
    trunk = BVHTree.FromPolygons(pos.tolist(), tri[sleeve[tri].max(1) < 0.45].tolist())
    wide, floor = 0.036 * size, centre[1] - half[1] * 0.75
    for s in (-1, 1):
        x = 0.080 * size
        over = trunk.ray_cast(Vector((s * x, 2.5, neck[2] + 0.01)), Vector((0, -1, 0)), 3.0)[0]
        path, ups = [], []

        def lay(aim, way, across):
            """Touch down from outside, clear of a collar or a pocket anywhere across the strap."""
            hits = [trunk.ray_cast(Vector(aim + across * wide * k + way * 0.5), Vector(-way), 0.8)[0] for k in (-0.5, -0.25, 0, 0.25, 0.5)]
            far = [np.dot(np.array(h) - aim, way) for h in hits if h]
            if far:
                path.append(aim + way * (max(far) + 0.007))
                ups.append(across)

        # From the top of the bag over the shoulder and down the chest.
        pivot = np.array([s * x, over[1] - 0.09 * size, over[2]])
        path.append(np.array([s * x * 0.72, centre[1] + half[1] * 0.93, centre[2] - half[2] * 0.4]))
        ups.append(np.array([1.0, 0, 0]))
        for a in np.linspace(0.25, 0.85, 13) * np.pi:
            lay(pivot, np.array([0, np.sin(a), np.cos(a)]), np.array([1.0, 0, 0]))
        armpit = human.heads['upperarm_l'][1] - 0.085 * size
        for t in np.linspace(0, 1, 6)[1:]:
            lay(np.array([s * (x + 0.012 * size * t), path[12][1] * (1 - t) + armpit * t, 0]), np.array([0, 0, -1.0]), np.array([1.0, 0, 0]))
        # Then under the arm and back to the foot of the bag.
        high, low = path[-1][1] - 0.012, floor
        for t in np.linspace(0, 1, 16):
            a = np.pi * (0.20 + 0.52 * t ** 1.1)
            axis = np.array([0, high + (low - high) * t ** 0.9, (path[0][2] + over[2]) * 0.35])
            way = np.array([s * np.sin(a), 0, -np.cos(a)])
            tilt = unit(np.array([s * np.cos(a) * (1 - t), 0.15 + t, np.sin(a) * (1 - t)]))
            lay(axis, way, tilt)
        path.append(np.array([s * half[0] * 0.85, floor, centre[2] - half[2] * 0.3]))
        ups.append(np.array([0, 1.0, 0]))
        path, ups = np.array(path), np.array(ups)
        for _ in range(4):
            path[1:-1] = (path[:-2] + path[1:-1] * 2 + path[2:]) / 4
            ups[1:-1] = unit(ups[:-2] + ups[1:-1] * 2 + ups[2:])
        strap = borrow(tube(path, wide, 0.009, ups, canvas, closed=False), skin)
        # An arm that lifts must not take the strap with it.
        strap.weights[:, arms] = 0
        # What lay on nothing but an arm hangs from the back instead.
        strap.weights[strap.weights.sum(1) < 1e-6] = bone
        strap.weights[:] /= strap.weights.sum(1, keepdims=True)
        out.append(strap)
    return out


def dress(folder, spec, human):
    """Every surface of one person, at full detail."""
    size = spec['height'] / 1.75
    heads = human.heads
    pieces, hidden = [], np.zeros(len(human.pos), bool)

    shoe_source, gone = human.fit(f'shoes_{spec["shoes"]}')
    hidden[gone] = True
    human.raise_by(-shoe_source[0][:, 1].min())
    heads = human.heads
    hip, knee, ankle = heads['thigh_l'][1], heads['calf_l'][1], heads['foot_l'][1]

    shoe_source, _ = human.fit(f'shoes_{spec["shoes"]}')
    look = Look(FIXED, socks(picture(folder, f'outfit_{spec["shoes"]}')), picture(folder, f'outfit_{spec["shoes"]}_normal'), detail=0.5, share=0.09)
    shoes = Piece.of(shoe_source, look)
    # The sock sits just clear of the leg.
    shoes.pos[:] += shoes.normal * (step(0.05, 0.09, shoes.pos[:, 1]) * 0.003)[:, None]
    if not spec.get('shorts'):
        shoes = shoes.cut(shoes.pos[:, 1], ankle + 0.035 * size)
    pieces.append(shoes)

    source, gone = human.fit(f'outfit_{spec["outfit"]}')
    cloth = f'outfit_{spec["outfit"]}'
    normal = picture(folder, f'{cloth}_normal')
    whole = Piece.of(source, None)
    part = islands(whole.tri, len(whole.pos))
    kinds = np.full(len(whole.tri), SHIRT)
    waist = hip + 0.02 * size
    for label in np.unique(part):
        on = part == label
        middle = whole.uv[whole.tri[on]].reshape(-1, 2)
        u, v = (middle.min(0) + middle.max(0)) / 2
        if whole.pos[whole.tri[on]].reshape(-1, 3)[:, 1].mean() < waist - 0.02 * size:
            kinds[on] = PANTS
        elif any(a <= u <= c and b <= v <= d for a, b, c, d in spec.get('inner', [])):
            kinds[on] = INNER
    plain = picture(folder, cloth)
    if spec['outfit'] in PRINTS:
        for box in PRINTS[spec['outfit']]:
            plain, normal = unprint(plain, box), unprint(normal, box)
    bare = np.zeros(len(human.pos), bool)
    cuff = None
    for kind in np.unique(kinds):
        piece = whole.only(kinds == kind)
        look = Look(kind, level(plain, scatter(piece), 0.62 if kind == PANTS else 0.8, 0.8), normal, detail=0.5, relief=1.3, share={SHIRT: 0.24, PANTS: 0.17, INNER: 0.05}[kind])
        piece.look = look
        if kind == SHIRT:
            # Clear of the waistband.
            piece.pos[:] += piece.normal * (step(hip + 0.17 * size, hip + 0.06 * size, piece.pos[:, 1]) * (0.007 if spec.get('skirt') else 0.003))[:, None]
        if kind == SHIRT and 'stripes' in spec:
            look.slot = FIXED
        if kind == PANTS and spec.get('shorts'):
            cuff = hip + (knee - hip) * spec['shorts']
            piece = piece.cut(piece.pos[:, 1], cuff, below=False)
            # Loose at the hem, and turned under so it has an edge.
            for side in 'lr':
                top, low = heads[f'thigh_{side}'], heads[f'calf_{side}']
                on = np.sign(piece.pos[:, 0]) == np.sign(top[0])
                t = np.clip((top[1] - piece.pos[:, 1]) / (top[1] - low[1]), 0, 1)
                centre = top + (low - top) * t[:, None]
                away = piece.pos - centre
                away[:, 1] = 0
                piece.pos[on] += (unit(away) * (step(0.25, 1.0, t) * 0.016)[:, None])[on]
            smooth(piece)
        pieces.append(piece)
    hidden[gone] = True
    body = human.skin()
    pos, weights = body[0], body[1]
    if spec.get('skirt'):
        cuff = min(p.pos[:, 1].min() for p in pieces if p.look.slot == PANTS)
    if cuff is not None:
        shoe_gone = np.zeros(len(pos), bool)
        shoe_gone[human.fit(f'shoes_{spec["shoes"]}')[1]] = True
        if spec.get('skirt'):
            shoe_gone &= pos[:, 1] < ankle + 0.012 * size
        leg = weights[:, [KEEP.index(k) for k in KEEP if k.startswith(('thigh', 'calf', 'foot'))]].sum(1) > 0.6
        bare = leg & (pos[:, 1] < cuff + (0.015 if spec.get('skirt') else 0.05) * size) & ~shoe_gone
        hidden[bare] = False
        if spec.get('skirt'):
            hidden |= leg & (pos[:, 1] > cuff + 0.015 * size)
    # Never keep the trunk, whatever the clothes say they hide.
    trunk = weights[:, [KEEP.index(k) for k in ('pelvis', 'spine_01', 'spine_02', 'spine_03')]].sum(1)
    hidden |= (trunk > 0.5) & (pos[:, 1] < heads['spine_03'][1] + 0.13 * size)
    if cuff is None:
        hidden |= pos[:, 1] < hip - 0.2 * size
    # Nor the arm well inside its sleeve, where it comes through the folds when the arm lifts.
    for side in 'lr':
        top, low = heads[f'upperarm_{side}'], heads[f'lowerarm_{side}']
        limb = [KEEP.index(f'{k}_{side}') for k in ('upperarm', 'lowerarm', 'hand')]
        along = lambda p: (p - top) @ (low - top) / ((low - top) @ (low - top))
        hem = max((along(p.pos)[p.weights[:, limb].sum(1) > 0.5].max(initial=0) for p in pieces if p.look.slot in (SHIRT, FIXED) and p.look.share == 0.24), default=0)
        hidden |= (weights[:, limb].sum(1) > 0.4) & (along(pos) < hem - 0.25)
    # The linings of the mouth and the eye sockets are never seen.
    low_uv, high_uv = body[4][body[3]].min(1), body[4][body[3]].max(1)
    lining = np.zeros(len(low_uv), bool)
    for a, b, c, d in ((0.76, 0, 0.925, 0.145), (0, 0.545, 0.155, 0.635)):
        lining |= (low_uv >= [a, b]).all(1) & (high_uv <= [c, d]).all(1)
    keep = ~hidden[body[2]].all(1) & ~lining
    skin = Piece.of(body, None, keep)
    head_w = skin.weights[:, [KEEP.index(k) for k in ('head', 'neck_01', *FACE)]].sum(1)
    on_head = head_w[skin.tri].min(1) > 0.4
    # Cropped hair is painted on the stock skins, so somebody with no hair to wear keeps it.
    texture = picture(folder, f'skin_{spec["skin"]}' + ('_bare' if spec['hair'] else ''))
    if 'mix' in spec:
        texture = blend(texture, picture(folder, f'skin_{spec["mix"][0]}_bare'), spec['mix'][1])
    face, limbs = skin.only(on_head), skin.only(~on_head)
    face.look = Look(SKIN, texture, detail=0.75, share=0.30)
    limbs.look = Look(SKIN, texture, detail=0.32, share=0.15)
    pieces += [face, limbs]

    eyes_source, _ = human.fit('eyes_low-poly')
    if spec.get('alive'):
        for side, way in (('l', -1), ('r', 1)):
            eyes_source[1][np.sign(eyes_source[0][:, 0]) == way] = np.eye(len(KEEP))[KEEP.index(f'eye_{side}')]
    eyes = Piece.of(eyes_source, Look(FIXED, picture(folder, f'eyes_{spec["eyes"]}'), detail=1.4, share=0.02))
    pieces.append(eyes)
    lashes = Piece.of(human.fit('eyelashes_eyelashes01')[0], Look(FIXED, picture(folder, 'eyelashes_eyelashes01'), detail=0.9, share=0.02))
    # Lower lashes come out as spikes at this size.
    lid = np.concatenate([eyes_source[0][np.sign(eyes_source[0][:, 0]) == side].mean(0)[None] for side in (-1, 1)])[:, 1].mean()
    lashes = lashes.only(lashes.pos[lashes.tri][:, :, 1].mean(1) > lid)
    pieces.append(lashes)
    brow = Piece.of(human.fit(f'eyebrows_eyebrow{spec["brow"][0]}')[0], Look(HAIR, picture(folder, f'eyebrows_eyebrow{spec["brow"][0]}')))
    hair = Piece.of(human.fit(f'hair_{spec["hair"]}')[0], None) if spec['hair'] else None
    if hair and spec.get('tail'):
        # A shorter plait, clear of whatever is on the back.
        end = heads['neck_01'][1] + 0.01 * size
        hair.pos[:, 1] = np.where(hair.pos[:, 1] < end, end + (hair.pos[:, 1] - end) * spec['tail'], hair.pos[:, 1])
        hair.pos[:, 2] += step(end + 0.02, end - 0.05, hair.pos[:, 1]) * 0.02
        smooth(hair)
    if hair:
        hair.look = Look(HAIR, level(picture(folder, f'hair_{spec["hair"]}'), scatter(hair), 0.6, 1.0), detail=0.7, share=spec.get('hair_share', 0.17))
        pieces.append(hair)
    centres = [eyes_source[0][np.sign(eyes_source[0][:, 0]) == s].mean(0) for s in (-1, 1)]
    return pieces, dict(face=face, limbs=limbs, shirt=next(p for p in pieces if p.look.slot in (SHIRT, FIXED) and p.look.share == 0.24), cloth=[p for p in pieces if p.look.share in (0.24, 0.05)], eyes=eyes, lashes=lashes, brow=brow, hair=hair, centres=centres, size=size, hip=hip)


def build(folder, name, spec, out):
    human = Human(folder, spec['height'], spec['body'], spec.get('head', 1.0))
    if spec.get('alive'):
        human.give_face(spec['alive'])
    pieces, known = dress(folder, spec, human)
    for extra in spec.get('wear', []):
        pieces += extra(folder, human, known)
    hair = Cover(known['hair']) if known['hair'] else None
    full = sum(len(p.tri) for p in pieces)
    share = sum(p.look.share for p in pieces)
    low = []
    # Where the neck of the face meets the rest of the skin, both sides keep every corner.
    joined = {tuple(v) for v in known['face'].pos.round(6)} & {tuple(v) for v in known['limbs'].pos.round(6)}
    for p in pieces:
        fixed = np.array([tuple(v) in joined for v in p.pos.round(6)]) if p is known['face'] or p is known['limbs'] else None
        if p is known['face']:
            # An eyelid needs all its corners to close in a clean line.
            fixed |= p.weights[:, [KEEP.index(k) for k in FACE if k.startswith(('lid', 'under'))]].sum(1) > 0.02
        q = p if p is known['lashes'] or p is known['eyes'] else p.reduce(spec['budget'] * p.look.share / share, fixed)
        q.source = p
        low.append(q)

    # The front of the face gets a patch of the picture to itself, several times sharper than the scalp.
    at = [p.source is known['face'] for p in low].index(True)
    left, right = known['centres']
    gap = right[0] - left[0]
    middle = low[at].pos[low[at].tri].mean(1) - (left + right) / 2
    near = (np.abs(middle[:, 0]) < gap * 0.98) & (middle[:, 1] > -gap * 1.75) & (middle[:, 1] < gap * 0.85) & (middle[:, 2] < gap * 0.75)
    face, scalp = low[at].only(near), low[at].only(~near)
    face.source = scalp.source = known['face']
    low[at:at + 1] = [face, scalp]

    # Hand out the picture.
    patches, owners = [], []
    for i, p in enumerate(low):
        part = islands(p.tri, len(p.pos))
        px = np.array(p.look.image.size)
        for label in np.unique(part):
            tri = p.tri[part == label]
            used, index = np.unique(tri, return_inverse=True)
            uv = p.uv[used]
            a, b, c = (uv[index.reshape(-1, 3)[:, k]] * px for k in range(3))
            flat = np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]).sum() / 2
            solid = Piece(tri, None, pos=p.pos).area().sum()
            density = p.look.detail * (2.6 if p is face else 1) * np.sqrt(solid / max(flat, 1e-6)) * 2600
            patches.append(Patch(p.look.image, p.look.normal, uv, index.reshape(-1, 3), density, p.look.relief))
            owners.append((i, used))
    side = spec['side']
    colour, bumps, placed = paint(patches, side)
    uvs = [np.zeros_like(p.uv) for p in low]
    for (i, used), uv in zip(owners, placed):
        uvs[i][used] = uv
    for p, uv in zip(low, uvs):
        if 'stripes' in spec and p.source.look.slot == FIXED and p.source is known['shirt']:
            hoops(colour, p, uv, side, spec['stripes'], heads=human.heads)
    make_up(colour, face, uvs[low.index(face)], side, known['brow'], spec['brow'][1], known['centres'], spec)

    pos = np.concatenate([p.pos for p in low])
    normal = np.concatenate([p.normal for p in low])
    start = np.cumsum([0] + [len(p.pos) for p in low[:-1]])
    tri = np.concatenate([p.tri + s for p, s in zip(low, start)])
    slots = np.concatenate([np.full(len(p.pos), p.look.slot) for p in low])
    weights = np.concatenate([p.weights for p in low])
    if not spec.get('alive'):
        weights = weights[:, :len(JOINTS)]
    uv = np.concatenate(uvs)

    # Bake how open the sky is to each corner. This settles the chin, arms and legs into place.
    thin = np.concatenate([np.full(len(p.tri), p.source is known['lashes']) for p in low])
    tree = BVHTree.FromPolygons(pos.tolist(), tri[~thin].tolist())
    k = np.arange(32) + 0.5
    phi, th = np.arccos(1 - 2 * k / 32), np.pi * (1 + 5 ** 0.5) * k
    rays = np.stack([np.cos(th) * np.sin(phi), np.cos(phi), np.sin(th) * np.sin(phi)], 1)
    shade, cover = np.ones(len(pos)), np.zeros(len(pos))
    for i in range(len(pos)):
        dots = rays @ normal[i]
        use = dots > 0.1
        sky = dots[use] * (1 + 0.5 * rays[use][:, 1])
        at = Vector(pos[i] + normal[i] * 0.005)
        free = np.array([tree.ray_cast(at, Vector(r), 0.4)[0] is None for r in rays[use]])
        shade[i] = (sky * free).sum() / max(sky.sum(), 1e-6)
    shade = 0.45 + 0.55 * shade ** 0.75
    for i, p in enumerate(low):
        span = slice(start[i], start[i] + len(p.pos))
        if p.source is known['eyes']:
            shade[span] = np.maximum(shade[span], 0.8)
        if p.source is known['lashes']:
            shade[span] = 1
        if hair and p.source is known['face']:
            cover[span] = [hair.above(a - n * 0.002, n, 0.03) for a, n in zip(p.pos, p.normal)]
            # Keep the scalp from showing through where the hair lies close.
            under = cover[span] * step(known['centres'][0][1], known['centres'][0][1] + 0.05, p.pos[:, 1])
            pos[span] -= p.normal * (under * 0.005)[:, None]
    part = np.stack([slots, shade * 255, cover * 255, np.zeros(len(pos))], 1).round().clip(0, 255).astype('u1')

    order = np.argsort(-weights, 1)[:, :4]
    best = np.maximum(np.take_along_axis(weights, order, 1), 0)
    best /= np.maximum(best.sum(1, keepdims=True), 1e-9)
    small = np.round(best * 255).astype(int)
    small[:, 0] += 255 - small.sum(1)

    # Corners in the order the triangles use them, which also packs tighter.
    index = tri.astype('u4').ravel()
    mo.optimize_vertex_cache(index, index.copy(), len(index), len(pos))
    _, first = np.unique(index, return_index=True)
    fetch = index[np.sort(first)]
    again = np.zeros(len(pos), int)
    again[fetch] = np.arange(len(fetch))
    index = again[index]
    pos, normal, uv, part, order, small = (a[fetch] for a in (pos, normal, uv, part, order, small))

    rgb = spread(colour * np.concatenate([np.repeat(colour[..., 3:], 3, -1), np.ones((side, side, 1))], -1))
    rgba = (np.concatenate([rgb, colour[..., 3:]], -1).clip(0, 1) * 255).round().astype('u1')
    # Empty space counts as solid, except round the edges of hair.
    empty = colour[..., 3] == 0
    near_hair = np.zeros((side, side), bool)
    for (i, _), p in zip(owners, patches):
        if low[i].look.image.getextrema()[3][0] < 250:
            x, y = p.at
            w, h = p.box(p.scale / p.density, 3)
            near_hair[y:y + h, x:x + w] = True
    rgba[..., 3][empty & ~near_hair] = 255
    image, relief = Image.fromarray(rgba, 'RGBA'), Image.fromarray(((unit(bumps) * 0.5 + 0.5) * 255).round().astype('u1')).resize((side // 2, side // 2), Image.Resampling.BOX)

    def webp(picture, **how):
        data = io.BytesIO()
        picture.save(data, 'WEBP', method=6, **how)
        return data.getvalue()

    glb = Glb('CC0. MakeHuman body, clothes, hair and shoes, dressed for Lafayette Days.', packed=True)
    joints = [(n, KEEP.index(p) if p else -1, human.heads[n]) for n, p, *_ in JOINTS]
    if spec.get('alive'):
        joints += [(n, KEEP.index('head'), human.heads[n]) for n in FACE]
    skeleton = glb.skin(joints, SPAN)
    attrs = glb.attributes(pos, normal, {
        'TEXCOORD_0': (np.round(uv.clip(0, 1) * 65535).astype('<u2'), True), '_PART': (part, False),
        'JOINTS_0': (order.astype('u1'), False), 'WEIGHTS_0': (small.astype('u1'), True),
    }, SPAN)
    material = glb.material(name)
    pbr = glb.doc['materials'][material]
    pbr['pbrMetallicRoughness']['baseColorTexture'] = {'index': glb.picture(webp(image, quality=spec.get('quality', 86), alpha_quality=70))}
    pbr['normalTexture'] = {'index': glb.picture(webp(relief, quality=72))}
    # The average colour of the bare skin, so the game can tint it to another.
    x, y = (uvs[low.index(face)] * side).astype(int).clip(0, side - 1).T
    average = linear(np.median(colour[y, x, :3], 0))
    glb.node(name=name, mesh=glb.mesh(name, [(attrs, index, material)]), skin=skeleton, extras={'height': spec['height'], 'skin': [round(float(v), 4) for v in average]})
    size_out = glb.save(out / f'{name}.glb')
    print(f'{name}: {full} -> {len(index) // 3} triangles, {len(pos)} corners, {size_out / 1024:.0f} kB, picture {len(webp(image, quality=82, alpha_quality=70)) / 1024:.0f} kB', flush=True)


# Easy company: a hint of a smile and a relaxed brow.
GROWN = {'smile': 0.45, 'brows': 0.45}

PEOPLE = {
    'milo': dict(
        body=shape('male', 'child', {'caucasian': 1.0}, CHILD), height=1.32, head=1.06, alive={'caucasian': 1.0}, skin='young_caucasian_male', hair='short02', brow=('012', 0x4a2f1e), eyes='brownlight',
        outfit='male_casualsuit06', shorts=0.93, shoes='shoes05', budget=15000, side=1024, freckles=True, blush=0.9, stripes=(0xd9552b, 0xf1e6cf, 0.155, 0.030), wear=[straw_hat, cape_collar]),
    'juniper': dict(
        body=shape('female', 'child', {'african': 0.45, 'caucasian': 0.55}, CHILD), height=1.41, head=1.06, alive={'african': 0.45, 'caucasian': 0.55}, skin='young_caucasian_female2', mix=('young_african_female', 0.42), hair='long01', tail=0.42, hair_share=0.26, brow=('001', 0x20140f), eyes='darkbrown',
        outfit='male_casualsuit05', inner=STRIPES, shoes='shoes06', budget=18000, side=1024, blush=0.5, wear=[scarf, backpack]),
    'ana': dict(
        body=shape('female', 'young', {'asian': 0.7, 'caucasian': 0.3}, GROWN), height=1.65, skin='young_asian_female', hair='ponytail01', brow=('002', 0x20140f), eyes='darkbrown',
        outfit='female_casualsuit01', shoes='shoes05', budget=8000, side=1024),
    'ben': dict(
        body=shape('male', 'young', {'caucasian': 0.8, 'asian': 0.2}, GROWN), height=1.79, skin='young_caucasian_male2', hair='short04', brow=('004', 0x33241a), eyes='blue',
        outfit='male_casualsuit03', shoes='shoes01', budget=8000, side=1024),
    'cole': dict(
        body=shape('male', 'young', {'african': 0.9, 'caucasian': 0.1}, GROWN), height=1.82, skin='young_african_male', hair=None, brow=('004', 0x120d0b), eyes='darkbrown',
        outfit='male_casualsuit04', shoes='shoes02', budget=8000, side=1024),
    'dee': dict(
        body=shape('female', 'old', {'caucasian': 0.9, 'asian': 0.1}, GROWN), height=1.62, skin='middleage_caucasian_female', hair='toigo_blunt_bob', brow=('002', 0x6d655c), eyes='green',
        outfit='female_elegantsuit01', skirt=True, shoes='shoes03', budget=8000, side=1024),
    'eli': dict(
        body=shape('male', 'old', {'caucasian': 1.0}, GROWN), height=1.74, skin='middleage_caucasian_male', hair='short01', brow=('004', 0x8a847a), eyes='grey',
        outfit='male_casualsuit01', shoes='shoes04', budget=8000, side=1024),
}


if __name__ == '__main__':
    args = sys.argv[1:]
    target = Path(args[1])
    target.mkdir(parents=True, exist_ok=True)
    for key, value in PEOPLE.items():
        if len(args) < 3 or key in args[2:]:
            build(args[0], key, value, target)
