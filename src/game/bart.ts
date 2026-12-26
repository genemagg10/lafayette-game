import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { mix, texture, uv, vec3 } from 'three/tsl'
import { BART_YEAR, buildConcourse, floorAt, roofed, within, type Concourse } from './concourse.ts'
import { Floor } from './floor.ts'
import { BART_COLUMN, Casts, LEDGE, SIDE, shutBanks, trace, type FreewayFile } from './freeway.ts'
import { MeshBuilder } from './geom.ts'
import { Guard } from './guard.ts'
import { Halos, dusk } from './halos.ts'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import type { Shine } from './lamplight.ts'
import { ballastMaterial, masonryMaterial, roomsLit } from './materials.ts'
import { UI_FONT } from './pieces.ts'
import type { Deck } from './shore.ts'
import type { Work } from './slices.ts'
import { Track, type Line } from './track.ts'
import { FENCE_TOP, fences, layFence, type Fence } from './trackside.ts'

/**
 * BART in the middle of the freeway: two tracks at the heights the laser survey found, the island
 * platform of Lafayette Station, and the trains that call there.
 */

/** BART's own broad gauge, five and a half feet. */
const GAUGE = 1.676
/** Top of the rail above the bed. */
const RAIL_TOP = 0.2
const CAR = 21.3
const CARS = 8
/** Metres a second between stations, and how hard a train brakes and pulls away. */
const CRUISE = 31
const BRAKE = 1.15
export const DWELL = 24
/** Seconds between trains going the same way. */
const HEADWAY = 170
/** How long the first trains have been under way as the game begins. */
const EAST = 84
const WEST = 40

/** How far a train's front has come `t` seconds after it set out, and its speed, if it calls at `stop`. */
function run(t: number, stop: number): [far: number, speed: number] {
  const ramp = CRUISE / BRAKE
  const slow = (CRUISE * ramp) / 2
  let left = t - (stop - slow) / CRUISE
  if (left < 0) return [t * CRUISE, CRUISE]
  if (left < ramp) return [stop - slow + CRUISE * left - (BRAKE * left * left) / 2, CRUISE - BRAKE * left]
  left -= ramp
  if (left < DWELL) return [stop, 0]
  left -= DWELL
  if (left < ramp) return [stop + (BRAKE * left * left) / 2, BRAKE * left]
  return [stop + slow + CRUISE * (left - ramp), CRUISE]
}

/** Rails, the live rail with its white cover, and the bed they lie in. */
function* layTracks(file: FreewayFile, height: Heightfield, casts: Casts, root: THREE.Group): Work {
  const { originX, originZ } = height
  const beds = new Map<string, { position: number[]; uv: number[]; normal: number[]; index: number[] }>()
  const lines = file.tracks.map(({ p }) => trace(p, originX, originZ))
  for (const [which, line] of lines.entries()) {
    const { x, y, z } = line
    const bridge = file.tracks[which].b
    const n = x.length
    // To the right of the way it runs, which is east.
    const way = x.map((_, k) => {
      const [a, b] = [Math.max(0, k - 1), Math.min(n - 1, k + 1)]
      const [dx, dz] = [x[b] - x[a], z[b] - z[a]]
      const len = Math.hypot(dx, dz) || 1
      return [-dz / len, dx / len]
    })
    const put = (k: number, across: number, up: number) => [x[k] + way[k][0] * across, y[k] + up, z[k] + way[k][1] * across]
    // The live rail runs on the side away from the platform.
    const live = which === 0 ? 1.5 : -1.5
    let along = 0
    for (let k = 1; k < n; k++) {
      const step = Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1])
      const cast = casts.at((x[k] + x[k - 1]) / 2, (z[k] + z[k - 1]) / 2)
      const bar = (from: number, to: number, low: number, high: number, steel: number, tone: number) => {
        const face = (a0: number, u0: number, a1: number, u1: number) => cast.quad(put(k - 1, a0, u0), put(k, a0, u0), put(k, a1, u1), put(k - 1, a1, u1), 1, 1, steel, 1, tone)
        face(to, low, to, high)
        face(to, high, from, high)
        face(from, high, from, low)
      }
      for (const side of [-1, 1]) bar((side * GAUGE) / 2 - 0.035, (side * GAUGE) / 2 + 0.035, 0.02, RAIL_TOP, 1, 1.25)
      bar(live - 0.1, live + 0.1, 0.16, 0.4, 0, 1.45)
      if (bridge[k] === '1' && bridge[k - 1] === '1') {
        // No stones on a bridge. The rails lie on two concrete sills.
        for (const side of [-1, 1]) bar((side * GAUGE) / 2 - 0.3, (side * GAUGE) / 2 + 0.3, -0.1, 0.05, 0, 0.95)
      } else {
        const key = `${Math.floor((x[k] - originX) / SIDE)},${Math.floor((z[k] - originZ) / SIDE)}`
        let bed = beds.get(key)
        if (!bed) beds.set(key, (bed = { position: [], uv: [], normal: [], index: [] }))
        const rows: [across: number, up: number][] = [[-3, -0.55], [-1.75, -0.02], [1.75, -0.02], [3, -0.55]]
        for (let r = 1; r < rows.length; r++) {
          const o = bed.position.length / 3
          for (const j of [r - 1, r]) {
            for (const [q, s] of [[k - 1, along], [k, along + step]]) {
              bed.position.push(...put(q, rows[j][0], rows[j][1]))
              bed.uv.push(rows[j][0], s)
              const lean = r === 1 ? -0.39 : r === 3 ? 0.39 : 0
              bed.normal.push(way[q][0] * lean, 0.92, way[q][1] * lean)
            }
          }
          bed.index.push(o, o + 2, o + 1, o + 1, o + 2, o + 3)
        }
      }
      along += step
      if (k % 60 === 0) yield
    }
  }
  const material = ballastMaterial()
  for (const bed of beds.values()) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bed.position, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(bed.normal, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(bed.uv, 2))
    geo.setIndex(bed.index)
    const mesh = new THREE.Mesh(geo, material)
    mesh.receiveShadow = true
    root.add(mesh)
    yield
  }
}

