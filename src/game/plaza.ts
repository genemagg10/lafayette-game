import * as THREE from 'three'
import { bench, bin, foot, planter } from './furniture.ts'
import { Frame, rect, type P } from './kit.ts'
import { hash01 } from './math.ts'
import type { Ring } from './paving.ts'
import { bed, inset } from './planting.ts'
import { SERIF, frontage, hex, words, write, type Paint, type Site } from './site.ts'

const TIMBER = 0x4a3426
const STONE = 0xb3a58f
/** Laid over red clay in the picture of the pavers, these two come out as the plaza's own colors. */
const PAVER = new THREE.Color(0.87, 1.05, 1.27)
const WAY = new THREE.Color(0.6, 0.92, 1.12)

/**
 * Plaza Park as the laser scan of 2018 saw it, checked against the city's and the history societies'
 * notes: a lawn between two vine pergolas that run with Moraga Road, not along Plaza Way. Everything is
 * in map metres, north up, going round each shape.
 */
const LAWN: Ring = [[571, -432.5], [586, -434.1], [601, -435.5], [602.3, -422.5], [592, -421.2], [571.8, -418.7]]

/** Paving from the back of one planting strip to the back of the next. */
const FLOOR: Ring = [
  [563, -436.8], [563.6, -438], [564.7, -438.8], [566, -439.2], [566.4, -436.9], [571.2, -437.9], [580, -438.7], [590, -440.5], [600.6, -442.3], [600.4, -445.3], [602, -444.8],
  [603.4, -443.3], [603.9, -441.6], [605.2, -438], [606, -434], [607, -430.2], [608, -427.4], [609.2, -425], [609.3, -421.5], [607.9, -421.4], [601, -419.8], [600.4, -420.1],
  [599, -421.5], [595.4, -421.3], [590.8, -418.8], [587.4, -420.3], [585.4, -420.1], [581.2, -417], [577.4, -418.8], [574.9, -418.6], [572.6, -417.1], [569.2, -416.6], [567.9, -415.8],
  [567.2, -416.2], [566.2, -416.4], [565.8, -421], [565.2, -429], [564.8, -433.9], [563, -434.4],
]

/** The strips along the curbs, and the bed that ends in the statue. */
const STRIPS: Ring[] = [
  [[571.2, -437.9], [571.4, -440.4], [577.8, -441.7], [585.7, -443.2], [597.7, -445.3], [600.4, -445.3], [600.6, -442.3], [590, -440.5], [580, -438.7]],
  [[563, -434.4], [564.8, -433.9], [565.2, -429], [565.8, -421], [566.2, -416.4], [567.9, -415.8], [567.7, -412.9], [564.1, -412.5], [563.7, -418], [563.2, -426]],
  [[603.9, -441.6], [604.7, -440.3], [607.3, -434.6], [608.3, -432.7], [610.8, -429.4], [614.6, -425.1], [614.5, -424.5], [613.3, -423.9], [611, -421.7], [609.3, -421.5], [609.2, -425], [608, -427.4], [607, -430.2], [606, -434], [605.2, -438]],
]
const CORNER_BED: Ring = [[566, -439.2], [571.4, -440.4], [571.2, -437.9], [566.4, -436.9]]

/** Knee high boxes, each with its tree: middle, and half their width. */
const PLANTERS: [number, number, number][] = [
  [569.7, -434.9, 0.95], [574.5, -434.9, 1.1], [579.3, -435.6, 1.15], [589.5, -437.1, 1.2], [594.6, -437.5, 1.2], [599.7, -437.7, 1.1],
  [572.2, -416, 1.1], [581.8, -417.7, 1.2], [591.8, -419.5, 1.2], [602, -420.3, 1],
]

/** Plaza Way is paved from the park to the shops, and as far as Golden Gate Way. */
const PLAZA_WAY: Ring = [
  [563.9, -412.3], [567.6, -412.6], [567.9, -415.9], [569.3, -416.8], [572.6, -417.3], [574.9, -418.8], [577.4, -419], [581.2, -417.2], [585.4, -420.3], [587.4, -420.5], [590.8, -419],
  [595.4, -421.5], [599, -421.7], [600.7, -420], [607.9, -421.6], [610.9, -421.4], [613.6, -423.8], [618.6, -422.1], [621.4, -420.4], [628.2, -415.8], [630.2, -414],
  [632.1, -411.4], [631.2, -405.2], [626.9, -402.3], [626, -403.6], [613, -402], [612, -400], [599, -399], [598, -399.6], [568, -396.2], [566.6, -397.4], [567.2, -400], [567, -402.3], [567.6, -404.4], [564.6, -404.9],
]
const WAY_BEDS: Ring[] = [
  [[571.6, -404.4], [571.4, -407], [572.6, -409], [575.4, -409.1], [577.1, -407.6], [577.1, -405.2], [575.6, -403.9], [573, -403.7]],
  [[607, -402.5], [606.9, -405], [607.7, -405.6], [609, -405.7], [609.6, -405.2], [609.4, -403]],
  [[615.3, -418.7], [617.8, -421.6], [618.8, -421.8], [620.6, -420.4], [619, -416.9], [615.8, -416.6]],
  [[611, -413], [614.4, -416.4], [616.2, -414.6], [616.6, -410.6], [613.2, -409.1], [612.2, -409.5]],
  [[621, -413.4], [621.6, -417.8], [625.6, -416], [625.2, -412.4]],
  [[626.8, -413.8], [628.4, -415.2], [629.9, -414.1], [628.3, -412.4], [627, -411.8]],
  [[564.7, -404.6], [567.3, -404.2], [566.8, -402.3], [567, -400], [566, -398.4], [565.2, -399]],
]
const DRAIN: Ring = [[571.9, -404.2], [592, -407.2], [613, -410.2], [613.1, -409.85], [592, -406.85], [572, -403.85]]

