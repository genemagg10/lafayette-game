import { hash01 } from './math.ts'
import { plane, solid, type Plane, type Side, type Solid } from './solid.ts'

/**
 * How one house goes together. A row of homes.json gives the measured roof: a few overlapping
 * wings, each with its eave height, its pitch, and which of its sides slope. This file turns that
 * into solids (see solid.ts), and decides what the map cannot say: cladding, windows and doors.
 * Those follow the style the roof belongs to and the years its neighborhood was built.
 */

/** x, z, yaw, style, roof colour, then x0, z0, x1, z1 (decimetres), eave * 20, slopes, pitch * 24 for each wing. */
export type HomeRow = number[]

export const Style = {
  Shed: 0,
  Ranch: 1,
  Modern: 2,
  Split: 3,
  Traditional: 4,
  Mediterranean: 5,
  Farmhouse: 6,
  Hall: 7,
  Cottage: 8,
} as const
export type Style = (typeof Style)[keyof typeof Style]

/** Which sides of a wing the roof climbs from. None is a flat roof, two opposite are a gable, all four a hip. */
export const FRONT = 1
export const RIGHT = 2
export const BACK = 4
export const LEFT = 8
const SIDES = [FRONT, RIGHT, BACK, LEFT]

export interface Rect {
  x0: number
  z0: number
  x1: number
  z1: number
}

export interface Wing extends Rect {
  /** Height of the roof surface along its lowest edge, above the floor. */
  eave: number
  slopes: number
  pitch: number
  /** The plan of the walls, set back under the eaves. Missing on an open porch. */
  body: Rect | null
  /** The outline before any of it was run on into a neighbour. */
  edge: Rect
}

/** An uncovered stretch of outside wall, in a frame of its own: u to the right, y up, facing `yaw`. */
export interface Face {
  x: number
  z: number
  yaw: number
  /** 0 front, 1 right, 2 back, 3 left. */
  side: number
  len: number
  wing: Wing
}

export interface Opening {
  face: Face
  u: number
  y: number
  w: number
  h: number
  kind: 'window' | 'slider' | 'door' | 'garage'
  /** Reaches up under the roof, as in a modern house. */
  tall?: boolean
}

export const Skin = {
  Stucco: 0,
  Lap: 1,
  Batten: 2,
  Shake: 3,
  Brick: 4,
  Stone: 5,
  Concrete: 6,
  /** Painted wood with nothing to show but its colour. */
  Plain: 7,
} as const
export type Skin = (typeof Skin)[keyof typeof Skin]

export const Cover = {
  Shingle: 0,
  Tile: 1,
  Gravel: 2,
  Metal: 3,
} as const
export type Cover = (typeof Cover)[keyof typeof Cover]

export interface Home {
  x: number
  z: number
  yaw: number
  style: Style
  seed: number
  /** Floor level. */
  y: number
  /** Lowest ground under the walls. */
  low: number
  wings: Wing[]
  /** Short stretches of wall under the eaves where two wings meet. */
  links: { box: Rect; a: Wing; b: Wing }[]
  /** Depth of the roof edge. */
  slab: number
  skin: Skin
  wall: number
  /** Cladding and colour of the lowest metre at the front, or of the whole lower floor. */
  base: { skin: Skin; tint: number; top: number; all: boolean } | null
  /** Cladding of the triangle under a gable. */
  peak: { skin: Skin; tint: number } | null
  cover: Cover
  roof: number
  trim: number
  /** Window frames. */
  sash: number
  door: number
  garage: number
}

/** What each kind of house usually wears. The eaves and the depth of the roof edge are in metres. */
interface Habit {
  eaves: number
  slab: number
  skins: Skin[]
}