type Row = [x: number, y: number, z: number]

/** The stairs down to the hall: metres along the platform at the foot and at the top. */
const STAIRS: [foot: number, top: number][] = [[107, 94], [113.5, 126.5]]
/** Half a stair, and half with its walls. */
const FLIGHT = 1.3
const SHAFT = FLIGHT + 0.15

/** The platform between the tracks, with its canopy, benches, lamps and name. */
class Station {
  readonly root = new THREE.Group()
  readonly floor: Floor
  /** What lights the platform: tubes under the canopy and lamps down the open ends. */
  readonly shines: Shine[] = []
  readonly halos: Halos
  private readonly tubes: Row[] = []
  private readonly s: Line
  private readonly n: Line
  private readonly far: number[] = [0]
  private readonly wide: number
  /** Metres along the platform, and up from it. */
  private readonly canopy: { from: number; to: number; top: number }

  constructor(file: FreewayFile, height: Heightfield) {
    const { originX, originZ } = height
    const { platform } = file
    this.s = trace(platform.s, originX, originZ)
    this.n = trace(platform.n, originX, originZ)
    const { s, n, far } = this
    for (let k = 1; k < s.x.length; k++) far.push(far[k - 1] + Math.hypot(s.x[k] - s.x[k - 1], s.z[k] - s.z[k - 1]))
    this.wide = Math.hypot(s.x[0] - n.x[0], s.z[0] - n.z[0])
    this.canopy = { from: platform.roof[0], to: platform.roof[1], top: platform.top }
    const flat = this.build(platform.roof, platform.top)
    const count = s.x.length
    const [x, y, z] = [new Float32Array(count * 2), new Float32Array(count * 2), new Float32Array(count * 2)]
    const index: number[] = []
    for (let k = 0; k < count; k++) {
      ;[s, n].forEach((line, q) => {
        x[k * 2 + q] = line.x[k]
        y[k * 2 + q] = line.y[k]
        z[k * 2 + q] = line.z[k]
      })
      if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2 - 1, k * 2 + 1, k * 2)
    }
    const [x0, x1] = [Math.min(...x), Math.max(...x)]
    const [z0, z1] = [Math.min(...z), Math.max(...z)]
    this.floor = new Floor(x0, z0, x1 - x0, z1 - z0, x, y, z, new Uint16Array(index))
    this.halos = new Halos(this.tubes.length)
    for (const [x, y, z] of this.tubes) this.halos.put(x, y, z, 0.6, 0.95, 0.92, 0.82)
    this.halos.send()
    this.root.add(...flat, this.halos.mesh)
  }

  /** A length of bright tube, seen from below. */
  private tube(at: Row, reach: number, glow: number): void {
    const [x, y, z] = at
    this.tubes.push(at)
    this.shines.push({ x, y, z, color: [2.9 * glow, 2.8 * glow, 2.5 * glow], reach, kind: 'globe', since: BART_YEAR })
  }

  /** Whether a place is over one of the stairs. */
  open(x: number, z: number): boolean {
    return STAIRS.some(([foot, top]) => {
      const [a, b] = [this.spot(foot, 0.5, 0), this.spot(top, 0.5, 0)]
      const [ux, uz] = [b[0] - a[0], b[2] - a[2]]
      const len = Math.hypot(ux, uz)
      const along = ((x - a[0]) * ux + (z - a[2]) * uz) / len
      return along > 0 && along < len && Math.abs((x - a[0]) * uz - (z - a[2]) * ux) / len < SHAFT
    })
  }

  /** Where the stairs start in the hall below. */
  feet(): { c: number; t: number; up: number }[] {
    return STAIRS.map(([foot, top]) => {
      const [x, , z] = this.spot(foot, 0.5, 0)
      const [c, t] = within(x, z)
      return { c, t, up: Math.sign(top - foot) }
    })
  }

  /** Ramps to walk up, and walls either side of them. */
  climb(decks: Deck[], block: (poly: number[], top: number) => void): void {
    for (const [foot, top] of STAIRS) {
      const [a, b] = [this.spot(foot, 0.5, 0), this.spot(top, 0.5, 0)]
      const low = floorAt(within(a[0], a[2])[1])
      const [dx, dz] = [b[0] - a[0], b[2] - a[2]]
      decks.push({ x: (a[0] + b[0]) / 2, z: (a[2] + b[2]) / 2, w: SHAFT * 2, d: Math.hypot(dx, dz), y: (low + b[1]) / 2, turn: Math.atan2(dx, -dz), rise: b[1] - low })
      for (const side of [-1, 1]) {
        const at = (s: number, q: number) => {
          const [x, , z] = this.spot(s, 0.5 + (side * q) / this.wide, 0)
          return [x, z]
        }
        block([...at(foot, FLIGHT), ...at(top, FLIGHT), ...at(top, SHAFT), ...at(foot, SHAFT)], a[1] + 1)
      }
    }
  }

  /** Where the canopy keeps the rain off. */
  shelter(cover: (poly: number[], top: number) => void): void {
    const { from, to, top } = this.canopy
    const over = 0.45 / this.wide
    for (let i = 0; i < 10; i++) {
      const [a, b] = [i, i + 1].map((k) => from + ((to - from) * k) / 10)
      const corners = [this.spot(a, -over, top), this.spot(b, -over, top), this.spot(b, 1 + over, top), this.spot(a, 1 + over, top)]
      cover(corners.flatMap(([x, , z]) => [x, z]), corners[0][1] + 0.28)
    }
  }

  /** `along` in metres from the west end, `across` from 0 on the south edge to 1 on the north. */
  spot(along: number, across: number, up: number): Row {
    const { s, n, far } = this
    let k = 1
    while (k < far.length - 1 && far[k] < along) k++
    const t = (along - far[k - 1]) / (far[k] - far[k - 1])
    const on = (line: Line, axis: 'x' | 'y' | 'z') => line[axis][k - 1] + (line[axis][k] - line[axis][k - 1]) * t
    const mix = (axis: 'x' | 'y' | 'z') => on(s, axis) + (on(n, axis) - on(s, axis)) * across
    return [mix('x'), mix('y') + up, mix('z')]
  }

  private build(roof: [number, number], top: number): THREE.Mesh[] {
    const out = new MeshBuilder()
    const glow: number[] = []
    const { wide } = this
    const long = this.far[this.far.length - 1]
    const paint = (hex: number) => new THREE.Color(hex)
    const [slab, edge, yellow, black, steel, white, wood] = [0xb9b2a5, 0x9b958a, 0xe2b32c, 0x26282a, 0x5e676b, 0xdedbd2, 0x8a6a48].map(paint)
    const quad = (a: Row, b: Row, c: Row, d: Row, tone: THREE.Color) => {
      const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const len = Math.hypot(nx, ny, nz) || 1
      for (const p of [a, b, c, a, c, d]) out.vertex(...p, nx / len, ny / len, nz / len, 0, 0, tone)
    }
    /** A box square to the platform. `q` runs across it in metres from the south edge. */
    const box = (s0: number, s1: number, q0: number, q1: number, y0: number, y1: number, tone: THREE.Color, under = tone) => {
      const p = (s: number, q: number, y: number) => this.spot(s, q / wide, y)
      quad(p(s0, q0, y1), p(s1, q0, y1), p(s1, q1, y1), p(s0, q1, y1), tone)
      quad(p(s0, q1, y0), p(s1, q1, y0), p(s1, q0, y0), p(s0, q0, y0), under)
      quad(p(s0, q0, y0), p(s1, q0, y0), p(s1, q0, y1), p(s0, q0, y1), tone)
      quad(p(s1, q1, y0), p(s0, q1, y0), p(s0, q1, y1), p(s1, q1, y1), tone)
      quad(p(s0, q1, y0), p(s0, q0, y0), p(s0, q0, y1), p(s0, q1, y1), tone)
      quad(p(s1, q0, y0), p(s1, q1, y0), p(s1, q1, y1), p(s1, q0, y1), tone)
    }
    /** Something that shines downward. */
    const lit = (s0: number, s1: number, q0: number, q1: number, y: number) => {
      for (const [s, q] of [[s0, q1], [s1, q1], [s1, q0], [s0, q1], [s1, q0], [s0, q0]]) glow.push(...this.spot(s, q / wide, y))
    }
    // The slab oversails the wall below it, where the tracks run close.
    const holes = STAIRS.map(([a, b]) => [Math.min(a, b), Math.max(a, b)])
    const cuts = [...new Set([...Array.from({ length: Math.ceil(long / 7.1) }, (_, k) => k * 7.1), ...holes.flat(), long])].sort((a, b) => a - b)
    for (let k = 1; k < cuts.length; k++) {
      const [s, e] = [cuts[k - 1], cuts[k]]
      // Open over the stairs, whose walls go on up through it.
      const parts = holes.some(([a, b]) => s >= a && e <= b) ? [[0, wide / 2 - SHAFT], [wide / 2 + SHAFT, wide]] : [[0, wide]]
      for (const [q0, q1] of parts) {
        box(s, e, q0, q1, -0.24, 0, slab, edge)
        box(s, e, Math.max(0.75, q0), Math.min(wide - 0.75, q1), -1.9, -0.24, edge)
      }
      for (const q of [0, wide - 0.62]) quad(this.spot(s, q / wide, 0.006), this.spot(e, q / wide, 0.006), this.spot(e, (q + 0.62) / wide, 0.006), this.spot(s, (q + 0.62) / wide, 0.006), yellow)
    }
    // Black tiles where the doors stop.
    const first = (long - CARS * CAR) / 2
    for (let car = 0; car < CARS; car++) {
      for (const door of DOORS) {
        const s = first + car * CAR + door
        for (const q of [0, wide - 0.62]) quad(this.spot(s - 0.9, q / wide, 0.011), this.spot(s + 0.9, q / wide, 0.011), this.spot(s + 0.9, (q + 0.62) / wide, 0.011), this.spot(s - 0.9, (q + 0.62) / wide, 0.011), black)
      }
    }
    // The canopy reaches a little past both edges.
    const [r0, r1] = roof
    for (let s = r0; s < r1 - 0.1; s += (r1 - r0) / 10) {
      const e = s + (r1 - r0) / 10
      box(s, e, -0.45, wide + 0.45, top - 0.12, top + 0.28, white, wood)
      const m = (s + e) / 2
      for (const q of [1.27, wide - 1.27]) {
        box(s, e, q - 0.17, q + 0.17, top - 0.16, top - 0.1, white)
        lit(s + 0.4, e - 0.4, q - 0.12, q + 0.12, top - 0.165)
        this.tube(this.spot(m, q / wide, top - 0.3), 13, 0.62)
      }
      for (const q of [wide / 2 - 1.75, wide / 2 + 1.75]) box(m - 0.13, m + 0.13, q - 0.13, q + 0.13, 0, top - 0.12, steel)
      box(m - 0.1, m + 0.1, 0.3, wide - 0.3, top - 0.34, top - 0.12, steel)
    }
    // Two stairs down to the hall, behind waist-high walls, and the lift between them.
    for (const [foot, head] of STAIRS) {
      const way = Math.sign(head - foot)
      const [x, y, z] = this.spot(foot, 0.5, 0)
      const down = floorAt(within(x, z)[1]) - y
      const run = Math.abs(head - foot)
      const [a, b] = [Math.min(foot, head), Math.max(foot, head)]
      for (const q of [wide / 2 - SHAFT, wide / 2 + FLIGHT]) box(a, b, q, q + SHAFT - FLIGHT, down - 0.4, 1.08, edge)
      box(foot - 0.08, foot + 0.08, wide / 2 - SHAFT, wide / 2 + SHAFT, down + 4.3, 1.08, edge)
      const n = 41
      for (let i = 0; i < n; i++) {
        const [s, e] = [foot + (way * run * i) / n, foot + (way * run * (i + 1)) / n]
        const up = down + (-down * (i + 1)) / n
        box(Math.min(s, e), Math.max(s, e), wide / 2 - FLIGHT, wide / 2 + FLIGHT, up - 0.4, up, i % 2 ? slab : edge)
        box(way > 0 ? s : s - 0.05, way > 0 ? s + 0.05 : s, wide / 2 - FLIGHT, wide / 2 + FLIGHT, up, up + 0.004, yellow)
        // A steel rail on each wall.
        for (const q of [wide / 2 - FLIGHT + 0.06, wide / 2 + FLIGHT - 0.11]) box(Math.min(s, e), Math.max(s, e), q, q + 0.05, up + 0.86, up + 1.02, steel)
      }
    }
    const lift = (STAIRS[0][0] + STAIRS[1][0]) / 2
    box(lift - 1.2, lift + 1.2, wide / 2 - 1.1, wide / 2 + 1.1, -7.6, 2.7, steel)
    for (const q of [wide / 2 - 1.12, wide / 2 + 1.1]) for (const y of [0, floorAt(35) - this.spot(lift, 0.5, 0)[1]]) box(lift - 0.55, lift + 0.55, q, q + 0.02, y + 0.02, y + 2.15, white)
    // Benches back to back, and lamps down the open ends.
    for (const s of [r0 - 32, r0 - 14, r0 + 26, r1 - 26, r1 + 14, r1 + 32]) {
      for (const q of [wide / 2 - 0.55, wide / 2 + 0.05]) box(s - 1.1, s + 1.1, q, q + 0.5, 0.4, 0.47, wood)
      box(s - 1.1, s + 1.1, wide / 2 - 0.04, wide / 2 + 0.04, 0.47, 0.86, wood)
      for (const e of [-0.9, 0.9]) box(s + e - 0.05, s + e + 0.05, wide / 2 - 0.5, wide / 2 + 0.5, 0, 0.4, steel)
    }
    for (let s = 5; s < long - 2; s += 6.4) {
      if (s > r0 - 2 && s < r1 + 2) continue
      box(s - 0.06, s + 0.06, wide / 2 - 0.06, wide / 2 + 0.06, 0, 2.95, steel)
      box(s - 0.12, s + 0.12, wide / 2 - 0.75, wide / 2 + 0.75, 2.95, 3.05, steel)
      for (const q of [wide / 2 - 0.5, wide / 2 + 0.5]) lit(s - 0.09, s + 0.09, q - 0.2, q + 0.2, 2.945)
      this.tube(this.spot(s, 0.5, 2.9), 14, 1)
    }
    const body = new THREE.Mesh(out.geometry()!, masonryMaterial())
    body.castShadow = true
    body.receiveShadow = true
    const tubes = new THREE.BufferGeometry()
    tubes.setAttribute('position', new THREE.Float32BufferAttribute(glow, 3))
    const bright = new MeshBasicNodeMaterial()
    bright.colorNode = mix(vec3(0.5, 0.5, 0.48), vec3(3, 2.9, 2.6), dusk) as never
    return [body, new THREE.Mesh(tubes, bright), this.names(roof, top, wide, long)]
  }

  /** Lafayette, white on black, under the canopy and along the open ends. */
  private names(roof: [number, number], top: number, wide: number, long: number): THREE.Mesh {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 96
    const g = canvas.getContext('2d')!
    g.fillStyle = '#16191b'
    g.fillRect(0, 0, 512, 96)
    g.fillStyle = '#f3c32f'
    g.beginPath()
    g.arc(56, 48, 20, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#ffffff'
    g.font = `700 58px ${UI_FONT}`
    g.textBaseline = 'middle'
    g.fillText('Lafayette', 104, 52)
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    const position: number[] = []
    const uvs: number[] = []
    const normal: number[] = []
    const hang = (s: number, q: number, y: number) => {
      const [w, h] = [1.5, 0.56]
      for (const way of [1, -1]) {
        const at = (e: number, u: number) => this.spot(s + e * w * way, q / wide - (way * 0.03) / wide, y + u * h)
        const [a, b, c, d] = [at(-1, 0), at(1, 0), at(1, 1), at(-1, 1)]
        const [dx, dz] = [b[0] - a[0], b[2] - a[2]]
        const len = Math.hypot(dx, dz)
        for (const [p, u, v] of [[a, 0, 0], [b, 1, 0], [c, 1, 1], [a, 0, 0], [c, 1, 1], [d, 0, 1]] as [Row, number, number][]) {
          position.push(...p)
          uvs.push(u, v)
          normal.push(-dz / len, 0, dx / len)
        }
      }
    }
    for (let s = 12; s < long - 6; s += 19) {
      const covered = s > roof[0] + 2 && s < roof[1] - 2
      for (const q of covered ? [1.6, wide - 1.6] : [wide / 2 + 0.1]) hang(s, q, covered ? top - 0.95 : 2.1)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    const material = new MeshStandardNodeMaterial({ color: 0xffffff, map, roughness: 0.5 })
    material.emissiveNode = texture(map, uv()).rgb.mul(roomsLit).mul(0.7) as never
    return new THREE.Mesh(geo, material)
  }
}

/** Middles of the three doors on each side of a car, in metres from its end. */
const DOORS = [3.6, CAR / 2, CAR - 3.6]

/** Both sides of a car, its front, its back end and plain dark, on one sheet. The second canvas is what glows. */
function livery(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const make = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 2048
    canvas.height = 512
    return canvas.getContext('2d')!
  }
  const g = make()
  const e = make()
  e.fillStyle = '#000'
  e.fillRect(0, 0, 2048, 512)
  g.fillStyle = '#1b1e20'
  g.fillRect(0, 0, 2048, 512)
  const px = 2048 / (CAR - 0.6)
  /** Height above the skirt in metres, as a row of the sheet. */
  const row = (y: number) => 256 - (y / BODY_H) * 256
  const band = (c: string, y0: number, y1: number, x0 = 0, x1 = 2048) => {
    g.fillStyle = c
    g.fillRect(x0, row(y1), x1 - x0, row(y0) - row(y1))
  }
  const pane = (x0: number, x1: number, y0: number, y1: number, r = 7) => {
    for (const [c, tone] of [[g, '#1a2126'], [e, '#ffe2b0']] as const) {
      c.fillStyle = tone
      c.beginPath()
      c.roundRect(x0, row(y1), x1 - x0, row(y0) - row(y1), r)
      c.fill()
    }
  }
  band('#c9cdcf', 0, 2.62)
  band('#8c9296', 2.62, BODY_H)
  band('#0a4f96', 0.12, 0.72)
  band('#39a5dc', 0.72, 0.86)
  band('#20262a', 1.28, 2.28)
  g.fillStyle = 'rgba(0,0,0,0.12)'
  for (let k = 1; k < 9; k++) g.fillRect((k / 9) * 2048, row(2.62), 2, row(0) - row(2.62))
  const doors = DOORS.map((d) => (d - 0.3) * px)
  const half = 0.72 * px
  const stops = [10, ...doors.flatMap((d) => [d - half - 12, d + half + 12]), 2038]
  for (let k = 0; k < stops.length; k += 2) {
    const [a, b] = [stops[k], stops[k + 1]]
    const n = Math.max(1, Math.round((b - a) / 190))
    for (let i = 0; i < n; i++) pane(a + ((b - a) * i) / n + 6, a + ((b - a) * (i + 1)) / n - 6, 1.34, 2.22)
  }
  for (const d of doors) {
    band('#aeb4b8', 0.02, 2.5, d - half, d + half)
    band('#0a4f96', 0.12, 0.72, d - half, d + half)
    for (const s of [-1, 1]) pane(d + (s < 0 ? -half + 10 : 8), d + (s < 0 ? -8 : half - 10), 1.05, 2.3, 10)
    g.fillStyle = '#23282b'
    g.fillRect(d - 1.5, row(2.5), 3, row(0.02) - row(2.5))
    for (const s of [-half, half]) g.fillRect(d + s - 1.5, row(2.5), 3, row(0.02) - row(2.5))
  }
  // The front: a dark mask with a wide windscreen, two pairs of lamps, and where it is going.
  const [w, h] = [290, 256]
  g.fillStyle = '#d6dadc'
  g.fillRect(0, 256, w, h)
  g.fillStyle = '#0a4f96'
  g.fillRect(0, 256 + h * 0.8, w, h * 0.14)
  g.fillStyle = '#101416'
  g.beginPath()
  g.roundRect(18, 256 + 20, w - 36, h * 0.58, 26)
  g.fill()
  g.fillStyle = '#27343b'
  g.beginPath()
  g.roundRect(30, 256 + 54, w - 60, h * 0.38, 14)
  g.fill()
  for (const c of [g, e]) {
    c.fillStyle = '#ffb545'
    c.font = `700 24px ${UI_FONT}`
    c.textAlign = 'center'
    c.fillText('YELLOW LINE', w / 2, 256 + 46)
    c.fillStyle = '#fffbe8'
    for (const x of [34, w - 34]) {
      c.beginPath()
      c.ellipse(x, 256 + h * 0.71, 15, 9, 0, 0, Math.PI * 2)
      c.fill()
    }
  }
  // Where one car meets the next.
  g.fillStyle = '#aeb3b6'
  g.fillRect(300, 256, 290, 256)
  g.fillStyle = '#2a2f32'
  g.fillRect(400, 256 + 40, 90, 216)
  const [map, glow] = [new THREE.CanvasTexture(g.canvas), new THREE.CanvasTexture(e.canvas)]
  map.colorSpace = glow.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  return { map, glow }
}

