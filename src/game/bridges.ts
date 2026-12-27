import type * as THREE from 'three'
import type { Guard } from './guard.ts'
import type { Heightfield, Span } from './height.ts'
import { Frame, type P, type SkinName } from './kit.ts'
import { clamp, hash01, lerp } from './math.ts'
import type { Deck } from './shore.ts'
import { hex, type Site } from './site.ts'
import type { WaterFile } from './types.ts'

/**
 * Bridges over the creeks. The ground comes with every street filled in from bank to bank, and with every trail
 * going down into the creek and up again. So the ground under a street is dug out, and each gets a deck, railings
 * and a floor that works from above and from below. The laser scan has the places, the lengths and the widths, and
 * the decks of five of them. How their railings look is a guess.
 */
export interface Bridge {
  /** Its middle. It is built with the tile this falls in. */
  x: number
  z: number
  build(site: Site): void
  /** What you walk on beside the asphalt. */
  decks(): Deck[]
  /** Put up something that keeps people from walking off the edge. */
  fence(guard: Guard): void
}

type Point = [x: number, z: number]
/** Metres along a street, then right of its middle. */
type Edge = [s: number, c: number][]
type Rail = 'beam' | 'pipe' | 'wood'

interface Street {
  /** A point in the middle of the street and over the creek, and the way the street runs there. */
  at: [x: number, z: number, ux: number, uz: number]
  /** Where its railings stand. */
  left: Edge
  right: Edge
  /** Where the middle of the creek is, left of the bridge and right of it: metres right of the street, then along it. */
  creek: [c0: number, s0: number, c1: number, s1: number]
  /** Metres along the street from the middle of the creek to either end. */
  half: number
  rail: Rail
}

const STREETS: Street[] = [
  // Hough Avenue
  { at: [301.1, -44.9, -0.121, -0.993], left: [[-7.5, -3.1], [5, -3.3]], right: [[-13.5, 5], [-8, 3.8], [-4, 3.1], [1.5, 3]], creek: [-11, 0.5, 11, -9.5], half: 7.5, rail: 'pipe' },
  // The way from Mount Diablo Boulevard to the lot behind the creek
  { at: [711, -361, 0, 1], left: [[-6.5, -4.3], [8, -4.3]], right: [[-8.5, 4.3], [6.5, 4.3]], creek: [-11, 3.5, 11, -2.3], half: 6, rail: 'beam' },
  // Moraga Boulevard
  { at: [1127.8, -330.7, -0.997, 0.074], left: [[-8.5, -6.3], [8.5, -6.3]], right: [[-8.5, 5], [8.5, 5]], creek: [-11, 1.5, 11, -2], half: 6.5, rail: 'beam' },
  // The way in to the Community Center
  { at: [1367.5, 199.8, 0.899, -0.437], left: [[-12, -2.4], [-2, -3], [2, -3.6], [10, -2.9]], right: [[-12, 3.7], [-8, 2.7], [10, 2.5], [12, 3.3]], creek: [-11, -3, 11, 0], half: 11.5, rail: 'pipe' },
  // Broadmoor Court
  { at: [1579.8, 289, 0.968, -0.251], left: [[-11, -1.4], [-4, -2.4], [9, -2.4]], right: [[-11, 5.2], [-6, 3.6], [-1, 2.7], [8, 2.7]], creek: [-11, -0.5, 11, -2.5], half: 9.5, rail: 'pipe' },
  // Old Millstone Lane
  { at: [1868.1, 394.4, -0.236, 0.972], left: [[-14, -2.9], [-10, -2], [-4, -1.4], [6, -1.3], [8, -1.7]], right: [[-10, 1.2], [10, 1.4]], creek: [-11, -3.5, 11, 0], half: 10.5, rail: 'wood' },
  // Glenside Drive, twice
  { at: [2130.5, 916, -0.94, -0.342], left: [[-13, -4.8], [16, -4.6]], right: [[-16, 6.9], [-10, 5.2], [-4, 4.6], [13, 4.2]], creek: [-11, 4.5, 11, -4], half: 14, rail: 'beam' },
  { at: [2459.9, 1785.5, 0.992, -0.126], left: [[-12, -7.7], [0, -8.3], [8, -9]], right: [[-8, 7.3], [2, 8.3], [8, 8.2], [12, 7.3]], creek: [-14, -3, 16, 4], half: 9.5, rail: 'beam' },
  // Old Tunnel Road
  { at: [2765.9, -850.1, -0.999, -0.035], left: [[-8, -6.5], [8, -7]], right: [[-8, 6.7], [8, 7.1]], creek: [-11, 1, 11, -1], half: 7.5, rail: 'beam' },
  // Pleasant Hill Road, both ways and the path beside it, askew over the creek
  { at: [2812.4, 111.5, -0.167, 0.986], left: [[-30, -8.5], [-18, -10.5], [-5, -13.1]], right: [[1, 10.8], [15, 9.1], [29, 8]], creek: [-14.8, -17.8, 12.6, 15], half: 14, rail: 'beam' },
  // A driveway over San Pablo Creek
  { at: [-2818.2, 1976.7, 0.124, -0.992], left: [[-6, -3.3], [3, -3]], right: [[-4.5, 4.7], [-2, 2.8], [4.5, 2.8]], creek: [-9, -1.5, 9, 0], half: 4.5, rail: 'wood' },
]

