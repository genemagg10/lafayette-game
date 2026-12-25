"""The helicopter, and the wagon behind the ponies. Made the way the cars are, from their own measurements."""
import numpy as np

from body import Body, meet
from form import Mesh, brick, carve, curve, lathe, outline, outward, rod, smax, smin, thin, unit, weld
from look import ID
import parts as p


class Helicopter(Body):
    """A light four-seater with two blades. Its skids stand at z = 0.24, which is where the game sets it down."""

    def __init__(self):
        self.s = {'half': 0.72}
        nose, stern = 1.62, -1.55
        self.wide = curve([(nose, 0.02), (1.58, 0.16), (1.46, 0.32), (1.22, 0.485), (0.85, 0.625), (0.35, 0.70), (-0.15, 0.69), (-0.6, 0.585), (-1.1, 0.35), (stern, 0.17), (-2.2, 0.15)], 0.05)
        self.roof = curve([(nose, 1.00), (1.58, 1.10), (1.45, 1.24), (1.2, 1.45), (0.85, 1.71), (0.45, 1.88), (0.0, 1.945), (-0.6, 1.93), (-1.1, 1.86), (stern, 1.80), (-2.2, 1.79)], 0.05)
        self.keel = curve([(nose, 0.96), (1.58, 0.86), (1.45, 0.755), (1.2, 0.655), (0.8, 0.59), (0.2, 0.565), (-0.4, 0.60), (-0.8, 0.78), (-1.2, 1.17), (stern, 1.42), (-2.2, 1.47)], 0.05)
        self.boom_r = curve([(-1.2, 0.165), (-4.45, 0.075)], 0)

    def pod(self, P):
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        w, hi, lo = np.maximum(self.wide(y), 0.02), self.roof(y), self.keel(y)
        mid, h = (hi + lo) / 2, np.maximum((hi - lo) / 2, 0.02)
        k = 2.5
        r = ((np.abs(x) / w) ** k + (np.abs(z - mid) / h) ** k) ** (1 / k)
        f = (r - 1) * np.minimum(w, h)
        return smax(smax(f, y - 1.615, 0.03), -2.0 - y, 0.05)

    def whole(self, P):
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        f = self.pod(P)
        # The housing round the mast, long and thin.
        up = np.clip((z - 1.85) / 0.55, 0, 1)
        mast = smax(np.hypot(x / 0.17, (y + 0.28) / (0.62 - 0.30 * up)) * 0.17 - 0.17 * (1 - 0.35 * up), np.maximum(z - 2.38, 1.5 - z), 0.06)
        f = smin(f, mast, 0.16)
        boom = smax(np.hypot(x, z - 1.64 - (-1.4 - y) * 0.028) - self.boom_r(y), np.maximum(y + 1.1, -4.52 - y), 0.03)
        f = smin(f, boom, 0.10)
        return f

    def make(self):
        self.mesh = carve(self.whole, (0, -4.7, 0.4), (0.80, 1.72, 2.5), 0.018, half=True)
        self.mesh.tag[:] = ID['paint']
        y, z = (lambda P: P[..., 1]), (lambda P: P[..., 2])
        side = lambda c, n: np.abs(n[:, 0]) > 0.30  # noqa: E731
        ahead = lambda c, n: c[:, 1] > 0  # noqa: E731
        # White below, with a line of its own between the two colors.
        wave = curve([(1.7, 0.86), (0.9, 0.80), (-0.5, 0.84), (-1.1, 1.18), (-1.7, 1.38), (-4.6, 1.42)], 0.2)
        self.mark('whitepaint', [lambda P: z(P) - wave(y(P))])
        self.mark('gloss', [lambda P: np.abs(z(P) - wave(y(P)) - 0.030) - 0.011])
        bubble = outline([(0.60, 1.84), (0.82, 0.90), (1.22, 0.76), (1.9, 0.86), (1.9, 1.55), (0.98, 1.84)], 0.06)
        door = outline([(-0.36, 1.03), (0.60, 0.95), (0.44, 1.76), (-0.24, 1.78)], 0.07)
        rear = outline([(-0.92, 1.36), (-0.50, 1.08), (-0.41, 1.76), (-0.72, 1.76)], 0.06)
        flat = lambda g: (lambda P: g(P[..., 1], P[..., 2]))  # noqa: E731
        post = lambda P: 0.020 - P[..., 0]  # noqa: E731
        self.panes = [([flat(bubble), post], ahead), ([flat(door)], side), ([flat(rear)], side)]
        for shape, where in ((bubble, ahead), (door, side), (rear, side)):
            self.mark('gloss', [lambda P, g=shape: g(P[..., 1], P[..., 2]) - 0.018], ('paint', 'whitepaint', 'gloss'), where)
        for (gs, where) in self.panes:
            self.mark('glass', gs, ('gloss',), where)
        paint = ('paint', 'whitepaint', 'gloss')
        for shape in ([(-0.42, 0.70), (0.70, 0.67), (0.76, 0.92), (0.50, 1.83), (-0.32, 1.83), (-0.46, 1.03)],):
            g = outline(shape, 0.05)
            self.seam(lambda P, g=g: g(P[..., 1], P[..., 2]), only=paint, pick=side)
        # An engine hatch with slots to let the heat out.
        g = outline([(-1.30, 1.42), (-0.70, 1.05), (-0.62, 1.22), (-1.18, 1.60)], 0.04)
        self.seam(lambda P: g(P[..., 1], P[..., 2]), only=paint, pick=side)
        for k in range(5):
            at = -0.78 - k * 0.085
            slot = outline([(at, 1.86), (at - 0.045, 1.86), (at - 0.015, 1.68), (at + 0.03, 1.68)], 0.01)
            self.mark('under', [lambda P, s=slot: s(P[..., 1], P[..., 2])], paint, side)
        fine = self.mesh
        glass = fine.tag == ID['glass']
        body = thin(fine.pick(~glass), 5200, bend=0.5, off=0.003).both()
        return body, thin(fine.pick(glass), 700, bend=0.5, off=0.003).both()

    def trim(self):
        out = []
        slab = lambda g, thick, lo, hi, tag='paint', n=260: p.solid(lambda P: smax(np.abs(P[..., 0]) - thick, g(P[..., 1], P[..., 2]), 0.02), lo, hi, 0.014, tag, n)  # noqa: E731
        top = outline([(-4.05, 1.70), (-4.62, 2.50), (-4.88, 2.50), (-4.62, 1.66)], 0.03)
        low = outline([(-4.20, 1.74), (-4.62, 1.74), (-4.92, 1.06), (-4.72, 1.06)], 0.03)
        out.append(slab(top, 0.024, (-0.06, -4.95, 1.6), (0.06, -4.0, 2.56)))
        out.append(slab(low, 0.022, (-0.06, -4.98, 1.0), (0.06, -4.1, 1.8), 'whitepaint'))
        wing = outline([(-3.30, 0.0), (-3.62, 0.0), (-3.66, 0.80), (-3.44, 0.80)], 0.03)
        w = p.solid(lambda P: smax(np.abs(P[..., 2] - 1.70) - 0.016, wing(P[..., 1], P[..., 0]), 0.02), (0.02, -3.72, 1.64), (0.86, -3.2, 1.76), 0.014, 'whitepaint', 160)
        out += [w, w.mirrored()]
        out += [brick((0.79, -3.60, 1.685), (0.83, -3.50, 1.715), ID['green'], 0.006), brick((-0.83, -3.60, 1.685), (-0.79, -3.50, 1.715), ID['stop'], 0.006)]
        out.append(rod([(0, -4.76, 2.48), (0, -4.76, 2.56)], 0.035, ID['stop'], 8))
        # Skids, their two hoops, and a step below each door.
        skid = rod([(0.80, -1.25, 0.275), (0.80, 0.9, 0.275), (0.80, 1.18, 0.285), (0.80, 1.38, 0.33), (0.80, 1.52, 0.43)], 0.034, ID['rimdark'], 10)
        out += [skid, skid.mirrored()]
        for y in (0.66, -0.52):
            hoop = [(x, y, z) for x, z in ((0.80, 0.29), (0.74, 0.42), (0.62, 0.53), (0.45, 0.595), (0.2, 0.615), (-0.2, 0.615), (-0.45, 0.595), (-0.62, 0.53), (-0.74, 0.42), (-0.80, 0.29))]
            out.append(rod(hoop, 0.028, ID['rimdark'], 8))
        step = brick((0.60, 0.02, 0.455), (0.80, 0.22, 0.475), ID['trim'], 0.006)
        leg = rod([(0.80, 0.12, 0.28), (0.77, 0.12, 0.46)], 0.014, ID['rimdark'], 6)
        out += [step, step.mirrored(), leg, leg.mirrored()]
        for y, z in ((-0.26, 0.93),):
            h = p.handle(self, y, z, 'chrome')
            out += [h, h.mirrored()]
        # A lamp under the nose, a pipe for the exhaust, and the wire that hears the radio.
        out.append(p.solid(lambda P: np.linalg.norm(P - np.array([0, 1.27, 0.63]), axis=-1) - 0.085, (-0.1, 1.15, 0.52), (0.1, 1.38, 0.75), 0.016, 'chrome', 120))
        turn = np.array([[0, 1, 0], [1, 0, 0], [0, 0, 1.0]])
        out.append(outward(lathe([(0, 0.0, ID['beam']), (0.062, -0.012, ID['beam']), (0.074, -0.02, ID['chrome'])], 16).moved(turn=turn).moved((0, 1.362, 0.615))))
        out.append(p.pipe(0.20, -1.42, 1.26, 0.045))
        out.append(rod([(0, -1.0, 0.99), (0, -1.12, 0.72)], 0.008, ID['trim'], 5))
        out.append(rod([(0, -0.28, 2.3), (0, -0.28, 2.63)], 0.045, ID['steel'], 12))
        for sign in (1, -1):
            way, start = ((0.029, -1, 0), (-0.147, -2.05, 1.59)) if sign > 0 else ((0.029, 1, 0), (0.114, -3.17, 1.61))
            out.append(p.letters('LAFAYETTE', start, way, (0, 0, 1), 0.135, 'whitepaint', 0.2))
        return out

    def room(self):
        shell = carve(lambda P: self.pod(P) + 0.035, (0, -0.95, 0.5), (0.75, 1.65, 1.98), 0.026, half=True)
        for gs, _ in self.panes:
            for g in gs:
                shell.split(g(shell.pos))
        n = unit(shell.nor[shell.tri].sum(1))
        c = shell.middles()
        gone = c[:, 1] < -0.94
        for gs, where in self.panes:
            inside = where(c, n)
            for g in gs:
                inside &= g(c) < 0.004
            gone |= inside
        shell = shell.pick(~gone)
        shell.nor, shell.tri = -shell.nor, shell.tri[:, ::-1]
        shell.tag[:] = np.where(shell.middles()[:, 2] > 1.0, ID['liner'], ID['dark'])
        out = [thin(shell, 700, bend=0.05, off=0.05).both()]
        within = lambda P: self.pod(P) + 0.03  # noqa: E731
        out.append(p.solid(lambda P: np.maximum(within(P), np.abs(P[..., 2] - 0.65) - 0.03), (-0.75, -0.65, 0.58), (0.75, 1.5, 0.72), 0.024, 'dark', 160))
        out.append(p.solid(lambda P: np.maximum(within(P), np.maximum(np.abs(P[..., 1] + 0.55) - 0.03, P[..., 2] - 1.22)), (-0.75, -0.62, 0.55), (0.75, -0.48, 1.28), 0.024, 'dark', 120))
        for x in (-0.31, 0.31):
            out.append(p.seat(-0.18, 0.99, 0.23, 'tan', back=0.56, lean=0.22).moved((x, 0, 0)))
        # The panel stands on a post between the pilots' knees.
        out.append(p.solid(lambda P: smax(smax(np.abs(P[..., 0]) - 0.21, P[..., 2] - 1.13 + 0.5 * P[..., 0] ** 2, 0.06), smax(np.abs(P[..., 1] - 0.98) - 0.10, 0.64 - P[..., 2], 0.03), 0.03), (-0.26, 0.82, 0.62), (0.26, 1.14, 1.18), 0.022, 'dark', 160))
        for x, z, r in ((-0.12, 1.03, 0.045), (0.0, 1.03, 0.045), (0.12, 1.03, 0.045), (-0.12, 0.92, 0.045), (0.0, 0.92, 0.045), (0.12, 0.92, 0.045)):
            back = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1.0]])
            out.append(outward(lathe([(0, 0, ID['gloss']), (r * 0.8, 0, ID['gloss']), (r, -0.006, ID['satin'])], 12).moved(turn=back).moved((x, 0.876, z))))
        for x in (-0.31, 0.31):
            out.append(rod([(x, 0.62, 0.66), (x, 0.52, 0.95), (x, 0.44, 1.22)], 0.013, ID['trim'], 6))
            out.append(rod([(x, 0.445, 1.20), (x, 0.425, 1.31)], 0.022, ID['rubber'], 8))
        return out

    def build(self):
        body, glass = self.make()
        return {
            'body': Mesh.join([body, *self.trim(), *self.room()]), 'glass': glass,
            'rotor': self.blades(3.75, 0.105, 0.30), 'tail': self.blades(0.58, 0.045, 0.06),
        }

    def blades(self, long, half, root):
        """Two blades about the z axis, with their grips and hub."""
        big = long > 1
        out = []
        for turn in (1, -1):
            R = np.diag([turn, turn, 1.0])
            at = curve([(root, half * 0.55), (root + half * 3, half), (long, half * 0.86)], 0.01)
            ys = np.linspace(root, long, 14 if big else 5)
            # Thicker toward the leading edge, and bending under its own weight.
            ring = []
            for y in ys:
                w = float(at(np.array(y)))
                z = -0.05 * (y / long) ** 2 if big else 0
                ring.append([(-w, y, z), (-w * 0.3, y, z + half * 0.10), (w * 0.55, y, z + half * 0.15), (w, y, z), (w * 0.55, y, z - half * 0.08), (-w * 0.3, y, z - half * 0.05)])
            pos = np.array(ring)
            nor = np.tile(unit(np.array([(-0.5, 0, 0.4), (-0.12, 0, 1), (0.2, 0, 1), (1, 0, 0), (0.15, 0, -1), (-0.1, 0, -1.0)])), (len(ys), 1))
            k, tri, tag = 6, [], []
            for i in range(len(ys) - 1):
                end = ys[i] > long - (0.35 if big else 0.16)
                for j in range(k):
                    a, b = i * k + j, i * k + (j + 1) % k
                    tri += [[a, b, b + k], [a, b + k, a + k]]
                    tag += [ID['white' if end else 'trim']] * 2
            mesh = Mesh(pos.reshape(-1, 3), nor, tri, np.array(tag))
            cap = Mesh(pos[-1], np.tile([0, 1.0, 0], (k, 1)), [[0, j, j + 1] for j in range(1, k - 1)], ID['white'])
            out += [outward(m).moved(turn=R) for m in (mesh, cap)]
            out.append(rod([(0, 0, 0), (0, root + half * 1.5, 0)], half * 0.34, ID['steel'], 8).moved(turn=R))
            if big:
                out.append(rod([(0.11, 0.02, -0.17), (0.11, 0.24, -0.01)], 0.010, ID['steel'], 5).moved(turn=R))
        s = 1 if big else 0.35
        out.append(rod([(0, 0, -0.06 * s), (0, 0, 0.09 * s)], 0.075 * s, ID['steel'], 14))
        if big:
            out.append(rod([(0, 0, -0.20), (0, 0, -0.17)], 0.13, ID['steel'], 16))
        return Mesh.join(out)