/** Height of the body, from its skirt to the crown of the roof. */
const BODY_H = 3.02
const SKIRT = 0.3
/** Half the body, seen from the end: out from the middle, up from the rail. */
const HULL: [number, number][] = [[1.4, SKIRT], [1.52, 0.62], [1.6, 1.1], [1.6, 2.35], [1.5, 2.86], [1.24, 3.14], [0.7, 3.27], [0, SKIRT + BODY_H]]

/** One car, running towards -z, its middle at the origin and the rail at 0. */
function carGeometry(cab: boolean): THREE.BufferGeometry {
  const ring = [...HULL.map(([x, y]) => [x, y]), ...HULL.slice(0, -1).reverse().map(([x, y]) => [-x, y])]
  const back = (CAR - 0.6) / 2
  // A cab slims towards its nose.
  const stations: [z: number, wide: number, tall: number][] = cab ? [[back, 1, 1], [-back + 2.1, 1, 1], [-back + 0.7, 0.96, 0.985], [-back, 0.86, 0.95]] : [[back, 1, 1], [-back, 1, 1]]
  const position: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  const at = (k: number, [z, wide, tall]: [number, number, number]) => [ring[k][0] * wide, SKIRT + (ring[k][1] - SKIRT) * tall, z]
  for (let s = 0; s < stations.length; s++) {
    for (let k = 0; k < ring.length; k++) {
      position.push(...at(k, stations[s]))
      uvs.push(Math.min(1, Math.max(0, (back - stations[s][0]) / (2 * back))), 0.5 + ((ring[k][1] - SKIRT) / BODY_H) * 0.5)
    }
  }
  const n = ring.length
  for (let s = 1; s < stations.length; s++) {
    for (let k = 1; k < n; k++) {
      const [a, b, c, d] = [(s - 1) * n + k - 1, (s - 1) * n + k, s * n + k, s * n + k - 1]
      index.push(a, c, b, a, d, c)
    }
  }
  // Both ends, each from its own corner of the sheet.
  for (const [s, front] of [[0, false], [stations.length - 1, cab]] as const) {
    const o = position.length / 3
    for (let k = 0; k < n; k++) {
      position.push(...at(k, stations[s]))
      // Each end is read from outside.
      const u = ((s ? -1 : 1) * ring[k][0]) / 3.2 + 0.5
      const v = (ring[k][1] - SKIRT) / BODY_H
      uvs.push((front ? 0 : 300 / 2048) + (u * 290) / 2048, v * 0.5)
    }
    for (let k = 1; k < n - 1; k++) index.push(o, ...(s === 0 ? [o + k, o + k + 1] : [o + k + 1, o + k]))
  }
  const hull = new THREE.BufferGeometry()
  hull.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  hull.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  hull.setIndex(index)
  hull.computeVertexNormals()
  // Trucks and wheels, in the dark corner of the sheet.
  const dark = (geo: THREE.BufferGeometry) => {
    const map = geo.getAttribute('uv')
    for (let k = 0; k < map.count; k++) map.setXY(k, 0.6, 0.2)
    return geo
  }
  const parts = [hull]
  for (const z of [-7.4, 7.4]) {
    parts.push(dark(new THREE.BoxGeometry(2.3, 0.4, 3.1).translate(0, 0.42, z)))
    for (const e of [-1.05, 1.05]) for (const x of [-0.84, 0.84]) parts.push(dark(new THREE.CylinderGeometry(0.38, 0.38, 0.12, 14).rotateZ(Math.PI / 2).translate(x, 0.38, z + e)))
  }
  parts.push(dark(new THREE.BoxGeometry(2.4, 0.42, 9).translate(0, 0.32, 0)))
  return mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)))
}

