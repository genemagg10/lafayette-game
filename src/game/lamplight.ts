import * as THREE from 'three'
import { AnalyticLightNode, type Node, type NodeBuilder, type WebGPURenderer } from 'three/webgpu'
import { D_GGX, F_Schlick, If, V_GGX_SmithCorrelated, cameraPosition, float, mix, normalWorld, positionWorld, roughness, smoothstep, specularColorBlended, texture, uniform, vec2, vec3 } from 'three/tsl'
import { BART_YEAR, hallLight, inHall } from './concourse.ts'
import { ROOM_H, ROOM_W } from './facades.ts'
import type { Blockers, MeshBuilder } from './geom.ts'
import type { Heightfield } from './height.ts'
import type { Work } from './slices.ts'
import { WetMaterial, wetness } from './wet.ts'

/** Something that shines after dark. `y` is where the light itself is. */
export interface Shine {
  x: number
  y: number
  z: number
  /** Strength times color, linear. */
  color: readonly [number, number, number]
  /** Metres from which it no longer counts. */
  reach: number
  /** Over a road, longest along it; a globe, the same all round; or glass, which only shines outward. */
  kind: 'road' | 'globe' | 'glass'
  /** The way a road lamp's arm points, or the way glass faces. */
  heading?: number
  /** Square metres of glass. */
  size?: number
  /** The year it came, if it was not always there. */
  since?: number
  /** Only out for the holidays. */
  winter?: boolean
}

/** Squares the light is worked out in, and how many of them the fine sheet is across. A texel is a metre. */
const CELL = 32
const ACROSS = 8
const SPAN = CELL * ACROSS
/** What is worked out around a square to blur its edges. */
const RIM = 2
const WIDE = CELL + RIM * 2
/** Metres to a texel of the coarse sheet, which has all of town on it. */
const COARSE = 6
/** Heights are kept from here, because small numbers keep their fractions in half floats. */
const FLOOR = 200
/** The sheet of headlamps: texels across, and metres to each. */
const BEAMS = 128
const BEAM_STEP = 1.25
const BEAM_SPAN = BEAMS * BEAM_STEP
/** The brightest a coarse texel or a headlamp can be. */
const MOST = 8
/** Milliseconds a frame may spend on light it has not worked out before. */
const SPEND = 1.6

const half = THREE.DataUtils.toHalfFloat

type Vec3 = Node<'vec3'>
type Float = Node<'float'>

/** Where a material keeps the light it has gathered so far. */
interface Gathered {
  irradiance: { addAssign: (light: Vec3) => void }
  reflectedLight: { directSpecular: { addAssign: (light: Vec3) => void } }
}

/**
 * Every lamp and shop window in town as one light. What falls on each metre of ground is worked out
 * once, with the buildings in the way, and kept in a sheet around the camera. The shaders read from it how
 * much light there is and where it comes from, so a wall, a car and a face are lit from the right side by
 * hundreds of lamps for the price of one. A coarse sheet of the whole town takes over further out.
 */
export class Lamplight extends THREE.Light {
  /** 0 by day, 1 when everything is on. */
  readonly power = uniform(0)
  private readonly height: Heightfield
  private readonly blockers: Blockers
  private readonly shines: Shine[] = []
  /** Which of them reach each square. */
  private readonly reaching = new Map<number, number[]>()
  /** Finished squares: how much, and from where. Null where nothing reaches. */
  private readonly squares = new Map<number, Uint16Array | null>()

  /** Left half: red, green, blue on level ground, and the height of that ground. Right half: metres east and south to the light, its height, and how much of it comes from one side. */
  private readonly fine = new Uint16Array(SPAN * 2 * SPAN * 4)
  private readonly fineMap = sheet(this.fine, SPAN * 2, SPAN, THREE.HalfFloatType)
  private readonly corner = uniform(new THREE.Vector2(1e6, 1e6))
  private readonly at = { i: NaN, j: NaN }
  private stale = true