def spoked(R, sides=36, n=12):
    """A wooden wheel with an iron tire, its axle along x and the outside toward +x."""
    out = [lathe([
        (R - 0.062, 0.030, ID['milkpaint']), (R - 0.012, 0.032, ID['milkpaint']), (R - 0.012, 0.034, ID['iron']), (R, 0.032, ID['iron']),
        (R, -0.032, ID['iron']), (R - 0.012, -0.034, ID['iron']), (R - 0.012, -0.032, ID['milkpaint']), (R - 0.062, -0.030, ID['milkpaint']), (R - 0.062, 0.030, ID['milkpaint']),
    ], sides, 20)]
    out.append(lathe([(0, 0.150, ID['iron']), (0.028, 0.150, ID['iron']), (0.034, 0.10, ID['iron']), (0.052, 0.10, ID['iron']), (0.056, 0.07, ID['iron']), (0.078, 0.045, ID['oak2']),
                      (0.086, 0.0, ID['oak2']), (0.078, -0.055, ID['oak2']), (0.060, -0.10, ID['iron']), (0, -0.10, ID['iron'])], 16, 40))
    for k in range(n):
        a = 2 * np.pi * k / n
        way = np.array([0, np.cos(a), np.sin(a)])
        # A little dished, as real ones are.
        path = [np.array([0.0, 0, 0]) + way * 0.07, np.array([0.004, 0, 0]) + way * R * 0.5, np.array([0.010, 0, 0]) + way * (R - 0.055)]
        out.append(rod(path, 0.017, ID['milkpaint'], 6))
    return Mesh.join(out)