/** Plaza Park: the lawn, the two pergolas, the millstone, the flagpole and the Marquis. No fountain. */
export function plazaPark(site: Site): void {
  site.lay('paver', PLAZA_WAY, WAY, { street: true, lift: 0.018 })
  site.lay('slab', DRAIN, hex(0x77726b), { street: true, lift: 0.026 })
  site.lay('paver', FLOOR, PAVER, { lift: 0.022, holes: [LAWN] })
  site.lay('slab', LAWN, hex(0xc9c0b0), { lift: 0.03, holes: [inset(LAWN, 0.18)] })
  site.lay('sod', inset(LAWN, 0.16), hex(0x4f6f2e), { lift: 0.045 })
  for (const ring of STRIPS) bed(site, ring, { tall: 0.46 })
  bed(site, CORNER_BED, { tall: 0.34, gap: 0.6, edge: 0.25, kinds: [0xd8574e, 0xe8c04e, 0xf1ece0] })
  for (const [i, ring] of WAY_BEDS.entries()) bed(site, ring, { tall: 0.5, kinds: i % 2 ? [undefined, 0x8f7fc0, undefined] : [undefined, undefined, 0xb9a95a] })

  const south = new Frame(site.skins, 584, -428, 0.9925, -0.1222, site.ground(584, -428))
  for (const [i, [x, z, half]] of PLANTERS.entries()) {
    const [s, d] = [(x - south.x) * south.ux + (z - south.z) * south.uz, (x - south.x) * south.nx + (z - south.z) * south.nz]
    planter(site, south, s, d, half, STONE, [0xd8574e, 0x8f7fc0, 0xe8c04e][i % 3])
  }
  // Benches look at the lawn from both long sides.
  const north = south.at(0, 0, Math.PI)
  for (const s of [-7.1, 3.1, 8.05]) bench(site, south, s, -8.05)
  for (const s of [-12, -1.7, 7.5]) bench(site, north, s, -8.5)
  bin(site, south, -2.9, -8.3)
  bin(site, south, -6.6, 9)

  westPergola(site)
  eastPergola(site)
  statue(site)
  flagpole(site)
  sign(site)
}

/** One level stretch of a pergola's roof. */
interface Bay {
  from: number
  to: number
  top: number
}

interface Pergola {
  /** Between the two rows of posts, and how far the rafters reach past each. */
  gauge: number
  over: [number, number]
  bays: Bay[]
  /** Low rock walls under the posts: which row, from, to. */
  walls: [row: 0 | 1, from: number, to: number][]
  salt: number
}

