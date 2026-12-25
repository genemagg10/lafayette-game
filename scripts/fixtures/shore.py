"""What stands in and beside the reservoir: walkways, fishing docks, boats and the tower."""

import math

TOWER = (-1377.2, 445.2)  # middle of the roof in the laser scan
FISHING = (-1298.8, 716.2)  # built by src/game/fun/fishing.ts


def noise(*at):
    """0 to 1, the same every time."""
    v = math.sin(sum(a * k for a, k in zip(at, (12.9898, 78.233, 37.719)))) * 43758.5453
    return v - math.floor(v)


def length(p):
    return sum(math.dist(a, b) for a, b in zip(p, p[1:]))


def near(a, b, reach):
    return math.dist(a, b) < reach


def middle(p):
    return sum(a[0] for a in p) / len(p), sum(a[1] for a in p) / len(p)


def box(p):
    """Middle, half length, half width and the way the long side runs, of an outline with square corners."""
    best = None
    for a, b in zip(p, p[1:]):
        turn = math.atan2(b[0] - a[0], a[1] - b[1])
        s, c = math.sin(turn), math.cos(turn)
        along = [x * s - z * c for x, z in p]
        across = [x * c + z * s for x, z in p]
        l, w = max(along) - min(along), max(across) - min(across)
        if best is None or l * w < best[0]:
            u, v = (max(along) + min(along)) / 2, (max(across) + min(across)) / 2
            best = (l * w, u * s + v * c, -u * c + v * s, l / 2, w / 2, math.degrees(turn))
    _, x, z, l, w, turn = best
    if w > l:
        l, w, turn = w, l, turn + 90
    return x, z, l, w, turn % 180


def shore(things, wet):
    """`wet(x, z)` is how deep the water is there, or less than nothing on land."""
    piers = [t for t in things if t["kind"] == "pier"]
    lines = [t["at"][0] for t in piers if t["shape"] == "LineString"]
    outlines = [t["at"][0] for t in piers if t["shape"] == "Polygon"]
    walks, floors, boats = [], [], []

    # The two rental docks: a long walk with nine short ones across it.
    mains = [p for p in lines if length(p) > 30 and -1550 < middle(p)[0] < -1500 and 405 < middle(p)[1] < 445]
    fingers = [p for p in lines if length(p) < 9.5 and -1540 < middle(p)[0] < -1490 and 409 < middle(p)[1] < 444]
    for kind, main in enumerate(sorted(mains, key=lambda p: middle(p)[1])):
        main = sorted(main, key=lambda p: p[0])
        walks.append([2, 0, *sum(([x, z] for x, z in main), [])])
        a, b = main[-2] if len(main) > 2 else main[0], main[-1]
        ux, uz = (b[0] - a[0]) / math.dist(a, b), (b[1] - a[1]) / math.dist(a, b)
        mine = []
        for p in fingers:
            m = middle(p)
            if abs((m[0] - a[0]) * -uz + (m[1] - a[1]) * ux) < 2.5:
                mine.append(((m[0] - a[0]) * ux + (m[1] - a[1]) * uz, p))
        mine.sort()
        for _, p in mine:
            walks.append([0.9, 0, *sum(([x, z] for x, z in p), [])])
        for (s0, p0), (s1, p1) in zip(mine, mine[1:]):
            fx, fz = p0[-1][0] - p0[0][0], p0[-1][1] - p0[0][1]
            l = math.hypot(fx, fz)
            fx, fz = fx / l, fz / l
            for side in (-1, 1):
                for t in (0.27, 0.73):
                    if noise(s0, side, t + kind) < 0.16:
                        continue  # out on the lake
                    s = s0 + (s1 - s0) * t
                    out = 2.95 + noise(s, side) * 0.25
                    x, z = a[0] + ux * s + fx * side * out, a[1] + uz * s + fz * side * out
                    bow = math.degrees(math.atan2(fx * side, -fz * side)) + (noise(z, x) - 0.5) * 6
                    boats.append([round(x, 2), round(z, 2), round(bow % 360), kind])

    # Fishing docks have an outline of their own, or are a walk with a corner in it.
    for p in outlines:
        m = middle(p[:-1])
        if near(m, FISHING, 12):
            continue
        x, z, l, w, turn = box(p)
        floors.append([round(x, 1), round(z, 1), round(l, 1), round(max(1.2, w), 1), round(turn)])
    used = {id(p) for p in mains + fingers}
    for p in lines:
        if id(p) in used or near(middle(p), FISHING, 12):
            continue
        if math.dist(p[0], p[-1]) < 6 and len(p) > 5:  # a walk drawn round its own dock
            x, z, l, w, turn = box(p[1:])
            floors.append([round(x, 1), round(z, 1), round(max(3, l), 1), round(max(1.5, w), 1), round(turn)])
            p = p[:2]
        if wet(*p[0]) > wet(*p[-1]):
            p = p[::-1]
        wide, rail = (2.6, 0) if p[0][1] < 400 else (1.6, 1)
        walks.append([wide, rail, *sum(([x, z] for x, z in p), [])])
    return {"walks": walks, "floors": floors, "boats": boats, "tower": list(TOWER)}
