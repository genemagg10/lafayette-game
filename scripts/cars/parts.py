"""Everything that is not the shell: wheels, mirrors, seats, plates and small trim."""
import numpy as np

from body import meet
from form import Mesh, block, brick, carve, curve, lathe, outward, ramp, rod, settle, slope, smax, smin, thin, tilt, unit
from look import ID


def solid(f, lo, hi, step, tag, triangles, half=False, bend=0.2):
    mesh = carve(f, lo, hi, step, half)
    mesh.tag[:] = ID[tag]
    return thin(mesh, triangles, bend=bend)


# Wheels ---------------------------------------------------------------------------------------------------------


def wheel(s, sides=30):
    """Axle along x, the outside toward +x."""
    R, rr, w = s['wheel'], s['rim'], s.get('tire', 0.225) / 2
    wall = 'white' if s.get('whitewall') else 'rubber'
    tyre = lathe([
        (rr - 0.004, w * 0.80, 'rubber'), (rr + 0.010, w * 0.93, wall), (rr + (R - rr) * 0.42, w * 1.04, wall),
        (rr + (R - rr) * 0.74, w * 1.0, 'rubber'), (R - 0.012, w * 0.88, 'rubber'), (R - 0.001, w * 0.70, 'tread'),
        (R, w * 0.42, 'tread'), (R - 0.010, w * 0.40, 'tread'), (R - 0.010, w * 0.33, 'tread'), (R, w * 0.31, 'tread'),
        (R, -w * 0.31, 'tread'), (R - 0.010, -w * 0.33, 'tread'), (R - 0.010, -w * 0.40, 'tread'), (R, -w * 0.42, 'tread'),
        (R - 0.012, -w * 0.88, 'tread'), (rr + 0.02, -w * 0.95, 'under'), (rr * 0.5, -w * 0.9, 'under'),
    ], sides, 40)
    face = s.get('face', w * 0.86)
    parts = [tyre]
    barrel = lathe([(rr - 0.012, face - 0.004, 'rim'), (rr, face, 'rim'), (rr - 0.004, w * 0.80, 'rim')], sides, 60)
    # Seen past the spokes: the inside of the barrel, the brake disc and its hat.
    well = lathe([
        (0.0, face - 0.045, 'steel'), (0.075, face - 0.045, 'steel'), (0.078, face - 0.075, 'steel'), (rr * 0.74, face - 0.075, 'steel'),
        (rr * 0.745, face - 0.10, 'under'), (rr - 0.030, face - 0.13, 'under'),
        (rr - 0.018, face - 0.03, 'rimdark'), (rr - 0.012, face - 0.004, 'rim'),
    ], sides, 30)
    parts += [well, barrel]
    style = s.get('spokes', dict(n=5, hub=0.050, tip=0.030))
    if style.get('cap'):
        parts.append(hubcap(rr, face, sides, style))
    else:
        parts.append(spokes(rr, face, style))
    return Mesh.join(parts)