/** Timber posts on low rock walls, beams, close rafters, and years of vine on top. The frame runs along one row of posts and faces the other. */
function pergola(site: Site, f: Frame, { gauge, over, bays, walls, salt }: Pergola): void {
  const wood = hex(TIMBER)
  const dark = hex(TIMBER, 0.8)
  const rows = [0, gauge]
  for (const { from, to, top } of bays) {
    const count = Math.max(1, Math.round((to - from) / 2.9))
    for (const d of rows) {
      for (let i = 0; i <= count; i++) {
        const s = from + 0.15 + ((to - from - 0.3) * i) / count
        const y = foot(site, f, s, d)
        f.box('stone', s - 0.27, s + 0.27, y - 0.3, y + 0.72, d - 0.27, d + 0.27, hex(STONE), 'u')
        f.box('trim', s - 0.1, s + 0.1, y + 0.72, top - 0.42, d - 0.1, d + 0.1, wood, 'ut')
        site.block(f.plot(s - 0.27, s + 0.27, d - 0.27, d + 0.27), f.y + y + 0.72)
        for (const k of [-1, 1]) if (i + k >= 0 && i + k <= count) f.bar('trim', [s, top - 0.95, d], [s + k * 0.55, top - 0.42, d], 0.09, wood)
      }
      for (const k of [-0.13, 0.13]) f.box('trim', from - 0.25, to + 0.25, top - 0.44, top - 0.2, d + k - 0.04, d + k + 0.04, wood, '')
    }
    const rafters = Math.round((to - from) / 0.62)
    for (let i = 0; i <= rafters; i++) {
      const s = from + ((to - from) * i) / rafters
      f.box('trim', s - 0.035, s + 0.035, top - 0.2, top, -over[0], gauge + over[1], i % 2 ? wood : dark, '')
    }
    // Wisteria lies thick along the middle and hangs over the edges.
    const across = gauge + over[0] + over[1]
    const long = to - from
    for (let i = 0; i < long * 2.1; i++) {
      const [n, m, k] = [hash01(i * 7 + salt), hash01(i * 13 + salt + 5), hash01(i * 5 + salt + 9)]
      const [x, y, z] = f.world([from + long * ((i + 0.5) / (long * 2.1)), top - 0.18 + k * 0.1, -over[0] + 0.7 + m * (across - 1.4)])
      site.bush(x, y, z, 1.9 + n * 0.9, 0.55 + k * 0.5, n > 0.8 ? 0xa48ccc : undefined)
    }
    for (let i = 0; i < long * 1.5; i++) {
      const [n, m] = [hash01(i * 17 + salt), hash01(i * 3 + salt + 2)]
      const [x, y, z] = f.world([from + long * n, top - 0.5 - m * 0.4, i % 2 ? -over[0] : gauge + over[1]])
      site.clump(x, y, z, 0.9 + m * 0.4, 0.75 + m * 0.4, n > 0.62 ? 0xa48ccc : undefined)
    }
  }
  for (const [row, from, to] of walls) rockWall(site, f, from, to, rows[row])
}

/** A knee-high wall of field stone with a flat cap, stepping down with the ground. */
function rockWall(site: Site, f: Frame, from: number, to: number, d: number): void {
  const steps = Math.max(1, Math.round((to - from) / 2.4))
  for (let i = 0; i < steps; i++) {
    const [a, b] = [from + ((to - from) * i) / steps, from + ((to - from) * (i + 1)) / steps]
    const [ya, yb] = [foot(site, f, a, d), foot(site, f, b, d)]
    const y = (ya + yb) / 2 + 0.44
    f.box('stone', a, b, Math.min(ya, yb) - 0.2, y, d - 0.2, d + 0.2, hex(STONE, 0.94), 'ut')
    f.box('stone', a - 0.02, b + 0.02, y, y + 0.08, d - 0.26, d + 0.26, hex(0xcabda6), 'u')
    site.block(f.plot(a, b, d - 0.26, d + 0.26), f.y + y + 0.08)
  }
}

/** A bronze plate with raised letters. */
function plaque(site: Site, f: Frame, s: number, y: number, d: number, wide: number, tall: number, lines: string[]): void {
  f.box('trim', s - wide / 2 - 0.03, s + wide / 2 + 0.03, y - 0.03, y + tall + 0.03, d - 0.02, d + 0.02, hex(0x3f2f1f), 'ub')
  write(site, f, s - wide / 2, s + wide / 2, y, y + tall, d + 0.026, words(lines, { paper: '#4f3c26', ink: '#e8d6a8', font: SERIF, size: 0.66 }), 0.25, 190)
}

/** Along Moraga Road, in three level stretches that step down the slope. Runs south from the boulevard end. */
function westPergola(site: Site): void {
  const [x, z] = [565.5, -433.2]
  const f = new Frame(site.skins, x, z, 0.0799, 0.9968, site.ground(x, z))
  // Facing the street, the lawn is behind.
  const g = f.at(17.6, 0, Math.PI)
  const at = (level: number) => level - f.y
  pergola(site, g, {
    gauge: 3.35,
    over: [0.75, 0.75],
    bays: [{ from: 0, to: 5.6, top: at(93.25) }, { from: 5.6, to: 12.6, top: at(93.72) }, { from: 12.6, to: 17.6, top: at(93.98) }],
    walls: [[0, 0, 17.6], [1, 0, 8.3], [1, 10.4, 17.6]],
    salt: 11,
  })
  // The Pony Express marker sits on the lawn side's wall, read from inside.
  const w = g.at(10.9, 3.35 - 0.21, Math.PI)
  const y = foot(site, w, 0, 0)
  w.box('stone', -0.5, 0.5, y, y + 0.98, -0.36, 0, hex(STONE), 'u')
  plaque(site, w, 0, y + 0.42, 0.02, 0.72, 0.46, ['PONY EXPRESS', '1860 · 1861', 'LAFAYETTE'])
}