  private readonly cols: number
  private readonly rows: number
  private readonly sums: Float32Array
  private readonly coarse: Uint8Array
  private readonly coarseMap: THREE.DataTexture
  private spread = false

  private readonly beams = new Uint8Array(BEAMS * BEAMS * 4)
  private readonly beamMap = sheet(this.beams, BEAMS, BEAMS, THREE.UnsignedByteType)
  private readonly beamSum = new Float32Array(BEAMS * BEAMS * 4)
  private readonly beamCorner = uniform(new THREE.Vector2(1e6, 1e6))
  private readonly beamFloor = uniform(0)
  /** Rows of the sheet that hold something. */
  private lit: [number, number] = [BEAMS, -1]
  private readonly spare = new Float32Array(WIDE * WIDE * 12)
  private year = 2026
  private winter = false
  /** 1 once there is a station. */
  private readonly station = uniform(1)

  constructor(height: Heightfield, blockers: Blockers) {
    super(0xffffff, 1)
    this.name = 'lamplight'
    this.height = height
    this.blockers = blockers
    this.cols = Math.ceil(height.sizeX / COARSE)
    this.rows = Math.ceil(height.sizeZ / COARSE)
    this.sums = new Float32Array(this.cols * this.rows * 3)
    this.coarse = new Uint8Array(this.cols * this.rows * 4)
    this.coarseMap = sheet(this.coarse, this.cols, this.rows, THREE.UnsignedByteType)
  }

