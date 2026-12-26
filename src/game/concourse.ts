import * as THREE from 'three'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'
import { cos, float, mix, sign, smoothstep, texture, uv, vec3 } from 'three/tsl'
import { MeshBuilder } from './geom.ts'
import { groundMaterial } from './ground.ts'
import type { Heightfield } from './height.ts'
import { hash01 } from './math.ts'
import { masonryMaterial } from './materials.ts'
import { UI_FONT } from './pieces.ts'
import type { Deck } from './shore.ts'

/**
 * The way into Lafayette Station: a hall that runs under the freeway from the bus stops on the north side to
 * the steps down towards town. The laser scan shows both mouths of it and the open map the two rows of fare
 * gates. The three mosaic columns are Helen Webber's; the pictures on them here are our own, and so are the
 * fittings. The survey has no ground under a road, so the hall is dug out of it here.
 */

/** When trains first called at Lafayette. */
export const BART_YEAR = 1973

/** Everything is placed by metres along the freeway, `c`, and through the hall from north to south, `t`. */
const FROM = [30.6, -613]
const THROUGH = [0.17, 0.985]
const ALONG = [0.955, -0.295]

export function spot(c: number, t: number): [x: number, z: number] {
  return [FROM[0] + ALONG[0] * c + THROUGH[0] * t, FROM[1] + ALONG[1] * c + THROUGH[1] * t]
}

export function within(x: number, z: number): [c: number, t: number] {
  const [dx, dz] = [x - FROM[0], z - FROM[1]]
  const area = ALONG[0] * THROUGH[1] - ALONG[1] * THROUGH[0]
  return [(dx * THROUGH[1] - dz * THROUGH[0]) / area, (dz * ALONG[0] - dx * ALONG[1]) / area]
}

/** The two mouths, where the road's edge is, and half the width of the hall. */
export const NORTH = 1.6
export const SOUTH = 72.6
export const HALF = 8
const TALL = 4.3
/** The mouths are lower and narrower than the hall. */
const DOOR = { half: 6.4, tall: 3.3 }
/** From the court in front of the south door the steps go down to the lot. */
const STEPS = { from: 79.4, to: 90, foot: 101.75 }
/** Half as wide again as the hall, for the stairs up to the platform. */
const ARMS = { from: 29, to: 42, half: 17.5 }

/** It falls a little towards town, and in front of the north door down to the street. */
export const floorAt = (t: number) => 107.04 - Math.max(0, Math.min(SOUTH, t) - NORTH) * 0.0125 - Math.max(0, -1 - t) * 0.0165

/**
 * What the lamps in the ceiling give to a point at `p` that faces `n`. The town's own lamplight is kept on
 * the ground above, so the hall brings its light along. It spills out of both doors.
 */
export function hallLight(p: Node<'vec3'>, n: Node<'vec3'>): Node<'vec3'> {
  const [dx, dz] = [p.x.sub(FROM[0]), p.z.sub(FROM[1])]
  const area = ALONG[0] * THROUGH[1] - ALONG[1] * THROUGH[0]
  const c = dx.mul(THROUGH[1] / area).sub(dz.mul(THROUGH[0] / area))
  const t = dz.mul(ALONG[0] / area).sub(dx.mul(ALONG[1] / area))
  const high = p.y.sub(float(floorAt(NORTH)).sub(t.clamp(NORTH, SOUTH).sub(NORTH).mul(0.0125)))
  const out = t.sub(SOUTH).max(float(NORTH).sub(t)).max(0)
  // The wings with the stairs are wider than the rest.
  const half = mix(HALF + 0.6, ARMS.half + 0.6, smoothstep(ARMS.from - 1.5, ARMS.from, t).mul(smoothstep(ARMS.to + 1.5, ARMS.to, t)))
  const inside = smoothstep(half.add(1), half, c.abs())
  // Past a door it fans out, and what looks away from the door gets only what the paving sends back.
  const past = smoothstep(0, 0.3, out)
  const spread = c.abs().sub(out.mul(0.8))
  const back = n.x.mul(THROUGH[0]).add(n.z.mul(THROUGH[1])).mul(sign(float((NORTH + SOUTH) / 2).sub(t)))
  const fan = smoothstep(DOOR.half + 2.6, DOOR.half - 1, spread).mul(smoothstep(12, 5, out)).div(out.mul(out).mul(0.06).add(1)).mul(smoothstep(-0.9, 0.3, back).mul(0.86).add(0.14))
  const reach = mix(inside, fan, past).mul(smoothstep(TALL + 0.8, TALL + 0.3, high)).mul(smoothstep(-2.5, -0.6, high))
  // Three rows of tubes: brightest under each, and what the floor sends back lights the ceiling.
  const rows = cos(c.mul((Math.PI * 2) / 5.2)).mul(smoothstep(0, TALL, high)).mul(0.22).add(1)
  return vec3(1.8, 1.69, 1.46).mul(reach.mul(rows).mul(n.y.mul(0.32).add(0.68)))
}