/** Along Golden Gate Way, with the old millstone on its street side. Runs north toward the boulevard. */
function eastPergola(site: Site): void {
  const [x, z] = [602.8, -421.1]
  const f = new Frame(site.skins, x, z, -0.0822, -0.9966, site.ground(x, z))
  const at = (level: number) => level - f.y
  pergola(site, f, {
    gauge: 3.55,
    over: [0.45, 1.25],
    bays: [{ from: 0, to: 6, top: at(93.75) }, { from: 6, to: 17, top: at(94.05) }],
    walls: [[0, 0, 7], [0, 9, 17], [1, 0, 17]],
    salt: 47,
  })
  // From the flour mill of 1853: one stone, hung on the wall with its eye showing.
  const w = f.at(7.4, 3.55 + 0.22)
  const y = foot(site, w, 0, 0.3)
  const stone = hex(0xc2baa8)
  w.box('stone', -1.5, 1.5, y - 0.2, y + 1.36, -0.44, 0, hex(STONE), 'u')
  w.box('stone', -1.56, 1.56, y + 1.36, y + 1.44, -0.5, 0.05, hex(0xcabda6), 'u')
  const [r, mid, n] = [0.62, y + 0.7, 24]
  const rim = (i: number, k: number, d: number): P => [-0.62 + Math.cos((i / n) * Math.PI * 2) * k, mid + Math.sin((i / n) * Math.PI * 2) * k, d]
  for (let i = 0; i < n; i++) {
    w.face('stone', [rim(i, r, 0), rim(i + 1, r, 0), rim(i + 1, r, 0.2), rim(i, r, 0.2)].reverse() as P[], hex(0x867e70))
    w.face('stone', [rim(i, 0.13, 0.2), rim(i, r, 0.2), rim(i + 1, r, 0.2), rim(i + 1, 0.13, 0.2)], i % 2 ? stone : hex(0xa9a190))
    w.face('trim', [rim(i, 0, 0.06), rim(i, 0.13, 0.06), rim(i + 1, 0.13, 0.06)], hex(0x2f2a24))
    w.face('stone', [rim(i, 0.13, 0.06), rim(i, 0.13, 0.2), rim(i + 1, 0.13, 0.2), rim(i + 1, 0.13, 0.06)], hex(0x6f685c))
  }
  plaque(site, w, 0.78, y + 0.42, 0.02, 1.05, 0.62, ['MILLSTONE', "LAFAYETTE'S FIRST", 'FLOUR MILL · 1853'])
  site.block(w.plot(-1.56, 1.56, -0.5, 0.2), w.y + y + 1.44)
}

