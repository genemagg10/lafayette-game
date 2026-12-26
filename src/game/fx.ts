import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, type float, smoothstep, uniform, uv } from 'three/tsl'
import { Instances } from './instances.ts'

type Num = ReturnType<typeof float>

interface Mote {
  x: number
  y: number
  z: number
  /** The ground under it. Smoke and spray thin out toward it, so that no edge shows. */
  floor: number
  vx: number
  vy: number
  vz: number
  life: number
  span: number
  size: number
  /** Size at the end, as a multiple of the size at the start. */
  grow: number
  drag: number
  fall: number
  alpha: number
  /** Sparks draw as streaks along their path and stay bright at night. */
  streak: boolean
  color: THREE.Color
}

const MOTES = 240
const MARKS = 420
/** Seconds a skid mark stays. */
const FADE = 26

export type Puff = 'smoke' | 'dust' | 'spray' | 'spark' | 'drop' | 'grass'

const KINDS: Record<Puff, { size: number; grow: number; span: number; drag: number; fall: number; alpha: number; color: number }> = {
  smoke: { size: 0.55, grow: 4.2, span: 1.1, drag: 2.4, fall: -0.9, alpha: 0.34, color: 0xe9e6e1 },
  dust: { size: 0.5, grow: 3.6, span: 0.95, drag: 2.6, fall: 0.4, alpha: 0.36, color: 0xc7ad86 },
  spray: { size: 0.5, grow: 3.2, span: 0.6, drag: 1.8, fall: 1.6, alpha: 0.2, color: 0xdde4e7 },
  spark: { size: 0.07, grow: 0.5, span: 0.42, drag: 0.6, fall: 15, alpha: 1, color: 0xffc46b },
  drop: { size: 0.13, grow: 0.8, span: 0.8, drag: 0.3, fall: 14, alpha: 0.7, color: 0xdcebf2 },
  grass: { size: 0.09, grow: 1, span: 0.75, drag: 0.8, fall: 12, alpha: 0.95, color: 0x6f7f3a },
}