/** Dig the hall out of the embankment, and remember how the ground lay over it. */
export function digConcourse(height: Heightfield): void {
  height.dig([-4, -628, 80, -515], (x, z) => {
    const [c, t] = within(x, z)
    const side = Math.abs(c)
    if (t < -11 || t > STEPS.to + 1) return null
    if (t < NORTH) return side < 9.5 ? floorAt(t) - (t < -7 ? 0.03 : 0.12) : null
    if (t <= SOUTH + 3) return side < HALF + 3.4 || (side < ARMS.half + 1 && t > ARMS.from - 3 && t < ARMS.to + 3) ? floorAt(t) - 0.12 : null
    if (side > 7.5) return null
    return t < STEPS.from ? floorAt(t) - 0.12 : floorAt(t) - 0.35 + ((STEPS.foot - floorAt(t)) * (t - STEPS.from)) / (STEPS.to - STEPS.from)
  })
}

/** Whether the old ground still lies over a place: all over the hall, but not in front of its doors. */
export function roofed(x: number, z: number): boolean {
  const [, t] = within(x, z)
  return t >= NORTH && t <= SOUTH
}

/** Whether a place is under the hall's ceiling. */
export function inHall(x: number, z: number): boolean {
  const [c, t] = within(x, z)
  return Math.abs(c) < HALF && t >= NORTH && t <= SOUTH
}

type V = [x: number, y: number, z: number]

class Hall {
  readonly out = new MeshBuilder()

  quad(a: V, b: V, c: V, d: V, tone: THREE.Color): void {
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize()
    for (const p of [a, b, c, a, c, d]) this.out.vertex(...p, n.x, n.y, n.z, 0, 0, tone)
  }

  /** `y0` and `y1` count from the floor. */
  box(c0: number, c1: number, t0: number, t1: number, y0: number, y1: number, tone: THREE.Color): void {
    const p = (c: number, t: number, y: number): V => {
      const [x, z] = spot(c, t)
      return [x, floorAt(t) + y, z]
    }
    this.quad(p(c0, t1, y1), p(c1, t1, y1), p(c1, t0, y1), p(c0, t0, y1), tone)
    this.quad(p(c0, t0, y0), p(c1, t0, y0), p(c1, t1, y0), p(c0, t1, y0), tone)
    this.quad(p(c0, t1, y0), p(c1, t1, y0), p(c1, t1, y1), p(c0, t1, y1), tone)
    this.quad(p(c1, t0, y0), p(c0, t0, y0), p(c0, t0, y1), p(c1, t0, y1), tone)
    this.quad(p(c0, t0, y0), p(c0, t1, y0), p(c0, t1, y1), p(c0, t0, y1), tone)
    this.quad(p(c1, t1, y0), p(c1, t0, y0), p(c1, t0, y1), p(c1, t1, y1), tone)
  }
}

const shade = (hex: number, by = 1) => new THREE.Color(hex).multiplyScalar(by)