def spokes(rr, face, style):
    n, hub, tip = style['n'], style['hub'], style['tip']
    split, bend, dish = style.get('split', 0.0), style.get('bend', 0.0), style.get('dish', 0.030)

    def f(P):
        x, y, z = P[..., 0], P[..., 1], P[..., 2]
        r = np.hypot(y, z)
        a = np.arctan2(z, y) + bend * (r / rr) ** 2
        near = (a * n / (2 * np.pi) + 0.5) % 1 - 0.5
        off = np.abs(near) * 2 * np.pi / n * np.maximum(r, 0.02)
        t = np.clip(r / rr, 0, 1)
        half = hub + (tip - hub) * t
        if split:
            # Each spoke forks in two on the way out.
            off = np.abs(off - split * ramp(t, 0.25, 0.95))
            half = half * (1 - 0.35 * ramp(t, 0.2, 0.7))
        spoke = off - half
        front = face - 0.004 - dish * (1 - t) ** 1.5
        spoke = smax(spoke, r - rr + 0.006, 0.004)
        core = r - style.get('core', 0.062)
        flat = smin(spoke, core, 0.022)
        rim = np.abs(r - rr + 0.011) - 0.010
        flat = smin(flat, rim, 0.012)
        out = smax(flat, x - front, 0.008)
        out = np.maximum(out, front - 0.034 - x)
        for k in range(style.get('nuts', 5)):
            b = 2 * np.pi * (k + 0.5) / style.get('nuts', 5)
            hole = np.hypot(y - 0.040 * np.cos(b), z - 0.040 * np.sin(b)) - 0.009
            out = np.maximum(out, -np.maximum(hole, front - 0.012 - x))
        return out

    mesh = carve(f, (face - 0.075, -rr, -rr), (face + 0.006, rr, rr), 0.0045)
    tone = style.get('tone', 'rim')
    m = mesh.nor[mesh.tri].mean(1)
    c = mesh.middles()
    mesh = mesh.pick((m[:, 0] > -0.5) & (c[:, 0] > face - 0.068))
    m = mesh.nor[mesh.tri].mean(1)
    mesh.tag[:] = np.where(m[:, 0] > 0.75, ID[tone], ID[style.get('edge', tone)])
    mesh = thin(mesh, style.get('triangles', 800), bend=0.06, off=0.03)
    cap = lathe([(0.0, face - dish + 0.004, 'gloss'), (0.026, face - dish + 0.002, 'chrome'), (0.030, face - dish - 0.008, 'chrome')], 14, 50)
    return Mesh.join([mesh, cap])


def hubcap(rr, face, sides, style):
    """A pressed steel wheel with a chrome dog dish, as on anything from the fifties, or a van's plain steel one."""
    tone = style.get('tone', 'paint')
    return lathe([
        (0.0, face + 0.030, 'chrome'), (0.05, face + 0.026, 'chrome'), (0.095, face + 0.010, 'chrome'), (0.118, face - 0.012, 'chrome'),
        (0.120, face - 0.020, tone), (rr * 0.72, face - 0.020, tone), (rr * 0.86, face - 0.038, tone), (rr - 0.012, face - 0.030, tone), (rr - 0.010, face - 0.004, tone),
    ], sides, 35)


# On the outside ------------------------------------------------------------------------------------------------------


def plate(b, y_sign, z, name='7LFY924'):
    """A California plate: blue on white with the red script across the top."""
    f = b.whole
    at = meet(f, (0, y_sign * 4, z), (0, -y_sign, 0), 4, 900)
    y = at[1] + y_sign * 0.012
    parts = [brick((-0.152, min(y, y - y_sign * 0.03), z - 0.076), (0.152, max(y, y - y_sign * 0.03), z + 0.076), ID['plate'])]
    frame = 0.160
    parts.append(brick((-frame, min(y - y_sign * 0.004, y - y_sign * 0.034), z - 0.084), (frame, max(y - y_sign * 0.004, y - y_sign * 0.034), z + 0.084), ID['trim']))
    strokes = {
        '7': [(0, 1, 1, 1), (1, 1, 0.35, 0)], 'L': [(0, 1, 0, 0), (0, 0, 1, 0)], 'F': [(0, 0, 0, 1), (0, 1, 1, 1), (0, 0.5, 0.8, 0.5)],
        'Y': [(0, 1, 0.5, 0.5), (1, 1, 0.5, 0.5), (0.5, 0.5, 0.5, 0)], '9': [(0, 0.5, 0, 1), (0, 1, 1, 1), (1, 1, 1, 0), (0, 0.5, 1, 0.5)],
        '2': [(0, 1, 1, 1), (1, 1, 1, 0.5), (1, 0.5, 0, 0), (0, 0, 1, 0)], '4': [(0, 1, 0, 0.45), (0, 0.45, 1, 0.45), (1, 1, 1, 0)],
    }
    top = y + y_sign * 0.0015
    pos, tri = [], []

    def line(x0, z0, x1, z1, wide):
        d = np.array([x1 - x0, z1 - z0])
        d = d / np.hypot(*d) * wide / 2
        n = np.array([-d[1], d[0]])
        base = len(pos)
        for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p = (np.array([x0, z0]) if s < 0 else np.array([x1, z1])) + d * s + n * t
            pos.append((p[0], top, p[1]))
        tri.extend([[base, base + 1, base + 2], [base, base + 2, base + 3]])

    # Read from outside, so left and right swap on the front of the car.
    way = -y_sign
    for i, c in enumerate(name):
        x0 = -0.128 + i * 0.0385
        for a, u, d, v in strokes[c]:
            line(way * (x0 + a * 0.024), z - 0.040 + u * 0.064, way * (x0 + d * 0.024), z - 0.040 + v * 0.064, 0.0085)
    ink = outward(Mesh(pos, np.tile([0, y_sign, 0], (len(pos), 1)), tri, ID['ink']))
    pos, tri = [], []
    line(-0.055, z + 0.052, 0.055, z + 0.052, 0.013)
    return Mesh.join([*parts, ink, outward(Mesh(pos, np.tile([0, y_sign, 0], (len(pos), 1)), tri, ID['red']))])