/** Smoke, dust, sparks and spray in one draw, and skid marks in another. */
export class Fx {
  private readonly motes: Mote[] = []
  private next = 0
  private readonly mesh: Instances
  /** How thick each mote is, and how high over the ground its middle is, in sizes of its own. */
  private readonly haze: THREE.InstancedBufferAttribute
  private readonly marks: THREE.Mesh
  private readonly spot: THREE.BufferAttribute
  private readonly ink: THREE.BufferAttribute
  private readonly clock = uniform(0)
  private mark = 0
  private readonly ends = new Map<string, { x: number; z: number; l: number[]; r: number[] }>()
  private readonly frame = new THREE.Object3D()
  private readonly tint = new THREE.Color()
  private readonly ahead = new THREE.Vector3()

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < MOTES; i++) this.motes.push({ x: 0, y: 0, z: 0, floor: 0, vx: 0, vy: 0, vz: 0, life: 0, span: 1, size: 1, grow: 1, drag: 0, fall: 0, alpha: 0, streak: false, color: new THREE.Color() })
    const quad = new THREE.PlaneGeometry(1, 1)
    this.haze = new THREE.InstancedBufferAttribute(new Float32Array(MOTES * 2), 2)
    this.haze.setUsage(THREE.DynamicDrawUsage)
    quad.setAttribute('haze', this.haze)
    const soft = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    const haze = attribute('haze', 'vec2') as unknown as { x: Num; y: Num }
    soft.opacityNode = smoothstep(1, 0.1, uv().sub(0.5).length().mul(2)).mul(haze.x).mul(smoothstep(0, 0.4, uv().y.sub(0.5).add(haze.y))) as never
    this.mesh = new Instances(quad, soft, MOTES).setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.mesh.shown = 1
    this.mesh.name = 'motes'

    const strip = new THREE.BufferGeometry()
    this.spot = new THREE.BufferAttribute(new Float32Array(MARKS * 12), 3).setUsage(THREE.DynamicDrawUsage)
    // Strength, and when it was laid.
    this.ink = new THREE.BufferAttribute(new Float32Array(MARKS * 8), 2).setUsage(THREE.DynamicDrawUsage)
    strip.setAttribute('position', this.spot)
    strip.setAttribute('ink', this.ink)
    const index: number[] = []
    for (let i = 0; i < MARKS * 4; i += 4) index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
    strip.setIndex(index)
    const rubber = new MeshBasicNodeMaterial({ color: 0x0b0b0c, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -7 })
    const ink = attribute('ink', 'vec2') as unknown as { x: Num; y: Num }
    rubber.opacityNode = ink.x.mul(smoothstep(FADE, FADE * 0.5, this.clock.sub(ink.y as never))) as never
    this.marks = new THREE.Mesh(strip, rubber)
    this.marks.frustumCulled = false
    this.marks.renderOrder = 1
    this.marks.name = 'skids'
    scene.add(this.mesh, this.marks)
  }

  /** `power` is how fast they fly apart, `vx` and `vz` a speed they share. */
  puff(kind: Puff, x: number, y: number, z: number, count: number, power: number, vx = 0, vz = 0, scale = 1, color?: number): void {
    const look = KINDS[kind]
    for (let i = 0; i < count; i++) {
      const mote = this.motes[this.next]
      this.next = (this.next + 1) % MOTES
      const way = Math.random() * Math.PI * 2
      const out = power * (0.35 + Math.random() * 0.65)
      const light = kind === 'spark' || kind === 'drop' || kind === 'grass'
      mote.x = x + Math.cos(way) * 0.12
      mote.y = y
      mote.floor = light ? -99 : y - 0.12
      mote.z = z + Math.sin(way) * 0.12
      mote.vx = Math.cos(way) * out + vx
      mote.vz = Math.sin(way) * out + vz
      mote.vy = light ? out * (0.5 + Math.random()) : 0.3 + Math.random() * 0.5
      mote.span = look.span * (0.7 + Math.random() * 0.6)
      mote.life = mote.span
      mote.size = look.size * scale * (0.7 + Math.random() * 0.6)
      mote.grow = look.grow
      mote.drag = look.drag
      mote.fall = look.fall
      mote.alpha = look.alpha
      mote.streak = kind === 'spark'
      mote.color.set(color ?? look.color)
      if (!mote.streak) mote.color.multiplyScalar(0.88 + Math.random() * 0.2)
    }
  }

  /** A flat ring rolling outward, for landings. */
  ring(kind: Puff, x: number, y: number, z: number, count: number, power: number, scale = 1): void {
    for (let i = 0; i < count; i++) {
      const way = (i / count) * Math.PI * 2
      this.puff(kind, x + Math.cos(way) * 0.5, y + 0.15, z + Math.sin(way) * 0.5, 1, 0.4, Math.cos(way) * power, Math.sin(way) * power, scale)
    }
  }

  /** Carry on the rubber line called `id`. Call `lift` when that tire stops marking. */
  skid(id: string, x: number, y: number, z: number, strength: number, width = 0.2): void {
    const last = this.ends.get(id)
    if (!last) {
      this.ends.set(id, { x, z, l: [], r: [] })
      return
    }
    const dx = x - last.x
    const dz = z - last.z
    const len = Math.hypot(dx, dz)
    if (len < 0.32) return
    if (len > 4) {
      this.ends.delete(id)
      return
    }
    const sx = (-dz / len) * width * 0.5
    const sz = (dx / len) * width * 0.5
    const l = [x - sx, y + 0.025, z - sz]
    const r = [x + sx, y + 0.025, z + sz]
    const from = last.l.length ? last : { l: [last.x - sx, y + 0.025, last.z - sz], r: [last.x + sx, y + 0.025, last.z + sz] }
    const at = this.mark
    this.mark = (this.mark + 1) % MARKS
    ;(this.spot.array as Float32Array).set([...from.l, ...from.r, ...l, ...r], at * 12)
    for (let i = 0; i < 4; i++) this.ink.setXY(at * 4 + i, strength, this.clock.value)
    this.spot.addUpdateRange(at * 12, 12)
    this.ink.addUpdateRange(at * 8, 8)
    this.spot.needsUpdate = true
    this.ink.needsUpdate = true
    this.ends.set(id, { x, z, l, r })
  }

  lift(id: string): void {
    this.ends.delete(id)
  }

  /** `night` is 0 by day and 1 after dark. */
  update(dt: number, camera: THREE.Camera, night: number): void {
    this.clock.value += dt
    const day = 1 - night * 0.82
    let n = 0
    const { frame } = this
    for (const mote of this.motes) {
      if (mote.life <= 0) continue
      mote.life -= dt
      if (mote.life <= 0) continue
      const slow = Math.exp(-mote.drag * dt)
      mote.vx *= slow
      mote.vz *= slow
      mote.vy = mote.vy * slow - mote.fall * dt
      mote.x += mote.vx * dt
      mote.y += mote.vy * dt
      mote.z += mote.vz * dt
      const age = 1 - mote.life / mote.span
      const size = mote.size * (1 + (mote.grow - 1) * Math.sqrt(age))
      frame.position.set(mote.x, mote.y, mote.z)
      frame.quaternion.copy(camera.quaternion)
      if (mote.streak) {
        // Turn the long side to lie along the path as the camera sees it.
        this.ahead.set(mote.vx, mote.vy, mote.vz).applyQuaternion(frame.quaternion.clone().invert())
        frame.rotateZ(Math.atan2(this.ahead.y, this.ahead.x))
        frame.scale.set(size * (1.5 + Math.hypot(this.ahead.x, this.ahead.y) * 0.9), size, 1)
      } else frame.scale.set(size, size, 1)
      frame.updateMatrix()
      this.mesh.setMatrixAt(n, frame.matrix)
      this.mesh.setColorAt(n, this.tint.copy(mote.color).multiplyScalar(mote.streak ? 2.6 : day))
      this.haze.setXY(n, mote.alpha * Math.min(1, age * 9) * (1 - age), (mote.y - mote.floor) / size)
      n += 1
    }
    // Always at least one, unseen, so the shader is ready before the first slide.
    if (n === 0) {
      this.haze.setX(0, 0)
      n = 1
    }
    this.mesh.shown = n
    this.mesh.touch(n)
    this.haze.needsUpdate = true
  }
}