  /** Lamps that are there from the start, or came with a street that has just been built. */
  kindle(shines: Iterable<Shine>): void {
    for (const shine of shines) {
      const id = this.shines.push(shine) - 1
      const { x, z, reach } = shine
      for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
        for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
          const key = square(i, j)
          const list = this.reaching.get(key)
          if (list) list.push(id)
          else this.reaching.set(key, [id])
          this.squares.delete(key)
        }
      }
      this.scatter(shine)
    }
    this.spread = false
  }

  /** Walls went up or came down here, so work the light out again. */
  redo(west: number, north: number, east: number, south: number): void {
    for (let j = Math.floor((north - 40) / CELL); j <= Math.floor((south + 40) / CELL); j++) {
      for (let i = Math.floor((west - 40) / CELL); i <= Math.floor((east + 40) / CELL); i++) this.squares.delete(square(i, j))
    }
  }

  /** Other walls stand in another year, and some lamps are only there for part of it. */
  setTime(year: number, winter: boolean): void {
    this.squares.clear()
    if (year === this.year && winter === this.winter) return
    this.year = year
    this.winter = winter
    this.station.value = year < BART_YEAR ? 0 : 1
    this.sums.fill(0)
    for (const shine of this.shines) this.scatter(shine)
    this.spread = false
  }

  private ground(x: number, z: number): number {
    // The hall under the station was dug out of the ground, and lamps stand on what is over it.
    return this.height.before(x, z) ?? this.height.sample(x, z)
  }

  /** Give the coarse sheet its heights. */
  *prepare(): Work {
    const { cols, rows, height, coarse } = this
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const y = this.ground(height.originX + (i + 0.5) * COARSE, height.originZ + (j + 0.5) * COARSE)
        coarse[(j * cols + i) * 4 + 3] = Math.max(0, Math.min(255, y + 7 - 60))
      }
      if (j % 16 === 15) yield
    }
    this.spread = false
  }

  update(eye: THREE.Vector3, power: number): void {
    this.power.value = power
    if (power < 0.002) return
    if (!this.spread) this.pour()
    const [i0, j0] = [Math.round(eye.x / CELL) - ACROSS / 2, Math.round(eye.z / CELL) - ACROSS / 2]
    if (i0 !== this.at.i || j0 !== this.at.j) {
      this.at.i = i0
      this.at.j = j0
      this.stale = true
    }
    const until = performance.now() + SPEND
    for (const [i, j] of OUTWARD) {
      const key = square(i0 + i, j0 + j)
      if (this.squares.has(key)) continue
      if (this.squares.size > 900) this.squares.clear()
      this.squares.set(key, this.work(i0 + i, j0 + j))
      this.stale = true
      if (performance.now() > until) return
    }
    if (!this.stale) return
    this.stale = false
    for (let j = 0; j < ACROSS; j++) for (let i = 0; i < ACROSS; i++) this.paste(i, j, this.squares.get(square(i0 + i, j0 + j)) ?? null)
    this.corner.value.set(i0 * CELL, j0 * CELL)
    this.fineMap.needsUpdate = true
  }

  private paste(i: number, j: number, from: Uint16Array | null): void {
    const { fine } = this
    for (let r = 0; r < CELL; r++) {
      for (const side of [0, 1]) {
        const to = ((j * CELL + r) * SPAN * 2 + side * SPAN + i * CELL) * 4
        const start = (side * CELL + r) * CELL * 4
        if (from) fine.set(from.subarray(start, start + CELL * 4), to)
        else fine.fill(0, to, to + CELL * 4)
      }
    }
  }

  /** Light on one square, with whatever stands in its way. */
  private work(i: number, j: number): Uint16Array | null {
    const ids = this.reaching.get(square(i, j))
    if (!ids) return null
    const [x0, z0] = [i * CELL - RIM + 0.5, j * CELL - RIM + 0.5]
    const sum = this.spare.fill(0)
    const ground = new Float32Array(WIDE * WIDE)
    for (let r = 0, k = 0; r < WIDE; r++) for (let c = 0; c < WIDE; c++) ground[k++] = this.ground(x0 + c, z0 + r)
    // Walls can stand between a texel and a lamp that is well outside the square.
    const far = 30
    const size = WIDE + far * 2
    const roofs = this.blockers.roofs(x0 - far - 0.5, z0 - far - 0.5, size)
    for (const id of ids) if (this.there(this.shines[id])) this.cast(this.shines[id], x0, z0, ground, roofs, size, far, sum)
    const out = new Uint16Array(CELL * CELL * 8)
    for (let r = 0; r < CELL; r++) {
      for (let c = 0; c < CELL; c++) {
        const k = (r + RIM) * WIDE + c + RIM
        let [red, green, blue, share] = [0, 0, 0, 0]
        // The middle counts four times, its sides twice and its corners once. What is under a roof does not count.
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const n = k + dr * WIDE + dc
            if (roofs[(r + RIM + far + dr) * size + c + RIM + far + dc] > ground[n] + 1) continue
            const w = (dr ? 1 : 2) * (dc ? 1 : 2)
            red += sum[n * 12] * w
            green += sum[n * 12 + 1] * w
            blue += sum[n * 12 + 2] * w
            share += w
          }
        }
        const o = (r * CELL + c) * 4
        if (share > 0) {
          out[o] = half(red / share)
          out[o + 1] = half(green / share)
          out[o + 2] = half(blue / share)
        }
        out[o + 3] = half(ground[k] - FLOOR)
        const p = CELL * CELL * 4 + o
        const [weight, all] = [sum[k * 12 + 6], sum[k * 12 + 10]]
        if (weight > 0) {
          out[p] = half(sum[k * 12 + 3] / weight)
          out[p + 1] = half(sum[k * 12 + 4] / weight)
          out[p + 2] = half(sum[k * 12 + 5] / weight - FLOOR)
        } else out[p + 2] = half(ground[k] + 5 - FLOOR)
        out[p + 3] = half(all > 0 ? Math.min(1, Math.hypot(sum[k * 12 + 7], sum[k * 12 + 8], sum[k * 12 + 9]) / all) : 1)
      }
    }
    return out
  }

  /** Add one lamp to a square. Per texel: color, where from times weight, weight, direction times strength, strength. */
  private cast(shine: Shine, x0: number, z0: number, ground: Float32Array, roofs: Float32Array, size: number, far: number, sum: Float32Array): void {
    const { x, y, z, reach, color } = shine
    const [c0, c1] = [Math.max(0, Math.ceil(x - reach - x0)), Math.min(WIDE - 1, Math.floor(x + reach - x0))]
    const [r0, r1] = [Math.max(0, Math.ceil(z - reach - z0)), Math.min(WIDE - 1, Math.floor(z + reach - z0))]
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const k = r * WIDE + c
        const [dx, dy, dz] = [x - x0 - c, y - ground[k], z - z0 - r]
        const strength = falls(shine, dx, dy, dz)
        if (strength < 0.003) continue
        const seen = shine.kind === 'glass' || open(roofs, size, c + far, r + far, ground[k] + 0.3, dx, dy - 0.3, dz) ? 1 : 0
        const d = Math.hypot(dx, dy, dz)
        const o = k * 12
        const level = (strength * seen * Math.max(0, dy)) / d
        sum[o] += level * color[0]
        sum[o + 1] += level * color[1]
        sum[o + 2] += level * color[2]
        // A texel in the shade still has to know where its neighbors' light comes from.
        const weight = strength * (seen || 0.001)
        sum[o + 3] += dx * weight
        sum[o + 4] += dz * weight
        sum[o + 5] += y * weight
        sum[o + 6] += weight
        sum[o + 7] += (dx / d) * weight
        sum[o + 8] += (dy / d) * weight
        sum[o + 9] += (dz / d) * weight
        sum[o + 10] += weight
      }
    }
  }

  private there({ since = 0, winter = false }: Shine): boolean {
    return since <= this.year && (this.winter || !winter)
  }

  /** The same on the coarse sheet, through walls. Nobody can tell from up there. */
  private scatter(shine: Shine): void {
    if (!this.there(shine)) return
    const { height, cols, rows, sums } = this
    const { x, y, z, reach, color } = shine
    const [px, pz] = [(x - height.originX) / COARSE - 0.5, (z - height.originZ) / COARSE - 0.5]
    const span = reach / COARSE
    for (let j = Math.max(0, Math.ceil(pz - span)); j <= Math.min(rows - 1, Math.floor(pz + span)); j++) {
      for (let i = Math.max(0, Math.ceil(px - span)); i <= Math.min(cols - 1, Math.floor(px + span)); i++) {
        const k = j * cols + i
        const [dx, dz] = [(px - i) * COARSE, (pz - j) * COARSE]
        const dy = y - this.ground(x - dx, z - dz)
        const strength = falls(shine, dx, dy, dz)
        if (strength < 0.003 || dy <= 0) continue
        const level = (strength * dy) / Math.hypot(dx, dy, dz)
        for (let n = 0; n < 3; n++) sums[k * 3 + n] += level * color[n]
      }
    }
  }

  /** How well lit the streets around a place are. About 1 where there are lamps on both sides. */
  around(x: number, z: number): number {
    const { height, cols, rows, sums } = this
    if (this.station.value && inHall(x, z)) return 1
    const [i, j] = [Math.floor((x - height.originX) / COARSE), Math.floor((z - height.originZ) / COARSE)]
    let [all, n] = [0, 0]
    for (let r = Math.max(0, j - 4); r <= Math.min(rows - 1, j + 4); r++) {
      for (let c = Math.max(0, i - 4); c <= Math.min(cols - 1, i + 4); c++) {
        all += Math.min(3, sums[(r * cols + c) * 3 + 1])
        n += 1
      }
    }
    return n ? all / n : 0
  }

  private pour(): void {
    const { sums, coarse } = this
    this.spread = true
    for (let k = 0, n = sums.length / 3; k < n; k++) {
      const dark = sums[k * 3] === 0
      if (dark && coarse[k * 4] === 0) continue
      for (let c = 0; c < 3; c++) coarse[k * 4 + c] = dark ? 0 : pack(sums[k * 3 + c])
    }
    this.coarseMap.needsUpdate = true
  }

  /** Start this frame's headlamps, around the camera. */
  begin(eye: THREE.Vector3): void {
    const step = BEAM_STEP
    const [x, z] = [Math.round(eye.x / step) * step - BEAM_SPAN / 2, Math.round(eye.z / step) * step - BEAM_SPAN / 2]
    this.beamCorner.value.set(x, z)
    this.beamFloor.value = this.height.sample(eye.x, eye.z) - 32
    if (this.lit[1] >= 0) this.beamSum.fill(0, this.lit[0] * BEAMS * 4, (this.lit[1] + 1) * BEAMS * 4)
  }

  /** Low beams of whatever has its nose at `x, z`: wider and weaker further on, and nothing above the hood. */
  beam(x: number, y: number, z: number, heading: number, power = 1, long = 34): void {
    const { beamSum } = this
    const corner = this.beamCorner.value
    const [sin, cos] = [Math.sin(heading), -Math.cos(heading)]
    const [mx, mz] = [x + sin * long * 0.5, z + cos * long * 0.5]
    const [cx, cz] = [(mx - corner.x) / BEAM_STEP, (mz - corner.y) / BEAM_STEP]
    const box = (long * 0.5 * Math.max(Math.abs(sin), Math.abs(cos)) + 7) / BEAM_STEP
    const [i0, i1] = [Math.max(1, Math.ceil(cx - box)), Math.min(BEAMS - 2, Math.floor(cx + box))]
    const [j0, j1] = [Math.max(1, Math.ceil(cz - box)), Math.min(BEAMS - 2, Math.floor(cz + box))]
    if (i0 > i1 || j0 > j1) return
    this.span[0] = Math.min(this.span[0], j0)
    this.span[1] = Math.max(this.span[1], j1)
    const floor = y - this.beamFloor.value
    for (let j = j0; j <= j1; j++) {
      const dz = corner.y + (j + 0.5) * BEAM_STEP - z
      for (let i = i0; i <= i1; i++) {
        const dx = corner.x + (i + 0.5) * BEAM_STEP - x
        const ahead = dx * sin + dz * cos
        if (ahead < -0.5 || ahead > long) continue
        const side = (dx * cos - dz * sin) / (1.25 + ahead * 0.2)
        const across = 1 - side * side * 0.45
        if (across <= 0) continue
        const near = Math.min(1, (ahead + 0.5) / 2.6)
        const left = 1 - ahead / long
        const e = power * near * left * left * across * across * (1.6 + 1.3 / (1 + ((ahead - 7) / 6) ** 2))
        const k = (j * BEAMS + i) * 4
        beamSum[k] += e
        beamSum[k + 1] += e * sin
        beamSum[k + 2] += e * cos
        beamSum[k + 3] += e * floor
      }
    }
  }

  private span: [number, number] = [BEAMS, -1]

  /** Send them to the graphics card. */
  send(): void {
    const { beams, beamSum, lit, span } = this
    const [from, to] = [Math.min(lit[0], span[0]), Math.max(lit[1], span[1])]
    if (to < 0) return
    for (let k = from * BEAMS * 4; k < (to + 1) * BEAMS * 4; k += 4) {
      const e = beamSum[k]
      if (e < 0.002) {
        beams[k] = 0
        beams[k + 1] = beams[k + 2] = 128
        continue
      }
      beams[k] = pack(e)
      beams[k + 1] = 127.5 + (beamSum[k + 1] / e) * 127
      beams[k + 2] = 127.5 + (beamSum[k + 2] / e) * 127
      beams[k + 3] = Math.max(0, Math.min(255, (beamSum[k + 3] / e) * 4))
    }
    this.lit = span
    this.span = [BEAMS, -1]
    this.beamMap.needsUpdate = true
  }

  /** The light that passes a point in the air, for rain to catch. */
  passing(p: Vec3): Vec3 {
    const uv = p.xz.sub(this.corner).div(SPAN)
    const level = texture(this.fineMap, vec2(uv.x.mul(0.5), uv.y)).level(float(0))
    const from = texture(this.fineMap, vec2(uv.x.mul(0.5).add(0.5), uv.y)).level(float(0))
    const tall = from.z.sub(level.w).max(0.5)
    const v = vec3(from.x, from.z.sub(p.y.sub(FLOOR)), from.y)
    const d2 = v.dot(v).add(0.6)
    const r2 = from.xy.dot(from.xy).add(tall.mul(tall)).add(0.6)
    const under = smoothstep(-0.5, 0.2, v.y.div(d2.sqrt()))
    const rim = uv.min(uv.oneMinus())
    const lamps = level.rgb.div(tall.div(r2.sqrt()).max(0.09)).mul(r2.div(d2).min(6)).mul(under).mul(smoothstep(0.004, 0.11, rim.x.min(rim.y)))
    const lane = p.xz.sub(this.beamCorner).div(BEAM_SPAN)
    const side = lane.min(lane.oneMinus())
    const beam = texture(this.beamMap, lane).level(float(0))
    const high = p.y.sub(beam.w.mul(63.75).add(this.beamFloor))
    const lit = beam.x.mul(beam.x).mul(MOST).mul(smoothstep(2.2, 0.6, high)).mul(smoothstep(0.004, 0.02, side.x.min(side.y)))
    return lamps.add(vec3(1, 0.95, 0.85).mul(lit)).mul(this.power) as Vec3
  }

  /** Give the point being shaded what falls on it, and its shine. On `wet` ground lamps leave streaks instead, which glints.ts sees to. */
  fall({ irradiance, reflectedLight }: Gathered, wet: boolean): void {
    const { power, height } = this
    If(power.greaterThan(0.002), () => {
      const [p, n] = [positionWorld, normalWorld]
      const sum = vec3(0).toVar()
      const shine = vec3(0).toVar()
      const eye = cameraPosition.sub(p).normalize().toVar()
      // Read a wall's light just in front of it. Behind it is somebody's shop.
      const at = p.xz.add(n.xz.mul(0.8)).toVar()
      const uv = at.sub(this.corner).div(SPAN).toVar()
      const rim = uv.min(uv.oneMinus())
      const inner = smoothstep(0.004, 0.11, rim.x.min(rim.y)).toVar()
      If(inner.greaterThan(0), () => {
        const level = texture(this.fineMap, vec2(uv.x.mul(0.5), uv.y)).level(float(0)).toVar()
        const from = texture(this.fineMap, vec2(uv.x.mul(0.5).add(0.5), uv.y)).level(float(0)).toVar()
        // The light is this far up and across, seen from the ground and seen from here.
        const tall = from.z.sub(level.w).max(0.5)
        const v = vec3(from.x, from.z.sub(p.y.sub(FLOOR)), from.y)
        const across = from.xy.dot(from.xy)
        const d2 = v.dot(v).add(0.6)
        const r2 = across.add(tall.mul(tall)).add(0.6)
        const lift = tall.div(r2.sqrt()).max(0.09)
        const way = v.div(d2.sqrt()).toVar()
        const under = smoothstep(-0.62, 0.12, way.y)
        const full = level.rgb.div(lift).mul(r2.div(d2).min(5)).mul(under).mul(inner).toVar()
        const facing = n.dot(way).max(0)
        const around = lift.mul(n.y.mul(0.5).add(0.5)).add(n.y.abs().oneMinus().mul(0.28))
        sum.addAssign(full.mul(mix(around, facing, from.w)).add(level.rgb.mul(0.09).mul(under).mul(inner)))
        shine.addAssign(gloss(full.mul(from.w), way, eye))
      })
      If(inner.lessThan(1), () => {
        const far = texture(this.coarseMap, at.sub(vec2(height.originX, height.originZ)).div(vec2(this.cols * COARSE, this.rows * COARSE))).level(float(0)).toVar()
        const under = smoothstep(1.5, -2.5, p.y.sub(far.w.mul(255).add(60)))
        sum.addAssign(far.rgb.mul(far.rgb).mul(MOST).mul(n.y.mul(0.45).add(0.55).max(0.2)).mul(under).mul(inner.oneMinus()))
      })
      const lane = p.xz.add(n.xz.mul(0.4)).sub(this.beamCorner).div(BEAM_SPAN).toVar()
      const side = lane.min(lane.oneMinus())
      If(side.x.min(side.y).greaterThan(0.004), () => {
        const beam = texture(this.beamMap, lane).level(float(0)).toVar()
        const toward = beam.yz.mul(2).sub(1.004).toVar()
        const high = p.y.sub(beam.w.mul(63.75).add(this.beamFloor))
        const onto = n.xz.dot(toward).negate().max(0)
        const cut = smoothstep(3.4, 0.7, high).mul(0.75).add(smoothstep(1.3, 0.6, high).mul(0.25)).mul(smoothstep(-2, -0.8, high))
        const light = vec3(1, 0.95, 0.85).mul(beam.x.mul(beam.x).mul(MOST)).mul(cut).toVar()
        sum.addAssign(light.mul(n.y.max(0).mul(0.9).add(onto.mul(2.1))))
        // Where the beams of two cars meet head on, there is no one way the light comes from.
        const one = smoothstep(0.35, 0.8, toward.length())
        shine.addAssign(gloss(light.mul(2).mul(one), vec3(toward.x.negate(), 0.05, toward.y.negate()).normalize(), eye))
      })
      sum.addAssign(hallLight(p, n).mul(this.station))
      irradiance.addAssign(sum.mul(power))
      reflectedLight.directSpecular.addAssign(shine.mul(wet ? power.mul(smoothstep(0, 0.4, wetness).oneMinus()) : power))
    })
  }
}

