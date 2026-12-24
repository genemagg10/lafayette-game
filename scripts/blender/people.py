"""
Build Milo, Juniper and the townspeople from the CC0 MakeHuman base mesh.

    python scripts/blender/people.py <mpfb2 data folder> public/assets/people

The base mesh carries a loose body suit and a hair shell as helpers. Clothes are cut from that suit
along clean hems, so everybody is modelled dressed. Each person is one skinned mesh. _PART holds
(slot, baked shade, lip tint, brow tint) and the game colours the slots, so a few people make a crowd.
"""
import gzip
import json
import sys
from pathlib import Path

import bpy  # noqa: I001  Blender must load before mathutils exists.
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from glb import Glb  # noqa: E402

SKIN, HAIR, SHIRT, PANTS, SHOE, SOLE, SOCK, EYE, IRIS = range(9)

# name: macro target, outfit and triangle budget. Heights are metres.
PEOPLE = {
    'milo': dict(who='caucasian-male-child', height=1.32, sleeve=0.62, shorts=0.98, hair='short', budget=8200, sock=0.07),
    'juniper': dict(who='african-female-child', height=1.40, sleeve=0.55, shorts=0.86, hair='bob', budget=8800, sock=0.05),
    'ana': dict(who='asian-female-young', height=1.65, sleeve=0.5, shorts=None, hair='long', budget=4600),
    'ben': dict(who='caucasian-male-young', height=1.79, sleeve=0.66, shorts=None, hair='short', budget=4400),
    'cole': dict(who='african-male-young', height=1.82, sleeve=1.93, shorts=None, hair='crop', budget=4400),
    'dee': dict(who='caucasian-female-old', height=1.62, sleeve=1.9, shorts=None, hair='bob', budget=4600),
    'eli': dict(who='caucasian-male-old', height=1.74, sleeve=0.7, shorts=1.0, hair='crop', budget=4400, sock=0.06),
}

JOINTS = [
    ('pelvis', None), ('spine_01', 'pelvis'), ('spine_02', 'spine_01'), ('spine_03', 'spine_02'), ('neck_01', 'spine_03'), ('head', 'neck_01'),
    *[(f'{n}_{s}', p if n in ('clavicle', 'thigh') else f'{p}_{s}') for s in 'lr' for n, p in (
        ('clavicle', 'spine_03'), ('upperarm', 'clavicle'), ('lowerarm', 'upperarm'), ('hand', 'lowerarm'),
        ('thigh', 'pelvis'), ('calf', 'thigh'), ('foot', 'calf'))],
]
KEEP = [n for n, _ in JOINTS]


class Source:
    def __init__(self, folder):
        self.folder = Path(folder)
        verts, uvs, self.faces, corner = [], [], {}, {}
        group = None
        for line in open(self.folder / '3dobjs/base.obj'):
            p = line.split()
            if not p:
                continue
            if p[0] == 'v':
                verts.append([float(v) for v in p[1:4]])
            elif p[0] == 'vt':
                uvs.append([float(v) for v in p[1:3]])
            elif p[0] == 'g':
                group = p[1]
            elif p[0] == 'f':
                ids = []
                for token in p[1:]:
                    a = token.split('/')
                    ids.append(int(a[0]) - 1)
                    if len(a) > 1 and a[1]:
                        corner[ids[-1]] = int(a[1]) - 1
                self.faces.setdefault(group, []).append(ids)
        self.base = np.array(verts)
        self.uv = np.zeros((len(verts), 2))
        for v, t in corner.items():
            self.uv[v] = uvs[t]
        rig = json.load(open(self.folder / 'rigs/standard/rig.game_engine.json'))
        self.rig = rig.get('bones', rig)
        weights = json.load(open(self.folder / 'rigs/standard/weights.game_engine.json'))['weights']
        self.bones = [b for b in self.rig if b != 'Root']
        self.weights = np.zeros((len(verts), len(self.bones)))
        for i, bone in enumerate(self.bones):
            for v, w in weights.get(bone, []):
                self.weights[v, i] = w
        self.weights /= np.maximum(self.weights.sum(1, keepdims=True), 1e-9)

    def target(self, verts, name, amount=1.0):
        for line in gzip.open(self.folder / 'targets' / f'{name}.target.gz', 'rt'):
            p = line.split()
            if len(p) == 4 and p[0].isdigit():
                verts[int(p[0])] += amount * np.array([float(v) for v in p[1:]])

    def mask(self, name):
        image = np.asarray(Image.open(self.folder / f'textures/{name}.jpg').convert('L')) / 255
        x = np.clip((self.uv[:, 0] * image.shape[1]).astype(int), 0, image.shape[1] - 1)
        y = np.clip(((1 - self.uv[:, 1]) * image.shape[0]).astype(int), 0, image.shape[0] - 1)
        return image[y, x]