STROKES = {
    'A': [(0, 0, 0, 0.7), (0, 0.7, 0.5, 1), (0.5, 1, 1, 0.7), (1, 0.7, 1, 0), (0, 0.42, 1, 0.42)], 'B': [(0, 0, 0, 1), (0, 1, 0.85, 1), (0.85, 1, 0.85, 0.52), (0, 0.52, 1, 0.52), (1, 0.52, 1, 0), (1, 0, 0, 0)],
    'C': [(1, 1, 0, 1), (0, 1, 0, 0), (0, 0, 1, 0)], 'E': [(1, 1, 0, 1), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0.5, 0.8, 0.5)], 'F': [(0, 0, 0, 1), (0, 1, 1, 1), (0, 0.5, 0.8, 0.5)],
    'I': [(0.5, 0, 0.5, 1)], 'L': [(0, 1, 0, 0), (0, 0, 1, 0)], 'N': [(0, 0, 0, 1), (0, 1, 1, 0), (1, 0, 1, 1)], 'O': [(0, 0, 0, 1), (0, 1, 1, 1), (1, 1, 1, 0), (1, 0, 0, 0)],
    'R': [(0, 0, 0, 1), (0, 1, 1, 1), (1, 1, 1, 0.5), (1, 0.5, 0, 0.5), (0.4, 0.5, 1, 0)], 'T': [(0, 1, 1, 1), (0.5, 1, 0.5, 0)], 'U': [(0, 1, 0, 0), (0, 0, 1, 0), (1, 0, 1, 1)],
    'Y': [(0, 1, 0.5, 0.5), (1, 1, 0.5, 0.5), (0.5, 0.5, 0.5, 0)], ' ': [], 'M': [(0, 0, 0, 1), (0, 1, 0.5, 0.45), (0.5, 0.45, 1, 1), (1, 1, 1, 0)],
    'G': [(1, 1, 0, 1), (0, 1, 0, 0), (0, 0, 1, 0), (1, 0, 1, 0.5), (1, 0.5, 0.55, 0.5)], '6': [(1, 1, 0, 1), (0, 1, 0, 0), (0, 0, 1, 0), (1, 0, 1, 0.5), (1, 0.5, 0, 0.5)],
}


def letters(text, start, way, up, high, tag, bold):
    start, way, up = (np.array(v, float) for v in (start, way, up))
    out = np.cross(way, up)
    pos, tri = [], []
    for i, c in enumerate(text):
        for a, u, d, v in STROKES[c]:
            p0, p1 = np.array([(i * 0.92 + a * 0.58) * high, u * high]), np.array([(i * 0.92 + d * 0.58) * high, v * high])
            along = (p1 - p0) / np.hypot(*(p1 - p0)) * high * bold / 2
            across = np.array([-along[1], along[0]])
            base = len(pos)
            for q in (p0 - along - across, p1 + along - across, p1 + along + across, p0 - along + across):
                pos.append(start + way * q[0] + up * q[1] + out * 0.004)
            tri += [[base, base + 1, base + 2], [base, base + 2, base + 3]]
    return outward(Mesh(pos, np.tile(out, (len(pos), 1)), tri, tag))


