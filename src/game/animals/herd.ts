import { DynamicDrawUsage, InstancedBufferGeometry, type BufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, Vector4, type Color } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { Fn, attribute, cos, cross, float, floor, fract, fwidth, mix, normalLocal, normalView, positionLocal, positionViewDirection, pow, select, sin, smoothstep, step, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl'
import { fineNoise } from '../materials.ts'
import { Coat, Flesh, Turn } from './flesh.ts'

/** Numbers that say how one animal holds itself. What each means is up to its kind. */
export const POSE = 16
/** Three rows of the matrix, the tint and a spare, then the pose. */
const STRIDE = 16 + POSE

type Vec3 = ReturnType<typeof vec3>
type Vec4 = ReturnType<typeof vec4>
const four = (name: string) => attribute(name, 'vec4') as unknown as Vec4
const three = (name: string) => attribute(name, 'vec3') as unknown as Vec3

const rows = [0, 1, 2].map((i) => four(`iRow${i}`))
const poses = [0, 1, 2, 3].map((i) => four(`iPose${i}`))

/** Hinges of every kind of animal, one after another, so that all of them share one material. */
const hinges = Array.from({ length: 460 }, () => new Vector4())
let taken = 0

/** Bends a body at its hinges, then puts it where it stands. */
function bend() {
  const table = uniformArray(hinges, 'vec4')
  return Fn(() => {
    const p = vec3(positionLocal).toVar()
    const n = vec3(normalLocal).toVar()
    const [joint, hold] = [three('joint'), three('hold')]
    // The one farthest from the body turns first, so that whatever it hangs from takes it along.
    for (const k of ['z', 'y', 'x'] as const) {
      const hinge = (table.element(joint[k].add(0.5).toInt() as never) as unknown as Vec4).toVar()
      const turn = floor(hinge.w.div(16)).toVar()
      const slot = hinge.w.sub(turn.mul(16)).toVar()
      const block = floor(slot.div(4)).toVar()
      const lane = slot.sub(block.mul(4))
      const part = select(block.lessThan(0.5), poses[0], select(block.lessThan(1.5), poses[1], select(block.lessThan(2.5), poses[2], poses[3])))
      const value = part.dot(vec4(step(lane, 0.5), step(0.5, lane).mul(step(lane, 1.5)), step(1.5, lane).mul(step(lane, 2.5)), step(2.5, lane))).toVar()
      const angle = value.mul(hold[k]).toVar()
      const grows = turn.greaterThan(Turn.grow - 0.5)
      const axis = vec3(step(turn, 0.5), step(0.5, turn).mul(step(turn, 1.5)), step(1.5, turn).mul(step(turn, 2.5))).toVar()
      const [s, c] = [select(grows, float(0), sin(angle)).toVar(), select(grows, mix(float(1), value, hold[k]), cos(angle)).toVar()]
      const from = p.sub(hinge.xyz).toVar()
      p.assign(hinge.xyz.add(from.mul(c)).add(cross(axis, from).mul(s)).add(axis.mul(axis.dot(from).mul(float(1).sub(c)))))
      n.assign(select(grows, n, n.mul(c).add(cross(axis, n).mul(s)).add(axis.mul(axis.dot(n).mul(float(1).sub(c))))))
    }
    const [a, b, c] = rows.map((row) => row.xyz)
    normalLocal.assign(vec3(a.dot(n), b.dot(n), c.dot(n)).normalize())
    const at = vec4(p, 1)
    return vec3(rows[0].dot(at), rows[1].dot(at), rows[2].dot(at))
  })()
}

const tone = four('tone')
/** The tint, and how much finer the feathers are than a turkey's. */
const tint = varying(four('iTint')) as unknown as Vec4
const along = attribute('along', 'vec2') as unknown as ReturnType<typeof vec2>
/** 1 on the kind of coat asked for. */
const is = (kind: number) => step(kind - 0.01, tone.w).mul(step(tone.w, kind + 0.99))
const much = fract(tone.w.add(0.001))
const facing = normalView.dot(positionViewDirection).max(0)

/** Feathers like shingles, each with a pale band and a dark rim. They melt together once they are smaller than a pixel. */
function shingles() {
  const at = along.mul(vec2(34, 22).mul(tint.w))
  const row = floor(at.y)
  const cell = vec2(fract(at.x.add(row.mul(0.5))), fract(at.y))
  const x = cell.x.sub(0.5)
  // How far down the feather, counting its round end.
  const down = cell.y.add(x.mul(x).mul(1.5))
  const rim = smoothstep(float(0.84), float(1), down).mul(smoothstep(float(1.32), float(1.02), down))
  const band = smoothstep(float(0.4), float(0.8), down).mul(smoothstep(float(0.96), float(0.84), down))
  const fine = smoothstep(float(0.9), float(0.3), fwidth(at.y))
  return mix(float(1), float(0.94).add(band.mul(0.5)).sub(rim.mul(0.5)), fine)
}

/** Pale bars across a dark flight feather. */
function barring() {
  const at = along.y.mul(52)
  const stripe = smoothstep(float(0.3), float(0.42), fract(at)).mul(smoothstep(float(0.98), float(0.86), fract(at)))
  return mix(float(0.5), stripe, smoothstep(float(0.8), float(0.3), fwidth(at)))
}

/** Short hair, brighter where it stands against the light. */
function hair() {
  const strands = fineNoise(along.mul(vec2(9, 1.3))).sub(0.5).mul(0.5).add(fineNoise(along.mul(vec2(2.1, 0.7))).sub(0.5).mul(0.35))
  return strands.add(1).add(pow(float(1).sub(facing), float(2.5)).mul(0.4))
}

/** The gloss on a dark feather, whose color wanders to its neighbors as it turns. */
function gloss() {
  const turned = facing.mul(1.1).add(vec3(0.12, 0.42, 0.72)).mul(Math.PI * 2)
  return cos(turned).mul(vec3(0.34, 0.45, 0.55)).add(1)
}

function coatMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ metalness: 0 })
  material.positionNode = bend() as never
  const base = tone.rgb.mul(tint.rgb)
  const feathered = is(Coat.feathers).add(is(Coat.sheen)).min(1)
  const shade = mix(float(1), shingles(), feathered.mul(0.8)).mul(mix(float(1), hair(), is(Coat.fur).mul(much).mul(1.6).min(1)))
  const barred = mix(base, vec3(0.62, 0.55, 0.45), barring().mul(is(Coat.bars)).mul(much))
  material.colorNode = vec4(barred.mul(shade).mul(mix(vec3(1), gloss(), is(Coat.sheen).mul(much))), 1) as never
  material.roughnessNode = float(0.88).sub(is(Coat.shine).mul(much).mul(0.8)).sub(is(Coat.sheen).mul(much).mul(0.4)) as never
  return material
}

