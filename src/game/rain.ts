import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { Fn, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, cross, float, fract, hash, mix, positionGeometry, screenSize, smoothstep, step, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import type { World } from './world.ts'

type Float = Node<'float'>

/** Metres a drop falls in a second. */
const FALL = 9
/** Seconds a drop leaves a trace for, as it would on film. */
const TRACE = 1 / 32
/** Seconds a splash lasts. */
const SPLASH = 0.26
/** Places to look up per frame. */
const LOOKUPS = 150

interface Curtain {
  /** Metres between columns, how many of them there are across, and drops in each. */
  step: number
  across: number
  drops: number
  /** How far above and below the eye it reaches, in all. */
  tall: number
  /** Metres across a streak. Far off, one streak stands for many drops. */
  wide: number
  long: number
  /** Metres from the eye between which it fades in. */
  from: [number, number]
  splashes: boolean
}

const NEAR: Curtain = { step: 0.7, across: 44, drops: 4, tall: 13, wide: 0.007, long: 1, from: [0.35, 1.3], splashes: true }
const FAR: Curtain = { step: 2.3, across: 44, drops: 4, tall: 34, wide: 0.02, long: 2.6, from: [4, 11], splashes: false }

/** A vehicle that keeps the rain off whoever is in it. */
export interface Ride {
  x: number
  y: number
  z: number
  heading: number
  roof: { wide: number; long: number; high: number } | null
}

/**
 * Rain that falls on the real town: to the street, a roof or the water, and never through one. The air round
 * the camera is cut into columns that stand still in the world. Each knows the height its drops land at, and
 * the graphics card does the falling, so nothing is sent to it but the columns that come into reach.
 */
export class Rain {
  readonly group = new THREE.Group()
  private readonly clock = uniform(0)
  private readonly amount = uniform(0)
  private readonly slant = uniform(new THREE.Vector2())
  /** How fast the camera moves. Rain comes at a windshield. */
  private readonly pace = uniform(new THREE.Vector3())
  private readonly air = uniform(new THREE.Color())
  private readonly cab = uniform(new THREE.Vector4(1e6, 1e6, 0, 1))
  private readonly cabin = uniform(new THREE.Vector3(1, 1, 0))
  private readonly curtains: { sort: Curtain; spot: THREE.InstancedBufferAttribute; keys: Int32Array; at: { i: number; j: number }; turn: number; behind: boolean }[] = []
  private readonly last = new THREE.Vector3(NaN, 0, 0)
  private readonly world: World

  constructor(scene: THREE.Scene, world: World, light: boolean) {
    this.world = world
    this.group.name = 'rain'
    this.group.visible = false
    for (const sort of [NEAR, FAR]) this.hang(light ? { ...sort, across: 34, drops: 3 } : sort)
    scene.add(this.group)
  }

  private hang(sort: Curtain): void {
    const geo = new THREE.InstancedBufferGeometry()
    const corners: number[] = []
    const index: number[] = []
    for (let k = sort.splashes ? -2 : 0; k < sort.drops; k++) {
      const n = corners.length / 3
      corners.push(-1, 0, k, 1, 0, k, 1, 1, k, -1, 1, k)
      index.push(n, n + 1, n + 2, n, n + 2, n + 3)
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3))
    geo.setIndex(index)
    const n = sort.across * sort.across
    const spot = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(-1e4), 4)
    spot.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('spot', spot)
    geo.instanceCount = n
    const mesh = new THREE.Mesh(geo, this.streaks(sort))
    mesh.name = 'rain'
    mesh.frustumCulled = false
    mesh.renderOrder = 6
    this.group.add(mesh)
    this.curtains.push({ sort, spot, keys: new Int32Array(n).fill(-1), at: { i: NaN, j: NaN }, turn: 0, behind: true })
  }

  /** The first corner of a column's shape is a splash, the second a ring on the water, and the rest are streaks. */
  private streaks({ step: every, across, tall, wide, long, from: [gone, whole], splashes }: Curtain): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
    mat.forceSinglePass = true
    mat.fog = false
    const spot = attribute<'vec4'>('spot', 'vec4')
    const [side, end, which] = [positionGeometry.x, positionGeometry.y, positionGeometry.z]
    const lot = fract(spot.w)
    // Inside a car, its roof is where the rain ends.
    const from = spot.xz.sub(this.cab.xy)
    const beside = from.dot(vec2(this.cab.w, this.cab.z)).abs()
    const along = from.dot(vec2(this.cab.z, this.cab.w.negate())).abs()
    const under = step(beside, this.cabin.x).mul(step(along, this.cabin.y))
    const floor = mix(spot.y, spot.y.max(this.cabin.z), under)
    const reach = (every * across) / 2
    const near = smoothstep(reach, reach * 0.72, spot.xz.sub(cameraPosition.xz).length())
    const lens = (cameraProjectionMatrix as unknown as { element: (i: number) => { y: Float } }).element(1).y
    const pixel = (away: Float) => away.mul(2).div(lens.mul(screenSize.y))

    /** x, y and z in front of the eye, and how strongly it shows. */
    const placed = Fn(() => {
      const out = vec4(0, 0, 1, 0).toVar()
      const seed = fract(lot.mul(which.mul(7.77).add(17.13)).add(which.mul(0.381))).toVar()
      const [s1, s2] = [fract(seed.mul(43.7).add(lot)), fract(seed.mul(91.3).add(lot.mul(3.1)))]
      const speed = seed.mul(0.3).add(0.85).mul(FALL)
      const base = cameraPosition.y.sub(tall * 0.42)
      const y = fract(seed.mul(tall).sub(speed.mul(this.clock)).sub(base).div(tall)).mul(tall).add(base).toVar()
      const lean = this.slant.div(speed)
      const flat = spot.xz.add(vec2(s1, s2).sub(0.5).mul(every)).sub(lean.mul(y.sub(floor)))
      const head = cameraViewMatrix.mul(vec4(flat.x, y, flat.y, 1)).xyz.toVar()
      const fall = vec3(this.slant.x, speed.negate(), this.slant.y).sub(this.pace)
      const trail = cameraViewMatrix.transformDirection(fall.normalize()).mul(fall.length().mul(TRACE * long).min(2.4 * long)).negate().toVar()
      const away = head.length().toVar()
      const half = pixel(away).mul(0.62).max(wide / 2).toVar()
      const sideways = cross(trail, head).normalize()
      out.xyz.assign(head.add(trail.mul(end)).add(sideways.mul(half.mul(side))))
      const middle = smoothstep(0.5, 0.38, y.sub(base).div(tall).sub(0.5).abs())
      out.w.assign(step(floor, y).mul(near).mul(middle).mul(smoothstep(gone, whole, away)).mul(float(wide / 2).div(half).pow(0.6)).mul(step(s2, this.amount)))
      return out
    })
    const kinds = splashes ? this.landing(placed(), { spot, lot, floor, near }) : { at: placed(), of: vec3(0) }
    const at = kinds.at.toVar()
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(at.xyz, 1)) as never
    const show = varying(at.w)
    const u = varying(side)
    const v = varying(end)
    const streak = u.mul(u).oneMinus().mul(smoothstep(0, 0.12, v)).mul(smoothstep(1, 0.35, v))
    const shape = splashes ? mix(streak, splash(u, v, varying(kinds.of)), step(varying(which), -0.5)) : streak
    mat.opacityNode = shape.mul(show).mul(0.5) as never
    // Rain is only seen for the light it catches, so it shows best under a street lamp and in a beam.
    const inWorld = cameraWorldMatrix.mul(vec4(at.xyz, 1)).xyz as Node<'vec3'>
    mat.colorNode = varying(this.world.lamplight.passing(inWorld)).mul(0.5).add(this.air) as never
    return mat
  }

  /** The same for a splash and a ring, on corners that have one. */
  private landing(streak: Node<'vec4'>, { spot, lot, floor, near }: { spot: Node<'vec4'>; lot: Float; floor: Float; near: Float }): { at: Node<'vec4'>; of: Node<'vec3'> } {
    const which = positionGeometry.z
    const wet = step(1, spot.w)
    const every = lot.mul(0.5).add(0.55)
    const beat = this.clock.div(every).add(lot.mul(31))
    const turn = beat.floor()
    const age = fract(beat).mul(every).div(mix(float(SPLASH), float(0.7), step(which, -1.5)))
    const roll = turn.mul(17).add(lot.mul(4096)).floor()
    const drift = vec2(hash(roll.add(11)), hash(roll.add(29))).sub(0.5).mul(0.6)
    const at = Fn(() => {
      const out = streak.toVar()
      const middle = vec3(spot.x.add(drift.x), floor, spot.z.add(drift.y))
      const view = cameraViewMatrix.mul(vec4(middle, 1)).xyz.toVar()
      const up = cameraViewMatrix.transformDirection(vec3(0, 1, 0))
      const right = cross(up, view.negate()).normalize()
      const live = step(age, 1).mul(near).mul(step(hash(roll), this.amount))
      const crown = vec4(view.add(right.mul(positionGeometry.x.mul(0.07))).add(up.mul(positionGeometry.y.mul(0.1))), live.mul(smoothstep(16, 6, view.length())))
      const wide = 0.24
      const flat = middle.add(vec3(positionGeometry.x.mul(wide), 0.012, positionGeometry.y.mul(2).sub(1).mul(wide)))
      const ring = vec4(cameraViewMatrix.mul(vec4(flat, 1)).xyz, live.mul(wet).mul(smoothstep(24, 9, view.length())))
      out.assign(mix(out, crown, step(which, -0.5)))
      out.assign(mix(out, ring, step(which, -1.5)))
      return out
    })()
    return { at, of: vec3(age, lot, step(which, -1.5)) as never }
  }

  /** `amount` is how hard it rains, and `air` the light in it. */
  update(dt: number, eye: THREE.Vector3, amount: number, air: THREE.Color, wind: THREE.Vector2, ride: Ride | null): void {
    const { last, pace } = this
    const moved = dt > 0 ? Math.hypot(eye.x - last.x, eye.y - last.y, eye.z - last.z) / dt : 0
    // A jump across town is not a gust of wind.
    if (moved < 70) {
      const k = 1 - Math.exp(-9 * dt)
      pace.value.x += ((eye.x - last.x) / Math.max(dt, 1e-3) - pace.value.x) * k
      pace.value.y += ((eye.y - last.y) / Math.max(dt, 1e-3) - pace.value.y) * k
      pace.value.z += ((eye.z - last.z) / Math.max(dt, 1e-3) - pace.value.z) * k
    } else pace.value.set(0, 0, 0)
    last.copy(eye)
    this.group.visible = amount > 0.01
    if (!this.group.visible) return
    this.clock.value = (this.clock.value + dt) % 900
    this.amount.value = amount
    this.slant.value.copy(wind)
    this.air.value.copy(air)
    if (ride?.roof) {
      this.cab.value.set(ride.x, ride.z, Math.sin(ride.heading), Math.cos(ride.heading))
      this.cabin.value.set(ride.roof.wide / 2, ride.roof.long / 2, ride.y + ride.roof.high)
    } else this.cab.value.set(1e6, 1e6, 0, 1)
    let left = LOOKUPS
    for (const curtain of this.curtains) left = this.draw(curtain, eye, left)
  }

  /** Bring in the columns that have come into reach, each in the place of one that has gone out of it. */
  private draw(curtain: (typeof this.curtains)[number], eye: THREE.Vector3, left: number): number {
    const { sort, spot, keys, at } = curtain
    const { step: every, across } = sort
    const [i0, j0] = [Math.floor(eye.x / every) - across / 2, Math.floor(eye.z / every) - across / 2]
    if (i0 !== at.i || j0 !== at.j) {
      at.i = i0
      at.j = j0
      curtain.behind = true
    }
    let changed = false
    const look = (i: number, j: number, slot: number, key: number) => {
      const roll = noise(key)
      const [x, z] = [(i + 0.15 + 0.7 * roll) * every, (j + 0.15 + 0.7 * noise(key + 7919)) * every]
      const { y, water } = this.world.topAt(x, z)
      spot.setXYZW(slot, x, y, z, Math.min(0.9995, noise(key + 104729)) + (water ? 1 : 0))
      keys[slot] = key
      changed = true
      left -= 1
    }
    const slotOf = (i: number, j: number) => (((i % across) + across) % across) * across + (((j % across) + across) % across)
    if (curtain.behind) {
      curtain.behind = false
      for (let i = i0; i < i0 + across; i++) {
        for (let j = j0; j < j0 + across; j++) {
          const key = (i + 8192) * 16384 + j + 8192
          const slot = slotOf(i, j)
          if (keys[slot] === key) continue
          if (left <= 0) {
            curtain.behind = true
            break
          }
          look(i, j, slot, key)
        }
      }
    }
    // Streets and roofs are still being built, so every column is asked again now and then.
    for (let n = 0; n < 6 && left > 0; n++) {
      curtain.turn = (curtain.turn + 1) % keys.length
      const key = keys[curtain.turn]
      if (key >= 0) look(Math.floor(key / 16384) - 8192, (key % 16384) - 8192, curtain.turn, key)
    }
    if (changed) spot.needsUpdate = true
    return left
  }
}

