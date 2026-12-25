import { Frame, rect } from './kit.ts'
import { SERIF, frontage, hex, words, write, type Site } from './site.ts'

const BRONZE = 0x5b4c40
const AMBER = 0xcbaa7a
const TEAK = 0x94623c

interface Wing {
  /** Two corners of the front, left to right as you face it, and how far back it goes. */
  at: [number, number, number, number]
  deep: number
  high: number
  rise: number
  /** A band of windows and a second roof above the first. */
  lantern?: boolean
  over?: number
}

/**
 * One hall of the library: gold stone between tall windows, teak under the eaves, and a deep
 * dark metal roof. Four sides alike, so it holds up from Golden Gate Way and from the air.
 */
function hall(site: Site, wing: Wing): Frame {
  const [x1, z1, x2, z2] = wing.at
  const w = Math.hypot(x2 - x1, z2 - z1)
  const u: [number, number] = [(x2 - x1) / w, (z2 - z1) / w]
  const { deep, high } = wing
  const probe = new Frame(site.skins, x1, z1, u[0], u[1], 0)
  let top = -Infinity
  for (const [s, d] of [[0, 0], [w, 0], [w, -deep], [0, -deep], [w / 2, -deep / 2]]) {
    const [x, , z] = probe.world([s, 0, d])
    top = Math.max(top, site.ground(x, z))
  }
  const f = new Frame(site.skins, x1, z1, u[0], u[1], top + 0.02)
  const amber = hex(AMBER)
  const teak = hex(TEAK)
  const dark = hex(0x2a2622)
  for (const [s, d, turn, long] of [[0, 0, 0, w], [w, 0, Math.PI / 2, deep], [w, -deep, Math.PI, w], [0, -deep, -Math.PI / 2, deep]] as const) {
    const g = f.at(s, d, turn)
    g.box('stone', 0, long, -6, 0.9, -0.2, 0.12, amber, 'ub')
    const bays = Math.max(1, Math.round(long / 3.1))
    const bay = long / bays
    for (let i = 0; i < bays; i++) {
      const a = i * bay
      const solid = i === 0 || i === bays - 1 || i % 5 === 3
      if (solid) {
        g.box('stone', a, a + bay, 0.9, high - 0.9, -0.3, 0.1, amber, 'ub')
        continue
      }
      g.window(a + 0.34, a + bay - 0.34, 1, high - 1.05, -0.1, 0.17 + i * 0.13, dark, { cols: 2, rows: 3, upstairs: false, bar: 0.08 })
      g.box('stone', a, a + 0.3, 0.9, high - 0.9, -0.1, 0.42, amber, 'ub')
      g.box('stone', a + bay - 0.3, a + bay, 0.9, high - 0.9, -0.1, 0.42, amber, 'ub')
    }
    for (let y = high - 0.9; y < high - 0.05; y += 0.22) g.box('trim', -0.04, long + 0.04, y, y + 0.19, -0.1, 0.16, teak, 'ub')
  }
  const over = wing.over ?? 1.7
  const roof = hex(BRONZE)
  if (!wing.lantern) f.hip('seam', 0, w, -deep, 0, high, wing.rise, roof, { over, trim: teak, eave: 0.24 })
  else {
    const inset = Math.min(w, deep) * 0.27 + over
    const k = inset - over
    f.hip('seam', 0, w, -deep, 0, high, wing.rise * 0.55, roof, { over, inset, trim: teak, eave: 0.24 })
    const y = high + 0.24 + wing.rise * 0.55
    const band = 1.25
    for (const [s, d, turn, long] of [[k, -k, 0, w - 2 * k], [w - k, -k, Math.PI / 2, deep - 2 * k], [w - k, -deep + k, Math.PI, w - 2 * k], [k, -deep + k, -Math.PI / 2, deep - 2 * k]] as const) {
      const g = f.at(s, d, turn)
      g.window(0.1, long - 0.1, y + 0.1, y + band, 0, 0.44, dark, { cols: Math.max(2, Math.round(long / 1.6)), upstairs: false, floor: y - 1 })
    }
    f.hip('seam', k, w - k, -deep + k, -k, y + band, wing.rise * 0.75, roof, { over: over * 0.8, trim: teak, eave: 0.22 })
    site.block(f.plot(k, w - k, -deep + k, -k), f.y + y + band + wing.rise * 0.75)
  }
  return f
}

/** Lafayette Library and Learning Center: wings read from its map outline, looks from photographs. */
export function library(site: Site, poly: number[]): void {
  // The reading hall, the wing that reaches the boulevard, and the arm along Golden Gate Way.
  hall(site, { at: [809.8, -454, 781.2, -448.7], deep: 46.5, high: 5.6, rise: 3.4, lantern: true })
  const north = hall(site, { at: [815.6, -475.6, 803.2, -475.9], deep: 24, high: 6.4, rise: 2.8, over: 1.9 })
  hall(site, { at: [835.4, -437.6, 811.4, -436.2], deep: 20.5, high: 5.2, rise: 2.8, lantern: true })
  hall(site, { at: [847, -422.3, 835.8, -421.6], deep: 7, high: 3.6, rise: 1.3, over: 1 })
  write(site, north, 0.9, 11.5, 5.5, 6.25, 0.2, words('LAFAYETTE LIBRARY', { ink: '#f3e3c2', font: SERIF, size: 0.86 }), 0.9)
  arcade(site)
  site.block(poly, site.ground(800, -450) + 6.4)
}