let coat: MeshStandardNodeMaterial | null = null

/** Where one animal is and how it holds itself. */
export interface Stance {
  x: number
  y: number
  z: number
  /** 0 is north. */
  heading: number
  /** Nose up, about a point this high. */
  pitch?: number
  pivot?: number
  /** Right side up. */
  roll?: number
  /** Metres off the ground. */
  lift?: number
  size: number
  pose: Float32Array
}

/** Animals of one kind. The near ones are drawn in full and cast a shadow. The rest have few corners and none. */
export class Herd {
  readonly parts: readonly [near: Crowd, far: Crowd]

  constructor(name: string, shape: (body: Flesh) => Flesh, capacity: number, fine = 1) {
    const [full, lite] = [shape(new Flesh()), shape(new Flesh(true))]
    const first = taken
    if (first + full.hinges.length > hinges.length) throw new Error('too many hinges')
    for (const hinge of full.hinges) hinges[taken++].copy(hinge)
    this.parts = [new Crowd(name, full.done(first), capacity, fine, true), new Crowd(`${name} far off`, lite.done(first), capacity, fine, false)]
  }

  /** Start a new frame with nobody in it. */
  begin(): void {
    for (const part of this.parts) part.begin()
  }

  put(at: Stance, tint: Color, far: boolean): void {
    this.parts[far ? 1 : 0].put(at, tint)
  }