/** What a surface throws back at the eye of light that comes from `way`. On a wet street it makes long streaks. */
function gloss(light: Vec3, way: Vec3, eye: Vec3): Vec3 {
  const n = normalWorld
  const half = way.add(eye).normalize()
  // A lamp is never a point, so nothing is a perfect mirror to it.
  const alpha = roughness.max(0.16).pow(2)
  const [dotNL, dotNV] = [n.dot(way).clamp(), n.dot(eye).abs().max(0.02)]
  const spread = D_GGX({ alpha, dotNH: n.dot(half).clamp() }) as unknown as Float
  const seen = V_GGX_SmithCorrelated({ alpha, dotNL, dotNV }) as unknown as Float
  return light.mul(dotNL.mul(spread).mul(seen)).mul(F_Schlick({ f0: specularColorBlended, f90: float(1), dotVH: eye.dot(half).clamp() }) as unknown as Vec3)
}

/** Squares of the sheet from the middle out. */
const OUTWARD = Array.from({ length: ACROSS * ACROSS }, (_, k) => [k % ACROSS, Math.floor(k / ACROSS)] as const).sort(
  (a, b) => Math.hypot(a[0] - 3.5, a[1] - 3.5) - Math.hypot(b[0] - 3.5, b[1] - 3.5),
)