const HABITS: Record<Style, Habit> = {
  [Style.Shed]: { eaves: 0.3, slab: 0.14, skins: [Skin.Lap, Skin.Batten, Skin.Stucco] },
  [Style.Ranch]: { eaves: 0.65, slab: 0.19, skins: [Skin.Lap, Skin.Batten, Skin.Stucco, Skin.Lap, Skin.Shake] },
  [Style.Modern]: { eaves: 0.85, slab: 0.27, skins: [Skin.Batten, Skin.Stucco, Skin.Batten] },
  [Style.Split]: { eaves: 0.6, slab: 0.2, skins: [Skin.Lap, Skin.Stucco, Skin.Batten, Skin.Shake] },
  [Style.Traditional]: { eaves: 0.45, slab: 0.22, skins: [Skin.Lap, Skin.Shake, Skin.Lap, Skin.Stucco] },
  [Style.Mediterranean]: { eaves: 0.45, slab: 0.17, skins: [Skin.Stucco] },
  [Style.Farmhouse]: { eaves: 0.45, slab: 0.2, skins: [Skin.Batten] },
  [Style.Hall]: { eaves: 0.6, slab: 0.32, skins: [Skin.Stucco, Skin.Stucco, Skin.Batten] },
  [Style.Cottage]: { eaves: 0.35, slab: 0.17, skins: [Skin.Lap, Skin.Stucco, Skin.Shake] },
}

const PAINT: Record<Skin, number[]> = {
  [Skin.Stucco]: [0xe6ded0, 0xd8cebc, 0xcabfa9, 0xece7dc, 0xb9b09f, 0xd6c6a8, 0xa89c88, 0xc9c4b8],
  [Skin.Lap]: [0xeeeae0, 0xcfcabc, 0x9ea19a, 0x8a8d86, 0xa9a68c, 0xb8a78c, 0x7d8890, 0x8f8676, 0xe0d6c0, 0x6d7672, 0xc2c7c4],
  [Skin.Batten]: [0x978069, 0x85705a, 0xa99a84, 0xd9d3c4, 0x7d766a, 0x94978c, 0x725f4f, 0xb5a994, 0x868c82],
  [Skin.Shake]: [0x927d65, 0x7e6c59, 0x989080, 0x858a81, 0xa08f77, 0x73685b],
  [Skin.Brick]: [0x93604a, 0x7f5443, 0xa87a60, 0xb79a84, 0x8a6a58],
  [Skin.Stone]: [0x9d9078, 0x8c8472, 0xaa9c84, 0x7f7a70],
  [Skin.Concrete]: [0xa8a294],
  [Skin.Plain]: [0xf1eee6],
}
const PLASTER_WARM = [0xe8d9bd, 0xdfc9a2, 0xead9c4, 0xd8bd95, 0xf0e8d8, 0xcfae88]
const DOORS = [0x5c2f27, 0x24443f, 0x3b2b22, 0x2b3a52, 0x8a3b2c, 0x1f2224, 0x6d4a30]
const DOORS_BRIGHT = [0xd08a2c, 0xb8432b, 0x2f7f86, 0xc9b23c, 0x6d4a30, 0x3b2b22]
const SHINGLE = [0x75695b, 0x645c54, 0x83745f, 0x5a5550, 0x8f7e68, 0x766c61]

export const pick = <T>(list: T[], n: number): T => list[Math.min(list.length - 1, Math.floor(n * list.length))]

export function place(home: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(home.yaw)
  const s = Math.sin(home.yaw)
  return [home.x + c * lx + s * lz, home.z - s * lx + c * lz]
}

/** Height of a wing's roof above the floor. It carries on past the edges. */
export function roofAt(wing: Wing, x: number, z: number): number {
  const { edge, slopes } = wing
  let near = Infinity
  if (slopes & FRONT) near = Math.min(near, edge.z1 - z)
  if (slopes & RIGHT) near = Math.min(near, edge.x1 - x)
  if (slopes & BACK) near = Math.min(near, z - edge.z0)
  if (slopes & LEFT) near = Math.min(near, x - edge.x0)
  return near === Infinity ? wing.eave : wing.eave + wing.pitch * near
}

const holds = (r: Rect, x: number, z: number, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad

/** The top of the whole house over a point, or -Infinity in the open air. */
export function topAt(home: Home, x: number, z: number): number {
  let top = -Infinity
  for (const wing of home.wings) if (holds(wing, x, z)) top = Math.max(top, roofAt(wing, x, z))
  return top
}

/** A photograph from the air holds sunlight and haze as well as the shingle. */
function shingleTint(rgb: number): number {
  const c = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]
  const mean = (c[0] + c[1] + c[2]) / 3
  // Haze lifts the dark roofs, shade drags them down again at street level, and both flatten every colour.
  const level = Math.max(58, 60 + (mean - 85) * 0.96)
  // Haze is blue too, and shingles seldom are.
  const vivid = c[2] > c[0] ? 0.4 : 1.35
  return c.reduce((hex, v) => (hex << 8) | Math.round(Math.max(28, Math.min(226, level + (v - mean) * vivid))), 0)
}