type Make = 'truss' | 'wood' | 'slab'

interface Path {
  /** From bank to bank. */
  line: Point[]
  wide: number
  make: Make
}

const PATHS: Path[] = [
  // Lafayette-Moraga Trail: by Glenside Drive, further south, and by Stanley Middle School where the trains crossed
  { line: [[2147.4, 878.5], [2164.1, 896.5]], wide: 3, make: 'truss' },
  { line: [[2441.3, 1670.5], [2435, 1701]], wide: 3, make: 'truss' },
  { line: [[1055.9, -18.3], [1064.8, 17.5]], wide: 3, make: 'truss' },
  // The path behind the shops on Brook Street
  { line: [[1174.6, -494], [1174.3, -470.5], [1170.6, -459.5]], wide: 2.8, make: 'truss' },
  { line: [[-1336.9, -119.2], [-1344.1, -94.7]], wide: 1.8, make: 'wood' },
  { line: [[-1605.7, -1732.2], [-1605.6, -1740.8], [-1605.2, -1743.7], [-1603.6, -1749.4], [-1603.3, -1751.4]], wide: 1.5, make: 'wood' },
  { line: [[-112.8, -909.4], [-88.6, -926.2]], wide: 1.8, make: 'wood' },
  // Pipeline Trail
  { line: [[2675.1, -1799.4], [2684, -1813.9]], wide: 1.5, make: 'wood' },
  // At the end of Santa Maria Way, and a driveway in the north-east
  { line: [[1721.7, 333.2], [1734.7, 301.8]], wide: 5, make: 'slab' },
  { line: [[2837.5, -1352.5], [2845.1, -1339.2]], wide: 3.6, make: 'slab' },
  // Petar Jakovina Trail
  { line: [[729.9, -1462.9], [727.5, -1455.3]], wide: 1.1, make: 'wood' },
]

/** Metres that the wall at each corner reaches into the bank, and that a deck evens out where it meets the street. */
const WING = 3.2
/** Metres before a bridge over which the ground beside the middle of the street comes up to it. */
const EASE = 8
/** Metres that a deck reaches past the top of the bank under it. The ground is known every three metres, so it slopes off sooner. */
const HOLD = 1
/** Metres that a deck is followed along its street either way. */
const REACH = 40
/** Half the width of the bed of a creek that is dug out, and how deep the water is. */
const BED = 1.3
const DEEP = 0.28
/** Top of the curb that a railing stands on, above the street, and how far it reaches in and out from its line. */
const CURB = 0.2
const [IN, OUT] = [0.28, 0.3]
/** Undersides, below the street. */
const SOFFIT = -0.64
const BEAM = -0.8
/** From the ground up to the top of a deck, where there is just enough room to stand under it. */
const ROOM = 2.3

const CONCRETE = hex(0xb7b0a2)
const SHADE = hex(0x6f6b62)
const STEEL = hex(0x8f9696)
const RUST = hex(0x6a4735)
const PLANKS = [0x8f8472, 0x988d7b, 0x857a69].map((color) => hex(color))
const TIMBER = hex(0x75614a)
const DARK = hex(0x4c4337)

/**
 * Dig out the creeks, and give back the bridges over them. Run it before anything is laid on the ground. The map cuts
 * a creek wherever something crosses it, so the water is joined up again under each.
 */
export function spanCreeks(height: Heightfield, water: WaterFile): Bridge[] {
  return [...STREETS.map((row) => new StreetBridge(row, height, water)), ...PATHS.map((row) => new Footbridge(row, height, water))]
}

/** A height for each place along a line, straight between its points and level beyond its ends. */
function along(line: [number, number][], s: number): number {
  let k = 1
  while (k < line.length - 1 && line[k][0] < s) k++
  const [[s0, c0], [s1, c1]] = [line[k - 1], line[k]]
  return lerp(c0, c1, clamp((s - s0) / (s1 - s0), 0, 1))
}

/** Points along a line, evenly and no more than `step` apart. */
function even(line: [number, number][], step: number): [number, number][] {
  const far = [0]
  for (let k = 1; k < line.length; k++) far.push(far[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]))
  const long = far[far.length - 1]
  const n = Math.max(1, Math.ceil(long / step))
  return Array.from({ length: n + 1 }, (_, i) => {
    const at = (long * i) / n
    let k = 1
    while (k < line.length - 1 && far[k] < at) k++
    const t = (at - far[k - 1]) / (far[k] - far[k - 1])
    return [lerp(line[k - 1][0], line[k][0], t), lerp(line[k - 1][1], line[k][1], t)]
  })
}

/** The same line, `by` metres longer at either end. */
function longer(line: Edge, by: number): Edge {
  const on = ([s0, c0]: [number, number], [s1, c1]: [number, number]): [number, number] => {
    const long = Math.hypot(s1 - s0, c1 - c0)
    return [s1 + ((s1 - s0) / long) * by, c1 + ((c1 - c0) / long) * by]
  }
  return [on(line[1], line[0]), ...line.slice(1, -1), on(line[line.length - 2], line[line.length - 1])]
}

