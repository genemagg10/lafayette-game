import { Frame, rect, type P } from './kit.ts'
import { readingStreet } from './reading.ts'
import { SERIF, frontage, hex, words, write, type Site } from './site.ts'

const BRONZE = 0x5b4c40
const AMBER = 0xcdb084
const TEAK = 0x94623c

interface Wing {
  /** Two corners of the front, left to right as you face it. The rest is measured from there. */
  at: [number, number, number, number]
  /** The edge of the roof: along the front, and back from it. Walls stand `over` inside it. */
  roof: [s0: number, s1: number, d0: number, d1: number]
  over: number
  /** Height of the eaves, and how far the roof climbs from them. */
  eave: number
  rise: number
  /** The ridge runs along the front and each end is a gable. Left out, the roof is hipped. */
  gable?: boolean
  /** How steep the ends of a hipped roof are: the length they climb over. */
  ends?: number
  /** A second roof on a band of windows, standing on the first where that meets it at `foot`. */
  lantern?: { roof: [number, number, number, number]; foot: number; eave: number; rise: number; ends: number }
}

/** Four slopes from one rectangle up to a smaller one, or to a ridge. */
function slopes(f: Frame, [a, b, c, d]: Wing['roof'], y0: number, [i, j, k, l]: Wing['roof'], y1: number): void {
  const low: P[] = [[a, y0, d], [b, y0, d], [b, y0, c], [a, y0, c]]
  const high: P[] = [[i, y1, l], [j, y1, l], [j, y1, k], [i, y1, k]]
  for (let e = 0; e < 4; e++) f.face('seam', [low[e], low[(e + 1) % 4], high[(e + 1) % 4], high[e]], hex(BRONZE))
}

/** A hipped roof with a teak edge, its ridge along the longer side. */
function hipped(f: Frame, roof: Wing['roof'], y: number, rise: number, ends = Infinity): void {
  const [a, b, c, d] = roof
  const thick = 0.24
  const wide = b - a > d - c
  const half = (wide ? d - c : b - a) / 2
  const run = Math.min(ends, half)
  slopes(f, roof, y + thick, wide ? [a + run, b - run, c + half, c + half] : [a + half, a + half, c + run, d - run], y + thick + rise)
  eaves(f, roof, y, thick)
}

function eaves(f: Frame, [a, b, c, d]: Wing['roof'], y: number, thick: number): void {
  f.box('trim', a, b, y, y + thick, c, d, hex(TEAK), 'ut')
  f.face('trim', [[a, y, c], [b, y, c], [b, y, d], [a, y, d]], hex(TEAK, 0.6))
}

/**
 * One hall of the library: gold stone between tall windows, teak under the eaves, and a deep
 * dark metal roof. Four sides alike, so it holds up from Golden Gate Way and from the air.
 */
function hall(site: Site, wing: Wing): Frame {
  const { f } = frontage(site, ...wing.at)
  // Coursed granite, thinner than the town's sawn blocks.
  f.fine = 1.7
  const [a, b, c, d] = wing.roof
  const { over, eave, rise, lantern } = wing
  const [s0, s1, d0, d1] = [a + over, b - over, c + over, d - over]
  const amber = hex(AMBER)
  const teak = hex(TEAK)
  const dark = hex(0x2a2622)
  // Under a gable the wall runs up past the eaves to meet the slope.
  const pitch = wing.gable ? rise / ((d - c) / 2) : 0
  const high = eave + pitch * over
  for (const [s, at, turn, long] of [[s0, d1, 0, s1 - s0], [s1, d1, Math.PI / 2, d1 - d0], [s1, d0, Math.PI, s1 - s0], [s0, d0, -Math.PI / 2, d1 - d0]] as const) {
    const g = f.at(s, at, turn)
    g.box('stone', 0, long, -8, 0.8, -0.2, 0.12, amber, 'ub')
    const bays = Math.max(1, Math.round(long / 3.1))
    const bay = long / bays
    const head = high - 0.55
    for (let i = 0; i < bays; i++) {
      const at = i * bay
      if (i === 0 || i === bays - 1 || i % 5 === 3) {
        g.box('stone', at, at + bay, 0.8, head, -0.3, 0.1, amber, 'ub')
        continue
      }
      g.window(at + 0.34, at + bay - 0.34, 0.9, head - 0.1, -0.1, 0.17 + i * 0.13, dark, { cols: 2, rows: Math.max(2, Math.round(high / 1.7)), upstairs: false, bar: 0.08 })
      g.box('stone', at, at + 0.3, 0.8, head, -0.1, 0.42, amber, 'ub')
      g.box('stone', at + bay - 0.3, at + bay, 0.8, head, -0.1, 0.42, amber, 'ub')
    }
    for (let y = head; y < high - 0.05; y += 0.22) g.box('trim', -0.04, long + 0.04, y, y + 0.19, -0.1, 0.16, teak, 'ub')
  }
  if (wing.gable) f.gable('seam', s0, s1, d0, d1, high, rise - pitch * over, hex(BRONZE), { axis: 's', over, trim: teak, wall: 'stone', wallColor: amber, thick: 0.2 })
  else if (!lantern) hipped(f, wing.roof, eave, rise, wing.ends)
  else {
    const [i, j, k, l] = lantern.roof
    const lip = 0.8
    const core: Wing['roof'] = [i + lip, j - lip, k + lip, l - lip]
    slopes(f, wing.roof, eave + 0.24, core, lantern.foot)
    eaves(f, wing.roof, eave, 0.24)
    for (const [s, at, turn, long] of [[core[0], core[3], 0, core[1] - core[0]], [core[1], core[3], Math.PI / 2, core[3] - core[2]], [core[1], core[2], Math.PI, core[1] - core[0]], [core[0], core[2], -Math.PI / 2, core[3] - core[2]]] as const) {
      const g = f.at(s, at, turn)
      g.window(0.1, long - 0.1, lantern.foot + 0.15, lantern.eave, 0, 0.44, dark, { cols: Math.max(2, Math.round(long / 1.6)), upstairs: false, floor: lantern.foot - 1 })
      g.box('trim', 0, long, lantern.foot - 0.1, lantern.foot + 0.15, -0.1, 0.08, teak, 'b')
    }
    hipped(f, lantern.roof, lantern.eave, lantern.rise, lantern.ends)
    site.block(f.plot(...core), f.y + lantern.eave + lantern.rise * 0.6)
  }
  site.block(f.plot(s0, s1, d0, d1), f.y + high)
  return f
}