def badge(b, y_sign, z, r=0.045):
    f = b.whole
    at = meet(f, (0, y_sign * 4, z), (0, -y_sign, 0), 4, 900)
    disc = lathe([(0.0, 0.012, ID['satin']), (r * 0.62, 0.012, ID['satin']), (r * 0.70, 0.006, ID['gloss']), (r * 0.80, 0.006, ID['gloss']), (r * 0.82, 0.014, ID['chrome']), (r, 0.010, ID['chrome']), (r * 1.05, -0.02, ID['chrome'])], 18, 50)
    # The lathe turns about x. Stand it up to face along y, a little wider than tall.
    turn = np.array([[0, y_sign, 0], [y_sign, 0, 0], [0, 0, 1.0]])
    disc = disc.moved(turn=turn)
    disc.pos[:, 0] *= 1.3
    return outward(disc.moved((0, at[1], z)))


def mirror(s):
    """One door mirror, on the +x side."""
    x, y, z = s['mirror']
    wide, high, deep = s.get('mirror_size', (0.215, 0.135, 0.11))

    def back(P):
        """How far a point is behind the back face."""
        return -(P[..., 1] - y + 0.10 * (P[..., 0] - x - wide / 2)) - deep * 0.45

    def rim(P):
        """How far it is outside the outline, seen from behind."""
        u, v = P[..., 0] - x - wide / 2, P[..., 2] - z
        flat = np.stack([np.abs(u) - wide / 2 + 0.045, np.abs(v - u * 0.05) - high / 2 + 0.045], -1)
        return np.linalg.norm(np.maximum(flat, 0), axis=-1) + np.minimum(flat.max(-1), 0) - 0.045

    def f(P):
        q = P - np.array([x + wide / 2, y, z])
        # Pulled back toward the tip and rounded in front.
        lean = q[..., 1] + 0.18 * q[..., 0] + 1.6 * q[..., 2] ** 2 + 0.9 * q[..., 0] ** 2
        return smax(smax(rim(P), lean - deep * 0.55, 0.05), back(P), 0.012)

    mesh = carve(f, (x - 0.02, y - 0.14, z - 0.10), (x + wide + 0.02, y + 0.14, z + 0.10), 0.0085)
    # The housing in paint, its foot and the frame in black, and the mirror itself.
    foot, frame, glass = (lambda P: P[..., 2] - z + high * 0.28), (lambda P: -0.012 - back(P)), (lambda P: rim(P) + 0.014)
    for g in (foot, frame, glass):
        mesh.split(g(mesh.pos))
    c = mesh.middles()
    mesh.tag[:] = ID[s.get('mirror_paint', 'paint')]
    mesh.tag[(foot(c) < 0) | (frame(c) < 0)] = ID['gloss']
    mesh.tag[(back(c) > -0.004) & (glass(c) < 0)] = ID['chrome']
    mesh = thin(mesh, 300, bend=0.12)
    arm = brick((x - 0.09, y - 0.030, z - high * 0.5 - 0.004), (x + 0.07, y + 0.035, z - high * 0.5 + 0.030), ID['gloss'], 0.010)
    return Mesh.join([mesh, arm])


def handle(b, y, z, tag='paint', long=0.20):
    f = b.whole
    at = meet(f, (2, y, z), (-1, 0, 0), 2, 500)
    pull = [(at[0] + 0.004, y - long / 2, z), (at[0] + 0.030, y - long / 2 + 0.03, z), (at[0] + 0.032, y, z), (at[0] + 0.030, y + long / 2 - 0.03, z), (at[0] + 0.004, y + long / 2, z)]
    cup = brick((at[0] - 0.02, y - long * 0.30, z - 0.022), (at[0] + 0.0035, y + long * 0.30, z + 0.022), ID['gap'], 0.003)
    grip = rod(pull, 0.013, ID[tag], 6)
    return Mesh.join([grip, cup])