type Creek = WaterFile['creeks'][number]

/** The creek that ends nearest to a place, and the one that carries on from there. */
function endsBy(water: WaterFile, x: number, z: number): [Creek, Creek] {
  const nearest = (from: (p: number[]) => number) => {
    const far = ({ p }: Creek) => Math.hypot(p[from(p)] - x, p[from(p) + 1] - z)
    return water.creeks.reduce((best, creek) => (far(creek) < far(best) ? creek : best))
  }
  return [nearest((p) => p.length - 4), nearest(() => 0)]
}

/** Put two pieces of a creek together, by way of some points between them. */
function join(water: WaterFile, a: Creek, b: Creek, via: Point[]): void {
  const [y0, y1] = [a.p[a.p.length - 2], b.p[2]]
  via.forEach(([x, z], i) => a.p.push(x, z, lerp(y0, y1, (i + 1) / (via.length + 1)), 3.4))
  if (a === b) return
  a.p.push(...b.p)
  water.creeks.splice(water.creeks.indexOf(b), 1)
}

/** A flat face that looks the way `toward` points, whichever way round its corners come. */
function panel(f: Frame, skin: SkinName, pts: P[], toward: P, color: THREE.Color): void {
  const n = [0, 0, 0]
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]
    for (let k = 0; k < 3; k++) n[k] += (p[(k + 1) % 3] - q[(k + 1) % 3]) * (p[(k + 2) % 3] + q[(k + 2) % 3])
  })
  f.face(skin, n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0 ? pts.slice().reverse() : pts, color)
}

const up = ([s, y, c]: P, by: number): P => [s, y + by, c]

/** A beam from one point to another, `wide` from side to side and `high` upright, around its middle. Its ends are open. */
function beam(f: Frame, skin: SkinName, p: P, q: P, wide: number, high: number, color: THREE.Color): void {
  const long = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1
  const [a, b] = [(-(q[2] - p[2]) / long) * (wide / 2), ((q[0] - p[0]) / long) * (wide / 2)]
  const at = (o: P, side: number, lift: number): P => [o[0] + a * side, o[1] + (lift * high) / 2, o[2] + b * side]
  for (const side of [-1, 1]) {
    panel(f, skin, [at(p, side, -1), at(q, side, -1), at(q, side, 1), at(p, side, 1)], [a * side, 0, b * side], color)
    panel(f, skin, [at(p, -1, side), at(q, -1, side), at(q, 1, side), at(p, 1, side)], [0, side, 0], color)
  }
}

/** A square post on a foot. */
function post(f: Frame, skin: SkinName, [s, y, c]: P, tall: number, thick: number, color: THREE.Color): void {
  const t = thick / 2
  f.box(skin, s - t, s + t, y - 0.06, y + tall, c - t, c + t, color)
}

/** What a railing is made of: its posts, those at the ends, and rails with their height, width and depth. */
const RAILS: Record<Rail, { skin: SkinName; color: THREE.Color; step: number; post: [tall: number, thick: number]; end: [tall: number, thick: number]; rails: [y: number, wide: number, high: number][] }> = {
  beam: { skin: 'stucco', color: CONCRETE, step: 2.4, post: [0.86, 0.2], end: [1.02, 0.42], rails: [[0.88, 0.26, 0.2], [0.46, 0.15, 0.17]] },
  pipe: { skin: 'trim', color: STEEL, step: 2, post: [0.9, 0.07], end: [0.92, 0.09], rails: [[0.9, 0.06, 0.06], [0.6, 0.045, 0.045], [0.3, 0.045, 0.045]] },
  wood: { skin: 'trim', color: TIMBER, step: 1.8, post: [0.98, 0.12], end: [1.05, 0.15], rails: [[1, 0.16, 0.05], [0.7, 0.045, 0.13], [0.36, 0.045, 0.13]] },
}

function railing(f: Frame, feet: P[], kind: Rail, below = 0): void {
  const { skin, color, rails, post: plain, end } = RAILS[kind]
  feet.forEach((foot, k) => {
    const [tall, thick] = k === 0 || k === feet.length - 1 ? end : plain
    post(f, skin, up(foot, -below), tall + below, thick, color)
    if (k) for (const [y, wide, high] of rails) beam(f, skin, up(feet[k - 1], y), up(foot, y), wide, high, color)
  })
}

/** The box around some places, with room for whatever lies between them and the next points of the ground. */
function boxAround(points: Point[], more: number): [number, number, number, number] {
  const [x, z] = [points.map((p) => p[0]), points.map((p) => p[1])]
  return [Math.min(...x) - more, Math.min(...z) - more, Math.max(...x) + more, Math.max(...z) + more]
}

/** A straight piece of deck, told in metres along it and right of its middle. */
interface Stretch {
  from: number
  to: number
  place(s: number, c: number): Point
  sides(s: number): [left: number, right: number]
  level(s: number): number
}