/** Lafayette Library and Learning Center: plan, heights and roofs from the laser scan, looks from photographs. */
export function library(site: Site): void {
  // The reading hall under its lantern, the low wing that reaches the boulevard, and the arm along Golden Gate Way.
  hall(site, {
    at: [809.8, -454, 781.2, -448.7], roof: [-1.2, 27.4, -47, 0.3], over: 1.7, eave: 3.1, rise: 2.3,
    lantern: { roof: [-0.2, 17.9, -41.6, -8.7], foot: 5.55, eave: 7.75, rise: 2.8, ends: 3.2 },
  })
  const north = hall(site, { at: [815.6, -475.6, 803.2, -475.9], roof: [-2.3, 10, -27.5, 0.2], over: 1.6, eave: 3.95, rise: 1.75 })
  hall(site, { at: [835.4, -437.6, 811.4, -436.2], roof: [-4.3, 25.5, -21.4, -0.2], over: 1.5, eave: 4, rise: 3.1, gable: true })
  hall(site, { at: [847, -422.3, 835.8, -421.6], roof: [-1, 12.2, -8, 1], over: 1, eave: 3.6, rise: 1.3 })
  write(site, north, -0.2, 7.9, 3.42, 3.96, -1.2, words('LAFAYETTE LIBRARY', { ink: '#f3e3c2', font: SERIF, size: 0.86 }), 0.9)
  arcade(site)
  readingStreet(site)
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

/** The community hall: one broad hipped roof, and a small wing behind. */
export function communityHall(site: Site): void {
  const f = hall(site, { at: [791.2, -473.6, 769, -468.8], roof: [-2.4, 20.6, -17.3, 0.2], over: 1.6, eave: 6, rise: 2.4 })
  hall(site, { at: [780.3, -452.8, 772.5, -451.2], roof: [0.4, 11, -12.1, 0], over: 1.2, eave: 4.05, rise: 1.35, ends: 2.5 })
  write(site, f, 5, 13.4, 5.42, 6.02, -1.2, words('COMMUNITY HALL', { ink: '#f3e3c2', font: SERIF, size: 0.84 }), 0.9)
}

/** Town Hall Theatre, School Street at Moraga Road: the brown shingled hall of 1914. Its ridge is 10.2 m up in the scan. */
export function townHall(site: Site): void {
  const f = frontage(site, 612, 11, 610.2, 25.4).f.at(0.6, -2.9)
  const w = 12.4
  const deep = -24.8
  const mid = w / 2
  const eave = 7.25
  const brown = hex(0x6e4c38)
  const white = hex(0xefe8d8)
  const roof = hex(0x4f4842)
  f.box('shingle', 0, w, -2, eave, deep, 0, brown, 'utf')
  f.wall('shingle', rect(0, w, -2, eave), [], 0, brown, 0)
  f.gable('shingle', 0, w, deep, 0, eave, 2.8, roof, { over: 0.75, trim: white, wall: 'shingle', wallColor: brown })
  // The entrance porch has its own small gable.
  f.box('shingle', mid - 2.3, mid + 2.3, 2.7, 3.1, 0, 1.7, brown, 'b')
  f.gable('shingle', mid - 2.3, mid + 2.3, 0, 1.7, 3.1, 1.1, roof, { over: 0.35, trim: white, wall: 'shingle', wallColor: brown })
  for (const s of [mid - 2.1, mid + 2.1]) f.box('trim', s - 0.15, s + 0.15, -0.6, 2.7, 1.35, 1.65, white, 'ut')
  f.window(mid - 1.25, mid + 1.25, 0.05, 2.45, 0, 0.5, white, { cols: 2, rows: 2, upstairs: false })
  for (const s of [1, w - 2.6]) f.window(s, s + 1.6, 1, 3, 0, 0.3, white, { cols: 2, rows: 3, sill: true })
  f.window(mid - 1.7, mid + 1.7, 4.9, 6.9, 0, 0.7, white, { cols: 4, rows: 2, sill: true, floor: 4 })
  write(site, f, mid - 2.2, mid + 2.2, 2.62, 3.16, 1.74, words('TOWN HALL THEATRE', { ink: '#f3e6c4', font: SERIF, size: 0.78 }), 0.7)
  for (const turn of [-1, 1]) {
    const g = turn < 0 ? f.at(0, deep, -Math.PI / 2) : f.at(w, 0, Math.PI / 2)
    for (let i = 0; i < 6; i++) g.window(1.6 + i * 3.9, 3 + i * 3.9, 2.2, 5.2, 0, 0.1 + i * 0.17, white, { cols: 2, rows: 4, sill: true })
  }
  site.block(f.plot(0, w, deep, 0), f.y + 8.4)
}