const square = (i: number, j: number) => (i + 4096) * 8192 + j + 4096
const pack = (level: number) => Math.min(255, Math.round(Math.sqrt(level / MOST) * 255))

function sheet(data: Uint8Array | Uint16Array, width: number, height: number, type: THREE.TextureDataType): THREE.DataTexture {
  const tex = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, width, height, THREE.RGBAFormat, type)
  tex.magFilter = tex.minFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

/** How strong a lamp is at the far end of a vector to it, for a surface that faces it. 1 is right under a street lamp. */
function falls({ kind, reach, heading = 0, size = 1 }: Shine, dx: number, dy: number, dz: number): number {
  const flat = dx * dx + dz * dz
  if (flat > reach * reach) return 0
  const edge = 1 - flat / (reach * reach)
  const d2 = flat + dy * dy
  if (kind === 'glass') {
    // Outward is along the heading, and the vector points back at the glass.
    const out = -(dx * Math.sin(heading) - dz * Math.cos(heading))
    if (out <= 0.05) return 0
    return ((size * out) / Math.sqrt(d2) / (d2 + size * 0.5)) * edge
  }
  if (dy <= 0.2) return 0
  const lift = dy / Math.sqrt(d2)
  if (kind === 'globe') return (dy * dy * edge) / (d2 + 0.5)
  // Lenses throw most of the light up and down the road, and keep it even until it drops off.
  const across = dx * Math.sin(heading) - dz * Math.cos(heading)
  const along = dx * Math.cos(heading) + dz * Math.sin(heading)
  const [a, b] = [along / 13.5, across / 8.5]
  const rho = a * a + b * b
  return ((0.72 + 0.42 / (1 + flat / 14)) * edge) / (1 + rho * rho) / Math.max(0.16, lift)
}