/** The Marquis de Lafayette in bronze, hat in hand, looking across Golden Gate Way. */
function statue(site: Site): void {
  const [x, z] = [612.4, -424.3]
  const f = new Frame(site.skins, x, z, -0.342, -0.9397, site.ground(x, z) + 0.05)
  const bronze = hex(0x5d4a30)
  f.box('stone', -0.62, 0.62, -0.3, 0.16, -0.62, 0.62, hex(STONE, 0.95))
  f.box('stone', -0.46, 0.46, 0.16, 0.86, -0.46, 0.46, hex(STONE))
  write(site, f, -0.4, 0.4, 0.36, 0.72, 0.47, words(['LAFAYETTE'], { paper: '#57462f', ink: '#e8d6a8', font: SERIF, size: 0.42 }), 0.2, 160)
  // A tall young general in a frock coat, bareheaded, his hat held out and the other hand on his stick.
  const y = 0.86
  const pale = hex(0x6b5738)
  f.box('trim', -0.36, 0.36, y, y + 0.05, -0.3, 0.32, bronze, 'u')
  for (const [s, d, out] of [[-0.12, -0.05, -0.03], [0.13, 0.08, 0.05]]) {
    f.cast('trim', [[s + out, y + 0.05, d + 0.07, 0.055, 0.15], [s + out, y + 0.11, d + 0.05, 0.055, 0.12], [s + out, y + 0.2, d, 0.056, 0.06], [s, y + 0.42, d - 0.015, 0.075, 0.08], [s, y + 0.55, d + 0.01, 0.068, 0.07], [s * 0.9, y + 0.95, 0, 0.1, 0.11]], bronze)
  }
  // Coat: skirts open at the front, waist, chest and shoulders.
  f.cast('trim', [[0, y + 0.52, -0.07, 0.31, 0.2], [0, y + 0.54, -0.06, 0.3, 0.2], [0, y + 0.8, -0.03, 0.235, 0.17], [0, y + 1.02, 0, 0.185, 0.135], [0, y + 1.2, 0.01, 0.205, 0.145], [0, y + 1.36, 0.005, 0.235, 0.14], [0, y + 1.44, 0, 0.2, 0.115], [0, y + 1.5, 0, 0.085, 0.08], [0, y + 1.57, 0.005, 0.06, 0.062]], bronze, 18)
  f.box('trim', -0.045, 0.045, y + 0.92, y + 1.44, 0.1, 0.158, pale, 'b')
  f.cast('trim', [[0, y + 1.47, 0.03, 0.09, 0.09], [0, y + 1.53, 0.045, 0.075, 0.075], [0, y + 1.57, 0.04, 0.03, 0.03]], pale)
  for (const s of [-0.24, 0.24]) f.cast('trim', [[s, y + 1.36, 0, 0.09, 0.09], [s, y + 1.41, 0, 0.09, 0.085], [s * 0.97, y + 1.44, 0, 0.02, 0.02]], pale)
  f.cast('trim', [[0, y + 1.57, 0.02, 0.045, 0.05], [0, y + 1.61, 0.03, 0.07, 0.085], [0, y + 1.68, 0.02, 0.084, 0.105], [0, y + 1.76, 0.005, 0.088, 0.112], [0, y + 1.83, -0.005, 0.07, 0.09], [0, y + 1.87, -0.01, 0.01, 0.01]], bronze, 16)
  f.box('trim', -0.012, 0.012, y + 1.68, y + 1.73, 0.12, 0.15, bronze, 'b')
  // Hair, tied behind.
  f.cast('trim', [[0, y + 1.52, -0.11, 0.022, 0.022], [0, y + 1.6, -0.105, 0.035, 0.03], [0, y + 1.7, -0.06, 0.092, 0.075], [0, y + 1.82, -0.04, 0.08, 0.075], [0, y + 1.88, -0.02, 0.02, 0.02]], pale)
  const limb = (path: P[], wide: number[]) => f.cast('trim', path.map((p, k) => [...p, wide[k], wide[k]] as [number, number, number, number, number]), bronze, 10)
  limb([[-0.37, y + 0.9, 0.2], [-0.355, y + 0.98, 0.15], [-0.34, y + 1.1, 0.04], [-0.27, y + 1.38, 0]], [0.04, 0.05, 0.062, 0.072])
  limb([[0.47, y + 0.93, 0.26], [0.42, y + 0.98, 0.18], [0.35, y + 1.1, 0.05], [0.27, y + 1.38, 0]], [0.038, 0.05, 0.062, 0.072])
  f.bar('trim', [-0.375, y + 0.05, 0.26], [-0.37, y + 0.95, 0.2], 0.03, bronze)
  // Three corners to the hat.
  const brim: P[] = Array.from({ length: 12 }, (_, i): P => {
    const t = (i / 12) * Math.PI * 2
    const r = 0.17 + 0.045 * Math.cos(t * 3)
    return [0.52 + Math.sin(t) * r, y + 0.86 + 0.03 * Math.cos(t * 3), 0.36 + Math.cos(t) * r]
  })
  f.face('trim', brim, pale)
  f.face('trim', [...brim].reverse(), bronze)
  f.cast('trim', [[0.52, y + 0.87, 0.36, 0.1, 0.1], [0.52, y + 0.95, 0.36, 0.095, 0.095], [0.52, y + 0.98, 0.36, 0.01, 0.01]], bronze)
  site.block(f.plot(-0.62, 0.62, -0.62, 0.62), f.y + 0.9)
}

/** Twelve metres of pole, and the flag in a light west wind. */
function flagpole(site: Site): void {
  const f = new Frame(site.skins, 608.75, -423.05, 1, 0, site.ground(608.75, -423.05))
  f.round('stone', 0, 0, -0.2, 0.3, 0.42, 0.38, hex(STONE), 12)
  f.round('trim', 0, 0, 0.3, 11.8, 0.075, 0.045, hex(0xd9dbdc), 8)
  f.round('trim', 0, 0, 11.8, 11.95, 0.02, 0.1, hex(0xd9b871), 8)
  f.round('trim', 0, 0, 11.95, 12.05, 0.1, 0.02, hex(0xd9b871), 8)
  const [long, tall, folds] = [2.44, 1.52, 8]
  const at = (i: number): [number, number, number] => {
    const t = i / folds
    return [0.06 + long * t * 0.95, Math.sin(t * 7.2) * 0.17 * Math.sqrt(t), -0.3 * t * t]
  }
  for (let i = 0; i < folds; i++) {
    const panel = site.text.panel(28, 140, flag(i, folds))
    const [[s0, d0, y0], [s1, d1, y1]] = [at(i), at(i + 1)]
    const quad: P[] = [[s0, 10.1 + y0, d0], [s1, 10.1 + y1, d1], [s1, 10.1 + tall + y1, d1], [s0, 10.1 + tall + y0, d0]]
    site.text.hang(panel, quad.map((p) => f.world(p)), 0.4)
    // From behind, the same slice reads the other way round.
    const back = site.text.panel(28, 140, flag(i, folds, true))
    site.text.hang(back, [quad[1], quad[0], quad[3], quad[2]].map((p) => f.world(p)), 0.4)
  }
  site.block(f.plot(-0.38, 0.38, -0.38, 0.38), f.y + 0.4)
}

