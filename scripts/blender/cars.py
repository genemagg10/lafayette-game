"""
Build the street cars. Run with Blender's Python:  python scripts/blender/cars.py public/assets/cars

Each body is one smooth shell. Windows, lamps, seams and trim are cut into that shell and tagged
by surface, so a whole car is a single mesh and a street of them is a single instanced draw.
COLOR_0 is rgb plus a paint mask. _SURF is roughness, metalness, headlamp, tail lamp.
"""
import math
import sys
from pathlib import Path

import bpy  # noqa: I001  Blender must load before bmesh exists.
import bmesh
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
from glb import Glb  # noqa: E402

# name: (rgb, paint, roughness, metalness, headlamp, tail lamp)
SURFACES = {
    'paint': ((1, 1, 1), 1, 0.32, 0.25, 0, 0),
    'glass': ((0.035, 0.045, 0.05), 0, 0.05, 0.85, 0, 0),
    'black': ((0.022, 0.023, 0.025), 0, 0.55, 0, 0, 0),
    'seam': ((0.30, 0.30, 0.30), 1, 0.6, 0, 0, 0),
    'under': ((0.012, 0.012, 0.013), 0, 0.95, 0, 0, 0),
    'chrome': ((0.62, 0.64, 0.66), 0, 0.16, 1, 0, 0),
    'lamp': ((0.80, 0.83, 0.85), 0, 0.08, 0.3, 1, 0),
    'tail': ((0.36, 0.012, 0.014), 0, 0.16, 0.1, 0, 1),
    'plate': ((0.72, 0.73, 0.75), 0, 0.5, 0, 0, 0),
    'tire': ((0.018, 0.018, 0.019), 0, 0.88, 0, 0, 0),
    'rim': ((0.42, 0.43, 0.45), 0, 0.3, 0.9, 0, 0),
}
NAMES = list(SURFACES)