/** Shut off what lies under a deck where nobody can stand, so that people who walk along the creek keep to the middle. */
function shutLow(site: Site, height: Heightfield, { from, to, place, sides, level }: Stretch): void {
  const [left, right] = sides((from + to) / 2)
  const rows = Math.max(1, Math.round((right - left) / 1.8))
  const steps = Math.ceil((to - from) / 0.5)
  const at = (k: number) => lerp(from, to, k / steps)
  const spot = (s: number, i: number) => place(s, lerp(...sides(s), i / rows))
  for (let i = 0; i < rows; i++) {
    const low = (k: number) => level(at(k + 0.5)) - height.sample(...spot(at(k + 0.5), i + 0.5)) < ROOM
    for (let k = 0; k < steps; k++) {
      if (!low(k)) continue
      const [first, start] = [k, at(k)]
      while (k + 1 < steps && low(k + 1)) k++
      const end = at(k + 1)
      site.block([spot(start, i), spot(start, i + 1), spot(end, i + 1), spot(end, i)].flat(), Math.min(level(at(first)), level(end)) - 1.4)
    }
  }
}

/** A street on a concrete deck. Everything about it is told in metres along the street and right of its middle. */
class StreetBridge implements Bridge, Span {
  readonly x: number
  readonly z: number
  readonly box: [number, number, number, number]
  private readonly row: Street
  private readonly height: Heightfield
  /** Height of the middle of the street, a metre apart, as it was before the creek was dug out. */
  private readonly levels: number[]
  /** Height of the water left and right of the bridge. */
  private readonly wet: [number, number]

  constructor(measured: Street, height: Heightfield, water: WaterFile) {
    const row = { ...measured, left: longer(measured.left, HOLD), right: longer(measured.right, HOLD), half: measured.half + HOLD }
    const [x, z, ux, uz] = row.at
    const [c0, s0, c1, s1] = row.creek
    this.row = row
    this.height = height
    this.x = x
    this.z = z
    this.levels = Array.from({ length: REACH * 2 + 1 }, (_, i) => height.sample(x + ux * (i - REACH), z + uz * (i - REACH)))
    const ends = [row.left, row.right].flatMap((edge) => [edge[0], edge[edge.length - 1]])
    const reach = [...ends, ...[-1, 1].flatMap((k): Edge => [[s0 + k * row.half, c0], [s1 + k * row.half, c1]])]
    this.box = boxAround(reach.map(([s, c]) => this.place(s, c)), EASE)
    const [a, b] = endsBy(water, x, z)
    // The last few points of either piece lie on what used to be the filled ground.
    const loose = (p: number[], i: number) => {
      const [s, c] = this.local(p[i], p[i + 1])
      return p.length > 8 && c > c0 - 0.5 && c < c1 + 0.5 && Math.abs(s - this.middle(c)) < row.half + 4
    }
    while (loose(a.p, a.p.length - 4)) a.p.length -= 4
    while (loose(b.p, 0)) b.p.splice(0, 4)
    const sides = [this.place(s0, c0), this.place(s1, c1)]
    const [lx, lz] = a.p.slice(-4)
    const from = Math.hypot(lx - sides[0][0], lz - sides[0][1]) < Math.hypot(lx - sides[1][0], lz - sides[1][1]) ? 0 : 1
    this.wet = from ? [b.p[2], a.p[a.p.length - 2]] : [a.p[a.p.length - 2], b.p[2]]
    join(water, a, b, from ? sides.reverse() : sides)
    height.fill(this.box, (px, pz) => this.ramp(px, pz))
    height.carry(this, (px, pz) => this.bed(px, pz))
  }

  private local(x: number, z: number): [s: number, c: number] {
    const [, , ux, uz] = this.row.at
    const [dx, dz] = [x - this.x, z - this.z]
    return [dx * ux + dz * uz, dz * ux - dx * uz]
  }

  private place(s: number, c: number): Point {
    const [x, z, ux, uz] = this.row.at
    return [x + ux * s - uz * c, z + uz * s + ux * c]
  }

  /** Where the creek runs under a line along the street. */
  private middle(c: number): number {
    const [c0, s0, c1, s1] = this.row.creek
    return s0 + ((s1 - s0) * (c - c0)) / (c1 - c0)
  }

  private level(s: number): number {
    const at = clamp(s + REACH, 0, REACH * 2 - 0.001)
    const k = Math.floor(at)
    return lerp(this.levels[k], this.levels[k + 1], at - k)
  }

  private bed(x: number, z: number): number | null {
    const [s, c] = this.local(x, z)
    const { creek, half } = this.row
    const off = Math.abs(s - this.middle(c))
    if (c < creek[0] || c > creek[2] || off > half - HOLD) return null
    const low = lerp(this.wet[0], this.wet[1], (c - creek[0]) / (creek[2] - creek[0])) - DEEP
    return lerp(low, this.level(s), clamp((off - BED) / (half - HOLD - BED), 0, 1))
  }

  /** Metres past the end of the deck, less than nothing on it, or null beside the street. */
  private past(s: number, c: number): number | null {
    const { left, right, half } = this.row
    return c < along(left, s) - 0.8 || c > along(right, s) + 0.8 ? null : Math.abs(s - this.middle(c)) - half
  }