/** One upright slice of the stars and stripes. */
function flag(slice: number, of: number, mirrored = false): Paint {
  return (g, w, h) => {
    if (mirrored) g.transform(-1, 0, 0, 1, w, 0)
    g.translate(-slice * w, 0)
    const long = w * of
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 2 ? '#f4f1ea' : '#a8283a'
      g.fillRect(0, (i * h) / 13, long, h / 13 + 1)
    }
    g.fillStyle = '#2b3560'
    g.fillRect(0, 0, long * 0.4, (h * 7) / 13)
    g.fillStyle = '#f4f1ea'
    for (let row = 0; row < 9; row++) {
      for (let k = 0; k < (row % 2 ? 5 : 6); k++) {
        g.beginPath()
        g.arc(long * 0.4 * ((k * 2 + (row % 2 ? 2 : 1)) / 12), ((h * 7) / 13) * ((row + 1) / 10), h * 0.016, 0, 7)
        g.fill()
      }
    }
  }
}

/** The name on a low wall in the corner bed, facing the big intersection. */
function sign(site: Site): void {
  const [x, z] = [568.7, -438.1]
  const f = new Frame(site.skins, x, z, -0.9781, -0.2079, site.ground(x, z))
  f.box('stone', -2.2, 2.2, -0.4, 0.8, -0.4, 0, hex(STONE), 'u')
  f.box('stone', -2.28, 2.28, 0.8, 0.88, -0.46, 0.06, hex(0xcabda6), 'u')
  // Bronze letters on a panel of darker stone, so they read from across the crossing.
  f.box('trim', -1.98, 1.98, 0.13, 0.76, -0.02, 0.025, hex(0x4a4038), 'b')
  write(site, f, -1.9, 1.9, 0.17, 0.72, 0.032, words('PLAZA PARK', { ink: '#f0ddb0', font: SERIF, size: 0.86 }), 0.5, 120)
  site.block(f.plot(-2.28, 2.28, -0.46, 0.06), f.y + 0.88)
}

const CLAP = 0xd9d3c2

/** A false front: the flat board face a frontier shop put up to look taller than its roof. */
function falseFront(f: Frame, s0: number, s1: number, top: number, color: THREE.Color, trim: THREE.Color): void {
  const y = top - 0.5
  f.slab('siding', [[s0, 3.1], [s1, 3.1], [s1, y], [s0, y]], -0.25, 0.02, color)
  f.box('trim', s0 - 0.1, s1 + 0.1, y - 0.06, y + 0.14, -0.3, 0.26, trim)
  f.box('trim', s0, s1, y - 0.3, y - 0.2, 0, 0.1, trim, 'b')
}

/** Plaza Way's old row, from Golden Gate Way west: the Wayside Inn, the Geils Building, the Pioneer Store. */
export function plazaRow(site: Site): void {
  wayside(site)
  geils(site)
  pioneer(site)
}

function shopWindows(f: Frame, s0: number, s1: number, bays: number, frame: THREE.Color, seed: number, top = 2.6): void {
  const bay = (s1 - s0) / bays
  for (let i = 0; i < bays; i++) {
    const a = s0 + i * bay
    const door = i === bays >> 1
    if (door) f.window(a + 0.35, a + bay - 0.35, 0.06, top - 0.2, 0, seed + i * 0.21, frame, { cols: 1, upstairs: false })
    else {
      f.box('trim', a + 0.16, a + bay - 0.16, 0, 0.5, 0, 0.08, frame.clone().multiplyScalar(0.8), 'ub')
      f.window(a + 0.24, a + bay - 0.24, 0.58, top, 0, seed + i * 0.21, frame, { cols: 2, upstairs: false })
    }
  }
}

function porch(f: Frame, s0: number, s1: number, y: number, reach: number, posts: number, wood: THREE.Color, roof: THREE.Color): void {
  f.face('shingle', [[s0 - 0.2, y, reach], [s1 + 0.2, y, reach], [s1 + 0.2, y + 0.75, 0], [s0 - 0.2, y + 0.75, 0]], roof)
  f.face('trim', [[s0 - 0.2, y + 0.65, 0], [s1 + 0.2, y + 0.65, 0], [s1 + 0.2, y - 0.1, reach], [s0 - 0.2, y - 0.1, reach]], wood.clone().multiplyScalar(0.55))
  f.box('trim', s0 - 0.2, s1 + 0.2, y - 0.24, y, reach - 0.12, reach, wood, '')
  for (let i = 0; i <= posts; i++) {
    const s = s0 + 0.1 + ((s1 - s0 - 0.2) * i) / posts
    f.box('trim', s - 0.07, s + 0.07, -0.4, y - 0.1, reach - 0.2, reach - 0.06, wood, 'ut')
    if (i < posts) f.bar('trim', [s, y - 0.75, reach - 0.13], [s + 0.6, y - 0.2, reach - 0.13], 0.07, wood)
    if (i > 0) f.bar('trim', [s, y - 0.75, reach - 0.13], [s - 0.6, y - 0.2, reach - 0.13], 0.07, wood)
  }
}