# Stations run nose to tail: (y, top, half width). Greenhouse stations add the roof's half width.
CARS = {
    'sedan': dict(
        belt=0.93, floor=0.2, wheel=0.335, axles=(1.42, -1.38), track=0.79,
        body=[(2.38, 0.60, 0.66), (2.33, 0.69, 0.80), (2.12, 0.765, 0.885), (1.6, 0.86, 0.915), (1.12, 0.935, 0.92)],
        cabin=[(0.34, 1.385, 0.56), (-0.12, 1.445, 0.585), (-0.72, 1.425, 0.575), (-1.12, 1.35, 0.545)],
        tail=[(-1.82, 1.06, 0.905), (-2.16, 1.055, 0.885), (-2.33, 1.02, 0.84), (-2.38, 0.78, 0.76)],
        side=[(0.88, 0.955), (0.27, 1.335), (-0.12, 1.385), (-0.80, 1.365), (-1.38, 1.09), (-1.30, 0.975)],
        posts=[-0.27], handles=[0.02, -0.98],
    ),
    'hatch': dict(
        belt=0.95, floor=0.2, wheel=0.33, axles=(1.3, -1.27), track=0.765,
        body=[(2.10, 0.62, 0.64), (2.05, 0.73, 0.79), (1.84, 0.82, 0.865), (1.42, 0.92, 0.89), (1.08, 0.985, 0.895)],
        cabin=[(0.36, 1.445, 0.56), (-0.1, 1.515, 0.585), (-0.85, 1.505, 0.575), (-1.5, 1.43, 0.55)],
        tail=[(-1.93, 1.03, 0.85), (-2.03, 0.97, 0.83), (-2.09, 0.78, 0.78)],
        side=[(0.86, 0.985), (0.28, 1.395), (-0.1, 1.45), (-0.9, 1.44), (-1.44, 1.33), (-1.52, 1.10), (-1.36, 1.0)],
        posts=[-0.26, -1.06], handles=[0.02, -0.9],
    ),
    'suv': dict(
        belt=1.08, floor=0.24, wheel=0.375, axles=(1.42, -1.40), track=0.81,
        body=[(2.36, 0.74, 0.70), (2.32, 0.88, 0.86), (2.12, 0.985, 0.925), (1.6, 1.055, 0.95), (1.16, 1.095, 0.955)],
        cabin=[(0.52, 1.68, 0.66), (0.08, 1.79, 0.70), (-1.1, 1.80, 0.70), (-2.0, 1.75, 0.68)],
        tail=[(-2.26, 1.16, 0.925), (-2.34, 1.08, 0.91), (-2.38, 0.80, 0.85)],
        side=[(0.96, 1.115), (0.46, 1.61), (0.08, 1.705), (-1.1, 1.72), (-1.88, 1.67), (-2.02, 1.14)],
        posts=[-0.22, -1.18], handles=[0.05, -0.92],
    ),
    'pickup': dict(
        belt=1.12, floor=0.3, wheel=0.41, axles=(1.72, -1.78), track=0.84,
        body=[(2.82, 0.80, 0.80), (2.78, 1.02, 0.92), (2.6, 1.105, 0.965), (2.0, 1.15, 0.985), (1.5, 1.175, 0.99)],
        cabin=[(0.86, 1.73, 0.66), (0.45, 1.82, 0.685), (-0.45, 1.82, 0.68), (-0.78, 1.77, 0.665)],
        tail=[(-1.02, 1.17, 0.985), (-1.4, 1.16, 0.985), (-2.6, 1.16, 0.985), (-2.76, 1.14, 0.965), (-2.8, 0.86, 0.93)],
        side=[(1.28, 1.19), (0.80, 1.655), (0.45, 1.74), (-0.45, 1.745), (-0.74, 1.70), (-0.78, 1.20)],
        posts=[0.04], handles=[0.3, -0.62], bed=(-1.16, -2.66, 0.80, 0.78),
    ),
    # A big American sedan of the mid fifties, for the 1955 street.
    'classic': dict(
        belt=1.02, floor=0.27, wheel=0.365, axles=(1.55, -1.5), track=0.78,
        body=[(2.50, 0.70, 0.66), (2.45, 0.90, 0.84), (2.2, 1.0, 0.91), (1.6, 1.055, 0.935), (1.02, 1.075, 0.94)],
        cabin=[(0.46, 1.50, 0.56), (0.02, 1.585, 0.59), (-0.6, 1.575, 0.585), (-1.02, 1.49, 0.55)],
        tail=[(-1.6, 1.07, 0.935), (-2.2, 1.04, 0.90), (-2.46, 0.95, 0.83), (-2.52, 0.70, 0.72)],
        side=[(0.84, 1.05), (0.40, 1.44), (0.02, 1.515), (-0.66, 1.505), (-1.16, 1.24), (-1.12, 1.07)],
        posts=[-0.26], handles=[0.02, -0.9], chrome=True,
    ),
}