export interface Fittings {
  /** The middle of each stair's foot, across the hall and along it, and which way is up. */
  stairs: { c: number; t: number; up: number }[]
  /** Half the width of a stair with its walls. */
  shaft: number
  block(poly: number[], top: number): void
  /** A roof to stand under. */
  cover(poly: number[], top: number): void
  decks: Deck[]
}

export interface Concourse {
  /** Stands in every year: the ground over the hall. */
  lid: THREE.Object3D
  /** Closes both doors before the station was there. */
  plugs: THREE.Object3D
  hall: THREE.Object3D
}

export function buildConcourse(height: Heightfield, { stairs, shaft, block, cover, decks }: Fittings): Concourse {
  const hall = new Hall()
  const lamps = new MeshBuilder()
  const panes = new Hall()
  const [concrete, pale, tile, band, steel, dark, glass, blue] = [0xb7b1a5, 0xcbc6ba, 0x9a8f82, 0x7d7469, 0x868d91, 0x23272a, 0xa9c6cc, 0x1165ad].map((v) => shade(v))
  const wall = (c0: number, c1: number, t0: number, t1: number, y1: number, y0 = -0.4) => {
    hall.box(c0, c1, t0, t1, y0, y1, concrete)
    block([spot(c0, t0), spot(c1, t0), spot(c1, t1), spot(c0, t1)].flat(), floorAt(t0) + Math.min(TALL, y1))
  }
  const solid = (c0: number, c1: number, t0: number, t1: number, y1: number) => block([spot(c0, t0), spot(c1, t0), spot(c1, t1), spot(c0, t1)].flat(), floorAt(t0) + y1)
  // The floor: broad tiles in two browns, and paving outside both doors.
  // Thin, because the ground gives way to whatever lies in it, and thick edges would show through.
  const slab = (c0: number, c1: number, t0: number, t1: number, tone: THREE.Color) => hall.box(c0, c1, t0, t1, -0.025, 0, tone)
  for (let t = NORTH; t < SOUTH - 0.1; ) {
    const e = Math.min(SOUTH, t + 5.93)
    slab(-HALF, HALF, t, e - 0.22, tile)
    slab(-HALF, HALF, e - 0.22, e, band)
    t = e
  }
  for (const [c0, c1, t0, t1] of [[-9, 9, -10, NORTH], [-7, 7, SOUTH, STEPS.from]]) {
    const n = Math.round((t1 - t0) / 2.4)
    for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) slab(c0 + ((c1 - c0) * k) / 6 + 0.02, c0 + ((c1 - c0) * (k + 1)) / 6 - 0.02, t0 + ((t1 - t0) * i) / n + 0.02, t0 + ((t1 - t0) * (i + 1)) / n - 0.02, shade(0xbdb5a6, 0.94 + hash01(i * 7 + k * 3 + t0) * 0.1))
  }
  const floor = (t0: number, t1: number, y0: number, y1: number, wide: number) => {
    const [x, z] = spot(0, (t0 + t1) / 2)
    decks.push({ x, z, w: wide, d: t1 - t0, y: (y0 + y1) / 2, turn: Math.atan2(THROUGH[0], -THROUGH[1]), rise: y1 - y0 })
  }
  // A little wider than the hall, whose ends run with the freeway and not square to its sides.
  floor(NORTH - 2, SOUTH + 2, floorAt(NORTH), floorAt(SOUTH), HALF * 2)
  floor(-11, NORTH - 2, floorAt(-11), floorAt(0), 18)
  floor(SOUTH + 2, STEPS.from, floorAt(SOUTH), floorAt(SOUTH), 14)
  floor(STEPS.from, STEPS.to, floorAt(SOUTH), STEPS.foot, 12)

  // Side walls, open where the stairs go up.
  for (const side of [-1, 1]) {
    const own = stairs.filter((stair) => stair.up === side)
    const gaps = own.map(({ t }) => [t - shaft, t + shaft])
    let t = NORTH
    for (const [a, b] of [...gaps, [SOUTH, SOUTH]]) {
      if (a > t) wall(side < 0 ? -HALF - 0.4 : HALF, side < 0 ? -HALF : HALF + 0.4, t, a, TALL)
      t = b
    }
    // Ribs, a rail of darker tile at the foot, and a line of light above.
    for (let at = NORTH + 1; at < SOUTH - 0.5; at += 1.48) if (!gaps.some(([a, b]) => at > a - 0.3 && at < b + 0.3)) hall.box(side < 0 ? -HALF : HALF - 0.09, side < 0 ? -HALF + 0.09 : HALF, at - 0.09, at + 0.09, 0.3, TALL - 0.35, pale)
    let from = NORTH
    for (const [a, b] of [...gaps, [SOUTH, SOUTH]]) {
      hall.box(side < 0 ? -HALF : HALF - 0.12, side < 0 ? -HALF + 0.12 : HALF, from, a, 0, 0.3, band)
      from = b
    }
  }
  // The ceiling leaves the stairs open to the platform.
  const [first, last] = [Math.min(...stairs.map((s) => s.t)) - shaft, Math.max(...stairs.map((s) => s.t)) + shaft]
  const inner = [Math.min(...stairs.map((s) => s.c)), Math.max(...stairs.map((s) => s.c))]
  const over = (c0: number, c1: number, t0: number, t1: number) => hall.box(c0, c1, t0, t1, TALL, TALL + 0.35, concrete)
  over(-HALF - 0.4, HALF + 0.4, NORTH, first)
  over(-HALF - 0.4, HALF + 0.4, last, SOUTH)
  over(inner[0], inner[1], first, last)
  for (let t = NORTH + 4; t < SOUTH - 2; t += 5.93) if (t < first - 0.5 || t > last + 0.5) hall.box(-HALF, HALF, t - 0.22, t + 0.22, TALL - 0.42, TALL, pale)
  const glow = (c0: number, c1: number, t0: number, t1: number) => {
    const corner = (c: number, t: number): V => {
      const [x, z] = spot(c, t)
      return [x, floorAt(t) + TALL - 0.06, z]
    }
    const [a, b, c, d] = [corner(c0, t0), corner(c1, t0), corner(c1, t1), corner(c0, t1)]
    for (const p of [a, b, c, a, c, d]) lamps.vertex(...p, 0, -1, 0, 0, 0, shade(0xffffff))
  }
  for (let t = NORTH + 4.6; t < SOUTH - 5; t += 5.93) if (t + 4.7 < first || t > last) for (const c of [-5.2, 0, 5.2]) glow(c - 0.16, c + 0.16, t, t + 4.7)

  // The abutments, with a door in each.
  for (const [t0, t1] of [[NORTH - 0.35, NORTH + 0.25], [SOUTH - 0.25, SOUTH + 0.35]]) {
    for (const [c0, c1] of [[-17, -DOOR.half], [DOOR.half, 17]]) wall(c0, c1, t0, t1, 5.35, -1.5)
    hall.box(-DOOR.half, DOOR.half, t0, t1, DOOR.tall, 5.35, concrete)
    const face = t0 < 20 ? t0 : t1
    const out = t0 < 20 ? -1 : 1
    // A flat canopy, its edge in blue.
    hall.box(-DOOR.half - 0.5, DOOR.half + 0.5, Math.min(face, face + out * 2.6), Math.max(face, face + out * 2.6), DOOR.tall, DOOR.tall + 0.28, pale)
    hall.box(-DOOR.half - 0.52, DOOR.half + 0.52, Math.min(face + out * 2.6, face + out * 2.66), Math.max(face + out * 2.6, face + out * 2.66), DOOR.tall + 0.03, DOOR.tall + 0.25, blue)
    const [near, far] = [DOOR.half + 0.5, face + out * 2.6]
    cover([spot(-near, face), spot(near, face), spot(near, far), spot(-near, far)].flat(), floorAt(face) + DOOR.tall + 0.28)
    for (const side of [-1, 1]) {
      hall.box(side * (DOOR.half + 0.2) - 0.14, side * (DOOR.half + 0.2) + 0.14, Math.min(face + out * 2.35, face + out * 2.1), Math.max(face + out * 2.35, face + out * 2.1), -0.3, DOOR.tall, steel)
    }
  }
  // Steps down to the lot, with rails.
  const n = 27
  for (let i = 0; i < n; i++) {
    const [a, b] = [STEPS.from + ((STEPS.to - STEPS.from) * i) / n, STEPS.from + ((STEPS.to - STEPS.from) * (i + 1)) / n]
    const y = ((STEPS.foot - floorAt(SOUTH)) * (i + 1)) / n
    hall.box(-6, 6, a, b, y - 0.45, y, i % 2 ? pale : concrete)
  }
  const drop = (STEPS.foot - floorAt(SOUTH)) / (STEPS.to - STEPS.from)
  for (const c of [-6.15, 0, 6.15]) {
    for (let i = 0; i <= 5; i++) {
      const t = STEPS.from + ((STEPS.to - STEPS.from) * i) / 5
      hall.box(c - 0.03, c + 0.03, t - 0.03, t + 0.03, drop * (t - STEPS.from) - 0.3, drop * (t - STEPS.from) + 0.95, steel)
    }
    const at = (cc: number, t: number, y: number): V => {
      const [x, z] = spot(cc, t)
      return [x, floorAt(SOUTH) + drop * (t - STEPS.from) + y, z]
    }
    for (const y of [0.5, 0.95]) {
      const ring: [number, number][] = [[-0.035, 0], [0.035, 0], [0.035, 0.06], [-0.035, 0.06]]
      ring.forEach(([o, h], k) => {
        const [o2, h2] = ring[(k + 1) % 4]
        hall.quad(at(c + o, STEPS.to, y + h), at(c + o2, STEPS.to, y + h2), at(c + o2, STEPS.from, y + h2), at(c + o, STEPS.from, y + h), steel)
      })
    }
  }

  // Two rows of fare gates, with the paid side and the stairs between them. Their tall doors stand open.
  for (const t of [28.6, 46]) {
    for (let c = -5.2; c <= 5.3; c += 1.3) {
      hall.box(c - 0.13, c + 0.13, t - 0.95, t + 0.95, 0, 1.02, steel)
      hall.box(c - 0.14, c + 0.14, t - 0.5, t + 0.5, 1.02, 1.06, dark)
      for (const e of [-0.97, 0.97]) hall.box(c - 0.08, c + 0.08, t + e - 0.01, t + e + 0.01, 0.62, 0.92, blue)
      panes.box(c + 0.14, c + 0.17, t - 0.1, t + 0.85, 0.2, 1.85, glass)
      solid(c - 0.15, c + 0.15, t - 0.95, t + 0.95, 1.05)
    }
    for (const side of [-1, 1]) {
      const [a, b] = side < 0 ? [-HALF, -5.3] : [5.3, HALF]
      panes.box(a, b, t - 0.02, t + 0.02, 0.1, 1.5, glass)
      hall.box(a, b, t - 0.05, t + 0.05, 1.5, 1.57, steel)
      hall.box(a, b, t - 0.05, t + 0.05, 0, 0.1, steel)
      solid(a, b, t - 0.08, t + 0.08, 1.55)
    }
  }
  // Ticket machines along the east wall, the agent's booth by the gates, and benches.
  for (let i = 0; i < 6; i++) {
    const t = 8 + i * 1.5
    hall.box(HALF - 0.95, HALF - 0.12, t, t + 1.1, 0, 2.05, steel)
    hall.box(HALF - 0.98, HALF - 0.94, t + 0.08, t + 1.02, 1.5, 1.98, i < 4 ? blue : dark)
    hall.box(HALF - 0.98, HALF - 0.94, t + 0.2, t + 0.72, 1.05, 1.4, dark)
    hall.box(HALF - 1, HALF - 0.94, t + 0.3, t + 0.8, 0.5, 0.62, dark)
  }
  solid(HALF - 0.98, HALF, 8, 16.6, 2.05)
  hall.box(4.9, HALF - 0.1, 23, 26.6, 0, 1.05, blue)
  panes.box(4.95, HALF - 0.15, 23.05, 26.55, 1.05, 2.45, glass)
  for (const [c, t] of [[4.9, 23], [4.9, 26.5], [HALF - 0.2, 23], [HALF - 0.2, 26.5]]) hall.box(c, c + 0.1, t, t + 0.1, 1.05, 2.45, steel)
  hall.box(4.75, HALF - 0.05, 22.85, 26.75, 2.45, 2.7, pale)
  solid(4.9, HALF, 23, 26.6, 2.6)
  for (const t of [10, 15.5]) {
    hall.box(-HALF + 0.15, -HALF + 0.7, t, t + 2.4, 0.4, 0.48, shade(0x8a6a48))
    for (const e of [0.2, 2.1]) hall.box(-HALF + 0.2, -HALF + 0.65, t + e, t + e + 0.1, 0, 0.4, steel)
  }

  const root = new THREE.Group()
  root.name = 'concourse'
  const body = new THREE.Mesh(hall.out.geometry()!, masonryMaterial())
  body.castShadow = body.receiveShadow = true
  root.add(body)
  const light = new MeshStandardNodeMaterial({ color: 0xffffff, emissive: 0xfff1da, emissiveIntensity: 1.6 })
  root.add(new THREE.Mesh(lamps.geometry()!, light))
  root.add(new THREE.Mesh(panes.out.geometry()!, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.08, transparent: true, opacity: 0.3, depthWrite: false })))
  root.add(columns(solid))
  root.add(signs())
  return { hall: root, ...ground(height) }
}