export function readHome(row: HomeRow): Home {
  const [x, z, yaw, style, rgb] = row
  const seed = Math.round(x * 10) * 31 + Math.round(z * 10)
  const n = (k: number) => hash01(seed + k * 101)
  const habit = HABITS[style as Style]
  const wings: Wing[] = []
  for (let i = 5; i + 6 < row.length; i += 7) {
    const edge = { x0: row[i] / 10, z0: row[i + 1] / 10, x1: row[i + 2] / 10, z1: row[i + 3] / 10 }
    wings.push({ ...edge, edge, eave: row[i + 4] / 20, slopes: row[i + 5], pitch: row[i + 6] / 24, body: null })
  }
  const skin = pick(habit.skins, n(4))
  const clay = style === Style.Mediterranean || (rgb && isClay(rgb))
  const flat = !wings[0].slopes
  const home: Home = {
    x, z, yaw, seed,
    style: style as Style,
    y: 0,
    low: 0,
    wings,
    links: [],
    slab: habit.slab,
    skin,
    wall: pick(PAINT[skin], n(5)),
    base: null,
    peak: null,
    cover: clay ? Cover.Tile : flat ? Cover.Gravel : Cover.Shingle,
    roof: rgb ? shingleTint(rgb) : pick(SHINGLE, n(8)),
    trim: 0xf1eee6,
    sash: 0xf1eee6,
    door: pick(DOORS, n(9)),
    garage: 0xe8e4da,
  }
  dressUp(home, n)
  knit(home, habit.eaves)
  return home
}

function isClay(rgb: number): boolean {
  const [r, g, b] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]
  return r > 105 && r - b > 0.24 * r && r - g > 0.1 * r
}

/** Cladding, trim and colours that go together in each style. */
function dressUp(home: Home, n: (k: number) => number): void {
  const masonry = (top: number, all: boolean): Home['base'] => {
    const skin = n(11) > 0.42 ? Skin.Brick : Skin.Stone
    return { skin, tint: pick(PAINT[skin], n(12)), top, all }
  }
  const lum = (hex: number) => ((hex >> 16) & 255) * 0.3 + ((hex >> 8) & 255) * 0.6 + (hex & 255) * 0.1
  switch (home.style) {
    case Style.Ranch:
      if (n(10) > 0.45) home.base = masonry(0.95, false)
      if (n(13) > 0.6 && home.skin !== Skin.Batten) home.peak = { skin: Skin.Batten, tint: home.wall }
      // Aluminium sliders from the 1950s, or the white vinyl that replaced them.
      home.sash = n(14) > 0.65 ? 0x3a3530 : 0xf1eee6
      if (n(6) > 0.78) home.trim = 0x5a4a3c
      break
    case Style.Modern:
      home.trim = pick([0x3b332c, 0x2c2c2c, 0x6b5a48, 0xe6e2d8], n(6))
      home.sash = pick([0x24211f, 0x24211f, 0xd9d5ca], n(14))
      home.door = pick(DOORS_BRIGHT, n(9))
      home.garage = home.skin === Skin.Stucco ? 0x6f5b48 : home.wall
      if (n(10) > 0.7) home.base = { ...masonry(1.1, false)!, skin: Skin.Stone }
      break
    case Style.Split: {
      const plain = n(10)
      if (plain > 0.3) home.base = plain > 0.62 ? masonry(2.62, true) : { skin: Skin.Stucco, tint: pick(PAINT[Skin.Stucco], n(12)), top: 2.62, all: true }
      home.sash = n(14) > 0.7 ? 0x3a3530 : 0xf1eee6
      break
    }
    case Style.Traditional:
      if (n(10) > 0.5) home.base = { ...masonry(0.8, false)!, skin: Skin.Stone, tint: pick(PAINT[Skin.Stone], n(12)) }
      if (home.skin === Skin.Lap && n(13) > 0.4) home.peak = { skin: Skin.Shake, tint: home.wall }
      home.sash = n(14) > 0.8 ? 0x26241f : 0xf4f2ec
      break
    case Style.Mediterranean:
      home.wall = pick(PLASTER_WARM, n(5))
      home.trim = pick([0x5a4030, 0x6d4f39, 0xe9dfcc], n(6))
      home.sash = pick([0x4a382c, 0xeee8da, 0x3b3a36], n(14))
      home.door = 0x4d3323
      home.garage = 0x5b402d
      break
    case Style.Farmhouse:
      home.wall = pick([0xf2f0ea, 0xf2f0ea, 0xe9e6de, 0xdedad0, 0x4c5257], n(5))
      home.trim = home.wall
      home.sash = 0x1d1e20
      home.door = pick([0x7a5434, 0x1d1e20, 0x8b6a48], n(9))
      home.garage = pick([0xf2f0ea, 0x7a5434, 0x2a2c2e], n(15))
      if (n(10) > 0.6) home.base = { ...masonry(0.9, false)!, skin: Skin.Stone }
      break
    case Style.Hall:
      home.trim = pick([0x6b5f52, 0xe6e2d8, 0x8a8478], n(6))
      home.sash = 0x3a3a38
      break
    case Style.Cottage:
      home.trim = 0xf4f2ec
      if (n(10) > 0.6) home.base = masonry(0.8, false)
      break
    case Style.Shed:
      home.garage = 0xddd8cc
  }
  if (home.trim > 0xc00000 && lum(home.wall) > 218 && home.style !== Style.Farmhouse) home.garage = 0xd9d3c6
}