/** Two storeys of brown shingle with white sash and shutters, 1894: a broad front under its own roof, and a low wing behind. */
function wayside(site: Site): void {
  const { f } = frontage(site, 625.8, -404.4, 613, -402.9)
  const [a, b] = [-0.1, 11.6]
  const mid = (a + b) / 2
  const brown = hex(0x7c5f47)
  const white = hex(0xeee7d6)
  const green = hex(0x33473a)
  const slate = hex(0x5b5148)
  f.box('shingle', a, b, -1.6, 5.6, -6.1, -0.3, brown, 'utf')
  f.wall('shingle', rect(a, b, -1.6, 5.6), [], -0.3, brown, 0)
  f.gable('shingle', a, b, -6.1, -0.3, 5.6, 1.5, slate, { axis: 's', wall: 'shingle', wallColor: brown, trim: white, over: 0.4 })
  f.box('shingle', a, b, -2.6, 2.8, -18.6, -6.1, brown, 'utf')
  f.gable('shingle', a, b, -18.6, -6.1, 2.8, 1.85, slate, { wall: 'shingle', wallColor: brown, trim: white, over: 0.35 })
  const g = f.at(0, -0.3)
  for (const s of [a, b - 0.16]) g.box('trim', s, s + 0.16, -0.6, 5.5, -0.1, 0.08, white, 'ub')
  g.box('trim', a, b, 2.95, 3.15, 0, 0.1, white, 'b')
  shopWindows(g, a + 0.7, b - 0.7, 4, white, 0.42)
  for (let i = 0; i < 4; i++) {
    const s = a + 0.9 + i * 2.9
    g.window(s, s + 1.1, 3.65, 5.1, 0, 0.13 + i * 0.19, white, { cols: 2, rows: 2, sill: true, floor: 3 })
    for (const at of [s - 0.46, s + 1.2]) g.box('trim', at, at + 0.36, 3.6, 5.15, 0, 0.07, green, 'b')
  }
  write(site, g, mid - 1.9, mid + 1.9, 2.72, 3.16, 0.14, words('WAYSIDE INN · 1894', { paper: '#33473a', ink: '#f0e2bd', font: SERIF, rim: '#d9b871', size: 0.6 }))
  for (const s of [-1, 1]) {
    const h = s < 0 ? f.at(a, -18.6, -Math.PI / 2) : f.at(b, -0.3, Math.PI / 2)
    const [low, high] = s < 0 ? [1.4, 14.4] : [6.9, 2.4]
    for (let i = 0; i < 3; i++) h.window(low + i * 3.8, low + 1.1 + i * 3.8, 0.9, 2.3, 0, 0.2 + i * 0.13, white, { cols: 2, rows: 2, sill: true })
    h.window(high, high + 1.1, 3.7, 5.1, 0, 0.3, white, { cols: 2, rows: 2, sill: true, floor: 3 })
  }
  umbrellas(site, f, [[1.6, 2.6], [5.7, 2.9], [9.4, 2.6]])
  site.block(f.plot(a, b, -6.1, -0.3), f.y + 6.4)
  site.block(f.plot(a, b, -18.6, -6.1), f.y + 3.7)
}

/** Market umbrellas over the tables along Plaza Way. */
function umbrellas(site: Site, f: Frame, spots: [number, number][]): void {
  const canvas = hex(0xe9e0cb)
  const wood = hex(TIMBER)
  for (const [s, d] of spots) {
    const [x, , z] = f.world([s, 0, d])
    const y = site.ground(x, z) - f.y + 0.05
    f.round('trim', s, d, y, y + 0.74, 0.05, 0.04, wood, 6)
    f.round('trim', s, d, y + 0.74, y + 0.78, 0.45, 0.45, hex(0xd9cfba), 10)
    f.round('trim', s, d, y + 0.78, y + 2.5, 0.03, 0.025, wood, 5)
    f.round('cloth', s, d, y + 2.25, y + 2.85, 1.45, 0.04, canvas, 8)
    for (const k of [-0.8, 0.8]) f.box('trim', s + k - 0.2, s + k + 0.2, y + 0.4, y + 0.46, d - 0.2, d + 0.2, wood)
  }
}