def shell(spec, level):
    """Half a car on the +x side, front toward +y, subdivided from a cage."""
    bm = bmesh.new()
    crease = bm.edges.layers.float.new('crease_edge')
    rows = []
    floor, belt = spec['floor'], spec['belt']

    def section(y, top, wide, roof):
        shoulder = belt - 0.06 if roof else min(belt - 0.06, top - 0.07)
        mid = floor + (shoulder - floor) * 0.52
        if roof:
            edge, crown = (roof, top - 0.055), (roof * 0.55, top)
            waist = (wide * 0.945, belt)
        else:
            edge, crown = (wide * 0.80, top - 0.012), (wide * 0.45, top + 0.012)
            waist = (wide * 0.945, top - 0.035)
        points = [(0, floor), (wide * 0.82, floor), (wide * 0.965, floor + 0.07), (wide, mid), (wide * 0.99, shoulder), waist, edge, crown, (0, crown[1] + 0.012)]
        rows.append([bm.verts.new((x, y, z)) for x, z in points])

    for y, top, wide in spec['body']:
        section(y, top, wide, 0)
    near, far = spec['body'][-1][2], spec['tail'][0][2]
    n = len(spec['cabin'])
    for i, (y, top, roof) in enumerate(spec['cabin']):
        section(y, top, near + (far - near) * (i + 1) / (n + 1), roof)
    for y, top, wide in spec['tail']:
        section(y, top, wide, 0)
    for a, b in zip(rows, rows[1:]):
        for j in range(len(a) - 1):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    for row in (rows[0], rows[-1]):
        # Close the ends with quads so the nose subdivides evenly.
        for j in range(4):
            quad = [row[j], row[j + 1], row[7 - j], row[8 - j]]
            if len(set(quad)) == 4:
                bm.faces.new(quad)
    bm.normal_update()
    # Hold the character line and the base of the glass.
    for a, b in zip(rows, rows[1:]):
        for j, hold in ((4, 0.45), (5, 0.3), (6, 0.25), (1, 0.5)):
            edge = bm.edges.get((a[j], b[j]))
            if edge:
                edge[crease] = hold
    for row in (rows[0], rows[-1]):
        for a, b in zip(row, row[1:]):
            edge = bm.edges.get((a, b))
            if edge:
                edge[crease] = 0.35
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new('shell')
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new('shell', mesh)
    bpy.context.collection.objects.link(obj)
    mirror = obj.modifiers.new('mirror', 'MIRROR')
    mirror.use_clip = True
    smooth = obj.modifiers.new('smooth', 'SUBSURF')
    smooth.levels = level
    out = bmesh.new()
    out.from_object(obj, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(obj)
    if out.faces and sum(f.normal.dot(f.calc_center_median() - Vector((0, 0, 0.7))) for f in out.faces) < 0:
        bmesh.ops.reverse_faces(out, faces=out.faces)
    return out


def cut(bm, view, polygon, surface, keep, only=('paint',)):
    """
    Slice the shell along a convex polygon seen from the 'side', 'front' or 'top', then tag the
    faces inside it. `keep` limits the cut to one side of the car. The outline is exact because
    the shell is split along it instead of picking whole faces.
    """
    axes = {'side': (1, 2, 0), 'front': (0, 2, 1), 'top': (0, 1, 2)}[view]
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(polygon, polygon[1:] + polygon[:1]))
    if area < 0:
        polygon = polygon[::-1]
    lo = [min(p[k] for p in polygon) - 1e-4 for k in (0, 1)]
    hi = [max(p[k] for p in polygon) + 1e-4 for k in (0, 1)]
    allowed = {NAMES.index(s) for s in only}

    def touched():
        out = []
        for f in bm.faces:
            if f.material_index not in allowed or not keep(f.calc_center_median(), f.normal):
                continue
            a = [v.co[axes[0]] for v in f.verts]
            b = [v.co[axes[1]] for v in f.verts]
            if max(a) > lo[0] and min(a) < hi[0] and max(b) > lo[1] and min(b) < hi[1]:
                out.append(f)
        return out

    for p, q in zip(polygon, polygon[1:] + polygon[:1]):
        faces = touched()
        if not faces:
            return
        no = Vector((0, 0, 0))
        no[axes[0]], no[axes[1]] = q[1] - p[1], p[0] - q[0]
        at = Vector((0, 0, 0))
        at[axes[0]], at[axes[1]] = p
        geom = list({e for f in faces for e in f.edges}) + faces + list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=at, plane_no=no.normalized())
    tag = NAMES.index(surface)
    for f in touched():
        c = f.calc_center_median()
        a, b = c[axes[0]], c[axes[1]]
        if all((q[0] - p[0]) * (b - p[1]) - (q[1] - p[1]) * (a - p[0]) > -1e-6 for p, q in zip(polygon, polygon[1:] + polygon[:1])):
            f.material_index = tag


def box(bm, lo, hi, surface, bevel=0.0):
    made = bmesh.ops.create_cube(bm, size=1)['verts']
    for v in made:
        v.co = Vector((lo[k] + (v.co[k] + 0.5) * (hi[k] - lo[k]) for k in range(3)))
    faces = {f for v in made for f in v.link_faces}
    for f in faces:
        f.material_index = NAMES.index(surface)
    if bevel:
        bmesh.ops.bevel(bm, geom=list({e for f in faces for e in f.edges}), offset=bevel, segments=1, affect='EDGES', material=-1)


