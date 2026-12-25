/**
 * Adds a `low` mesh to each car made by cars.py: the distant model again from about 260 triangles, for
 * the hundreds of cars across a parking lot.
 *
 *   npm install --no-save meshoptimizer
 *   node scripts/blender/low.mjs public/assets/cars
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MeshoptSimplifier } from 'meshoptimizer'

const TRIANGLES = 260
/** How much a change of color, finish or direction counts against a change of shape. */
const WEIGHTS = [0.3, 0.3, 0.3, 0.3, 0.05, 0.05, 0.12, 0.12, 0.12]

const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5123: Uint16Array, 5126: Float32Array }
const WIDTH = { SCALAR: 1, VEC3: 3, VEC4: 4 }

await MeshoptSimplifier.ready
const [dir] = process.argv.slice(2)
for (const name of readdirSync(dir).filter((file) => file.endsWith('.glb'))) {
  const file = readFileSync(join(dir, name))
  const length = file.readUInt32LE(12)
  const doc = JSON.parse(file.subarray(20, 20 + length).toString())
  if (doc.meshes.some((mesh) => mesh.name === 'low')) {
    console.log(name, 'already has one')
    continue
  }
  let blob = file.subarray(28 + length)

  const read = (index) => {
    const { bufferView, componentType, count, type } = doc.accessors[index]
    const view = doc.bufferViews[bufferView]
    const Type = ARRAYS[componentType]
    const width = WIDTH[type]
    const stride = view.byteStride ?? width * Type.BYTES_PER_ELEMENT
    const out = new Type(count * width)
    for (let i = 0; i < count; i++) {
      const at = blob.byteOffset + view.byteOffset + i * stride
      out.set(new Type(blob.buffer.slice(at, at + width * Type.BYTES_PER_ELEMENT)), i * width)
    }
    return out
  }
  const { attributes, indices } = doc.meshes.find((mesh) => mesh.name === 'far').primitives[0]
  const position = read(attributes.POSITION)
  const normal = read(attributes.NORMAL)
  const tint = read(attributes._TINT)
  const surf = read(attributes._SURF)
  const count = position.length / 3
  const looks = new Float32Array(count * WEIGHTS.length)
  for (let i = 0; i < count; i++) {
    looks.set([...tint.subarray(i * 4, i * 4 + 4)].map((v) => v / 255), i * 9)
    looks.set([surf[i * 4] / 255, surf[i * 4 + 1] / 255], i * 9 + 4)
    looks.set([...normal.subarray(i * 3, i * 3 + 3)].map((v) => v / 127), i * 9 + 6)
  }
  const [index, error] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(read(indices)), position, 3, looks, WEIGHTS.length, WEIGHTS, null, TRIANGLES * 3, 0.5, ['Permissive', 'Prune'])
  const used = [...new Set(index)]
  const renamed = new Map(used.map((old, i) => [old, i]))

  const add = (Type, width, value, type, extra = {}, stride = 0) => {
    const row = stride || width * Type.BYTES_PER_ELEMENT
    const data = Buffer.alloc(Math.ceil((used.length * row) / 4) * 4)
    used.forEach((old, i) => data.set(new Uint8Array(Type.from({ length: width }, (_, k) => value[old * width + k]).buffer), i * row))
    return store(data, used.length, type, 34962, extra, stride)
  }
  const store = (data, n, type, target, extra, stride) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: blob.length, byteLength: data.length, target, ...(stride && { byteStride: stride }) })
    doc.accessors.push({ bufferView: doc.bufferViews.length - 1, count: n, type, ...extra })
    blob = Buffer.concat([blob, data])
    return doc.accessors.length - 1
  }
  const bounds = [0, 1, 2].map((k) => used.map((old) => position[old * 3 + k]))
  const mesh = {
    POSITION: add(Float32Array, 3, position, 'VEC3', { componentType: 5126, min: bounds.map((v) => Math.min(...v)), max: bounds.map((v) => Math.max(...v)) }),
    NORMAL: add(Int8Array, 3, normal, 'VEC3', { componentType: 5120, normalized: true }, 4),
    _TINT: add(Uint8Array, 4, tint, 'VEC4', { componentType: 5121, normalized: true }),
    _SURF: add(Uint8Array, 4, surf, 'VEC4', { componentType: 5121, normalized: true }),
  }
  const faces = Uint16Array.from(index, (old) => renamed.get(old))
  const padded = Buffer.alloc(Math.ceil(faces.byteLength / 4) * 4)
  padded.set(new Uint8Array(faces.buffer))
  doc.meshes.push({ name: 'low', primitives: [{ attributes: mesh, indices: store(padded, faces.length, 'SCALAR', 34963, { componentType: 5123 }) }] })
  doc.nodes.push({ name: 'low', mesh: doc.meshes.length - 1 })
  doc.scenes[0].nodes.push(doc.nodes.length - 1)
  doc.buffers[0].byteLength = blob.length

  let text = Buffer.from(JSON.stringify(doc))
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
  const head = Buffer.alloc(20)
  ;[0x46546c67, 2, 28 + text.length + blob.length, text.length, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4))
  const tail = Buffer.alloc(8)
  tail.writeUInt32LE(blob.length, 0)
  tail.writeUInt32LE(0x004e4942, 4)
  writeFileSync(join(dir, name), Buffer.concat([head, text, tail, blob]))
  console.log(name, faces.length / 3, 'triangles', used.length, 'points, off by', error.toFixed(3))
}