def between(a, b):
    """Rotation matrix taking direction a to direction b."""
    q = Vector(a).normalized().rotation_difference(Vector(b).normalized())
    return np.array(q.to_matrix())


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def relax(src, verts, heads):
    """Lower the arms, close the stance and curl the fingers, then make that the rest pose."""
    child = {'upperarm': 'lowerarm', 'lowerarm': 'hand', 'thigh': 'calf', 'calf': 'foot'}
    world, moved = {}, {}
    order = []

    def walk(bone):
        order.append(bone)
        for other in src.bones:
            if src.rig[other]['parent'] == bone:
                walk(other)

    for bone in src.bones:
        if src.rig[bone]['parent'] in ('Root', '', None):
            walk(bone)
    aim = lambda s: {'upperarm': (0.17 * s, -1, 0.03), 'lowerarm': (0.05 * s, -1, -0.17), 'thigh': (0.035 * s, -1, 0), 'calf': (0.02 * s, -1, 0.02)}  # noqa: E731
    for bone in order:
        parent = src.rig[bone]['parent']
        up = world.get(parent, np.eye(3))
        moved[bone] = heads[bone] if parent not in moved else moved[parent] + up @ (heads[bone] - heads[parent])
        stem, _, side = bone.rpartition('_')
        s = -1 if side == 'l' else 1
        now = up
        if stem in child:
            now = between(heads[f'{child[stem]}_{side}'] - heads[bone], aim(s)[stem])
        elif bone.startswith(('index', 'middle', 'ring', 'pinky')):
            along = up @ unit(heads[bone.replace('_01_', '_02_').replace('_03_', '_02_')] - heads[bone.replace('_02_', '_01_').replace('_03_', '_01_')])
            palm = np.array([-s, 0, 0.0])
            axis = unit(np.cross(along, palm))
            curl = {'01': 0.32, '02': 0.42, '03': 0.3}[bone.split('_')[1]]
            k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
            now = (np.eye(3) + np.sin(curl) * k + (1 - np.cos(curl)) * k @ k) @ up
        world[bone] = now
    out = np.zeros_like(verts)
    for i, bone in enumerate(src.bones):
        out += src.weights[:, i:i + 1] * ((verts - heads[bone]) @ world[bone].T + moved[bone])
    loose = src.weights.sum(1) < 0.5
    out[loose] = verts[loose]
    return out, moved