def arches(bm, spec, segments):
    """Cut the wheel wells, leaving a dark liner behind each tyre."""
    mesh = bpy.data.meshes.new('body')
    for name in NAMES:
        mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new('body', mesh)
    bpy.context.collection.objects.link(obj)
    r = spec['wheel'] + 0.055
    tools = []
    for y in spec['axles']:
        for side in (-1, 1):
            cb = bmesh.new()
            bmesh.ops.create_cone(cb, cap_ends=True, segments=segments, radius1=r, radius2=r, depth=0.5)
            for v in cb.verts:
                v.co = Vector((v.co.z + side * (spec['track'] + 0.12), v.co.x + y, v.co.y + spec['wheel'] + 0.02))
            bmesh.ops.recalc_face_normals(cb, faces=cb.faces)
            for f in cb.faces:
                f.material_index = NAMES.index('under')
            cm = bpy.data.meshes.new('tool')
            for name in NAMES:
                cm.materials.append(bpy.data.materials[name])
            cb.to_mesh(cm)
            cb.free()
            tool = bpy.data.objects.new('tool', cm)
            bpy.context.collection.objects.link(tool)
            tools.append(tool)
            mod = obj.modifiers.new('arch', 'BOOLEAN')
            mod.operation = 'DIFFERENCE'
            mod.solver = 'EXACT'
            mod.object = tool
    out = bmesh.new()
    out.from_object(obj, bpy.context.evaluated_depsgraph_get())
    for item in [obj, *tools]:
        bpy.data.objects.remove(item)
    return out