/** What one stands on on a bridge: its faces that look up. */
function tops(shapes: FreewayFile['bart'], height: Heightfield): Floor {
  const { originX, originZ } = height
  const all: Line = { x: [], y: [], z: [] }
  const index: number[] = []
  for (const { v, t } of shapes) {
    const { x, y, z } = trace(v, originX, originZ)
    const from = all.x.length
    for (const axis of ['x', 'y', 'z'] as const) all[axis].push(...{ x, y, z }[axis])
    let at = 0
    const corner = t.map((step) => (at += step))
    for (let k = 0; k < corner.length; k += 3) {
      const [a, b, c] = corner.slice(k, k + 3)
      const [nx, ny, nz] = [[y, z], [z, x], [x, y]].map(([p, q]) => (p[b] - p[a]) * (q[c] - q[a]) - (q[b] - q[a]) * (p[c] - p[a]))
      if (ny > 0.7 * Math.hypot(nx, ny, nz)) index.push(from + a, from + b, from + c)
    }
  }
  const [z0, z1] = [Math.min(...all.z), Math.max(...all.z)]
  return new Floor(originX, z0, height.sizeX, z1 - z0, new Float32Array(all.x), new Float32Array(all.y), new Float32Array(all.z), new Uint32Array(index))
}

/** What the sound of a train depends on: how fast it goes, and where the nearest car of it is. */
export interface TrainNoise {
  distance: number
  speed: number
  x: number
  y: number
  z: number
}