class Piece:
    """Triangles with everything a corner needs, so a hem can be cut anywhere across them."""

    def __init__(self, pos, tri, **fields):
        self.pos, self.tri, self.fields = pos, tri, fields

    @staticmethod
    def of(pos, faces, **fields):
        tri = np.array([[f[0], f[i], f[i + 1]] for f in faces for i in range(1, len(f) - 1)])
        used, index = np.unique(tri, return_inverse=True)
        return Piece(pos[used].copy(), index.reshape(-1, 3), **{k: v[used].copy() for k, v in fields.items()})

    def normals(self):
        a, b, c = (self.pos[self.tri[:, k]] for k in range(3))
        face = np.cross(b - a, c - a)
        out = np.zeros_like(self.pos)
        for k in range(3):
            np.add.at(out, self.tri[:, k], face)
        return unit(out)

    def cut(self, value, limit, below=True):
        """Keep the side of `value` below (or above) a limit, splitting triangles on the line."""
        d = (limit - value) if below else (value - limit)
        pos, extra = [self.pos], {k: [v] for k, v in self.fields.items()}
        count, made, tris = len(self.pos), {}, []

        def split(i, j):
            nonlocal count
            key = (min(i, j), max(i, j))
            if key not in made:
                t = d[i] / (d[i] - d[j])
                pos.append((self.pos[i] + (self.pos[j] - self.pos[i]) * t)[None])
                for k, v in self.fields.items():
                    extra[k].append((v[i] + (v[j] - v[i]) * t)[None])
                made[key] = count
                count += 1
            return made[key]

        for t in self.tri:
            inside = d[t] >= 0
            if inside.all():
                tris.append(t)
            elif inside.any():
                ring = []
                for a, b in ((0, 1), (1, 2), (2, 0)):
                    if inside[a]:
                        ring.append(t[a])
                    if inside[a] != inside[b]:
                        ring.append(split(t[a], t[b]))
                for i in range(1, len(ring) - 1):
                    tris.append([ring[0], ring[i], ring[i + 1]])
        out = Piece(np.concatenate(pos), np.array(tris).reshape(-1, 3), **{k: np.concatenate(v) for k, v in extra.items()})
        return out.clean()

    def clean(self):
        used, index = np.unique(self.tri, return_inverse=True)
        self.tri = index.reshape(-1, 3)
        self.pos = self.pos[used]
        self.fields = {k: v[used] for k, v in self.fields.items()}
        return self

    def reduce(self, target):
        """Blender's collapse decimation. Fields are read back from the nearest point of the full mesh."""
        if len(self.tri) <= target:
            return self
        normal = self.normals()
        mesh = bpy.data.meshes.new('piece')
        mesh.from_pydata(self.pos.tolist(), [], self.tri.tolist())
        obj = bpy.data.objects.new('piece', mesh)
        bpy.context.collection.objects.link(obj)
        mod = obj.modifiers.new('fewer', 'DECIMATE')
        mod.ratio = target / len(self.tri)
        mod.use_collapse_triangulate = True
        low = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        pos = np.array([v.co[:] for v in low.vertices])
        tri = np.array([p.vertices[:] for p in low.polygons])
        bpy.data.objects.remove(obj)
        tree = BVHTree.FromPolygons(self.pos.tolist(), self.tri.tolist())
        fields = {k: np.zeros((len(pos), *v.shape[1:])) for k, v in self.fields.items()}
        fields['normal'] = np.zeros((len(pos), 3))
        for i, p in enumerate(pos):
            hit, _, face, _ = tree.find_nearest(Vector(p))
            ids = self.tri[face]
            a, b, c = self.pos[ids]
            m = np.stack([b - a, c - a], 1)
            uv = np.linalg.lstsq(m, np.array(hit) - a, rcond=None)[0]
            w = np.clip([1 - uv.sum(), uv[0], uv[1]], 0, 1)
            w /= w.sum()
            for k, v in self.fields.items():
                fields[k][i] = w @ v[ids].reshape(3, -1) if v.ndim > 1 else w @ v[ids]
            fields['normal'][i] = w @ normal[ids]
        fields['normal'] = unit(fields['normal'])
        return Piece(pos, tri, **fields)


def wobble(p, scale, seed):
    """Cheap smooth 3D noise in -1..1."""
    q = p * scale + seed
    return (np.sin(q[:, 0] * 1.7 + np.sin(q[:, 1] * 1.3) * 1.4) + np.sin(q[:, 1] * 2.1 + np.sin(q[:, 2] * 1.9) * 1.3) + np.sin(q[:, 2] * 1.8 + np.sin(q[:, 0] * 2.3) * 1.2)) / 3