def dress(bm, spec, detail):
    side = lambda c, n: abs(c.x) > 0.3 and abs(n.x) > 0.25  # noqa: E731
    front = lambda c, n: c.y > spec['axles'][0] + 0.35  # noqa: E731
    back = lambda c, n: c.y < spec['axles'][1] - 0.3  # noqa: E731
    belt, floor = spec['belt'], spec['floor']
    nose, tail = spec['body'][0][0], spec['tail'][-1][0]
    cowl, roof0 = spec['body'][-1], spec['cabin'][0]
    roof1, deck = spec['cabin'][-1], spec['tail'][0]
    lerp = lambda a, b, t: a + (b - a) * t  # noqa: E731

    # Windscreen and rear glass, cut from above so the edges run true to the roof line.
    up = lambda c, n: n.z > 0.12 and c.z > belt - 0.02  # noqa: E731
    y0, y1 = lerp(cowl[0], roof0[0], 0.06), lerp(cowl[0], roof0[0], 0.97)
    wide0, wide1 = cowl[2] * 0.80, roof0[2] * 0.90
    cut(bm, 'top', [(-wide0, y0), (wide0, y0), (wide1, y1), (-wide1, y1)], 'glass', lambda c, n: up(c, n) and n.y > 0.1)
    if 'bed' in spec or abs(deck[0] - roof1[0]) < 0.5:
        zt, zb = roof1[1] - 0.09, max(belt, deck[1]) + 0.06
        cut(bm, 'front', [(-roof1[2] * 0.98, zb), (roof1[2] * 0.98, zb), (roof1[2] * 0.86, zt), (-roof1[2] * 0.86, zt)], 'glass', lambda c, n: n.y < -0.25 and c.y < 0)
    else:
        y0, y1 = lerp(deck[0], roof1[0], 0.10), lerp(deck[0], roof1[0], 0.94)
        wide0, wide1 = deck[2] * 0.76, roof1[2] * 0.90
        cut(bm, 'top', [(-wide0, y0), (wide0, y0), (wide1, y1), (-wide1, y1)], 'glass', lambda c, n: up(c, n) and n.y < -0.1)

    # Side glass sits in a black surround, with black posts between the doors.
    outline = spec['side']
    cy = sum(p[0] for p in outline) / len(outline)
    cz = sum(p[1] for p in outline) / len(outline)
    grown = [(cy + (y - cy) * 1.03, cz + (z - cz) * 1.10) for y, z in outline]
    cut(bm, 'side', grown, 'black', side)
    cut(bm, 'side', outline, 'glass', side, ('black',))
    for post in spec['posts']:
        cut(bm, 'side', [(post - 0.045, belt - 0.1), (post + 0.045, belt - 0.1), (post + 0.045, 2), (post - 0.045, 2)], 'black', side, ('glass',))

    # Grille, intake, lamps, plate.
    top = spec['body'][1][1]
    wide = spec['body'][1][2]
    cut(bm, 'front', [(-wide * 0.50, top - 0.17), (wide * 0.50, top - 0.17), (wide * 0.56, top - 0.035), (-wide * 0.56, top - 0.035)], 'black', front)
    cut(bm, 'front', [(-wide * 0.74, floor + 0.07), (wide * 0.74, floor + 0.07), (wide * 0.62, floor + 0.21), (-wide * 0.62, floor + 0.21)], 'black', front)
    for s in (-1, 1):
        cut(bm, 'front', [(s * wide * 0.60, top - 0.125), (s * wide * 1.2, top - 0.085), (s * wide * 1.2, top + 0.035), (s * wide * 0.60, top - 0.03)], 'lamp', lambda c, n: front(c, n) and c.y > nose - 0.42 and n.y > 0.12)
        high = min(spec['tail'][-2][1], spec['tail'][-1][1] + 0.26)
        if 'bed' in spec or abs(deck[0] - roof1[0]) < 0.5:
            shape = [(s * wide * 0.80, high - 0.30), (s * wide * 1.3, high - 0.30), (s * wide * 1.3, high + 0.02), (s * wide * 0.84, high + 0.02)]
        else:
            shape = [(s * wide * 0.52, high - 0.17), (s * wide * 1.3, high - 0.17), (s * wide * 1.3, high - 0.03), (s * wide * 0.52, high - 0.05)]
        cut(bm, 'front', shape, 'tail', lambda c, n: back(c, n) and c.y < tail + 0.30 and n.y < -0.12)
    cut(bm, 'front', [(-0.26, floor + 0.26), (0.26, floor + 0.26), (0.26, floor + 0.39), (-0.26, floor + 0.39)], 'plate', back)
    cut(bm, 'front', [(-wide * 0.8, floor), (wide * 0.8, floor), (wide * 0.8, floor + 0.15), (-wide * 0.8, floor + 0.15)], 'black', back)
    cut(bm, 'side', [(tail - 1, 0), (nose + 1, 0), (nose + 1, floor + 0.085), (tail - 1, floor + 0.085)], 'black', lambda c, n: True)

    if detail:
        doors = [spec['side'][0][0] + 0.02, *spec['posts'][:1], max(spec['axles'][1] + spec['wheel'] + 0.12, spec['side'][-1][0] + 0.1)]
        for y in doors:
            cut(bm, 'side', [(y - 0.006, floor + 0.12), (y + 0.006, floor + 0.12), (y + 0.006, belt + 0.02), (y - 0.006, belt + 0.02)], 'seam', side)
        cut(bm, 'side', [(doors[-1], floor + 0.115), (doors[0], floor + 0.115), (doors[0], floor + 0.127), (doors[-1], floor + 0.127)], 'seam', side)
        hood = spec['body'][2][0] + 0.03
        cut(bm, 'top', [(-0.8, hood - 0.006), (0.8, hood - 0.006), (0.8, hood + 0.006), (-0.8, hood + 0.006)], 'seam', lambda c, n: n.z > 0.5)


def extras(bm, spec, detail):
    belt = spec['belt']
    y = spec['side'][0][0] - 0.12
    wide = spec['body'][-1][2]
    for s in (-1, 1):
        lo, hi = sorted((s * (wide - 0.03), s * (wide + 0.17)))
        box(bm, (lo, y - 0.06, belt + 0.03), (hi, y + 0.06, belt + 0.16), 'paint', 0.025 if detail else 0)
        if detail:
            for h in spec['handles']:
                lo, hi = sorted((s * (wide - 0.03), s * (wide + 0.022)))
                box(bm, (lo, h - 0.09, belt - 0.115), (hi, h + 0.09, belt - 0.085), 'chrome')
    if 'bed' in spec:
        y0, y1, half, deep = spec['bed']
        top = spec['tail'][1][1] + 0.02
        # An open bed: a dark well with painted rails round it.
        box(bm, (-half, y1, top - 0.02), (half, y0, top + 0.012), 'under')
        for s in (-1, 1):
            lo, hi = sorted((s * half, s * (half + 0.09)))
            box(bm, (lo, y1 - 0.06, top - 0.03), (hi, y0 + 0.04, top + 0.055), 'paint', 0.015)
        box(bm, (-half, y1 - 0.08, top - 0.03), (half, y1, top + 0.055), 'paint', 0.015)


    if 'chrome' in spec:
        nose, tail = spec['body'][0][0], spec['tail'][-1][0]
        wide = spec['body'][1][2]
        for lo, hi in ((nose - 0.12, nose + 0.07), (tail - 0.07, tail + 0.12)):
            box(bm, (-wide * 1.02, lo, 0.40), (wide * 1.02, hi, 0.56), 'chrome', 0.05)
        for s in (-1, 1):
            x0, x1 = sorted((s * (wide * 1.09), s * (wide * 1.09 + 0.035)))
            box(bm, (x0, spec['axles'][1] - 0.5, 0.80), (x1, spec['axles'][0] - 0.3, 0.835), 'chrome')