def along(b, points, r, tag, lift=0.0, sides=4, way=(0, -1, 0), flat=1.0, closed=False):
    """A bar laid on the shell. Points are seen from ahead (x, z) unless `way` looks along another axis."""
    way = np.array(way, float)
    k = int(np.argmax(np.abs(way)))
    path = []
    for u, v in points:
        start = np.zeros(3)
        others = [i for i in range(3) if i != k]
        start[others] = u, v
        start[k] = -way[k] * 4
        at = meet(b.whole, start, way, 4.2, 1400)
        path.append(at - way * lift)
    return rod(path, r, ID[tag], sides, closed, flat)


def wipers(b):
    s = b.s
    y0, z0, a, _ = s['screen']
    out = []
    for x0, x1 in s.get('wipers', ((-0.62, 0.02), (-0.02, 0.60))):
        pts = [(x0 + (x1 - x0) * t, z0 + 0.045 + 0.045 * t + 0.02 * np.sin(np.pi * t)) for t in np.linspace(0, 1, 5)]
        out.append(along(b, pts, 0.006, 'rubber', 0.010, 4))
    return Mesh.join(out)


def rails(b, x, y0, y1, tag='satin', lift=0.030):
    f = b.whole
    path = []
    ys = np.linspace(y0, y1, 9)
    for i, y in enumerate(ys):
        top = meet(f, (x, y, 3), (0, 0, -1), 2.5, 900)[2]
        path.append((x, y, top + (lift if 0 < i < 8 else -0.004)))
    path.insert(1, (x, y0 + (y1 - y0) * 0.03, path[0][2] + lift * 0.8))
    path.insert(-1, (x, y1 - (y1 - y0) * 0.03, path[-1][2] + lift * 0.8))
    return rod(path, 0.014, ID[tag], 6)


def fin(b, y):
    top = meet(b.whole, (0, y, 3), (0, 0, -1), 2.5, 900)[2]
    f = lambda P: smax(smax(np.abs(P[..., 0]) - 0.026 + (P[..., 2] - top) * 0.32, (P[..., 1] - y - 0.09) + (P[..., 2] - top) * 1.9, 0.01), -(P[..., 1] - y + 0.075) - (P[..., 2] - top) * 0.15, 0.01)  # noqa: E731
    g = lambda P: smax(f(P), top - 0.012 - P[..., 2], 0.004)  # noqa: E731
    return solid(g, (-0.05, y - 0.12, top - 0.03), (0.05, y + 0.14, top + 0.10), 0.008, 'paint', 80)


def pipe(x, y, z, r=0.032):
    """An exhaust tip pointing backward."""
    ring = lathe([(r * 0.86, -0.05, ID['under']), (r * 0.86, 0.0, ID['under']), (r, 0.0, ID['chrome']), (r, -0.12, ID['chrome'])], 12, 40)
    turn = np.array([[0, -1, 0], [-1, 0, 0], [0, 0, 1.0]])
    disc = lathe([(0.0, -0.045, ID['under']), (r * 0.86, -0.045, ID['under'])], 12)
    return outward(Mesh.join([ring, disc]).moved(turn=turn).moved((x, y, z)))


# Inside --------------------------------------------------------------------------------------------------------------


def seat(y, z, wide, tag, back=0.62, lean=0.38, rests=((0.0, 0.13),), triangles=200):
    """A cushion, a back and headrests. (y, z) is where they meet."""
    def f(P):
        cushion = block(P, (-wide, y - 0.06, z - 0.16), (wide, y + 0.50, z), 0.05)
        Q = tilt(P, (y, z), lean)
        rest = block(Q, (-wide, y - 0.13, z - 0.08), (wide, y + 0.01, z + back), 0.055)
        out = np.minimum(cushion, rest)
        for x, half in rests:
            out = np.minimum(out, block(Q, (x - half, y - 0.12, z + back + 0.025), (x + half, y - 0.02, z + back + 0.19), 0.04))
            out = np.minimum(out, block(Q, (x - half * 0.5, y - 0.08, z + back - 0.03), (x + half * 0.5, y - 0.06, z + back + 0.05), 0.008))
        return out

    return solid(f, (-wide - 0.03, y - 0.65, z - 0.2), (wide + 0.03, y + 0.55, z + back + 0.25), 0.024, tag, triangles, bend=0.12)


