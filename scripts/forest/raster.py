"""A small software renderer that takes the pictures of each tree used in the distance."""

import numba as nb
import numpy as np


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


@nb.njit(cache=True)
def draw(at, uv, normal, shade, leafy, faces, leaves, bark, width, height, cut, scale):
    depth = np.full((height, width), -1e9, np.float32)
    colour = np.zeros((height, width, 3), np.float32)
    facing = np.zeros((height, width, 3), np.float32)
    cover = np.zeros((height, width), np.float32)
    leaf_h, leaf_w = leaves.shape[0], leaves.shape[1]
    bark_h, bark_w = bark.shape[0], bark.shape[1]
    for t in range(faces.shape[0]):
        a, b, c = faces[t]
        x0, y0 = at[a, 0], at[a, 1]
        x1, y1 = at[b, 0], at[b, 1]
        x2, y2 = at[c, 0], at[c, 1]
        d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if abs(d) < 1e-6:
            continue
        if leafy[a] > 0.5:
            # A card seen edge-on is a line, so leave it out, as the game does.
            ux, uy, uz = x1 - x0, y1 - y0, (at[b, 2] - at[a, 2]) * scale
            vx, vy, vz = x2 - x0, y2 - y0, (at[c, 2] - at[a, 2]) * scale
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            if abs(nz) < 0.26 * np.sqrt(nx * nx + ny * ny + nz * nz):
                continue
        left = max(0, int(np.floor(min(x0, x1, x2))))
        right = min(width - 1, int(np.ceil(max(x0, x1, x2))))
        top = max(0, int(np.floor(min(y0, y1, y2))))
        bottom = min(height - 1, int(np.ceil(max(y0, y1, y2))))
        for y in range(top, bottom + 1):
            for x in range(left, right + 1):
                px, py = x + 0.5, y + 0.5
                w1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / d
                w2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / d
                w0 = 1 - w1 - w2
                if w0 < 0 or w1 < 0 or w2 < 0:
                    continue
                z = w0 * at[a, 2] + w1 * at[b, 2] + w2 * at[c, 2]
                if z <= depth[y, x]:
                    continue
                u = w0 * uv[a, 0] + w1 * uv[b, 0] + w2 * uv[c, 0]
                v = w0 * uv[a, 1] + w1 * uv[b, 1] + w2 * uv[c, 1]
                if leafy[a] > 0.5:
                    i = min(leaf_w - 1, max(0, int(u * leaf_w)))
                    j = min(leaf_h - 1, max(0, int(v * leaf_h)))
                    if leaves[j, i, 3] < cut:
                        continue
                    texel = leaves[j, i]
                else:
                    texel = bark[int((v % 1.0) * bark_h) % bark_h, int((u % 1.0) * bark_w) % bark_w]
                depth[y, x] = z
                cover[y, x] = 1
                light = w0 * shade[a] + w1 * shade[b] + w2 * shade[c]
                for q in range(3):
                    colour[y, x, q] = texel[q] * light
                    facing[y, x, q] = w0 * normal[a, q] + w1 * normal[b, q] + w2 * normal[c, q]
    return colour, facing, cover


def view(tree, turn, rise, size, half_w, half_h, middle, leaves, bark, fine, cut):
    """One picture of a tree, `size` pixels square, from `turn` round it and `rise` above it."""
    ct, st, cr, sr = np.cos(turn), np.sin(turn), np.cos(rise), np.sin(rise)
    right = np.array([ct, 0, -st])
    toward = np.array([st * cr, sr, ct * cr])
    up = np.cross(toward, right)
    p = tree.p - np.array([0, middle, 0])
    big = size * fine
    at = np.stack([(p @ right / half_w * 0.5 + 0.5) * big, (0.5 - p @ up / half_h * 0.5) * big, p @ toward], 1)
    vertex = (at, tree.uv, tree.n, tree.ao)
    colour, facing, cover = draw(
        *(a.astype(np.float32) for a in vertex), tree.kind, tree.idx, leaves, bark, big, big, cut, big / (2 * half_w)
    )

    def shrink(a):
        return a.reshape(size, fine, size, fine, -1).mean((1, 3))

    seen = shrink(cover)
    return shrink(colour) / np.maximum(seen, 1e-3), shrink(facing) / np.maximum(seen, 1e-3), seen[..., 0]
