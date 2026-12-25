"""
Build the cars, the helicopter and the wagon.  python scripts/cars/build.py public/assets/cars [kind ...]

Needs the pip packages numpy, scipy, scikit-image, meshoptimizer, trimesh and embreex.
"""
import sys
import time
from pathlib import Path

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parent.parent / 'blender'))
from body import Body  # noqa: E402
from craft import CRAFT, craft  # noqa: E402
from form import Mesh, thin, unit, weld  # noqa: E402
from kinds import KINDS  # noqa: E402
from look import FAR, ID, TABLE  # noqa: E402
import parts as p  # noqa: E402

RNG = np.random.default_rng(4)


def shade(pos, nor, solids, rays=96, reach=1.1):
    """How much open sky each point sees, from 0 to 1. Light off the road counts for most of what the sky would give."""
    scene = trimesh.Trimesh(np.concatenate([m.pos for m in solids]), np.concatenate([m.tri + b for m, b in zip(solids, np.cumsum([0] + [len(m.pos) for m in solids[:-1]]))]), process=False)
    ray = trimesh.ray.ray_pyembree.RayMeshIntersector(scene, scale_to_box=False)
    side = unit(np.cross(nor, np.where(np.abs(nor[:, 2:3]) < 0.9, [[0, 0, 1.0]], [[1.0, 0, 0]])))
    up = np.cross(nor, side)
    open_ = np.zeros(len(pos))
    u = (np.arange(rays) + 0.5) / rays
    turn = np.arange(rays) * 2.399963
    for r, a in zip(np.sqrt(u), turn):
        way = side * (r * np.cos(a)) + up * (r * np.sin(a)) + nor * np.sqrt(1 - r * r)
        at = pos + nor * 0.004 + way * 0.002
        hit = np.full(len(pos), np.inf)
        loc, idx, _ = ray.intersects_location(at, way, multiple_hits=False)
        hit[idx] = np.linalg.norm(loc - at[idx], axis=1)
        ground = np.where(way[:, 2] < -0.02, at[:, 2] / np.maximum(-way[:, 2], 0.02), np.inf)
        near = np.clip(hit / reach, 0, 1) ** 1.5
        # Under the car the road itself is dark.
        road = np.clip(np.where(ground < hit, 0.35 + 0.65 * np.clip(ground / 0.9, 0, 1), 1), 0, 1)
        open_ += np.minimum(near, road)
    return open_ / rays


def colors(tag, ao, alpha=None):
    T = TABLE[tag]
    tint = np.concatenate([np.sqrt(T[:, :3]), np.where(T[:, 3] > 0, 1, np.where(T[:, 4] > 0, 0.5, 0))[:, None]], 1)
    # Gaps between panels are marked, for they need care when they are thinner than a dot on the screen.
    tint[tag == ID['gap'], 3] = 0.12
    if alpha is not None:
        tint[:, 3] = alpha
    surf = np.stack([T[:, 5], T[:, 6], 0.5 + T[:, 7] / 2, ao], 1)
    to = lambda a: np.round(np.clip(a, 0, 1) * 255).astype('u1')  # noqa: E731
    return to(tint), to(surf)


def extras(b):
    s = b.s
    out = []
    if 'mirror' in s:
        m = p.mirror(s)
        out += [m, m.mirrored()]
    for y, z in s.get('handles', ()):
        h = p.handle(b, y, z, s.get('handle_tag', 'paint'))
        out += [h, h.mirrored()]
    if s.get('plate_front'):
        out.append(p.plate(b, 1, s['plate_front']))
    if s.get('plate_rear'):
        out.append(p.plate(b, -1, s['plate_rear']))
    for sign, z in s.get('badges', ()):
        out.append(p.badge(b, sign, z, s.get('badge', 0.045)))
    if s.get('wipe', True):
        out.append(p.wipers(b))
    if 'rails' in s:
        r = p.rails(b, *s['rails'])
        out += [r, r.mirrored()]
    if s.get('fin'):
        out.append(p.fin(b, s['fin']))
    for at in s.get('pipes', ()):
        out.append(p.pipe(*at))
    for make in s.get('extras', ()):
        made = make(b)
        out += made if isinstance(made, list) else [made]
    return out