  /** Send everybody to the graphics card. */
  send(): void {
    for (const part of this.parts) part.send()
  }
}

/** Bodies of one shape, drawn at once. */
class Crowd extends Mesh<InstancedBufferGeometry, MeshStandardNodeMaterial> {
  private readonly capacity: number
  private readonly fine: number
  private readonly buffer: InstancedInterleavedBuffer
  private filled = 0

  constructor(name: string, body: BufferGeometry, capacity: number, fine: number, shadow: boolean) {
    const geometry = new InstancedBufferGeometry()
    geometry.index = body.index
    for (const [key, attr] of Object.entries(body.attributes)) geometry.setAttribute(key, attr)
    const buffer = new InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1).setUsage(DynamicDrawUsage) as InstancedInterleavedBuffer
    for (let i = 0; i < 3; i++) geometry.setAttribute(`iRow${i}`, new InterleavedBufferAttribute(buffer, 4, i * 4))
    geometry.setAttribute('iTint', new InterleavedBufferAttribute(buffer, 4, 12))
    for (let i = 0; i < POSE / 4; i++) geometry.setAttribute(`iPose${i}`, new InterleavedBufferAttribute(buffer, 4, 16 + i * 4))
    geometry.instanceCount = 0
    super(geometry, (coat ??= coatMaterial()))
    this.name = name
    this.capacity = capacity
    this.fine = fine
    this.buffer = buffer
    this.castShadow = shadow
    this.receiveShadow = true
    // Whoever is out of the picture is left out before this.
    this.frustumCulled = false
    this.visible = false
  }

  begin(): void {
    this.filled = 0
  }

  put(at: Stance, tint: Color): void {
    if (this.filled >= this.capacity) return
    const { array } = this.buffer
    const o = this.filled++ * STRIDE
    const e = place(at).elements
    for (let row = 0; row < 3; row++) for (let k = 0; k < 4; k++) array[o + row * 4 + k] = e[k * 4 + row]
    tint.toArray(array, o + 12)
    array[o + 15] = this.fine
    ;(array as Float32Array).set(at.pose, o + 16)
  }

  send(): void {
    const { buffer, geometry, filled } = this
    if (!filled && !geometry.instanceCount) return
    geometry.instanceCount = filled
    this.visible = filled > 0
    buffer.clearUpdateRanges()
    buffer.addUpdateRange(0, Math.max(1, filled) * STRIDE)
    buffer.needsUpdate = true
  }
}

const matrix = new Matrix4()
function place({ x, y, z, heading, pitch = 0, pivot = 0, roll = 0, lift = 0, size }: Stance): Matrix4 {
  const [sh, ch, sp, cp, sr, cr] = [Math.sin(heading), Math.cos(heading), Math.sin(pitch), Math.cos(pitch), Math.sin(roll), Math.cos(roll)]
  // Roll about the spine, then nod, then turn: Ry(-heading) · Rx(pitch) · Rz(roll).
  const k = size
  const [ux, uy, uz] = [k * (-ch * sr - sh * sp * cr), k * (cp * cr), k * (-sh * sr + ch * sp * cr)]
  return matrix.set(
    k * (ch * cr - sh * sp * sr), ux, k * (-sh * cp), x - ux * pivot,
    k * (cp * sr), uy, k * -sp, y + lift + (k - uy) * pivot,
    k * (sh * cr + ch * sp * sr), uz, k * (ch * cp), z - uz * pivot,
    0, 0, 0, 1,
  )
}