export class Bart {
  readonly root = new THREE.Group()
  readonly station: Station
  /** The tops of its bridges. */
  readonly decks: Floor
  /** The fence on both sides of the tracks. */
  readonly guard = new Guard()
  private readonly fences: Fence[]
  /** Tracks by direction of travel: eastbound on the south side, westbound on the north. */
  private readonly tracks: Track[]
  private readonly stops: number[]
  private readonly cabs: Instances
  private readonly cars: Instances
  private readonly frame = new THREE.Object3D()
  private readonly fore = new THREE.Vector3()
  private readonly aft = new THREE.Vector3()
  private clock = 0
  /** The nearest moving train, for the ear. */
  noise: TrainNoise | null = null
  private readonly file: FreewayFile
  private readonly height: Heightfield

  constructor(file: FreewayFile, height: Heightfield) {
    this.file = file
    this.height = height
    this.root.name = 'bart'
    this.station = new Station(file, height)
    this.root.add(this.station.root)
    this.decks = tops(file.bart, height)
    this.fences = fences(file, height)
    for (const line of this.fences) this.guard.add(line, { inner: -0.04, outer: 0.04, top: FENCE_TOP }, () => false)
    const [south, north] = file.tracks.map(({ p }) => trace(p, height.originX, height.originZ))
    const flip = ({ x, y, z }: Line): Line => ({ x: [...x].reverse(), y: [...y].reverse(), z: [...z].reverse() })
    this.tracks = [new Track(south), new Track(flip(north))]
    // The middle of the train stops at the middle of the platform.
    const { s, n } = file.platform
    const [a, b] = [s, n].map((steps) => trace(steps, height.originX, height.originZ))
    const mid = (line: Line) => line.x.length >> 1
    this.stops = [a, b].map((line, way) => this.tracks[way].nearest(line.x[mid(line)], line.z[mid(line)]) + (CARS * CAR) / 2)
    const { map, glow } = livery()
    const material = new MeshStandardNodeMaterial({ color: 0xffffff, map, roughness: 0.38, metalness: 0.25 })
    material.emissiveNode = texture(glow, uv()).rgb.mul(roomsLit.mul(1.1).add(0.06)) as never
    const most = 2 * Math.ceil((this.tracks[0].length / CRUISE + DWELL + 60) / HEADWAY)
    this.cabs = new Instances(carGeometry(true), material, most * 2)
    this.cars = new Instances(carGeometry(false), material, most * (CARS - 2))
    for (const mesh of [this.cabs, this.cars]) {
      mesh.setUsage(THREE.DynamicDrawUsage)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      mesh.shown = 0
      this.root.add(mesh)
    }
    this.update(0, new THREE.Vector3())
  }