def wheel(r, detail, whitewall=False):
    """Lathe a tyre and dish, then lay five spokes across it. Axle along x, outside toward +x."""
    bm = bmesh.new()
    seg = 28 if detail else 14
    half = 0.115
    ring = lambda rad, x: [bm.verts.new((x, math.cos(a) * rad, math.sin(a) * rad)) for a in np.linspace(0, 2 * math.pi, seg, endpoint=False)]  # noqa: E731
    profile = [(r * 0.66, half * 0.86, 'tire'), (r * 0.93, half, 'tire'), (r, half * 0.72, 'tire'), (r, -half * 0.72, 'tire'), (r * 0.93, -half, 'tire'), (r * 0.6, -half * 0.8, 'under')]
    rings = [ring(rad, x) for rad, x, _ in profile]
    for k, (a, b, spec) in enumerate(zip(rings, rings[1:], profile[1:])):
        for i in range(seg):
            f = bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
            f.material_index = NAMES.index('plate' if whitewall and k == 0 else spec[2])
    dish = ring(r * 0.60, half * 0.28)
    lip = ring(r * 0.62, half * 0.9)
    for a, b, tag in ((rings[0], lip, 'rim'), (lip, dish, 'rim')):
        for i in range(seg):
            f = bm.faces.new((a[(i + 1) % seg], a[i], b[i], b[(i + 1) % seg]))
            f.material_index = NAMES.index(tag)
    f = bm.faces.new(dish)
    f.material_index = NAMES.index('under')
    for k in range(5):
        a = k * 2 * math.pi / 5
        out, across = Vector((0, math.cos(a), math.sin(a))), Vector((0, -math.sin(a), math.cos(a)))
        pts = []
        for rad, w, x in ((r * 0.10, 0.055, half * 0.72), (r * 0.62, 0.032, half * 0.78)):
            for s in (-1, 1):
                pts.append(out * rad + across * (w * s) + Vector((x, 0, 0)))
        lift = [bm.verts.new(p) for p in pts]
        low = [bm.verts.new(p - Vector((0.03, 0, 0))) for p in pts]
        for quad in ((lift[0], lift[1], lift[3], lift[2]), (low[0], lift[0], lift[2], low[2]), (lift[1], low[1], low[3], lift[3])):
            bm.faces.new(quad).material_index = NAMES.index('rim')
    cap = ring(r * 0.15, half * 0.80)
    bm.faces.new(cap).material_index = NAMES.index('rim')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    for f in bm.faces:
        # The hub is a loose set of sheets. All of them are seen from outside.
        if f.normal.x < 0 and (len(f.verts) > 8 or NAMES[f.material_index] == 'rim'):
            f.normal_flip()
    return bm