/** Webber drew her columns in cut paper before they were set in glass: broad shapes in blues, with every other color in between. */
function mosaic(): THREE.CanvasTexture {
  const [w, h] = [768, 512]
  const rough = document.createElement('canvas')
  // One pixel of the drawing for each piece of glass.
  const [cols, rows] = [192, 128]
  rough.width = cols
  rough.height = rows
  const g = rough.getContext('2d')!
  g.fillStyle = '#1d4f9c'
  g.fillRect(0, 0, cols, rows)
  const blues = ['#2f7cc4', '#163c80', '#4aa7d8', '#1b63ae', '#0f2c63']
  for (let i = 0; i < 9; i++) {
    g.fillStyle = blues[i % 5]
    g.beginPath()
    g.moveTo(0, rows)
    for (let x = 0; x <= cols; x += 4) g.lineTo(x, 8 + i * 14 + Math.sin((x / cols) * Math.PI * 2 * (1 + (i % 3)) + i * 1.7) * 7)
    g.lineTo(cols, rows)
    g.fill()
  }
  // Suns, leaves and birds, round each column twice.
  const petals = (x: number, y: number, r: number, count: number, tones: string[]) => {
    for (let ring = 2; ring > 0; ring--) {
      for (let k = 0; k < count; k++) {
        g.save()
        g.translate(x, y)
        g.rotate((k / count) * Math.PI * 2 + ring * 0.3)
        g.fillStyle = tones[(k + ring) % tones.length]
        g.beginPath()
        g.ellipse(0, (-r * ring) / 3.2, r * 0.17 * ring, r * 0.34 * ring, 0, 0, 7)
        g.fill()
        g.restore()
      }
    }
    g.fillStyle = '#f7e2a0'
    g.beginPath()
    g.arc(x, y, r * 0.2, 0, 7)
    g.fill()
  }
  for (let turn = 0; turn < 2; turn++) {
    const x = turn * 96
    petals(x + 26, 28, 19, 12, ['#f2b233', '#e8792b', '#d8432f'])
    petals(x + 72, 66, 17, 9, ['#e35a86', '#f3a0b0', '#b63a7a'])
    petals(x + 30, 98, 18, 11, ['#7fc14f', '#2f9160', '#d5d84a'])
    for (const [bx, by, s] of [[62, 24, 1], [80, 104, -1], [10, 62, 1]]) {
      g.fillStyle = '#f6f1e2'
      g.beginPath()
      g.moveTo(x + bx - 9 * s, by - 6)
      g.quadraticCurveTo(x + bx, by - 5, x + bx + 1 * s, by + 1)
      g.quadraticCurveTo(x + bx + 5 * s, by - 7, x + bx + 12 * s, by - 7)
      g.quadraticCurveTo(x + bx + 5 * s, by, x + bx + 2 * s, by + 6)
      g.quadraticCurveTo(x + bx - 3 * s, by + 1, x + bx - 9 * s, by - 6)
      g.fill()
    }
  }
  const seen = g.getImageData(0, 0, cols, rows).data
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const out = canvas.getContext('2d')!
  out.fillStyle = '#39424d'
  out.fillRect(0, 0, w, h)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const at = (j * cols + i) * 4
      const lift = 0.78 + hash01(i * 12.7 + j * 78.3) * 0.42
      out.fillStyle = `rgb(${[0, 1, 2].map((k) => Math.min(255, seen[at + k] * lift) | 0).join()})`
      out.fillRect(i * 4 + 0.5, j * 4 + 0.5, 3.1, 3.1)
    }
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = THREE.RepeatWrapping
  map.anisotropy = 8
  return map
}