/** The Geils Building, a tavern from the 1880s: one flat-topped storey behind a plain board front. */
function geils(site: Site): void {
  const frame = frontage(site, 611, -402.1, 600.4, -400.9)
  const f = frame.f.at(-0.9, 1.1)
  const w = 10.2
  const wall = hex(0xb9b7a2)
  const white = hex(0xefe9da)
  f.mass('siding', 0, w, -13.2, -0.25, 4.2, wall, { cap: hex(0xb9b7a2, 0.85) })
  f.box('siding', 0, w, -2, 3.3, -16, -13.2, wall, '')
  f.box('siding', 1.8, w, -2, 2.6, -22, -16, wall, '')
  f.wall('siding', rect(0, w, -1.6, 3.1), [], 0, wall, 0)
  falseFront(f, 0, w, 5.1, wall, white)
  shopWindows(f, 0.6, w - 0.6, 3, white, 0.63)
  f.awning(0.3, w - 0.3, 3.05, 0.55, 1.1, 0.02, hex(0x4d5a49))
  write(site, f, w / 2 - 2.5, w / 2 + 2.5, 3.45, 4.12, 0.04, words('GEILS BUILDING', { ink: '#2c3428', font: SERIF, size: 0.74 }), 0.3)
  site.block(f.plot(0, w, -13.2, 0), f.y + 4.2)
  site.block(f.plot(0, w, -22, -13.2), f.y + 2.8)
}

/** The Pioneer Store and its neighbours: a tall board front, a gabled shop, and two low flat ones. */
function pioneer(site: Site): void {
  const { f, w } = frontage(site, 598, -400.6, 568.2, -397)
  const white = hex(0xefe9da)
  const slate = hex(0x6a6258)
  const shops: [number, number, number, number][] = [
    [-1, 5.6, 6.95, 0xc9a883],
    [5.6, 12.6, 4.35, 0xf0ead9],
    [12.6, 23, 4.8, 0x7d8b8f],
    [23, w + 0.6, 3.95, 0xb8a88c],
  ]
  // Behind the first two, a pitched roof each; behind the rest, one flat roof.
  for (const [k, [a, b, top, color]] of shops.entries()) {
    const wall = hex(color)
    if (k < 2) {
      const eave = 4.35
      f.box('siding', a, b, -1.6, eave, -17, 0, wall, 'utf')
      f.gable('shingle', a, b, -17, k ? 0 : -0.25, eave, 1.85, slate, { trim: white, over: k ? 0.3 : 0, wall: 'siding', wallColor: wall })
      f.wall('siding', rect(a, b, -1.6, k ? eave : 3.1), [], 0, wall, 0)
      site.block(f.plot(a, b, -17, 0), f.y + 5.4)
    } else {
      f.mass('siding', a, b, -26, -0.25, 3.45, wall, { cap: hex(color, 0.8) })
      f.wall('siding', rect(a, b, -1.6, 3.1), [], 0, wall, 0)
      site.block(f.plot(a, b, -26, 0), f.y + 3.5)
    }
    if (k !== 1) falseFront(f, a, b, top, wall, white)
    f.box('trim', a, a + 0.14, -0.4, (k === 1 ? 4.3 : top) - 0.5, 0, 0.1, white, 'ub')
    shopWindows(f, a + 0.5, b - 0.4, k < 2 ? 2 : 3, k ? white : hex(0x3a3029), 0.2 + a * 0.03)
  }
  // A cross roof runs along the back of the block.
  f.box('siding', 3.4, 21.6, 3, 4.6, -18.4, -13.6, hex(CLAP), 'ub')
  f.gable('shingle', 3.4, 21.6, -18.4, -13.6, 4.6, 1.55, slate, { axis: 's', trim: white, over: 0.35, wall: 'siding', wallColor: hex(CLAP) })
  porch(f, -1, 12.6, 2.75, 2.5, 5, hex(0xe6dcc6), slate)
  porch(f, 23, w + 0.4, 2.8, 1.9, 3, hex(0xe6dcc6), slate)
  site.cover(f.plot(-1.2, 12.8, 0, 2.5), f.y + 3.1)
  site.cover(f.plot(22.8, w + 0.6, 0, 1.9), f.y + 3.1)
  f.window(8.5, 9.7, 4.6, 5.5, 0.02, 0.44, white, { cols: 2, rows: 1, floor: 3.3 })
  write(site, f, 0, 4.6, 4.2, 5.2, 0.04, words('SIDEBOARD', { ink: '#33291f', font: SERIF, size: 0.72 }), 0.5)
  write(site, f, 6.4, 11.8, 3.62, 4.3, 0.04, words('PIONEER STORE', { ink: '#6b2620', font: SERIF, size: 0.76 }), 0.4)
  write(site, f, 14.6, 21, 3.3, 4, 0.04, words('PLAZA WAY', { ink: '#f1ead8', font: SERIF, size: 0.74 }), 0.4)
  umbrellas(site, f, [[14.4, 2.6], [18, 2.8], [21.4, 2.5]])
}