  /** How high the ground has to be at either end. */
  private ramp(x: number, z: number): number | null {
    const [s, c] = this.local(x, z)
    const past = this.past(s, c)
    return past === null || past < 0 || past > EASE ? null : lerp(this.level(s) - 0.02, this.height.sample(x, z), past / EASE)
  }

  floor(x: number, z: number): number | null {
    const [s, c] = this.local(x, z)
    const past = this.past(s, c)
    if (past === null || past > WING) return null
    // The street is level from side to side here, and turns back into the ground beyond.
    return past < 0 ? this.level(s) : lerp(this.level(s), this.height.filled(x, z), past / WING)
  }

  /** From the left edge to the right one, as far as that lies over the creek or `more` metres beyond, or null. */
  private across(s: number, more: number): [number, number] | null {
    const { creek: [c0, s0, c1, s1], half, left, right } = this.row
    const lean = (s1 - s0) / (c1 - c0)
    let [from, to] = [along(left, s), along(right, s)]
    if (Math.abs(lean) > 0.01) {
      const [p, q] = [c0 + (s - half - more - s0) / lean, c0 + (s + half + more - s0) / lean]
      from = Math.max(from, Math.min(p, q))
      to = Math.min(to, Math.max(p, q))
    } else if (Math.abs(s - s0) > half + more) return null
    return to - from > 0.05 ? [from, to] : null
  }

  /** Cuts across the deck from one end to the other, with how far each reaches. */
  private slices(step: number, more: number): { s: number; from: number; to: number }[] {
    const ends = [this.row.left, this.row.right].flatMap((edge) => [edge[0][0], edge[edge.length - 1][0]])
    const [first, last] = [Math.min(...ends) - 1, Math.max(...ends) + 1]
    const n = Math.ceil((last - first) / step)
    return Array.from({ length: n + 1 }, (_, i) => {
      const s = lerp(first, last, i / n)
      const found = this.across(s, more)
      return { s, from: found?.[0] ?? NaN, to: found?.[1] ?? NaN }
    }).filter(({ from }) => !Number.isNaN(from))
  }

  /** Where a line across the street, `off` metres along it from the middle of the creek, meets the left and the right edge. */
  private crossing(off: number): Edge {
    return [this.row.left, this.row.right].map((edge) => {
      let c = edge[0][1]
      for (let i = 0; i < 4; i++) c = along(edge, this.middle(c) + off)
      return [this.middle(c) + off, c]
    })
  }

  decks(): Deck[] {
    const [, , ux, uz] = this.row.at
    const cuts = this.slices(2.5, 0)
    return cuts.slice(1).map((b, i) => {
      const a = cuts[i]
      const [from, to] = [(a.from + b.from) / 2 - OUT, (a.to + b.to) / 2 + OUT]
      const [x, z] = this.place((a.s + b.s) / 2, (from + to) / 2)
      const [y0, y1] = [this.level(a.s), this.level(b.s)]
      return { x, z, w: to - from, d: b.s - a.s + 0.02, y: (y0 + y1) / 2 - 0.03, turn: Math.atan2(ux, -uz), rise: y1 - y0, over: true }
    })
  }

  fence(guard: Guard): void {
    for (const [edge, side] of [[this.row.left, -1], [this.row.right, 1]] as const) {
      const line = even(edge, 3)
      // With the street on its right.
      if (side > 0) line.reverse()
      const at = line.map(([s, c]) => this.place(s, c))
      guard.add({ x: at.map((p) => p[0]), y: line.map(([s]) => this.level(s)), z: at.map((p) => p[1]) }, { inner: -IN, outer: OUT, top: 1.15 }, () => true)
    }
  }

  build(site: Site): void {
    const [x, z, ux, uz] = this.row.at
    const f = new Frame(site.skins, x, z, ux, uz, 0)
    this.side(f, this.row.left, -1)
    this.side(f, this.row.right, 1)
    this.underside(f)
    const cuts = this.slices(1, 0)
    shutLow(site, this.height, {
      from: cuts[0].s,
      to: cuts[cuts.length - 1].s,
      place: (s, c) => this.place(s, c),
      sides: (s) => [along(this.row.left, s), along(this.row.right, s)],
      level: (s) => this.level(s),
    })
  }