function columns(solid: (c0: number, c1: number, t0: number, t1: number, top: number) => void): THREE.Mesh {
  const [r, sides] = [0.62, 28]
  const position: number[] = []
  const normal: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  for (const [k, t] of [9, 15, 21].entries()) {
    const [x, z] = spot(0, t)
    const o = position.length / 3
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2
      for (const top of [0, 1]) {
        position.push(x + Math.cos(a) * r, floorAt(t) + top * TALL, z - Math.sin(a) * r)
        normal.push(Math.cos(a), 0, -Math.sin(a))
        uvs.push((i / sides) * 1 + k * 0.31, top)
      }
      if (i < sides) index.push(o + i * 2, o + i * 2 + 2, o + i * 2 + 1, o + i * 2 + 1, o + i * 2 + 2, o + i * 2 + 3)
    }
    solid(-0.55, 0.55, t - 0.55, t + 0.55, TALL)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(index)
  const map = mosaic()
  const glass = new MeshStandardNodeMaterial({ color: 0xffffff, map, roughness: 0.22, metalness: 0.05 })
  // The lamps overhead are only painted on, so the glass keeps a little light of its own.
  glass.emissiveNode = texture(map, uv()).rgb.mul(0.3) as never
  const mesh = new THREE.Mesh(geo, glass)
  mesh.name = 'mosaics'
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

/** White on black over the doors and the gates. */
function signs(): THREE.Mesh {
  const rows = [
    ['Lafayette Station', ''],
    ['Trains', 'Antioch  ·  San Francisco  ·  SFO'],
    ['Way out', 'Downtown  ·  Mt. Diablo Blvd'],
    ['Way out', 'Buses  ·  Deer Hill Road'],
  ]
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const g = canvas.getContext('2d')!
  g.fillStyle = '#15181a'
  g.fillRect(0, 0, 1024, 512)
  g.textBaseline = 'middle'
  rows.forEach(([head, more], i) => {
    const y = i * 128 + 66
    g.fillStyle = '#ffffff'
    g.font = `700 ${more ? 60 : 78}px ${UI_FONT}`
    g.textAlign = more ? 'left' : 'center'
    g.fillText(head, more ? 40 : 512, y)
    if (!more) return
    const at = 40 + g.measureText(head).width + 34
    g.fillStyle = '#f3c32f'
    g.fillRect(at - 14, y - 34, 6, 62)
    g.fillStyle = '#e6ebec'
    g.font = `600 44px ${UI_FONT}`
    g.fillText(more, at + 12, y, 1024 - at - 40)
  })
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const position: number[] = []
  const normal: number[] = []
  const uvs: number[] = []
  const hang = (row: number, t: number, y: number, wide: number, facing: 1 | -1, c = 0) => {
    const tall = wide / 8
    const at = (e: number, u: number): V => {
      const [x, z] = spot(c + (e * wide * facing) / 2, t)
      return [x, floorAt(t) + y + u * tall, z]
    }
    const [a, b, d, e] = [at(-1, 0), at(1, 0), at(1, 1), at(-1, 1)]
    const n = [-ALONG[1] * facing, 0, ALONG[0] * facing]
    const [v0, v1] = [1 - (row + 1) / 4, 1 - row / 4]
    for (const [p, u, v] of [[a, 0, v0], [b, 1, v0], [d, 1, v1], [a, 0, v0], [d, 1, v1], [e, 0, v1]] as [V, number, number][]) {
      position.push(...p)
      normal.push(...n)
      uvs.push(u, v)
    }
  }
  hang(0, NORTH - 0.38, DOOR.tall + 0.55, 8, -1)
  hang(0, SOUTH + 0.38, DOOR.tall + 0.55, 8, 1)
  hang(1, 26.4, 2.95, 5.2, -1)
  hang(3, 26.45, 2.95, 5.2, 1)
  hang(1, 48.2, 2.95, 5.2, 1)
  hang(2, 48.15, 2.95, 5.2, -1)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, map, roughness: 0.5 })
  material.emissiveNode = texture(map, uv()).rgb.mul(0.55) as never
  return new THREE.Mesh(geo, material)
}