/** Teak posts and beams along the pavement, from the community hall to the library door. */
function arcade(site: Site): void {
  const { f, w } = frontage(site, 802, -477.6, 792.6, -475.8)
  const teak = hex(TEAK)
  const n = 4
  for (let i = 0; i <= n; i++) {
    const s = (w * i) / n
    for (const d of [0, -4]) {
      f.box('stone', s - 0.3, s + 0.3, -3, 0.9, d - 0.3, d + 0.3, hex(AMBER))
      f.box('trim', s - 0.14, s + 0.14, 0.9, 3.5, d - 0.14, d + 0.14, teak, 'ut')
      site.block(f.plot(s - 0.3, s + 0.3, d - 0.3, d + 0.3), f.y + 3.4)
    }
    f.box('trim', s - 0.09, s + 0.09, 3.7, 3.95, -5, 1, teak, '')
  }
  for (const d of [0, -4]) f.box('trim', -0.8, w + 0.8, 3.46, 3.72, d - 0.11, d + 0.11, teak, '')
  for (let i = 0; i < 14; i++) f.box('trim', -0.6, w + 0.6, 3.95, 4.03, -4.7 + i * 0.4, -4.55 + i * 0.4, hex(TEAK, 0.85), '')
}

export function communityHall(site: Site, poly: number[]): void {
  const f = hall(site, { at: [791.2, -473.6, 769, -468.8], deep: 18.6, high: 5, rise: 3, lantern: true })
  hall(site, { at: [779, -450.8, 770, -449.9], deep: 9.6, high: 3.7, rise: 1.6, over: 1.2 })
  write(site, f, 7, 16, 4.15, 4.85, 0.2, words('COMMUNITY HALL', { ink: '#f3e3c2', font: SERIF, size: 0.84 }), 0.9)
  site.block(poly, f.y + 5)
}

/** Town Hall Theatre, School Street at Moraga Road: the brown shingled hall of 1914. */
export function townHall(site: Site): void {
  const { f, w } = frontage(site, 612, 11, 610.2, 25.4)
  const deep = -26
  const brown = hex(0x6e4c38)
  const white = hex(0xefe8d8)
  const roof = hex(0x4f4842)
  f.box('shingle', 0, w, -2, 5.6, deep, 0, brown, 'utf')
  f.wall('shingle', rect(0, w, -2, 5.6), [], 0, brown, 0)
  f.gable('shingle', 0, w, deep, 0, 5.6, 4.2, roof, { over: 0.8, trim: white, wall: 'shingle', wallColor: brown })
  // The entrance porch has its own small gable.
  f.box('shingle', w / 2 - 2.6, w / 2 + 2.6, 3, 3.5, 0, 2.4, brown, 'b')
  f.gable('shingle', w / 2 - 2.6, w / 2 + 2.6, 0, 2.4, 3.5, 1.5, roof, { over: 0.4, trim: white, wall: 'shingle', wallColor: brown })
  for (const s of [w / 2 - 2.4, w / 2 + 2.4]) f.box('trim', s - 0.16, s + 0.16, -0.6, 3, 2, 2.32, white, 'ut')
  f.window(w / 2 - 1.3, w / 2 + 1.3, 0.05, 2.6, 0, 0.5, white, { cols: 2, rows: 2, upstairs: false })
  for (const s of [1.2, w - 2.9]) f.window(s, s + 1.7, 1, 2.9, 0, 0.3, white, { cols: 2, rows: 3, sill: true })
  f.window(w / 2 - 1.5, w / 2 + 1.5, 6, 7.9, 0, 0.7, white, { cols: 3, rows: 2, sill: true, floor: 5 })
  write(site, f, w / 2 - 2.5, w / 2 + 2.5, 3.02, 3.62, 2.44, words('TOWN HALL THEATRE', { ink: '#f3e6c4', font: SERIF, size: 0.78 }), 0.7)
  for (const turn of [-1, 1]) {
    const g = turn < 0 ? f.at(0, deep, -Math.PI / 2) : f.at(w, 0, Math.PI / 2)
    for (let i = 0; i < 6; i++) g.window(2 + i * 4, 3.3 + i * 4, 1.4, 3.9, 0, 0.1 + i * 0.17, white, { cols: 2, rows: 4, sill: true })
  }
  site.block(f.plot(0, w, deep, 0), f.y + 8)
  site.block(f.plot(w / 2 - 1.5, w / 2 + 1.5, deep, 0), f.y + 9.8)
}