const SPAN: ['x0' | 'x1' | 'z0' | 'z1', 1 | -1][] = [['z1', 1], ['x1', 1], ['z0', -1], ['x0', -1]]

/** Middle of a side, `out` metres beyond it. */
function beyond(r: Rect, side: number, out: number): [number, number] {
  const [key, sign] = SPAN[side]
  const at = r[key] + sign * out
  return side % 2 ? [at, (r.z0 + r.z1) / 2] : [(r.x0 + r.x1) / 2, at]
}

/** How much of a side other wings stand against. */
function covered(home: Home, wing: Wing, side: number): number {
  const steps = 12
  let hit = 0
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    const [key, sign] = SPAN[side]
    const at = wing.edge[key] + sign * 0.15
    const [x, z] = side % 2 ? [at, wing.edge.z0 + (wing.edge.z1 - wing.edge.z0) * t] : [wing.edge.x0 + (wing.edge.x1 - wing.edge.x0) * t, at]
    if (home.wings.some((other) => other !== wing && holds(other.edge, x, z))) hit += 1
  }
  return hit / steps
}

/**
 * Sets the walls back under the eaves, and runs each wing on into the one it leans against: a
 * porch until it meets the wall, a cross gable until its ridge dies into the slope behind.
 */
function knit(home: Home, eaves: number): void {
  const { wings } = home
  const flush = new Map<Wing, boolean[]>()
  for (const wing of wings) {
    const sides = [false, false, false, false]
    flush.set(wing, sides)
    for (let side = 0; side < 4; side++) {
      if (wing.slopes & SIDES[side] || covered(home, wing, side) < 0.8) continue
      const [key, sign] = SPAN[side]
      const mine = (s: number) => roofAt(wing, ...beyond(wing.edge, side, s))
      const theirs = (s: number) => {
        const [x, z] = beyond(wing.edge, side, s)
        let top = -Infinity
        for (const other of wings) if (other !== wing && holds(other.edge, x, z, 0.02)) top = Math.max(top, roofAt(other, x, z))
        return top
      }
      let run = 0
      for (let s = 0.1; s < 16; s += 0.15) {
        const top = theirs(s)
        if (top === -Infinity) break
        if (top >= mine(s) - 0.01) {
          run = s
          break
        }
      }
      // Two roofs that share a ridge only touch.
      const level = Math.abs(theirs(0.05) - mine(0)) < 0.3
      if (!run && !level) continue
      sides[side] = true
      if (!run) continue
      let reach = Math.max(run + 0.05, eaves + 0.14)
      while (reach > run + 0.05 && theirs(reach) < mine(reach) - 0.02) reach -= 0.1
      wing[key] += sign * Math.max(0, reach)
    }
  }
  const front = Math.max(...wings.map((wing) => wing.edge.z1))
  for (const wing of wings) {
    const [w, d] = [wing.edge.x1 - wing.edge.x0, wing.edge.z1 - wing.edge.z0]
    const tight = flush.get(wing)!
    // A narrow lean-to along the front or back, against something bigger, is a porch.
    const lean = wing !== wings[0] && Math.min(w, d) < 2.7 && wing.eave < 3.6 && home.style !== Style.Hall && (wing.slopes === FRONT || wing.slopes === BACK || !wing.slopes)
    if (lean && (d < w ? tight[0] || tight[2] || covered(home, wing, wing.edge.z1 > front - 1 ? 2 : 0) > 0.8 : false)) continue
    const gapX = Math.min(eaves, Math.max(0.08, (w - 1.9) / 2))
    const gapZ = Math.min(eaves, Math.max(0.08, (d - 1.9) / 2))
    wing.body = {
      z1: tight[0] ? wing.z1 - 0.01 : wing.z1 - gapZ,
      x1: tight[1] ? wing.x1 - 0.01 : wing.x1 - gapX,
      z0: tight[2] ? wing.z0 + 0.01 : wing.z0 + gapZ,
      x0: tight[3] ? wing.x0 + 0.01 : wing.x0 + gapX,
    }
  }
  if (!wings.some((wing) => wing.body)) wings[0].body = { ...wings[0].edge }
  for (let i = 0; i < wings.length; i++) {
    for (let j = i + 1; j < wings.length; j++) {
      const [a, b] = [wings[i].body, wings[j].body]
      if (!a || !b) continue
      const over = (lo: 'x0' | 'z0', hi: 'x1' | 'z1') => [Math.max(a[lo], b[lo]), Math.min(a[hi], b[hi])]
      const [xa, xb] = over('x0', 'x1')
      const [za, zb] = over('z0', 'z1')
      const reach = eaves * 2 + 0.35
      if (xb - xa > 0.6 && zb < za && za - zb < reach) home.links.push({ box: { x0: xa, x1: xb, z0: zb - 0.1, z1: za + 0.1 }, a: wings[i], b: wings[j] })
      else if (zb - za > 0.6 && xb < xa && xa - xb < reach) home.links.push({ box: { x0: xb - 0.1, x1: xa + 0.1, z0: za, z1: zb }, a: wings[i], b: wings[j] })
    }
  }
}

