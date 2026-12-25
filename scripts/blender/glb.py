"""
A small GLB writer: named meshes with typed attributes, plus an optional skin with unrotated joints.
Buffers can be packed with EXT_meshopt_compression, and pictures stored as WebP.
"""
import json
import struct

import numpy as np

COMPONENT = {'f4': 5126, 'u1': 5121, 'i1': 5120, 'u2': 5123, 'i2': 5122, 'u4': 5125}
KIND = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}


class Glb:
    def __init__(self, copyright_text, packed=False):
        """With `packed`, vertex and index buffers are compressed. Needs the meshoptimizer pip package."""
        self.packed = packed
        self.loose = 0
        self.doc = {
            'asset': {'version': '2.0', 'generator': 'lafayette-days', 'copyright': copyright_text},
            'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'materials': [],
            'accessors': [], 'bufferViews': [], 'buffers': [{}],
        }
        self.blob = bytearray()

    def accessor(self, data, normalized=False, target=None, bounds=False, stride=0):
        """With a stride of 4, a four-byte row is declared as three components plus padding."""
        data = np.ascontiguousarray(data)
        while len(self.blob) % 4:
            self.blob.append(0)
        if self.packed and target:
            view = self.squeeze(data, target)
        else:
            view = {'buffer': 0, 'byteOffset': len(self.blob), 'byteLength': data.nbytes}
            self.blob += data.tobytes()
        if target:
            view['target'] = target
        if stride:
            view['byteStride'] = stride
        self.doc['bufferViews'].append(view)
        width = 3 if stride else 1 if data.ndim == 1 else data.shape[1]
        acc = {
            'bufferView': len(self.doc['bufferViews']) - 1,
            'componentType': COMPONENT[data.dtype.str[1:]], 'count': len(data), 'type': KIND[width],
        }
        if normalized:
            acc['normalized'] = True
        if bounds:
            acc['min'] = data.min(0).tolist()
            acc['max'] = data.max(0).tolist()
        self.doc['accessors'].append(acc)
        return len(self.doc['accessors']) - 1

    def squeeze(self, data, target):
        import meshoptimizer as mo
        index = target == 34963
        if index:
            mo.encode_index_version(1)
            coded = mo.encode_index_buffer(data.astype('u4'), len(data), int(data.max()) + 1)
            row = data.itemsize
        else:
            mo.encode_vertex_version(0)
            row = data.nbytes // len(data)
            coded = mo.encode_vertex_buffer(data, len(data), row)
        view = {
            'buffer': 1, 'byteOffset': self.loose, 'byteLength': data.nbytes,
            'extensions': {'EXT_meshopt_compression': {
                'buffer': 0, 'byteOffset': len(self.blob), 'byteLength': len(coded), 'byteStride': row, 'count': len(data),
                'mode': 'TRIANGLES' if index else 'ATTRIBUTES',
            }},
        }
        self.loose += data.nbytes + -data.nbytes % 4
        self.blob += coded
        return view

    def picture(self, webp):
        """Store a WebP file and return the number of its texture."""
        while len(self.blob) % 4:
            self.blob.append(0)
        self.doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(self.blob), 'byteLength': len(webp)})
        self.blob += webp
        self.doc.setdefault('images', []).append({'bufferView': len(self.doc['bufferViews']) - 1, 'mimeType': 'image/webp'})
        self.doc.setdefault('textures', []).append({'extensions': {'EXT_texture_webp': {'source': len(self.doc['images']) - 1}}})
        self.require('EXT_texture_webp')
        return len(self.doc['textures']) - 1

    def require(self, name):
        for key in ('extensionsUsed', 'extensionsRequired'):
            if name not in self.doc.setdefault(key, []):
                self.doc[key].append(name)

    def material(self, name, color=(1, 1, 1), roughness=0.8, metallic=0.0):
        self.doc['materials'].append({
            'name': name,
            'pbrMetallicRoughness': {'baseColorFactor': [*color, 1], 'roughnessFactor': roughness, 'metallicFactor': metallic},
        })
        return len(self.doc['materials']) - 1

    def attributes(self, position, normal, extra, span=0):
        """With a span, positions are stored as 16-bit fractions of it. Undo that in the skin."""
        # Normals fit in a byte each. The fourth byte keeps every vertex aligned.
        tight = np.zeros((len(normal), 4), 'i1')
        tight[:, :3] = np.round(np.clip(normal, -1, 1) * 127)
        self.require('KHR_mesh_quantization')
        if span:
            small = np.zeros((len(position), 4), '<i2')
            small[:, :3] = np.round(position / span * 32767)
            where = self.accessor(small, True, 34962, stride=8)
            self.doc['accessors'][where].update(min=small[:, :3].min(0).tolist(), max=small[:, :3].max(0).tolist())
        out = {
            'POSITION': where if span else self.accessor(position.astype('<f4'), target=34962, bounds=True),
            'NORMAL': self.accessor(tight, True, 34962, stride=4),
        }
        for name, (data, norm) in extra.items():
            out[name] = self.accessor(data, norm, 34962)
        return out

    def mesh(self, name, primitives):
        """primitives: list of (attributes, index array, material or None)"""
        prims = []
        for attributes, index, material in primitives:
            top = int(index.max()) if len(index) else 0
            prim = {'attributes': attributes, 'indices': self.accessor(index.astype('<u2' if top < 65535 else '<u4'), target=34963)}
            if material is not None:
                prim['material'] = material
            prims.append(prim)
        self.doc['meshes'].append({'name': name, 'primitives': prims})
        return len(self.doc['meshes']) - 1

    def node(self, root=True, **fields):
        self.doc['nodes'].append(fields)
        at = len(self.doc['nodes']) - 1
        if root:
            self.doc['scenes'][0]['nodes'].append(at)
        return at

    def skin(self, joints, span=0):
        """joints: list of (name, parent index or -1, world head). No joint is rotated at rest."""
        base = len(self.doc['nodes'])
        for name, parent, head in joints:
            local = np.array(head) - (np.array(joints[parent][2]) if parent >= 0 else 0)
            self.node(root=parent < 0, name=name, translation=[float(v) for v in local])
        for i, (_, parent, _) in enumerate(joints):
            if parent >= 0:
                self.doc['nodes'][base + parent].setdefault('children', []).append(base + i)
        inverse = np.zeros((len(joints), 16), '<f4')
        for i, (_, _, head) in enumerate(joints):
            m = np.diag([span or 1, span or 1, span or 1, 1.0])
            m[:3, 3] = -np.array(head)
            inverse[i] = m.T.reshape(-1)
        self.doc.setdefault('skins', []).append({
            'joints': [base + i for i in range(len(joints))], 'inverseBindMatrices': self.accessor(inverse),
        })
        return len(self.doc['skins']) - 1

    def save(self, path):
        while len(self.blob) % 4:
            self.blob.append(0)
        self.doc['buffers'][0]['byteLength'] = len(self.blob)
        if self.loose:
            self.require('EXT_meshopt_compression')
            self.doc['buffers'].append({'byteLength': self.loose, 'extensions': {'EXT_meshopt_compression': {'fallback': True}}})
        doc = {k: v for k, v in self.doc.items() if v != []}
        text = json.dumps(doc, separators=(',', ':')).encode()
        text += b' ' * (-len(text) % 4)
        with open(path, 'wb') as out:
            out.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(self.blob)))
            out.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
            out.write(struct.pack('<II', len(self.blob), 0x004E4942) + bytes(self.blob))
        return 28 + len(text) + len(self.blob)