  /** The curb, the face of the deck, the railing and the walls at both corners. */
  private side(f: Frame, edge: Edge, side: 1 | -1): void {
    const at = ([s, c]: [number, number], out: number, y: number): P => [s, this.level(s) + y, c + side * out]
    const line = even(edge, 2)
    for (let k = 1; k < line.length; k++) {
      const [p, q] = [line[k - 1], line[k]]
      panel(f, 'stucco', [at(p, OUT, BEAM), at(q, OUT, BEAM), at(q, OUT, CURB), at(p, OUT, CURB)], [0, 0, side], CONCRETE)
      panel(f, 'stucco', [at(p, -IN, CURB), at(q, -IN, CURB), at(q, OUT, CURB), at(p, OUT, CURB)], [0, 1, 0], CONCRETE)
      panel(f, 'stucco', [at(p, -IN, -0.2), at(q, -IN, -0.2), at(q, -IN, CURB), at(p, -IN, CURB)], [0, 0, -side], CONCRETE)
      panel(f, 'stucco', [at(p, -IN, BEAM), at(q, -IN, BEAM), at(q, OUT, BEAM), at(p, OUT, BEAM)], [0, -1, 0], SHADE)
      panel(f, 'stucco', [at(p, -IN, BEAM), at(q, -IN, BEAM), at(q, -IN, SOFFIT), at(p, -IN, SOFFIT)], [0, 0, -side], SHADE)
      // Closes the gap between the asphalt and the curb.
      panel(f, 'stucco', [at(p, -2.2, -0.19), at(q, -2.2, -0.19), at(q, 0, -0.19), at(p, 0, -0.19)], [0, 1, 0], CONCRETE)
    }
    railing(f, even(edge, RAILS[this.row.rail].step).map((p) => at(p, 0, CURB)), this.row.rail)
    for (const [end, next] of [[line[0], line[1]], [line[line.length - 1], line[line.length - 2]]]) {
      const long = Math.hypot(end[0] - next[0], end[1] - next[1])
      const [ds, dc] = [(end[0] - next[0]) / long, (end[1] - next[1]) / long]
      const tip: [number, number] = [end[0] + ds * WING, end[1] + dc * WING + side * 1.1]
      const wall = (p: [number, number], out: number, y: number): P => [p[0], this.level(end[0]) + y, p[1] + side * out]
      const [low, foot] = [-0.5, -3]
      panel(f, 'stucco', [wall(end, OUT, foot), wall(tip, OUT, foot), wall(tip, OUT, low), wall(end, OUT, CURB)], [0, 0, side], CONCRETE)
      panel(f, 'stucco', [wall(end, 0, foot), wall(tip, 0, foot), wall(tip, 0, low), wall(end, 0, CURB)], [0, 0, -side], CONCRETE)
      panel(f, 'stucco', [wall(end, 0, CURB), wall(tip, 0, low), wall(tip, OUT, low), wall(end, OUT, CURB)], [0, 1, 0], CONCRETE)
      panel(f, 'stucco', [wall(tip, 0, foot), wall(tip, OUT, foot), wall(tip, OUT, low), wall(tip, 0, low)], [ds, 0, dc], CONCRETE)
      panel(f, 'stucco', [at(end, -IN, BEAM), at(end, OUT, BEAM), at(end, OUT, CURB), at(end, -IN, CURB)], [ds, 0, dc], CONCRETE)
      // Out of sight, unless the ground gives way behind the wall.
      const off: [number, number] = [end[0] + ds * 1.6, end[1] + dc * 1.6]
      panel(f, 'stucco', [at(end, -2.4, -0.36), at(off, -2.4, -0.36), at(off, 0.3, -0.36), at(end, 0.3, -0.36)], [0, 1, 0], SHADE)
    }
  }

  /** The deck from below, the walls it rests on, and columns where it goes far. */
  private underside(f: Frame): void {
    const cuts = this.slices(1.5, 1.2)
    for (let k = 1; k < cuts.length; k++) {
      const [a, b] = [cuts[k - 1], cuts[k]]
      const at = (s: number, c: number): P => [s, this.level(s) + SOFFIT, c]
      panel(f, 'stucco', [at(a.s, a.from), at(b.s, b.from), at(b.s, b.to), at(a.s, a.to)], [0, -1, 0], SHADE)
    }
    const { half } = this.row
    const low = Math.min(...this.wet) - 0.8
    for (const end of [-1, 1]) {
      const [p, q] = this.crossing(end * (half - 1.5))
      const top = ([s, c]: [number, number], y: number): P => [s, this.level(s) + y, c]
      panel(f, 'stucco', [[p[0], low, p[1]], [q[0], low, q[1]], top(q, SOFFIT), top(p, SOFFIT)], [-end, 0, 0], hex(0x938d81))
      if (half < 11) continue
      const [a, b] = this.crossing(end * half * 0.45)
      beam(f, 'stucco', top(a, SOFFIT - 0.25), top(b, SOFFIT - 0.25), 0.8, 0.5, hex(0x938d81))
      const n = Math.max(1, Math.round((b[1] - a[1]) / 4.5))
      for (let i = 0; i <= n; i++) {
        const [s, c] = [lerp(a[0], b[0], lerp(0.08, 0.92, i / n)), lerp(a[1], b[1], lerp(0.08, 0.92, i / n))]
        f.round('stucco', s, c, low, this.level(s) + SOFFIT - 0.3, 0.34, 0.34, hex(0x9d978a), 10, false)
      }
    }
  }
}

/** A deck of planks or concrete that carries a trail or a driveway straight from bank to bank. */
class Footbridge implements Bridge, Span {
  readonly x: number
  readonly z: number
  readonly box: [number, number, number, number]
  readonly hides = 0.3
  private readonly row: Path
  private readonly height: Heightfield
  /** Metres from its start to each bend. */
  private readonly far: number[]
  private readonly y0: number
  private readonly y1: number