/** Drops thrown up in a crown, or a ring that spreads. `of` is its age, its lot, and 1 for a ring. */
function splash(u: Float, v: Float, of: Node<'vec3'>): Float {
  const [age, lot, flat] = [of.x, of.y, of.z]
  const fade = age.oneMinus().max(0)
  const bead = (dir: number, high: number) => {
    const at = vec2(age.mul(dir).mul(lot.mul(0.4).add(0.7)), age.mul(age.oneMinus()).mul(4 * high))
    return smoothstep(0.16, 0.03, vec2(u, v).sub(at).mul(vec2(0.7, 1)).length())
  }
  const foot = vec2(u, v.mul(3.2)).length()
  const crown = bead(-0.85, 0.75).add(bead(0.8, 0.6)).add(bead(0.12, 0.95)).add(smoothstep(0.16, 0.02, foot.sub(age.mul(0.75)).abs()).mul(0.8))
  const r = vec2(u, v.mul(2).sub(1)).length()
  const ring = smoothstep(0.13, 0.02, r.sub(age.mul(0.85)).abs()).add(smoothstep(0.1, 0.02, r.sub(age.mul(0.5)).abs()).mul(0.5))
  return mix(crown.mul(1.5), ring.mul(0.8), flat).mul(fade) as Float
}

/** Between 0 and 1, the same for the same whole number. */
function noise(n: number): number {
  let h = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