def car(name, quick=False):
    t = time.time()
    s = KINDS[name]
    b = Body(s)
    fine = b.make(s.get('step', 0.0145))
    glass = fine.tag == ID['glass']
    body = thin(fine.pick(~glass), s.get('triangles', 5000), bend=0.6, off=0.003, hold=s.get('hold', ('lamp', 'beam'))).both()
    panes = thin(fine.pick(glass), s.get('panes', 320), off=0.004).both()
    bits = extras(b)
    room = p.inside(b) if 'room' in s else Mesh.join([])
    tyre = p.wheel(s)
    solid = Mesh.join([body, *bits, room])
    wheels = []
    for y in s['axles']:
        for side in (1, -1):
            turn = np.diag([side, side, 1.0])
            wheels.append(tyre.moved(turn=turn).moved((side * s['track'], y, s['wheel'])))
    out = {}
    # Small trim shades itself, not the big panels, whose few corners would spread the smudge over a whole door.
    big, small = weld(Mesh.join([body, room])), weld(Mesh.join([*bits, body.pick(np.arange(1))]))
    seen = [shade(*big[:2], [body, room, *wheels]), shade(*small[:2], [solid, *wheels])]
    pos, nor, tag = (np.concatenate(v) for v in list(zip(big, small))[:3])
    tri = np.concatenate([big[3], small[3] + len(big[0])])
    out['body'] = (pos, nor, tag, tri, np.concatenate(seen), None)
    pos, nor, tag, tri = weld(panes)
    dark = s.get('privacy', None)
    alpha = np.full(len(pos), 0.42)
    if dark is not None:
        alpha[pos[:, 1] < dark] = s.get('dark', 0.86)
    out['glass'] = (pos, nor, tag, tri, np.ones(len(pos)), alpha)
    pos, nor, tag, tri = weld(tyre)
    out['wheel'] = (pos, nor, tag, tri, np.clip(shade(pos, nor, [tyre]) * 1.05, 0, 1), None)
    # From down the street: one piece, with solid windows and plain wheels.
    rough_wheels = {}
    for part, sides, count in (('mid', 20, 420), ('far', 14, 170)):
        plain = thin(p.wheel(s, sides), count, bend=0.03, looks=FAR, off=0.3, loose=True)
        rough_wheels[part] = [plain.moved(turn=np.diag([side, side, 1.0])).moved((side * s['track'], y, s['wheel'])) for y in s['axles'] for side in (1, -1)]
    shell = Mesh.join([thin(fine, 6000, bend=0.3, off=0.004, loose=True).both(), *bits])
    for part, count, off in (('mid', s.get('mid', 5200), 0.01), ('far', s.get('far', 2000), 0.03), ('low', s.get('low', 300), 0.4)):
        few = rough_wheels['mid' if part == 'mid' else 'far']
        if part == 'low':
            piece = thin(Mesh.join([thin(shell, 900, bend=0.05, looks=FAR, off=0.2, loose=True), *few]), count, bend=0.04, looks=FAR, off=0.6, loose=True)
        else:
            piece = Mesh.join([thin(shell, count - sum(len(w.tri) for w in few), bend=0.2 if part == 'mid' else 0.12, looks=FAR, off=off, loose=True), *few])
        pos, nor, tag, tri = weld(piece)
        out[part] = (pos, nor, tag, tri, shade(pos, nor, [body, *wheels], 48), None)
    if name == 'sedan':
        pos, nor, tag, tri = weld(p.driver())
        out['driver'] = (pos, nor, tag, tri, shade(pos, nor, [p.driver()]), None)
    print(name, {k: len(v[3]) for k, v in out.items()}, f'{time.time() - t:.0f} s', flush=True)
    return out


def packed(tri, *columns):
    """Corners that came out the same become one, and everything is put in the order it is drawn, which packs best."""
    import ctypes

    import meshoptimizer as mo
    order = mo.optimizer.lib.meshopt_optimizeVertexCache
    order.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_size_t]
    _, first, index = np.unique(np.concatenate([c.astype('i4') for c in columns], 1), axis=0, return_index=True, return_inverse=True)
    tri = index.reshape(-1)[tri].astype('u4')
    a, b, c = tri.T
    tri = tri[(a != b) & (b != c) & (c != a)].reshape(-1).copy()
    drawn = np.empty_like(tri)
    order(drawn.ctypes.data, tri.ctypes.data, len(tri), len(first))
    used, seen, number = np.unique(drawn, return_index=True, return_inverse=True)
    place = np.empty(len(used), int)
    place[np.argsort(seen)] = np.arange(len(used))
    keep = first[used[np.argsort(seen)]]
    return place[number].astype('u2'), [c[keep] for c in columns]


def save(name, out, folder):
    from glb import Glb
    s = KINDS.get(name)
    glb = Glb('CC0. Modelled for Lafayette Days.', packed=True)
    flip = lambda v: np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)  # noqa: E731
    span = max(np.abs(v[0]).max() for v in out.values()) * 1.001
    for part, (pos, nor, tag, tri, ao, alpha) in out.items():
        tint, surf = colors(tag, ao, alpha)
        tight = np.zeros((len(nor), 4), '<i2')
        # Eleven bits are plenty for a reflection, and the zeros below them pack away.
        tight[:, :3] = np.round(np.clip(flip(nor), -1, 1) * 1023) * 32
        small = np.zeros((len(pos), 4), '<i2')
        # Thirteen bits for places: steps of half a millimetre on a car.
        small[:, :3] = np.round(flip(pos) / span * 4095) * 8
        tri, (small, tight, tint, surf) = packed(tri, small, tight, tint, surf)
        attrs = {
            'POSITION': glb.accessor(small, True, 34962, stride=8),
            'NORMAL': glb.accessor(tight, True, 34962, stride=8),
            '_TINT': glb.accessor(tint, True, 34962), '_SURF': glb.accessor(surf, True, 34962),
        }
        glb.doc['accessors'][attrs['POSITION']].update(min=small[:, :3].min(0).tolist(), max=small[:, :3].max(0).tolist())
        fields = {'extras': {'span': span}}
        if part == 'wheel':
            room = s['room']
            sit = [-0.38, *(room.get('front') or room.get('bench') or [(r[0], r[1]) for r in room['rows']])[0]]
            if room.get('rows'):
                sit[0] = room['rows'][0][2]
            fields['extras'] = {'span': span, 'seat': [sit[0], sit[2], -sit[1]], 'radius': s['wheel'], 'track': s['track'], 'front': -s['axles'][0], 'rear': -s['axles'][1], 'long': s['nose'] - s['tail'], 'wide': 2 * s['half']}
        glb.node(name=part, mesh=glb.mesh(part, [(attrs, tri, None)]), **fields)
    glb.require('KHR_mesh_quantization')
    size = glb.save(folder / f'{name}.glb')
    print(name, f'{size / 1024:.0f} kB', flush=True)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for kind in sys.argv[2:] or [*KINDS, *CRAFT]:
        save(kind, craft(kind) if kind in CRAFT else car(kind), folder)