def pack(bm, smooth=34):
    """Weld to unique (position, normal, surface) corners in the game's axes: +x right, +y up, nose toward -z."""
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    mesh = bpy.data.meshes.new('pack')
    bm.to_mesh(mesh)
    bm.free()
    mesh.set_sharp_from_angle(angle=math.radians(smooth))
    n = len(mesh.loops)
    vi = np.empty(n, 'i4')
    mesh.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(mesh.vertices) * 3, 'f4')
    mesh.vertices.foreach_get('co', co)
    nor = np.empty(n * 3, 'f4')
    mesh.corner_normals.foreach_get('vector', nor)
    mat = np.empty(len(mesh.polygons), 'i4')
    mesh.polygons.foreach_get('material_index', mat)
    pos = co.reshape(-1, 3)[vi]
    nor = nor.reshape(-1, 3)
    tag = np.repeat(mat, 3)
    pos = np.stack([pos[:, 0], pos[:, 2], -pos[:, 1]], 1)
    nor = np.stack([nor[:, 0], nor[:, 2], -nor[:, 1]], 1)
    key = np.concatenate([np.round(pos * 4000), np.round(nor * 60), tag[:, None]], 1).astype('i4')
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    bpy.data.meshes.remove(mesh)
    return pos[first], nor[first], tag[first], index.reshape(-1)


def paint(pos, tag):
    rgba = np.zeros((len(tag), 4))
    surf = np.zeros((len(tag), 4))
    for i, name in enumerate(NAMES):
        rgb, mask, rough, metal, lamp, tail = SURFACES[name]
        rgba[tag == i] = (*rgb, mask)
        surf[tag == i] = (rough, metal, lamp, tail)
    # Grime and contact shade toward the sill.
    shade = np.clip(0.62 + pos[:, 1] * 0.62, 0, 1)
    rgba[:, :3] *= shade[:, None]
    to = lambda a: np.round(a * 255).astype('u1')  # noqa: E731
    # Colour is stored as a square root so dark trim keeps its steps in eight bits.
    rgba[:, :3] = np.sqrt(rgba[:, :3])
    return to(rgba), to(surf)


def add(glb, name, parts):
    pos = np.concatenate([p[0] for p in parts])
    nor = np.concatenate([p[1] for p in parts])
    tag = np.concatenate([p[2] for p in parts])
    base = np.cumsum([0] + [len(p[0]) for p in parts[:-1]])
    index = np.concatenate([p[3] + b for p, b in zip(parts, base)])
    rgba, surf = paint(pos, tag)
    attrs = glb.attributes(pos, nor, {'_TINT': (rgba, True), '_SURF': (surf, True)})
    glb.node(name=name, mesh=glb.mesh(name, [(attrs, index, None)]))
    return len(index) // 3


def thin(bm, ratio):
    """Collapse a mesh to a share of its triangles, keeping each face's surface."""
    mesh = bpy.data.meshes.new('thin')
    for _ in NAMES:
        mesh.materials.append(None)
    bm.to_mesh(mesh)
    ob = bpy.data.objects.new('thin', mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.modifiers.new('thin', 'DECIMATE').ratio = ratio
    out = bmesh.new()
    out.from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh())
    bpy.data.objects.remove(ob)
    return out


def build(name, spec, folder):
    glb = Glb('CC0. Modelled for Lafayette Days.')
    counts = []
    for lod, (level, detail) in enumerate(((2, True), (1, False))):
        bm = arches(shell(spec, level), spec, 28 if detail else 12)
        dress(bm, spec, detail)
        extras(bm, spec, detail)
        tyre = wheel(spec['wheel'], detail, 'chrome' in spec)
        if not detail:
            bm, tyre = thin(bm, 0.4), thin(tyre, 0.5)
        body = pack(bm)
        rim = pack(tyre)
        if lod == 0:
            counts.append(add(glb, 'body', [body]))
            counts.append(add(glb, 'wheel', [rim]))
            continue
        # The distant car carries its wheels with it.
        parts = [body]
        for y in spec['axles']:
            for s in (1, -1):
                p, n, t, i = (a.copy() for a in rim)
                if s < 0:
                    p[:, [0, 2]] *= -1
                    n[:, [0, 2]] *= -1
                parts.append((p + np.array([s * spec['track'], spec['wheel'], -y]), n, t, i))
        counts.append(add(glb, 'far', parts))
    glb.doc['nodes'][1]['extras'] = {'radius': spec['wheel'], 'track': spec['track'], 'front': -spec['axles'][0], 'rear': -spec['axles'][1]}
    size = glb.save(folder / f'{name}.glb')
    print(name, 'triangles body/wheel/far', counts, f'{size / 1024:.0f} kB', flush=True)


if __name__ == '__main__':
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for key, value in CARS.items():
        build(key, value, out)