/** The ground as it lay before the hall was dug, a little under the ballast and the road, and a bank in front of each door. */
function ground(height: Heightfield): { lid: THREE.Mesh; plugs: THREE.Mesh } {
  const material = groundMaterial()
  const mesh = (position: number[], index: number[]) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    geo.setIndex(index)
    geo.computeVertexNormals()
    const made = new THREE.Mesh(geo, material)
    made.receiveShadow = true
    return made
  }
  const [wide, step] = [24, 1.5]
  const [cols, rows] = [(wide * 2) / step, Math.round((SOUTH - NORTH) / step)]
  const top: number[] = []
  const faces: number[] = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const [x, z] = spot(-wide + i * step, NORTH + ((SOUTH - NORTH) * j) / rows)
      top.push(x, (height.before(x, z) ?? height.sample(x, z)) - 0.03, z)
      const k = j * (cols + 1) + i
      if (i < cols && j < rows) faces.push(k, k + cols + 1, k + 1, k + 1, k + cols + 1, k + cols + 2)
    }
  }
  const bank: number[] = []
  const sides: number[] = []
  for (const [back, t, foot] of [[NORTH + 1.2, NORTH - 0.5, NORTH - 7], [SOUTH - 1.2, SOUTH + 0.5, SOUTH + 7]]) {
    const o = bank.length / 3
    for (let i = 0; i <= 24; i++) {
      const c = -18 + i * 1.5
      // It starts under the edge of the old ground, so no light comes through between them.
      for (const [at, up] of [[back, -0.04], [t, 0.05]]) {
        const [x, z] = spot(c, at)
        bank.push(x, (height.before(x, z) ?? height.sample(x, z)) + up, z)
      }
      const [fx, fz] = spot(c, foot)
      bank.push(fx, height.sample(fx, fz) - 0.2, fz)
      if (i === 24) continue
      for (const k of [o + i * 3, o + i * 3 + 1]) sides.push(...(foot < t ? [k, k + 3, k + 1, k + 1, k + 3, k + 4] : [k, k + 1, k + 3, k + 3, k + 1, k + 4]))
    }
  }
  return { lid: mesh(top, faces), plugs: mesh(bank, sides) }
}