/** What a face of a solid is for. */
export const Tag = {
  Wall: 0,
  Top: 1,
  Soffit: 2,
  Edge: 3,
} as const
export type Tag = (typeof Tag)[keyof typeof Tag]

/** The sloping (or flat) planes over a wing, lowered by `drop`. */
function lids(wing: Wing, drop: number): Plane[] {
  const { edge, slopes, pitch: p, eave } = wing
  const e = eave - drop
  const out: Plane[] = []
  if (slopes & FRONT) out.push(plane(0, 1, p, e + p * edge.z1))
  if (slopes & RIGHT) out.push(plane(p, 1, 0, e + p * edge.x1))
  if (slopes & BACK) out.push(plane(0, 1, -p, e - p * edge.z0))
  if (slopes & LEFT) out.push(plane(-p, 1, 0, e - p * edge.x0))
  if (!out.length) out.push([0, 1, 0, e])
  return out
}

/** Four upright planes in the order of the sides: front, right, back, left. */
const fences = (r: Rect): Plane[] => [[0, 0, 1, r.z1], [1, 0, 0, r.x1], [0, 0, -1, -r.z0], [-1, 0, 0, -r.x0]]

const WALLS: Side[] = [0, 1, 2, 3].map((plane) => ({ plane, tag: Tag.Wall }))

function peakOf(wing: Wing): number {
  const { edge } = wing
  if (!wing.slopes) return wing.eave
  const mx = (edge.x0 + edge.x1) / 2
  const mz = (edge.z0 + edge.z1) / 2
  let top = wing.eave
  for (const x of [wing.x0, mx, wing.x1]) for (const z of [wing.z0, mz, wing.z1]) top = Math.max(top, roofAt(wing, x, z))
  return top
}

