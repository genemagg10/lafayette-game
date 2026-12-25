"""
The CC0 MakeHuman body, its face and body sliders, and the clothes, hair and shoes that fit it.

Read from the `assets` folder of the npm package ara3d-data 1.4.0, which repacks the MakeHuman
assets released under CC0 in September 2020. Each .pack is gzip: 'MHP1', a JSON header, then arrays.
"""
import gzip
import json
import struct
from pathlib import Path

import numpy as np
from mathutils import Matrix, Vector

# The bones the game poses, each with its parent, where it starts, and what it takes over from the full rig.
JOINTS = [
    ('pelvis', None, 'root____head', ('root', 'pelvis', 'spine05')),
    ('spine_01', 'pelvis', 'spine04____head', ('spine04',)),
    ('spine_02', 'spine_01', 'spine03____head', ('spine03',)),
    ('spine_03', 'spine_02', 'spine02____head', ('spine02', 'spine01', 'breast')),
    ('neck_01', 'spine_03', 'neck01____head', ('neck01', 'neck02', 'neck03')),
    ('head', 'neck_01', 'head____head', None),
    *[(f'{name}_{side.lower()}', parent if parent in ('pelvis', 'spine_03') else f'{parent}_{side.lower()}', f'{start}.{side}____head', tuple(f'{b}.{side}' for b in own))
      for side in 'LR' for name, parent, start, own in (
        ('clavicle', 'spine_03', 'clavicle', ('clavicle', 'shoulder01')),
        ('upperarm', 'clavicle', 'upperarm01', ('upperarm01', 'upperarm02')),
        ('lowerarm', 'upperarm', 'lowerarm01', ('lowerarm01', 'lowerarm02')),
        ('hand', 'lowerarm', 'wrist', ('wrist', 'metacarpal', 'finger')),
        ('thigh', 'pelvis', 'upperleg01', ('upperleg01', 'upperleg02')),
        ('calf', 'thigh', 'lowerleg01', ('lowerleg01', 'lowerleg02')),
        ('foot', 'calf', 'foot', ('foot', 'toe')))],
]
# Moving parts of the face, for whoever is seen close enough to need them: eyeball, both lids, brow, corner of the mouth.
FACE = [f'{part}_{side}' for side in 'lr' for part in ('eye', 'lid', 'under', 'brow', 'smile')]
KEEP = [j[0] for j in JOINTS] + FACE
# How far the lids turn about the eyeball to meet, in radians. The game turns them by these (LIDS in face.ts).
SHUT, RISE = 0.62, 0.16
TYPES = {'Uint32Array': '<u4', 'Uint16Array': '<u2', 'Uint8Array': 'u1', 'Float32Array': '<f4', 'Int16Array': '<i2'}


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def read_pack(path):
    data = gzip.decompress(Path(path).read_bytes())
    size = struct.unpack('<I', data[4:8])[0]
    head = json.loads(data[8:8 + size])
    arrays = {a['name']: np.frombuffer(data, TYPES[a['type']], a['length'], 8 + size + a['offset']) for a in head['arrays']}
    return head['meta'], arrays


def between(a, b):
    """Rotation matrix taking direction a to direction b."""
    return np.array(Vector(a).normalized().rotation_difference(Vector(b).normalized()).to_matrix())


def turn(axis, angle):
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * k @ k