  /** Lay the tracks and what carries them, a piece at a time. */
  *build(structure: THREE.Material): Work {
    const casts = new Casts(this.height)
    yield* layTracks(this.file, this.height, casts, this.root)
    yield* layFence(this.fences, this.height, casts, this.root)
    yield* casts.shapes(this.file.bart)
    yield* casts.borders(this.file.rims, [LEDGE])
    casts.columns(this.file.cols, (r) => r >= BART_COLUMN)
    yield* casts.set(this.root, structure)
  }

  /** Height of the platform or a bridge at a place, or null. */
  at(x: number, z: number): number | null {
    return this.station.open(x, z) ? null : (this.station.floor.at(x, z) ?? this.decks.at(x, z))
  }

  /** Shut the banks under its bridges where there is no room to stand. */
  shut(block: (poly: number[], top: number) => void): Work {
    return shutBanks(this.file.bart, this.decks, this.height, block)
  }

  /** The hall under the tracks. Its ground stays when the rest of the station has not been built yet. */
  concourse(block: (poly: number[], top: number) => void, cover: (poly: number[], top: number) => void, decks: Deck[]): Concourse {
    this.station.climb(decks, block)
    this.station.shelter(cover)
    const made = buildConcourse(this.height, { stairs: this.station.feet(), shaft: SHAFT, block, cover, decks })
    this.root.add(made.hall)
    return made
  }