/** Every solid piece of a house, standing `foot` metres into the ground. */
export function solidsOf(home: Home, foot: number): { solids: Solid[]; wings: Wing[] } {
  const solids: Solid[] = []
  const wings: Wing[] = []
  const add = (wing: Wing, body: Solid) => {
    solids.push(body)
    wings.push(wing)
  }
  for (const wing of home.wings) {
    const top = peakOf(wing)
    if (wing.body) {
      const r = wing.body
      add(wing, solid([...fences(r), [0, -1, 0, foot], ...lids(wing, 0.03)], WALLS, [r.x0, -foot, r.z0, r.x1, top, r.z1]))
    }
    const sides = SIDES.map((bit, i) => (wing.slopes & bit ? i : -1)).filter((i) => i >= 0)
    const up = lids(wing, 0)
    const { edge } = wing
    up.forEach((lid, k) => {
      const planes: Plane[] = [...fences(wing), lid, [-lid[0], -lid[1], -lid[2], -lid[3] + home.slab * lid[1]]]
      // Where this slope is the lowest of them all.
      const far = (side: number): [number, number, number] => (side === 0 ? [0, -1, edge.z1] : side === 1 ? [-1, 0, edge.x1] : side === 2 ? [0, 1, -edge.z0] : [1, 0, -edge.x0])
      const own = sides.length ? far(sides[k]) : null
      if (own) {
        for (const other of sides) {
          if (other === sides[k]) continue
          const o = far(other)
          planes.push(plane(own[0] - o[0], 0, own[1] - o[1], o[2] - own[2]))
        }
      }
      const faces: Side[] = [{ plane: 4, tag: Tag.Top }, { plane: 5, tag: Tag.Soffit }]
      for (let side = 0; side < 4; side++) faces.push({ plane: side, tag: Tag.Edge })
      add(wing, solid(planes, faces, [wing.x0, wing.eave - home.slab - 3, wing.z0, wing.x1, top + 0.01, wing.z1]))
    })
  }
  for (const { box: r, a, b } of home.links) {
    const top = Math.min(peakOf(a), peakOf(b))
    add(a, solid([...fences(r), [0, -1, 0, foot], ...lids(a, 0.03), ...lids(b, 0.03)], WALLS, [r.x0, -foot, r.z0, r.x1, top, r.z1]))
  }
  return { solids, wings }
}

/** Whether a point is inside any wall or roof. */
export function buried(home: Home, x: number, y: number, z: number): boolean {
  for (const wing of home.wings) {
    if (wing.body && holds(wing.body, x, z) && y < roofAt(wing, x, z)) return true
    if (holds(wing, x, z)) {
      const top = roofAt(wing, x, z)
      if (y < top && y > top - home.slab) return true
    }
  }
  for (const link of home.links) if (holds(link.box, x, z) && y < Math.min(roofAt(link.a, x, z), roofAt(link.b, x, z))) return true
  return false
}

/** The parts of each wing's outside wall that no other wing covers at the ground. */
export function facesOf(home: Home): Face[] {
  const out: Face[] = []
  const rects = home.wings.flatMap((wing) => (wing.body ? [wing.body] : [])).concat(home.links.map((link) => link.box))
  for (const wing of home.wings) {
    const r = wing.body
    if (!r) continue
    for (let side = 0; side < 4; side++) {
      const alongX = side % 2 === 0
      const [key, sign] = SPAN[side]
      const at = r[key]
      const probe = at + sign * 0.06
      let open: [number, number][] = [alongX ? [r.x0, r.x1] : [r.z0, r.z1]]
      for (const other of rects) {
        if (other === r) continue
        const [p0, p1, q0, q1] = alongX ? [other.z0, other.z1, other.x0, other.x1] : [other.x0, other.x1, other.z0, other.z1]
        if (probe < p0 || probe > p1) continue
        open = open.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, q0)], [Math.max(a, q1), b]]).filter(([a, b]) => b - a > 0.7)
      }
      for (const [a, b] of open) {
        const mid = (a + b) / 2
        out.push({ x: alongX ? mid : at, z: alongX ? at : mid, yaw: (side * Math.PI) / 2, side, len: b - a, wing })
      }
    }
  }
  return out
}