def hang(shirt, on_arm, chest, hem, amount):
    """Cloth falls straight from the widest part of the chest to the hem and skips the waist."""
    pos = shirt.pos
    torso = on_arm < 0.3
    mid = pos[torso][:, 2].mean()
    ang = np.arctan2(pos[:, 0], pos[:, 2] - mid)
    rad = np.hypot(pos[:, 0], pos[:, 2] - mid)
    y = pos[:, 1]
    span = chest - hem
    grid = np.linspace(-np.pi, np.pi, 33)[:-1]

    def ring(lo, hi):
        near = torso & (y > lo) & (y < hi)
        out = np.array([rad[near & (np.abs(np.angle(np.exp(1j * (ang - g)))) < 0.22)].max(initial=0) for g in grid])
        out[out == 0] = np.median(out[out > 0])
        # A loose tee has no creases of its own.
        for _ in range(3):
            out = (np.roll(out, 1) + out * 2 + np.roll(out, -1)) / 4
        return np.interp(ang, grid, out, period=2 * np.pi)

    top, low = ring(chest - span * 0.22, chest + span * 0.12), ring(hem, hem + span * 0.2)
    t = np.clip((chest - y) / span, 0, 1)
    want = np.maximum(rad, top + (low - top) * t)
    k = 1 + (want / np.maximum(rad, 1e-6) - 1) * amount * step(0.0, 0.18, t) * (1 - step(0.0, 0.3, on_arm))
    pos[:, 0] *= k
    pos[:, 2] = mid + (pos[:, 2] - mid) * k


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def build(src, name, spec, folder):
    race, sex, age = spec['who'].split('-')
    raw = src.base.copy()
    src.target(raw, f'macrodetails/{spec["who"]}')
    src.target(raw, f'macrodetails/universal-{sex}-{age}-averagemuscle-averageweight')
    src.target(raw, f'expression/units/{race}/mouth-corner-puller', 0.5)
    # The game faces -z with +x to the right.
    verts = np.stack([-raw[:, 0], raw[:, 1], -raw[:, 2]], 1)
    skin_ids = np.unique([v for f in src.faces['body'] for v in f])
    scale = spec['height'] / np.ptp(verts[skin_ids, 1])
    verts *= scale
    verts[:, 1] -= verts[skin_ids, 1].min()
    heads = {}
    for bone in src.bones:
        cube = src.rig[bone]['head']['cube_name']
        heads[bone] = verts[np.unique([v for f in src.faces[cube] for v in f])].mean(0)
    pos, heads = relax(src, verts, heads)
    lift = 0.018 - pos[skin_ids, 1].min()
    pos[:, 1] += lift
    for bone in heads:
        heads[bone] = heads[bone] + np.array([0, lift, 0])

    size = spec['height'] / 1.75
    w = {b: src.weights[:, i] for i, b in enumerate(src.bones)}
    arm = sum(w[b] for b in src.bones if b.startswith(('upperarm', 'lowerarm', 'hand', 'index', 'middle', 'ring', 'pinky', 'thumb')))
    top = w['head'] + w['neck_01']
    # 0 at the shoulder, 1 at the elbow, 2 at the wrist.
    reach = np.full(len(pos), -1.0)
    for side, sign in (('l', -1), ('r', 1)):
        a, b, c = heads[f'upperarm_{side}'], heads[f'lowerarm_{side}'], heads[f'hand_{side}']
        on = (np.sign(pos[:, 0]) == sign) & (arm > 0.25)
        t1 = ((pos - a) @ (b - a)) / ((b - a) @ (b - a))
        t2 = ((pos - b) @ (c - b)) / ((c - b) @ (c - b))
        reach[on] = np.where(t1 < 1, t1, 1 + np.maximum(t2, 0))[on]
    knee, ankle, hip = heads['calf_l'][1], heads['foot_l'][1], heads['thigh_l'][1]
    hem = hip - 0.045 * size
    tall = pos[:, 1] + np.where(arm > 0.4, 5.0, 0.0)
    fields = dict(weights=src.weights, reach=reach, tall=tall, top=top, lips=src.mask('mpfb_lips'), brow=np.zeros(len(pos)))

    # Brows: a soft arc above each eye.
    eyes = [pos[np.unique([v for f in src.faces[f'helper-{s}-eye'] for v in f])] for s in 'lr']
    face = -1.0
    for eye in eyes:
        c, r = eye.mean(0), np.ptp(eye[:, 0]) / 2
        dx = (pos[:, 0] - c[0]) / r
        dy = (pos[:, 1] - c[1]) / r
        arc = 1.62 - 0.22 * dx ** 2
        fields['brow'] = np.maximum(fields['brow'], (np.abs(dx) < 1.75) * np.clip(1.7 - np.abs(dy - arc) / 0.24, 0, 1) * (pos[:, 2] * face > c[2] * face - r * 0.6))

    suit = Piece.of(pos, src.faces['helper-tights'], **fields)
    body = Piece.of(pos, src.faces['body'], **fields)
    pieces = []

    def push(piece, amount):
        piece.pos = piece.pos + piece.normals() * np.asarray(amount)[..., None]
        return piece

    # Shirt: a loose hang below the chest, a hem over the waistband, sleeves cut square.
    shirt = suit.cut(suit.fields['reach'], spec['sleeve'])
    shirt = shirt.cut(shirt.fields['tall'], hem, below=False)
    shirt = shirt.cut(shirt.fields['top'], 0.55)
    on_arm = step(-0.1, 0.25, shirt.fields['reach'])
    chest = heads['spine_03'][1]
    drape = step(chest, hem, shirt.fields['tall']) * (1 - on_arm)
    folds = wobble(shirt.pos * np.array([1, 0.55, 1]), 26 / size, 3.0) * 0.0035 + wobble(shirt.pos, 60 / size, 9.0) * 0.0012
    push(shirt, size * (0.006 + 0.021 * drape + 0.010 * on_arm * step(0, 0.6, shirt.fields['reach'])) + folds)
    hang(shirt, on_arm, chest + 0.05 * size, hem, 1.0 if age == 'child' else 0.8)
    pieces.append((shirt, SHIRT, 0.30))

    # Trousers or shorts.
    pants = suit.cut(suit.fields['reach'], 0.05)
    pants = pants.cut(pants.fields['tall'], hem + 0.06 * size)
    cuff = ankle - 0.028 * size if spec['shorts'] is None else hip + (knee - hip) * spec['shorts']
    pants = pants.cut(pants.fields['tall'], cuff, below=False)
    down = step(hip, cuff, pants.fields['tall'])
    folds = wobble(pants.pos * np.array([1, 1.6, 1]), 20 / size, 5.0) * 0.004 * (0.35 + down)
    push(pants, size * (0.005 + (0.02 if spec['shorts'] else 0.016) * down) + folds)
    pieces.append((pants, PANTS, 0.26))

    # Shoes from the sock of the suit, with a flat sole.
    collar = ankle - 0.012 * size
    shoe = suit.cut(suit.fields['tall'], collar)
    push(shoe, size * 0.009)
    shoe.pos[:, 1] = np.where(shoe.pos[:, 1] < 0.026 * size, 0.0, shoe.pos[:, 1])
    upper = shoe.cut(shoe.pos[:, 1], 0.03 * size, below=False)
    tread = shoe.cut(shoe.pos[:, 1], 0.03 * size)
    tread.pos += tread.normals() * np.array([1, 0, 1]) * 0.004 * size
    pieces += [(upper, SHOE, 0.09), (tread, SOLE, 0.05)]
    if spec.get('sock'):
        sock = suit.cut(suit.fields['tall'], ankle + spec['sock'] * size)
        sock = sock.cut(sock.fields['tall'], collar - 0.02 * size, below=False)
        pieces.append((sock, SOCK, 0.03))

    # Skin only where clothes leave it bare, tucked a little way under each hem.
    head = body.cut(body.fields['top'], 0.30, below=False)
    pieces.append((head, SKIN, 0.40))
    arms = body.cut(body.fields['reach'], spec['sleeve'] - 0.14, below=False)
    pieces.append((arms, SKIN, 0.22))
    if spec['shorts']:
        legs = body.cut(body.fields['reach'], 0.0)
        legs = legs.cut(legs.fields['tall'], cuff + 0.05 * size)
        legs = legs.cut(legs.fields['tall'], collar - 0.02 * size, below=False)
        pieces.append((legs, SKIN, 0.08))

    # Eyes: a white ball with the iris cut from its front.
    for s, eye in zip('lr', eyes):
        ball = Piece.of(pos, src.faces[f'helper-{s}-eye'], **fields)
        c, r = eye.mean(0), np.ptp(eye[:, 0]) / 2
        ring = np.hypot(ball.pos[:, 0] - c[0], ball.pos[:, 1] - c[1]) + (ball.pos[:, 2] > c[2]) * 1.0
        pieces += [(ball.cut(ring, r * 0.52, below=False), EYE, 0.02), (ball.cut(ring, r * 0.52), IRIS, 0.02)]

    # Hair. Short cuts grow from the scalp. Longer ones use the hair shell, trimmed.
    h = pos[skin_ids][:, 1].max()
    brow_y = eyes[0].mean(0)[1]
    front = pos[skin_ids][top[skin_ids] > 0.6][:, 2].min()
    ear = heads['head'][2]
    rise = head.pos[:, 1]
    back = np.clip((head.pos[:, 2] - front) / (ear - front + 1e-6), 0, 2.2)
    line = brow_y + (h - brow_y) * (0.60 - 0.52 * step(0.25, 1.0, back)) - (brow_y - heads['neck_01'][1]) * 0.62 * step(1.0, 1.7, back)
    cap = head.cut(line - rise, 0.0)
    grow = {'short': 0.017, 'crop': 0.006, 'bob': 0.010, 'long': 0.009}[spec['hair']]
    full = step(brow_y, h, cap.pos[:, 1])
    push(cap, size ** 0.4 * grow * (0.45 + 0.75 * full) + wobble(cap.pos * np.array([1.6, 0.6, 1]), 70, 1.0) * grow * 0.16)
    if spec['hair'] == 'short':
        cap.pos[:, 2] -= grow * 0.5 * full
    pieces.append((cap, HAIR, 0.10))
    if spec['hair'] in ('bob', 'long'):
        lock = Piece.of(pos, src.faces['helper-hair'], **fields)
        end = heads['neck_01'][1] - (0.005 if spec['hair'] == 'bob' else 0.13) * size
        lock = lock.cut(lock.pos[:, 1], end, below=False)
        # Keep the face clear.
        near = lock.pos[:, 2] - (front + (ear - front) * 0.62) + np.maximum(0, lock.pos[:, 1] - brow_y - (h - brow_y) * 0.35) * 6
        lock = lock.cut(near, 0.0, below=False)
        # The shell is one sheet, so give it an inside.
        inner = Piece(lock.pos - lock.normals() * 0.004, lock.tri[:, ::-1].copy(), **{k: v.copy() for k, v in lock.fields.items()})
        pieces += [(lock, HAIR, 0.09), (inner, HAIR, 0.05)]

    total = sum(len(p.tri) for p, *_ in pieces)
    share = sum(f for *_, f in pieces)
    done = []
    for piece, slot, part in pieces:
        if len(piece.tri) == 0:
            continue
        low = piece.reduce(int(spec['budget'] * part / share))
        if 'normal' not in low.fields:
            low.fields['normal'] = low.normals()
        done.append((low, slot))

    # Bake how open the sky is to each vertex. This settles the chin, arms and legs into place.
    allp = np.concatenate([p.pos for p, _ in done])
    base = np.cumsum([0] + [len(p.pos) for p, _ in done[:-1]])
    alltri = np.concatenate([p.tri + b for (p, _), b in zip(done, base)])
    nor = np.concatenate([p.fields['normal'] for p, _ in done])
    tree = BVHTree.FromPolygons(allp.tolist(), alltri.tolist())
    k = np.arange(28) + 0.5
    phi, th = np.arccos(1 - 2 * k / 28), np.pi * (1 + 5 ** 0.5) * k
    rays = np.stack([np.cos(th) * np.sin(phi), np.cos(phi), np.sin(th) * np.sin(phi)], 1)
    shade = np.zeros(len(allp))
    for i in range(len(allp)):
        dots = rays @ nor[i]
        use = dots > 0.1
        sky = dots[use] * (1 + 0.5 * rays[use][:, 1])
        start = Vector(allp[i] + nor[i] * 0.006)
        free = np.array([tree.ray_cast(start, Vector(r), 0.45)[0] is None for r in rays[use]])
        shade[i] = (sky * free).sum() / max(sky.sum(), 1e-6)
    shade = 0.42 + 0.58 * shade ** 0.8

    slots = np.concatenate([np.full(len(p.pos), s) for p, s in done])
    lips = np.concatenate([p.fields['lips'] for p, _ in done]) * (slots == SKIN)
    brow = np.concatenate([p.fields['brow'] for p, _ in done]) * (slots == SKIN)
    part = np.stack([slots, shade * 255, lips * 255, brow * 255], 1).round().clip(0, 255).astype('u1')

    # Fold the finger, toe and helper bones into the 20 the game drives.
    full = np.concatenate([p.fields['weights'] for p, _ in done])
    few = np.zeros((len(full), len(KEEP)))
    for i, bone in enumerate(src.bones):
        to = bone
        while to not in KEEP:
            to = src.rig[to]['parent']
        few[:, KEEP.index(to)] += full[:, i]
    # Hair and eyes move with the head and never bend.
    few[np.isin(slots, (EYE, IRIS))] = np.eye(len(KEEP))[KEEP.index('head')]
    order = np.argsort(-few, 1)[:, :4]
    best = np.take_along_axis(few, order, 1)
    best = np.maximum(best, 0)
    best[best.sum(1) < 1e-6] = [1, 0, 0, 0]
    best /= best.sum(1, keepdims=True)
    weight = np.round(best * 255).astype(int)
    weight[:, 0] += 255 - weight.sum(1)

    glb = Glb('CC0. From the MakeHuman base mesh, dressed for Lafayette Days.')
    skin = glb.skin([(n, KEEP.index(p) if p else -1, heads[n]) for n, p in JOINTS])
    attrs = glb.attributes(allp, nor, {
        '_PART': (part, False), 'JOINTS_0': (order.astype('u1'), False), 'WEIGHTS_0': (weight.astype('u1'), True),
    })
    glb.node(name=name, mesh=glb.mesh(name, [(attrs, alltri.reshape(-1), None)]), skin=skin, extras={'height': spec['height']})
    size_out = glb.save(folder / f'{name}.glb')
    print(f'{name}: {total} -> {len(alltri)} triangles, {len(allp)} vertices, {size_out / 1024:.0f} kB', flush=True)


if __name__ == '__main__':
    source = Source(sys.argv[1])
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for key, value in PEOPLE.items():
        if len(sys.argv) < 4 or key in sys.argv[3:]:
            build(source, key, value, out)