def wagon():
    """A farm wagon: a plank bed on two axles, a sprung bench, and the pole the ponies pull."""
    woods = ['oak', 'oak2', 'oak3']
    pick = lambda i: ID[woods[(i * 7 + i // 3) % 3]]  # noqa: E731
    out = []
    back, front, half, base = -1.62, 0.84, 0.70, 0.74
    for i in range(9):
        x = -half + i * (2 * half / 9)
        out.append(brick((x + 0.003, back + 0.004 * (i % 3), base), (x + 2 * half / 9 - 0.003, front, base + 0.030), pick(i), 0.004))
    for side in (1, -1):
        for k in range(3):
            z = base + 0.034 + k * 0.118
            a, b = sorted((side * half, side * (half + 0.028)))
            out.append(brick((a, back, z), (b, front, z + 0.112), pick(k + 3 * (side > 0)), 0.005))
        for y in (back + 0.10, back + 0.86, front - 0.80, front - 0.10):
            a, b = sorted((side * (half + 0.028), side * (half + 0.066)))
            out.append(brick((a, y - 0.028, base - 0.05), (b, y + 0.028, base + 0.40), ID['oak2'], 0.006))
            for z in (0.09, 0.21, 0.33):
                a, b = sorted((side * (half + 0.064), side * (half + 0.074)))
                out.append(brick((a, y - 0.010, base + z - 0.010), (b, y + 0.010, base + z + 0.010), ID['iron'], 0.003))
        a, b = sorted((side * (half - 0.004), side * (half + 0.034)))
        out.append(brick((a, back, base + 0.386), (b, front, base + 0.398), ID['iron'], 0.003))
    for y0, y1, seed in ((back - 0.028, back, 2), (front, front + 0.028, 5)):
        for k in range(3):
            z = base + 0.034 + k * 0.118
            out.append(brick((-half - 0.02, y0, z), (half + 0.02, y1, z + 0.112), pick(k + seed), 0.005))
    # Cross pieces and axles below.
    for y in (front - 0.39, back + 0.47):
        out.append(brick((-half - 0.02, y - 0.055, base - 0.10), (half + 0.02, y + 0.055, base - 0.002), ID['oak2'], 0.01))
        out.append(brick((-0.62, y - 0.045, base - 0.23), (0.62, y + 0.045, base - 0.10), ID['oak'], 0.01))
    out.append(brick((-0.04, back + 0.45, base - 0.20), (0.04, front - 0.38, base - 0.13), ID['oak'], 0.008))
    # The bench rides on two leaf springs.
    top = 1.10
    for i in range(3):
        out.append(brick((-0.66, 0.02 + i * 0.128, top), (0.66, 0.02 + i * 0.128 + 0.122, top + 0.028), pick(i + 1), 0.006))
    for i in range(2):
        out.append(brick((-0.66, -0.035 - i * 0.035, top + 0.12 + i * 0.13), (0.66, -0.010 - i * 0.035, top + 0.24 + i * 0.13), pick(i + 4), 0.006))
    for side in (1, -1):
        x = side * 0.60
        out.append(rod([(x, 0.0, top - 0.02), (x, -0.075, top + 0.38)], 0.012, ID['iron'], 6))
        for bow in (1, -1):
            out.append(rod([(x, 0.21 + t * 0.24, top - 0.055 + bow * 0.045 * (1 - t * t)) for t in np.linspace(-1, 1, 7)], 0.011, ID['iron'], 5, flat=0.6))
        out.append(brick((min(x, x - 0.03 * side), 0.17, base + 0.03), (max(x, x - 0.03 * side), 0.25, top - 0.10), ID['iron'], 0.004))
        out.append(rod([(side * 0.64, 0.38, top + 0.02), (side * 0.66, 0.28, top + 0.18), (side * 0.66, 0.0, top + 0.20)], 0.010, ID['iron'], 5))
    # Somewhere to put the feet.
    out.append(brick((-0.62, front - 0.10, base + 0.20), (0.62, front + 0.16, base + 0.225), ID['oak3'], 0.006))
    pole = [
        rod([(0, 0.72, 0.62), (0, 1.35, 0.66), (0, 2.34, 0.74)], 0.036, ID['oak2'], 8),
        brick((-0.42, 0.95, 0.655), (0.42, 1.01, 0.70), ID['oak'], 0.01),
        rod([(-0.42, 2.32, 0.76), (-0.2, 2.33, 0.775), (0.2, 2.33, 0.775), (0.42, 2.32, 0.76)], 0.026, ID['oak'], 8),
        rod([(0, 2.31, 0.72), (0, 2.31, 0.80)], 0.045, ID['iron'], 8),
    ]
    return {'body': Mesh.join(out), 'front': spoked(0.42), 'rear': spoked(0.52, 40, 14), 'pole': Mesh.join(pole)}


CRAFT = {'helicopter': lambda: Helicopter().build(), 'wagon': wagon}


def craft(name):
    """The same as `car` in build.py gives: points, directions, surfaces, triangles, shade and clearness of each part."""
    from build import shade
    made = CRAFT[name]()
    whole = [m for k, m in made.items() if k not in ('glass', 'rotor', 'tail', 'front', 'rear')]
    out = {}
    for key, mesh in made.items():
        pos, nor, tag, tri = weld(mesh)
        if key == 'glass':
            out[key] = (pos, nor, tag, tri, np.ones(len(pos)), np.full(len(pos), 0.30))
        elif key in ('rotor', 'tail', 'front', 'rear'):
            out[key] = (pos, nor, tag, tri, np.maximum(shade(pos, nor, [mesh], 48, 0.4), 0.35), None)
        else:
            out[key] = (pos, nor, tag, tri, shade(pos, nor, whole), None)
    print(name, {k: len(v[3]) for k, v in out.items()}, flush=True)
    return out
