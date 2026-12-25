import { Box3, Color, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, Sphere, type BufferGeometry, type Material, type Usage } from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type NodeMaterial } from 'three/webgpu'
import { Fn, attribute, materialColor, normalLocal, positionLocal, varying, vec3, vec4 } from 'three/tsl'

/** Three rows of the matrix, then the tint and a spare. */
const STRIDE = 16

type Vec4 = ReturnType<typeof vec4>
const rows = [0, 1, 2].map((i) => attribute(`iRow${i}`, 'vec4') as unknown as Vec4)

/** Call it inside an `Fn`, which the steps are written into. */
function place(): void {
  const p = vec4(positionLocal, 1).toVar()
  positionLocal.assign(vec3(rows[0].dot(p), rows[1].dot(p), rows[2].dot(p)))
  // Dividing by the squared scale of each axis keeps normals square to a stretched surface.
  const [a, b, c] = rows.map((row) => row.xyz)
  const n = normalLocal.div(a.mul(a).add(b.mul(b)).add(c.mul(c))).toVar()
  normalLocal.assign(vec3(a.dot(n), b.dot(n), c.dot(n)))
}

const tint = vec4(varying(attribute('iTint', 'vec3')) as unknown as ReturnType<typeof vec3>, 1)
/** Shared by every material with no colour or position of its own, so they also share a shader. */
const plainPosition = Fn(() => {
  place()
  return positionLocal
})()
const plainColor = materialColor.mul(tint)

const twins = new WeakMap<Material, NodeMaterial>()

/** The same material, reading each copy's place and tint from the geometry. */
function placed(source: Material): NodeMaterial {
  const known = twins.get(source)
  if (known) return known
  let twin: NodeMaterial
  if ((source as NodeMaterial).isNodeMaterial) {
    twin = (source as NodeMaterial).clone()
    // Cloning leaves this one out.
    twin.alphaTest = source.alphaTest
  } else {
    twin = (source as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial ? new MeshBasicNodeMaterial() : new MeshStandardNodeMaterial()
    for (const key of Object.keys(source)) if (key !== 'uuid' && key !== 'type') (twin as unknown as Record<string, unknown>)[key] = (source as unknown as Record<string, unknown>)[key]
  }
  const moved = twin.positionNode
  const painted = twin.colorNode
  twin.positionNode = (moved
    ? Fn(() => {
        place()
        return moved
      })()
    : plainPosition) as never
  twin.colorNode = (painted ? vec4(painted as never).mul(tint) : plainColor) as never
  twins.set(source, twin)
  return twin
}

/**
 * Many copies of one shape in one draw, like THREE.InstancedMesh. That class bakes its size and
 * identity into the shader, so the renderer writes and compiles a new program for every one of
 * them, which froze the first frame and each new block. Here the copies live in vertex
 * attributes, and every mesh with the same material uses the same program.
 *
 * It takes over the geometry it is given. Changes made to the source material later, other than
 * to uniforms, are not seen here.
 */
export class Instances extends Mesh<InstancedBufferGeometry, NodeMaterial> {
  readonly capacity: number
  boundingSphere: Sphere | null = null
  private readonly data: InstancedInterleavedBuffer

  constructor(source: BufferGeometry, material: Material, capacity: number) {
    const geometry = new InstancedBufferGeometry()
    geometry.index = source.index
    for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr)
    geometry.drawRange = { ...source.drawRange }
    geometry.userData = source.userData
    geometry.boundingSphere = source.boundingSphere
    geometry.boundingBox = source.boundingBox
    const data = new InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1)
    for (let i = 0; i < 3; i++) geometry.setAttribute(`iRow${i}`, new InterleavedBufferAttribute(data, 4, i * 4))
    geometry.setAttribute('iTint', new InterleavedBufferAttribute(data, 3, 12))
    for (let i = 0; i < capacity; i++) data.array.fill(1, i * STRIDE + 12, i * STRIDE + 15)
    geometry.instanceCount = capacity
    super(geometry, placed(material))
    this.capacity = capacity
    this.data = data
  }

  /** How many copies are drawn, from the first. */
  get shown(): number {
    return this.geometry.instanceCount
  }

  set shown(n: number) {
    this.geometry.instanceCount = n
  }

  setUsage(usage: Usage): this {
    this.data.setUsage(usage)
    return this
  }

  setMatrixAt(i: number, matrix: Matrix4): void {
    const e = matrix.elements
    const to = this.data.array
    const o = i * STRIDE
    for (let row = 0; row < 3; row++) {
      to[o + row * 4] = e[row]
      to[o + row * 4 + 1] = e[row + 4]
      to[o + row * 4 + 2] = e[row + 8]
      to[o + row * 4 + 3] = e[row + 12]
    }
  }

  getMatrixAt(i: number, matrix: Matrix4): Matrix4 {
    const a = this.data.array
    const o = i * STRIDE
    return matrix.set(a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6], a[o + 7], a[o + 8], a[o + 9], a[o + 10], a[o + 11], 0, 0, 0, 1)
  }

  setColorAt(i: number, color: Color): void {
    color.toArray(this.data.array, i * STRIDE + 12)
  }

  /** Send the first `n` copies to the GPU again. */
  touch(n = this.shown): void {
    this.data.clearUpdateRanges()
    this.data.addUpdateRange(0, n * STRIDE)
    this.data.needsUpdate = true
  }

  computeBoundingSphere(): void {
    const { geometry } = this
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    const all = new Box3()
    const one = new Box3()
    const matrix = new Matrix4()
    for (let i = 0; i < this.shown; i++) all.union(one.copy(geometry.boundingBox!).applyMatrix4(this.getMatrixAt(i, matrix)))
    this.boundingSphere = all.getBoundingSphere(this.boundingSphere ?? new Sphere())
  }
}