/** Whether nothing stands between a texel and a lamp. */
function open(roofs: Float32Array, size: number, c: number, r: number, y: number, dx: number, dy: number, dz: number): boolean {
  const steps = Math.floor(Math.hypot(dx, dz))
  for (let s = 0; s < steps; s++) {
    const t = (s + 0.4) / (steps + 0.4)
    const roof = roofs[Math.round(r + dz * t) * size + Math.round(c + dx * t)]
    if (roof > y + dy * t + 0.2) return false
  }
  return true
}

/** Shop windows light the sidewalk. Panes next to each other count as one. */
export function throughGlass({ pos, nor, uv, col }: MeshBuilder, ground: (x: number, z: number) => number): Iterable<Shine> {
  const found = new Map<string, { at: [number, number, number]; nx: number; nz: number; size: number }>()
  for (let t = 0; t < pos.length; t += 9) {
    const [nx, nz] = [nor[t], nor[t + 2]]
    if (Math.abs(nor[t + 1]) > 0.5) continue
    const at = [0, 1, 2].map((k) => (pos[t + k] + pos[t + 3 + k] + pos[t + 6 + k]) / 3) as [number, number, number]
    if (at[1] > ground(at[0], at[2]) + 5.5) continue
    if (col[t + 1] > 0.5) {
      // Upstairs every other room is dark. The shader draws the same lots.
      const u = (t / 9) * 6
      const cell = Math.floor((uv[u] + uv[u + 2] + uv[u + 4]) / 3 / ROOM_W) * 0.731 + Math.floor((uv[u + 1] + uv[u + 3] + uv[u + 5]) / 3 / ROOM_H) * 0.387
      const seed = (((cell + col[t] * 7.7) % 1) + 1) % 1
      if ((seed * 9.1) % 1 > 0.5) continue
    }
    const [a, b] = [[0, 1, 2].map((k) => pos[t + 3 + k] - pos[t + k]), [0, 1, 2].map((k) => pos[t + 6 + k] - pos[t + k])]
    const size = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) / 2
    if (size < 0.02) continue
    const key = [at[0] / 2.4, at[1] / 3, at[2] / 2.4, Math.atan2(nx, -nz) * 2].map(Math.round).join()
    const pane = found.get(key)
    if (!pane) {
      found.set(key, { at, nx, nz, size })
      continue
    }
    const all = pane.size + size
    for (let k = 0; k < 3; k++) pane.at[k] = (pane.at[k] * pane.size + at[k] * size) / all
    pane.size = all
  }
  return [...found.values()].map(({ at: [x, y, z], nx, nz, size }) => ({ x, y, z, color: WINDOW, reach: 11, kind: 'glass', heading: Math.atan2(nx, -nz), size }))
}

const WINDOW = [2.7, 1.8, 0.98] as const

class LamplightNode extends AnalyticLightNode<Lamplight> {
  static get type(): string {
    return 'LamplightNode'
  }

  setup(builder: NodeBuilder): undefined {
    this.light!.fall(builder.context as unknown as Gathered, (builder as unknown as { material: unknown }).material instanceof WetMaterial)
    return undefined
  }
}

/** A new renderer has to be told how this light works before it draws anything. */
export function teachLamplight(renderer: WebGPURenderer): void {
  renderer.library.addLight(LamplightNode as never, Lamplight as never)
}