def inside(b):
    """The cabin: a lining with holes for the windows, a dash, a wheel and seats."""
    s = b.s
    room = s['room']
    dash, floor, stern = room['dash'], room['floor'], room['stern']
    thick = 0.055

    def f(P):
        g = b.shell(P) + thick
        g = np.maximum(g, floor - P[..., 2])
        g = np.maximum(g, stern - P[..., 1])
        return np.maximum(g, P[..., 1] - dash - 0.62)

    shell = carve(f, (0, stern - 0.1, floor - 0.08), (s['half'], dash + 0.75, s['tall']), 0.03, half=True)
    # Everything a pane covers is open.
    brow = s['brow_line']
    holes = [
        ([lambda P: b.daylight(P) + 0.004, lambda P: b.belt(P[..., 1]) - P[..., 2]], lambda n: np.abs(n[:, 0]) > 0.45),
        ([lambda P: b.top(P[..., 1]) - 0.04 - P[..., 2], lambda P: P[..., 2] - brow[0] + brow[1] * P[..., 0] ** 2 + 0.01, lambda P: b.rim(P) + s.get('pillar', 0.075) - thick], lambda n: (n[:, 1] > 0.12) & (np.abs(n[:, 0]) < 0.8)),
    ]
    if 'pane' in s:
        lo, hi, cut, bend = s['pane']
        holes.append(([lambda P: lo + 0.01 - P[..., 2], lambda P: P[..., 2] - hi + bend * P[..., 0] ** 2 + 0.01, lambda P: b.rim(P) + cut - thick], lambda n: (n[:, 1] < -0.12) & (np.abs(n[:, 0]) < 0.8)))
    for sides, facing in holes:
        for g in sides:
            shell.split(g(shell.pos))
        c, n = shell.middles(), unit(shell.nor[shell.tri].sum(1))
        inside = facing(n)
        for g in sides:
            inside &= g(c) < 0
        shell = shell.pick(~inside)
    shell.nor = -shell.nor
    shell.tri = shell.tri[:, ::-1]
    c = shell.middles()
    shell.tag[:] = np.where(c[:, 2] > b.belt(c[:, 1]) + 0.06, ID['liner'], ID['dark'])
    parts = [thin(shell, room.get('triangles', 420), bend=0.05, off=0.06).both()]

    top = room['top']
    wide = room.get('wide', s['half'] - 0.16)

    def board(P):
        lid = smax(P[..., 2] - top - 0.03 * ramp(P[..., 1], dash + 0.25, dash) + 0.06 * (P[..., 0] / wide) ** 2, dash - P[..., 1] + 0.35 * (P[..., 2] - top) * -1, 0.06)
        # A hood over the dials.
        hump = block(P, (-0.38 - 0.19, dash - 0.02, top - 0.08), (-0.38 + 0.19, dash + 0.22, top + 0.055), 0.05)
        out = smin(np.maximum(np.maximum(lid, np.abs(P[..., 0]) - wide), np.maximum(top - 0.30 - P[..., 2], P[..., 1] - dash - 0.60)), hump, 0.03)
        return out

    parts.append(solid(board, (-wide - 0.05, dash - 0.2, top - 0.34), (wide + 0.05, dash + 0.65, top + 0.1), 0.025, 'dark', 260, bend=0.1))
    if room.get('screen', True):
        parts.append(brick((-0.13, dash - 0.035, top - 0.10), (0.15, dash - 0.015, top + 0.075), ID['gloss'], 0.004))
    a = np.linspace(0, 2 * np.pi, 18, endpoint=False)
    turn = room.get('column', 0.45)
    hub = np.array([-0.38, dash - 0.17, top - 0.05])
    ring = np.stack([0.185 * np.cos(a), -0.185 * np.sin(a) * np.sin(turn), 0.185 * np.sin(a) * np.cos(turn)], 1) + hub
    parts.append(rod(ring, 0.014, ID['dark'], 5, closed=True))
    parts.append(rod([hub + (-0.17, 0, 0), hub + (0.17, 0, 0)], 0.018, ID['dark'], 4, flat=0.6))
    parts.append(rod([hub, hub + (0, 0.20, -0.08)], 0.035, ID['dark'], 5))
    tag = room.get('cloth', 'cloth')
    for y, z in room['front']:
        for x in (-0.38, 0.38):
            parts.append(seat(y, z, 0.235, tag).moved((x, 0, 0)))
    for y, z in room.get('rear', ()):
        parts.append(seat(y, z, s['half'] - 0.30, tag, rests=((-0.40, 0.12), (0.40, 0.12)), triangles=260))
    for y, z in room.get('bench', ()):
        parts.append(seat(y, z, s['half'] - 0.24, tag, back=0.46, lean=0.26, rests=(), triangles=180))
    for y, z, x in room.get('rows', ()):
        parts.append(seat(y, z, 0.40, 'teal', back=0.50, lean=0.16, rests=(), triangles=90).moved((x, 0, 0)))
    # The mirror in the middle of the windshield.
    mz = s['brow_line'][0] - 0.10
    at = meet(b.whole, (0, 3, mz), (0, -1, 0), 4, 900)
    parts.append(brick((-0.11, at[1] - 0.09, mz - 0.03), (0.11, at[1] - 0.06, mz + 0.03), ID['dark'], 0.008))
    return Mesh.join(parts)