  /** Height of the ground over the hall, or null beside it. */
  over(x: number, z: number): number | null {
    return roofed(x, z) && !this.station.open(x, z) ? this.height.before(x, z) : null
  }

  /** Hurry the next eastbound train along, so that it is just braking for the platform. */
  summon(): void {
    const due = (this.stops[0] - (CRUISE * CRUISE) / BRAKE / 2) / CRUISE
    this.clock = Math.ceil(this.clock / HEADWAY) * HEADWAY + due - EAST
  }

  update(dt: number, ear: THREE.Vector3): void {
    this.clock += dt
    let [cabs, cars] = [0, 0]
    this.noise = null
    const { frame, fore, aft } = this
    this.tracks.forEach((track, way) => {
      const whole = (track.length + CARS * CAR) / CRUISE + CRUISE / BRAKE + DWELL
      for (let t = (this.clock + (way ? WEST : EAST)) % HEADWAY; t < whole; t += HEADWAY) {
        const [far, speed] = run(t, this.stops[way])
        for (let k = 0; k < CARS; k++) {
          const middle = far - (k + 0.5) * CAR
          if (middle < 8 || middle > track.length - 8) continue
          track.point(middle + 7.4, fore)
          track.point(middle - 7.4, aft)
          const [dx, dy, dz] = [fore.x - aft.x, fore.y - aft.y, fore.z - aft.z]
          frame.position.set((fore.x + aft.x) / 2, (fore.y + aft.y) / 2 + RAIL_TOP, (fore.z + aft.z) / 2)
          const rock = Math.min(1, speed / 20) * Math.sin(this.clock * 3.1 + k * 1.7) * 0.004
          frame.rotation.set(Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(-dx, -dz), rock, 'YXZ')
          // The last car is a cab too, facing the way it came.
          if (k === CARS - 1) {
            frame.rotation.y += Math.PI
            frame.rotation.x *= -1
          }
          frame.updateMatrix()
          if (k === 0 || k === CARS - 1) this.cabs.setMatrixAt(cabs++, frame.matrix)
          else this.cars.setMatrixAt(cars++, frame.matrix)
          const d = frame.position.distanceTo(ear)
          if (!this.noise || d < this.noise.distance) this.noise = { distance: d, speed, x: frame.position.x, y: frame.position.y, z: frame.position.z }
        }
      }
    })
    this.cabs.shown = cabs
    this.cars.shown = cars
    this.cabs.touch()
    this.cars.touch()
  }
}
