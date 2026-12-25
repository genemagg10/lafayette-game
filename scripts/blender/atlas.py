"""Cuts the used parts out of several source textures and packs them into one square picture."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def islands(tri, count):
    """Label every triangle with the patch of texture it belongs to."""
    root = np.arange(count)

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for a, b, c in tri:
        a, b, c = find(a), find(b), find(c)
        root[b] = a
        root[find(c)] = a
    names = np.array([find(i) for i in range(count)])
    return names[tri[:, 0]]


class Patch:
    def __init__(self, image, normal, uv, tri, density, relief=1.0):
        self.image, self.normal, self.relief = image, normal, relief
        self.size = np.array(image.size)
        self.uv, self.tri = uv, tri
        px = uv * self.size
        self.low, self.high = px.min(0), px.max(0)
        # Texture pixels kept for each one in the source, before everything is shrunk to fit.
        self.density = density
        self.at = (0, 0)
        self.scale = 1.0

    def box(self, k, pad):
        self.scale = min(1.0, self.density * k)
        return np.ceil((self.high - self.low) * self.scale).astype(int) + 2 * pad


def fit(patches, side, pad):
    """The largest shared scale at which all patches go in, tallest first along rising shelves."""

    def lay(k):
        boxes = [p.box(k, pad) for p in patches]
        order = sorted(range(len(patches)), key=lambda i: -boxes[i][1])
        # A skyline: the lowest place each box can rest.
        sky = np.zeros(side, int)
        for i in order:
            w, h = boxes[i]
            if w > side or h > side:
                return False
            tops = np.lib.stride_tricks.sliding_window_view(sky, w).max(1)
            x = int(np.argmin(tops))
            if tops[x] + h > side:
                return False
            patches[i].at = (x, int(tops[x]))
            sky[x:x + w] = tops[x] + h
        return True

    low, high = 0.0, 4.0
    for _ in range(18):
        mid = (low + high) / 2
        if lay(mid):
            low = mid
        else:
            high = mid
    lay(low)
    return low


def spread(rgba, rounds=9):
    """Bleed colour outward into the empty parts, so small copies of the picture stay clean."""
    levels = [rgba]
    while min(levels[-1].shape[:2]) > 2 and len(levels) < rounds:
        a = levels[-1]
        levels.append((a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4)
    out = levels[-1][..., :3] / np.maximum(levels[-1][..., 3:], 1e-5)
    for a in levels[-2::-1]:
        up = out.repeat(2, 0).repeat(2, 1)
        w = np.clip(a[..., 3:] * 1.0, 0, 1)
        out = up * (1 - w) + a[..., :3]
    return out


def paint(patches, side, pad=3):
    """Returns the colour picture (RGBA floats), the normal picture, and each patch's new uvs."""
    k = fit(patches, side, pad)
    colour = np.zeros((side, side, 4), 'f4')
    bumps = np.zeros((side, side, 3), 'f4')
    bumps[..., 2] = 1
    placed = []
    for p in patches:
        w, h = p.box(k, pad)
        x, y = p.at
        # Whole pixels either side, so the resampled crop lines up with the uvs.
        x0, y0 = p.low - pad / p.scale
        x1, y1 = x0 + w / p.scale, y0 + h / p.scale
        cut = np.asarray(sample(p.image, (x0, y0, x1, y1), (w, h)), 'f4') / 255
        mask = Image.new('L', (w * 2, h * 2))
        draw = ImageDraw.Draw(mask)
        local = ((p.uv * p.size - [x0, y0]) * p.scale)
        for t in p.tri:
            draw.polygon([tuple(v) for v in (local[t] * 2)], fill=255, outline=255)
        mask = np.asarray(mask.filter(ImageFilter.MaxFilter(5)).resize((w, h), Image.Resampling.BOX), 'f4') / 255
        keep = mask > 0.02
        colour[y:y + h, x:x + w][keep] = cut[keep]
        if p.normal is not None:
            ratio = np.array(p.normal.size) / p.size
            n = np.asarray(sample(p.normal, (x0 * ratio[0], y0 * ratio[1], x1 * ratio[0], y1 * ratio[1]), (w, h)).convert('RGB'), 'f4') / 127.5 - 1
            n = n * [p.relief, p.relief, 1]
            bumps[y:y + h, x:x + w][keep] = n[keep]
        placed.append((local + [x, y]) / side)
    return colour, bumps, placed


def sample(image, box, size):
    """Crop with a box that may hang over the edge of the picture, then resize."""
    x0, y0, x1, y1 = box
    left, top = int(np.floor(min(x0, 0))), int(np.floor(min(y0, 0)))
    right, bottom = int(np.ceil(max(x1, image.width))), int(np.ceil(max(y1, image.height)))
    if (left, top, right, bottom) != (0, 0, image.width, image.height):
        image = image.crop((left, top, right, bottom))
        x0, x1, y0, y1 = x0 - left, x1 - left, y0 - top, y1 - top
    return image.resize(size, Image.Resampling.BICUBIC if (x1 - x0) <= size[0] else Image.Resampling.LANCZOS, box=(x0, y0, x1, y1))