/** Local x and z of a point `away` metres in front of a wall. */
export function off(face: Face, u: number, away: number): [number, number] {
  const c = Math.cos(face.yaw)
  const s = Math.sin(face.yaw)
  return [face.x + c * u + s * away, face.z - s * u + c * away]
}

/** True where a rectangle of wall has a wall behind it and open air in front. */
export function clear(home: Home, face: Face, u: number, y: number, w: number, h: number): boolean {
  for (const s of [-0.5, 0, 0.5]) {
    const [bx, bz] = off(face, u + w * s, -0.1)
    if (roofAt(face.wing, bx, bz) - home.slab < y + h + 0.05) return false
    const [ax, az] = off(face, u + w * s, 0.07)
    for (const t of [0.02, 0.5, 1]) if (buried(home, ax, y + h * t, az)) return false
  }
  return true
}

/** Room heights are the same everywhere; what differs is how far down the hill the ground falls. */
export const STORY = 2.75

/** Where the doors and windows go. The same every time it is asked. `ground` gives the height of the ground against the floor. */
export function openingsOf(home: Home, ground: (x: number, z: number) => number): Opening[] {
  const faces = facesOf(home)
  const out: Opening[] = []
  const { style } = home
  const hall = style === Style.Hall
  const shed = style === Style.Shed
  const n = (k: number) => hash01(home.seed + k * 37 + 5)
  const front = faces.filter((face) => face.side === 0)
  const taken = new Map<Face, [number, number][]>()
  const take = (face: Face, u: number, w: number, h: number, kind: Opening['kind'], y = 0) => {
    out.push({ face, u, y, w, h, kind })
    const list = taken.get(face) ?? []
    // One a whole floor down leaves room for a window above it.
    if (y > -2) list.push([u - w / 2 - 0.45, u + w / 2 + 0.45])
    taken.set(face, list)
  }
  /** On a slope the garage and the front door open at the level of the ground outside, a floor below the rest. */
  const sill = (face: Face, u: number, least: number) => {
    const [x, z] = off(face, u, 1.2)
    const drop = ground(x, z)
    return drop < least ? drop + 0.1 : 0
  }
  /** Tries the middle of what is asked for, then either side of it. */
  const lidOver = (face: Face) => {
    const [x, z] = off(face, 0, -0.1)
    return roofAt(face.wing, x, z) - home.slab
  }
  /** As tall as asked for, or as the eaves allow. */
  const fit = (face: Face, h: number) => Math.min(h, Math.max(1.92, lidOver(face) - 0.1))
  const settle = (face: Face, want: number, w: number, tall: number): number | null => {
    const h = fit(face, tall)
    const room = Math.max(0, face.len / 2 - w / 2 - 0.25)
    for (const nudge of [0, 0.6, -0.6, 1.2, -1.2, 2, -2, 3, -3]) {
      const u = Math.max(-room, Math.min(room, want + nudge))
      if (clear(home, face, u, 0, w, h)) return u
    }
    return null
  }
  let garage: Face | undefined
  if (!hall) {
    // The narrowest front wing that fits two cars is nearly always the garage.
    const wide = front.filter((face) => face.len >= 5.5).sort((a, b) => a.len - b.len)
    for (const face of wide) {
      const spare = face.len - 5.4
      const u = settle(face, spare < 1.6 ? 0 : (face.x < 0 ? -1 : 1) * (spare / 2), 4.9, 2.15)
      if (u === null || (wide.length === 1 && face.len < 8 && front.length < 2)) continue
      garage = face
      take(face, u, 4.9, fit(face, 2.15), 'garage', sill(face, u, -0.35))
      break
    }
    if (!garage) {
      const single = front.filter((face) => face.len >= 3.2).sort((a, b) => a.len - b.len)[0]
      if (single && (shed || front.length > 1 || single.len > 8)) {
        const u = settle(single, single.len > 6 ? single.len / 2 - 1.8 : 0, 2.6, 2.1)
        if (u !== null) {
          garage = single
          take(single, u, 2.6, fit(single, 2.1), 'garage', sill(single, u, -0.35))
        }
      }
    }
  }
  if (!shed) {
    const order = [...front.filter((face) => face !== garage && face.len > 1.8).sort((a, b) => b.len - a.len), ...front.filter((face) => face === garage || face.len <= 1.8), ...faces.filter((face) => face.side % 2 === 1).sort((a, b) => b.z - a.z)]
    for (const entry of order) {
      const busy = taken.get(entry)?.[0]
      const [a, b] = busy ? (busy[0] + entry.len / 2 > entry.len / 2 - busy[1] ? [-entry.len / 2, busy[0]] : [busy[1], entry.len / 2]) : [-entry.len / 2, entry.len / 2]
      if (b - a < 1.5) continue
      const w = hall ? 2 : style === Style.Mediterranean || style === Style.Farmhouse ? 1.25 : 1.05
      const u = settle(entry, a + (b - a) * (b - a < 4 ? 0.5 : 0.3 + n(1) * 0.4), w, 2.12)
      if (u === null || (busy && u + w / 2 > busy[0] && u - w / 2 < busy[1])) continue
      take(entry, u, w, fit(entry, 2.12), 'door', sill(entry, u, -1.7))
      break
    }
  }
  const modern = style === Style.Modern
  const upright = style === Style.Traditional || style === Style.Farmhouse || style === Style.Cottage || style === Style.Mediterranean
  for (const face of faces) {
    const bay = shed ? 5 : hall ? 3.1 : modern && face.side === 2 ? 2.7 : upright ? 2.9 : 3.4
    const bays = Math.floor((face.len - 0.4) / bay) || (face.len > 1.9 ? 1 : 0)
    const step = face.len / Math.max(1, bays)
    const top = lidOver(face)
    // Window heads line up, a little lower where the eaves are low.
    const head = Math.max(1.75, Math.min(2.16, top - 0.09))
    const first = shed ? 0 : -1
    const floors = Math.max(1, 1 + Math.floor((top - 2) / STORY))
    for (let floor = first; floor < floors; floor++) {
      const base = floor * STORY
      for (let i = 0; i < bays; i++) {
        const u = ((i + 0.5) / bays - 0.5) * face.len
        const odd = hash01(home.seed + Math.round(face.x * 7 + face.z * 13) + face.side * 5 + i * 3 + floor * 17)
        const rear = face.side === 2
        // Never where the hill has been cut and stands against the wall, and below the floor only where it drops away.
        const [gx, gz] = off(face, u, 0.6)
        const soil = floor <= 0 ? ground(gx, gz) - base : -Infinity
        const slider = floor <= 0 && rear && soil < 0.2 && (floor === 0 || soil > -0.5) && odd > (modern ? 0.3 : 0.62) && !hall && !shed
        const flank = face.side % 2 === 1
        let w = slider ? 2.4 : hall ? 1.9 : modern ? (flank ? 1 + odd : 1.9 + odd * 0.5) : upright ? (face.side === 0 && odd > 0.5 ? 1.7 : 0.95) : flank ? 0.8 + odd * 0.7 : 1.5 + odd * 0.9
        w = Math.min(w, step - 0.55)
        if (w < 0.5) continue
        if (floor === 0 && taken.get(face)?.some(([a, b]) => u + w / 2 > a && u - w / 2 < b)) continue
        if (!slider && odd < (face.side === 0 ? 0.04 : flank ? 0.3 : 0.12) && !hall) continue
        const strip = !slider && face.side !== 0 && odd > (modern ? 0.7 : 0.88)
        let h = slider ? Math.min(2.1, head - 0.02) : strip ? 0.6 : hall ? 1.5 : upright ? 1.42 : modern && face.side === 0 ? (odd > 0.55 ? 2 : 0.7) : 1.22
        let y = slider ? 0.03 : head - h
        const tall = modern && floor === floors - 1 && slider && top - base > 2.75
        if (tall) h = Math.min(top - base - 0.2, 3.1)
        if (!slider && soil > y - 0.1) continue
        y += base
        if (!clear(home, face, u, y, w, h)) {
          if (!tall) continue
          h = 2.1
          if (!clear(home, face, u, y, w, h)) continue
        }
        out.push({ face, u, y, w, h, kind: slider ? 'slider' : 'window', tall })
      }
    }
  }
  return out
}
