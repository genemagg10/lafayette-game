import { hash01 } from './math.ts'
import { BACK, FRONT, clear, facesOf, knit, off, roofAt, type Face, type Mass, type Wing } from './massing.ts'

/**
 * How one house goes together. A row of homes.json gives the measured roof: a few overlapping
 * wings, each with its eave height, its pitch, and which of its sides slope. `massing.ts` turns that
 * into walls and roofs. This file decides what the map cannot say: cladding, windows and doors.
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

export interface Home extends Mass {
  style: Style
  seed: number
  /** Floor level. */
  y: number
  /** Lowest ground under the walls. */
  low: number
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
    rim: 0,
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
  const main = wings[0]
  const front = Math.max(...wings.map((wing) => wing.edge.z1))
  knit(home, habit.eaves, () => habit.eaves, ({ edge, slopes, eave }, against) => {
    // A narrow lean-to along the front or back, against something bigger, is a porch.
    const [w, d] = [edge.x1 - edge.x0, edge.z1 - edge.z0]
    if (edge === main.edge || d > w || d > 2.7 || eave > 3.6 || home.style === Style.Hall || (slopes && slopes !== FRONT && slopes !== BACK)) return false
    return against(edge.z1 > front - 1 ? 2 : 0) || against(0)
  })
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