  constructor(row: Path, height: Heightfield, water: WaterFile) {
    const { line } = row
    const last = line[line.length - 1]
    this.row = row
    this.height = height
    ;[this.x, this.z] = [(line[0][0] + last[0]) / 2, (line[0][1] + last[1]) / 2]
    this.far = [0]
    for (let k = 1; k < line.length; k++) this.far.push(this.far[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]))
    this.y0 = height.sample(...line[0])
    this.y1 = height.sample(...last)
    this.box = boxAround(line, row.wide / 2 + 6)
    const [a, b] = endsBy(water, this.x, this.z)
    const [ax, az, ay] = a.p.slice(-4)
    const [bx, bz, by] = b.p
    const gap = Math.hypot(bx - ax, bz - az)
    const joined = a !== b && gap < 24 && Math.hypot(bx - this.x, bz - this.z) < 24
    if (joined) join(water, a, b, [])
    // The path that went down through the creek had filled its bed a little.
    height.carry(this, (x, z) => {
      const t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / gap ** 2
      const off = Math.abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / gap
      if (!joined || t < -0.2 || t > 1.2 || off > 6) return null
      return lerp(ay, by, clamp(t, 0, 1)) - DEEP + Math.max(0, off - BED) * 0.9
    })
  }

  private get long(): number {
    return this.far[this.far.length - 1]
  }

  /** Height of its floor a way along it. */
  private level(at: number): number {
    return lerp(this.y0, this.y1, clamp(at / this.long, 0, 1))
  }

  floor(x: number, z: number): number | null {
    const { line, wide } = this.row
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1]
      const long = this.far[k] - this.far[k - 1]
      const [ux, uz] = [(line[k][0] - ax) / long, (line[k][1] - az) / long]
      const s = (x - ax) * ux + (z - az) * uz
      const c = (z - az) * ux - (x - ax) * uz
      if (s > -0.3 && s < long + 0.3 && Math.abs(c) < wide / 2 + 1.1) return this.level(this.far[k - 1] + s)
    }
    return null
  }

  decks(): Deck[] {
    const { line, wide, make } = this.row
    return line.slice(1).map(([bx, bz], k) => {
      const [ax, az] = line[k]
      const [y0, y1] = [this.level(this.far[k]), this.level(this.far[k + 1])]
      const deck: Deck = { x: (ax + bx) / 2, z: (az + bz) / 2, w: wide, d: Math.hypot(bx - ax, bz - az) + 0.1, y: (y0 + y1) / 2 + 0.03, turn: Math.atan2(bx - ax, az - bz), rise: y1 - y0, over: true }
      return make === 'slab' ? deck : { ...deck, boards: true }
    })
  }

  fence(guard: Guard): void {
    const { wide } = this.row
    for (const side of [-1, 1] as const) {
      const at = this.edge(side, wide / 2 + 0.05)
      if (side > 0) at.reverse()
      guard.add({ x: at.map((p) => p[0]), y: at.map((p) => p[1]), z: at.map((p) => p[2]) }, { inner: 0, outer: 0.18, top: 1.15 }, () => true)
    }
  }

  /** The line `out` metres to one side of its middle, as x, height and z. */
  private edge(side: 1 | -1, out: number): [number, number, number][] {
    const { line } = this.row
    return line.map(([x, z], k) => {
      const [ax, az] = line[Math.max(0, k - 1)]
      const [bx, bz] = line[Math.min(line.length - 1, k + 1)]
      const long = Math.hypot(bx - ax, bz - az)
      return [x - ((bz - az) / long) * out * side, this.level(this.far[k]), z + ((bx - ax) / long) * out * side]
    })
  }

  build(site: Site): void {
    const { line, make } = this.row
    line.slice(1).forEach(([bx, bz], k) => {
      const [ax, az] = line[k]
      const long = this.far[k + 1] - this.far[k]
      const f = new Frame(site.skins, ax, az, (bx - ax) / long, (bz - az) / long, 0)
      const y = (s: number) => this.level(this.far[k] + s)
      const ends: [boolean, boolean] = [k === 0, k === line.length - 2]
      if (make === 'slab') this.slab(f, long, y)
      else {
        this.boards(f, long, y, make === 'truss' ? 0.2 : 0.16)
        if (make === 'truss') this.truss(f, long, y)
        else this.timber(f, long, y)
      }
      this.seats(f, long, y, ends)
      const c = this.row.wide / 2
      shutLow(site, this.height, { from: 0, to: long, place: (s, off) => [f.world([s, 0, off])[0], f.world([s, 0, off])[2]], sides: () => [-c, c], level: y })
    })
  }

  /** What either end rests on. */
  private seats(f: Frame, long: number, y: (s: number) => number, ends: [boolean, boolean]): void {
    const wood = this.row.make === 'wood'
    const c = this.row.wide / 2 + (wood ? 0.2 : 0.4)
    const [back, down] = wood ? [0.16, 0.8] : [0.6, 2]
    if (ends[0]) f.box('stucco', -back, 0.3, y(0) - down, y(0) - 0.03, -c, c, wood ? DARK : CONCRETE)
    if (ends[1]) f.box('stucco', long - 0.3, long + back, y(long) - down, y(long) - 0.03, -c, c, wood ? DARK : CONCRETE)
  }

  /** Planks from side to side. */
  private boards(f: Frame, long: number, y: (s: number) => number, each: number): void {
    const c = this.row.wide / 2
    const n = Math.max(2, Math.round(long / each))
    for (let i = 0; i < n; i++) {
      const [s0, s1] = [(i * long) / n + 0.006, ((i + 1) * long) / n - 0.006]
      panel(f, 'trim', [[s0, y(s0) + 0.03, -c], [s1, y(s1) + 0.03, -c], [s1, y(s1) + 0.03, c], [s0, y(s0) + 0.03, c]], [0, 1, 0], PLANKS[Math.floor(hash01(i * 7 + this.x) * 3)])
    }
    panel(f, 'trim', [[0, y(0) - 0.05, -c], [long, y(long) - 0.05, -c], [long, y(long) - 0.05, c], [0, y(0) - 0.05, c]], [0, -1, 0], DARK)
    for (const side of [-1, 1]) panel(f, 'trim', [[0, y(0) - 0.05, side * c], [long, y(long) - 0.05, side * c], [long, y(long) + 0.03, side * c], [0, y(0) + 0.03, side * c]], [0, 0, side], TIMBER)
  }

  /** Steel trusses for railings, such as the trails here have. */
  private truss(f: Frame, long: number, y: (s: number) => number): void {
    const n = Math.max(3, Math.round(long / 2.3))
    const c = this.row.wide / 2 + 0.1
    const at = (s: number, side: number, lift: number): P => [s, y(s) + lift, side * c]
    for (const side of [-1, 1]) {
      beam(f, 'trim', at(0, side, -0.24), at(long, side, -0.24), 0.13, 0.2, RUST)
      beam(f, 'trim', at(0, side, 1.36), at(long, side, 1.36), 0.13, 0.13, RUST)
      for (const lift of [0.22, 0.44, 0.66, 0.88, 1.1]) beam(f, 'trim', at(0, side * 0.96, lift), at(long, side * 0.96, lift), 0.03, 0.035, RUST)
      for (let i = 0; i <= n; i++) {
        const s = (i * long) / n
        post(f, 'trim', at(clamp(s, 0.07, long - 0.07), side, -0.3), 1.66, i === 0 || i === n ? 0.14 : 0.09, RUST)
        if (i) f.bar('trim', at(((i - 1) * long) / n, side, i % 2 ? -0.18 : 1.3), at(s, side, i % 2 ? 1.3 : -0.18), 0.075, RUST)
      }
    }
    for (let i = 0; i <= n; i++) {
      const s = (i * long) / n
      beam(f, 'trim', at(s, -1, -0.24), at(s, 1, -0.24), 0.1, 0.18, RUST)
    }
  }

  /** Beams, posts and rails of wood, on legs where the ground is far down. */
  private timber(f: Frame, long: number, y: (s: number) => number): void {
    const c = this.row.wide / 2
    for (const side of [-0.62, 0.62]) beam(f, 'trim', [0, y(0) - 0.24, side * c], [long, y(long) - 0.24, side * c], 0.14, 0.38, DARK)
    const n = Math.max(1, Math.round(long / RAILS.wood.step))
    for (const side of [-1, 1]) railing(f, Array.from({ length: n + 1 }, (_, i): P => [(i * long) / n, y((i * long) / n), side * (c + 0.07)]), 'wood', 0.34)
    const bents = Math.floor(long / 6)
    for (let i = 1; i <= bents; i++) {
      const s = (i * long) / (bents + 1)
      const [x, , z] = f.world([s, 0, 0])
      const foot = this.height.sample(x, z) - 0.4
      const head = y(s) - 0.43
      if (head - foot < 1.2) continue
      for (const side of [-1, 1]) f.bar('trim', [s, foot, side * (c + 0.25)], [s, head, side * (c - 0.1)], 0.18, TIMBER)
      beam(f, 'trim', [s, head, -c - 0.1], [s, head, c + 0.1], 0.2, 0.2, TIMBER)
      if (head - foot > 2) f.bar('trim', [s, foot + 0.7, -c - 0.15], [s, head - 0.3, c - 0.05], 0.09, TIMBER)
    }
  }

  /** A concrete deck with a curb and pipe rails. */
  private slab(f: Frame, long: number, y: (s: number) => number): void {
    const c = this.row.wide / 2
    const at = (s: number, d: number, lift: number): P => [s, y(s) + lift, d]
    panel(f, 'stucco', [at(0, -c, 0.03), at(long, -c, 0.03), at(long, c, 0.03), at(0, c, 0.03)], [0, 1, 0], hex(0xa39d91))
    panel(f, 'stucco', [at(0, -c, -0.42), at(long, -c, -0.42), at(long, c, -0.42), at(0, c, -0.42)], [0, -1, 0], SHADE)
    const n = Math.max(1, Math.round(long / RAILS.pipe.step))
    for (const side of [-1, 1]) {
      beam(f, 'stucco', at(0, side * (c + 0.1), -0.13), at(long, side * (c + 0.1), -0.13), 0.24, 0.6, CONCRETE)
      railing(f, Array.from({ length: n + 1 }, (_, i): P => at((i * long) / n, side * (c + 0.1), 0.17)), 'pipe')
    }
  }
}