def driver():
    """Somebody at the wheel, as seen through the glass. (0, 0, 0) is where the seat's cushion and back meet."""
    lean = 0.30

    def body(P):
        Q = tilt(P, (0.10, 0.0), lean)
        x, y, z = np.abs(Q[..., 0]), Q[..., 1] - 0.10, Q[..., 2]
        chest = smax(np.hypot(x / 0.205, y / 0.125) - 1, np.abs(z - 0.27) / 0.28 - 1, 0.35) * 0.12
        arm = np.full(P.shape[:-1], 9.0)
        for a, b_, r in (((0.20, 0.17, 0.44), (0.25, 0.33, 0.24), 0.050), ((0.25, 0.33, 0.24), (0.15, 0.56, 0.36), 0.040)):
            arm = np.minimum(arm, limb(P, a, b_, r))
        leg = limb(P, (0.10, 0.10, 0.06), (0.13, 0.50, 0.10), 0.075)
        return smin(smin(chest, arm, 0.05), leg, 0.05)

    def skin(P):
        head = np.linalg.norm((P - np.array([0, 0.045, 0.72])) / np.array([0.078, 0.098, 0.118]), axis=-1)
        neck = limb(P, (0, 0.02, 0.52), (0, 0.035, 0.66), 0.052)
        hand = np.linalg.norm(np.stack([np.abs(P[..., 0]) - 0.15, P[..., 1] - 0.58, P[..., 2] - 0.37], -1), axis=-1) - 0.042
        return np.minimum(smin((head - 1) * 0.095, neck, 0.03), hand)

    def hair(P):
        cap = (np.linalg.norm((P - np.array([0, 0.030, 0.745])) / np.array([0.090, 0.108, 0.116]), axis=-1) - 1) * 0.10
        return smax(cap, 0.66 * (P[..., 1] - 0.03) - (P[..., 2] - 0.735), 0.02)

    box = ((-0.34, -0.2, -0.12), (0.34, 0.68, 0.92))
    return Mesh.join([solid(body, *box, 0.02, 'paint', 420), solid(skin, *box, 0.014, 'tan', 260), solid(hair, *box, 0.014, 'dark', 110)])


def limb(P, a, b, r):
    """A capsule on both sides at once."""
    Q = np.stack([np.abs(P[..., 0]), P[..., 1], P[..., 2]], -1)
    a, b = np.array(a, float), np.array(b, float)
    t = np.clip(((Q - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
    return np.linalg.norm(Q - a - t[..., None] * (b - a), axis=-1) - r


def arms(s):
    """Stalks for mirrors that stand off the body."""
    x, y, z = s['mirror']
    bar = rod([(x - 0.02, y - 0.30, z + 0.30), (x + 0.06, y - 0.04, z + 0.27), (x + 0.12, y, z + 0.15)], 0.016, 'trim', 5)
    return [bar, bar.mirrored()]