class Human:
    """One body shape. The game faces -z with +x to the right, in metres, feet on the ground."""

    # How far the collarbones settle once the arms hang, in radians.
    droop = 0.12

    def __init__(self, folder, height, sliders, head=1.0):
        """`head` enlarges the head about the neck. Children carry a bigger one for their height."""
        self.folder = Path(folder)
        meta, base = read_pack(self.folder / 'base.pack')
        self.bones = meta['bones']
        self.names = [b['name'] for b in self.bones]
        self.quads, self.quad_uvs = base['faceVerts'].reshape(-1, 4), base['faceUVs'].reshape(-1, 4)
        self.uvs = base['uvs'].reshape(-1, 2)
        n = meta['vertexCount']
        rows = np.repeat(np.arange(n), np.diff(base['wOff'].astype(int)))
        self.full = np.zeros((n, len(self.bones)))
        self.full[rows, base['wBone']] = base['wVal']
        self.full /= np.maximum(self.full.sum(1, keepdims=True), 1e-9)

        raw = base['positions'].reshape(-1, 3).astype(float)
        self.targets = read_pack(self.folder / 'targets.pack')
        for name, amount in sliders.items():
            at, move = self.target(name)
            raw[at] += amount * move
        # Turned about y, so left stays left.
        self.rest = raw * [-1, 1, -1]
        body = np.unique(self.quads)
        top = [i for i, name in enumerate(self.names) if name not in self.trunk()]
        joint = meta['joints']['head____head']
        crown = self.full[:, top].sum(1, keepdims=True)
        middle = self.rest[joint].mean(0)
        # Joint markers carry no weights of their own, so go by what lies above the neck.
        loose = self.full.sum(1) < 0.5
        crown[loose, 0] = self.rest[loose, 1] >= middle[1] - 1e-6
        self.rest += (self.rest - middle) * (head - 1) * crown
        scale = height / np.ptp(self.rest[body, 1])
        self.rest *= scale
        self.head_scale = scale * head
        self.rest[:, 1] -= self.rest[body, 1].min()
        self.head_at = {k: self.rest[np.array(v)].mean(0) for k, v in meta['joints'].items()}

        few = np.zeros((n, len(KEEP)))
        self.owner = {}
        for i, name in enumerate(self.names):
            stem, _, side = name.partition('.')
            for k, (_, _, _, own) in enumerate(JOINTS):
                if own and any((o.partition('.')[0] == stem or stem.startswith(o.partition('.')[0]) and o.partition('.')[0] in ('metacarpal', 'finger', 'toe')) and o.partition('.')[2] in ('', side) for o in own):
                    break
            else:
                k = KEEP.index('head')
            self.owner[name] = k
            few[:, k] += self.full[:, i]
        self.weights = few
        self._relax()

    def target(self, name):
        """One slider at full: the corners it moves, and how far, in the units of the source."""
        table, arr = self.targets
        at, count, unit_size = table['targets'][name]
        cut = slice(at, at + count)
        # Both the corner numbers and their moves are stored as steps from the one before.
        steps = [arr[f'{a}lo'][cut].astype(np.uint16) | (arr[f'{a}hi'][cut].astype(np.uint16) << 8) for a in 'xyz']
        move = np.stack([np.cumsum(s, dtype=np.uint16).astype(np.int16) for s in steps], 1)
        return np.cumsum(arr['idx'][cut], dtype=np.uint16), unit_size * move

    def give_face(self, races):
        """
        Hand parts of the head over to the bones in FACE. Each takes the corners that one muscle of
        the face moves, by how much it moves them. Lids turn about the eyeball, so they slide over it.
        """
        def muscle(name):
            out = np.zeros_like(self.rest)
            for race, part in races.items():
                at, move = self.target(f'expression/units/{race}/{name}')
                out[at] += part * move
            return out * [-1, 1, -1] * self.head_scale

        def hand_over(part, share):
            head = self.weights[:, KEEP.index('head')]
            took = np.minimum(np.clip(share, 0, 1), head)
            self.weights[:, KEEP.index(part)] += took
            head -= took

        def lid(part, eye, angle, moves):
            # The share of the turn that carries each corner nearest to where the muscle takes it.
            arm = self.pos - eye
            turned = arm @ turn(np.array([1.0, 0, 0]), angle).T - arm
            hand_over(part, (moves * turned).sum(1) / np.maximum((turned ** 2).sum(1), 1e-12))

        balls = self.fit('eyes_low-poly')[0][0]
        for side, way, long in (('l', -1, 'left'), ('r', 1, 'right')):
            ball = balls[np.sign(balls[:, 0]) == way]
            # The mesh is only the front of the eyeball, so find the middle of the whole of it.
            fit = np.linalg.lstsq(np.c_[2 * ball, np.ones(len(ball))], (ball ** 2).sum(1), rcond=None)[0]
            eye = fit[:3]
            self.heads[f'eye_{side}'] = self.heads[f'lid_{side}'] = self.heads[f'under_{side}'] = eye
            lid(f'lid_{side}', eye, -SHUT, muscle(f'eye-{long}-closure'))
            slit = muscle(f'eye-{long}-slit')
            lid(f'under_{side}', eye, RISE, slit * (slit[:, 1:2] > 0))
            brow = muscle(f'eyebrows-{long}-up')[:, 1]
            self.heads[f'brow_{side}'] = self.pos[brow.argmax()]
            hand_over(f'brow_{side}', brow / brow.max())
            smile = np.linalg.norm(muscle('mouth-corner-puller'), axis=1)
            on = smile * step(-0.008, 0.008, self.pos[:, 0] * way)
            self.heads[f'smile_{side}'] = self.pos[on.argmax()]
            hand_over(f'smile_{side}', on / on.max())

    def trunk(self):
        """Bones that are not part of the head."""
        parent = {b['name']: b.get('parent') for b in self.bones}
        out = []
        for name in self.names:
            at = name
            while at in parent and at != 'head':
                at = parent[at]
            if at != 'head':
                out.append(name)
        return out

    def _relax(self):
        """Lower the arms, close the stance and curl the fingers, then make that the rest pose."""
        parent = {b['name']: b.get('parent') for b in self.bones}
        order = []

        def walk(name):
            order.append(name)
            for other in self.names:
                if parent[other] == name:
                    walk(other)

        for name in self.names:
            if parent[name] not in self.names:
                walk(name)
        start = {b['name']: self.head_at[b['head']] for b in self.bones}
        stop = {b['name']: self.head_at[b['tail']] for b in self.bones}
        world, moved = {}, {}
        for name in order:
            above = parent[name] if parent[name] in self.names else None
            up = world.get(above, np.eye(3))
            moved[name] = start[name] if above is None else moved[above] + up @ (start[name] - start[above])
            stem, _, side = name.partition('.')
            s = -1 if side == 'L' else 1
            now = up
            ends = {'upperarm01': 'lowerarm01', 'lowerarm01': 'wrist', 'upperleg01': 'lowerleg01', 'lowerleg01': 'foot'}
            aim = {'upperarm01': (0.15 * s, -1, 0.05), 'lowerarm01': (0.02 * s, -1, -0.16), 'upperleg01': (0.03 * s, -1, 0), 'lowerleg01': (0.018 * s, -1, 0.02)}
            if stem == 'clavicle':
                now = turn(np.array([0, 0, 1.0]), -s * self.droop) @ up
            elif stem == 'shoulder01':
                # The shoulder takes part of the way down, so the sleeve does not fold at one line.
                whole = between(start[f'lowerarm01.{side}'] - start[f'upperarm01.{side}'], aim['upperarm01'])
                axis, angle = Matrix(whole.tolist()).to_quaternion().to_axis_angle()
                now = turn(np.array(axis), angle * 0.3)
            elif stem in ends:
                now = between(start[f'{ends[stem]}.{side}'] - start[name], aim[stem])
            elif stem.startswith('finger') and not stem.startswith('finger1'):
                along = up @ unit(stop[name] - start[name])
                now = turn(unit(np.cross(along, [-s, 0, 0.0])), {'1': 0.16 + 0.05 * int(stem[6]), '2': 0.34, '3': 0.22}[stem[-1]]) @ up
            world[name] = now
        self.world, self.moved, self.start = world, moved, start
        self.pos = self.carry(self.rest, self.full)
        self.lift = 0.0
        self.heads = {}
        for k, (name, _, joint, _) in enumerate(JOINTS):
            bone = next(b['name'] for b in self.bones if b['head'] == joint)
            self.heads[name] = moved[bone]
        # The source puts this one behind the back. Turn the body about the middle of the hips instead.
        side = (self.heads['thigh_l'] + self.heads['thigh_r']) / 2
        self.heads['pelvis'] = side + [0, 0.005, 0]

    def raise_by(self, y):
        self.lift += y
        self.pos[:, 1] += y
        for name in self.heads:
            self.heads[name] = self.heads[name] + np.array([0, y, 0])

    def carry(self, points, weights):
        out = np.zeros_like(points)
        for i, name in enumerate(self.names):
            w = weights[:, i:i + 1]
            on = w[:, 0] > 0
            if on.any():
                out[on] += w[on] * ((points[on] - self.start[name]) @ self.world[name].T + self.moved[name])
        loose = weights.sum(1) < 0.5
        out[loose] = points[loose]
        return out

    def skin(self):
        """The body as (positions, bone weights, quads, uv quads, uvs)."""
        return self.pos.copy(), self.weights, self.quads, self.quad_uvs, self.uvs

    def fit(self, name):
        """Something worn, sized to this body and moved with it. The last item lists the skin it hides."""
        meta, a = read_pack(self.folder / f'proxies/{name}.pack')
        refs = a['refs'].reshape(-1, 3)
        w = a['weights'].reshape(-1, 3)
        size = np.array([abs(self.rest[i, k] - self.rest[j, k]) / den for k, (i, j, den) in enumerate(meta['scale'])])
        # Offsets were measured facing the other way.
        rest = np.einsum('ij,ijk->ik', w, self.rest[refs]) + a['offsets'].reshape(-1, 3) * size * [-1, 1, -1]
        full = np.maximum(np.einsum('ij,ijk->ik', w, self.full[refs]), 0)
        few = np.maximum(np.einsum('ij,ijk->ik', w, self.weights[refs]), 0)
        full /= np.maximum(full.sum(1, keepdims=True), 1e-9)
        few /= np.maximum(few.sum(1, keepdims=True), 1e-9)
        pos = self.carry(rest, full)
        pos[:, 1] += self.lift
        sizes = a['faceSizes']
        if len(a['faceVerts']) == 4 * len(sizes):
            quads, uv_quads = a['faceVerts'].reshape(-1, 4), a['faceUVs'].reshape(-1, 4)
        else:
            at = np.concatenate([[0], np.cumsum(sizes)[:-1]]).astype(int)
            pick = at[:, None] + np.minimum(np.arange(4), sizes[:, None].astype(int) - 1)
            quads, uv_quads = a['faceVerts'][pick], a['faceUVs'][pick]
        return (pos, few, quads, uv_quads, a['uvs'].reshape(-1, 2)), a['deleteVerts']
