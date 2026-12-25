import { bench, bikeRack, foot } from './furniture.ts'
import { Frame, type P } from './kit.ts'
import { hash01 } from './math.ts'
import type { Ring } from './paving.ts'
import { bed } from './planting.ts'
import * as THREE from 'three'
import { hex, type Site } from './site.ts'

/**
 * The street for walking that runs through the library, from the boulevard down to Golden Gate Way: a court
 * with Brian Goggin's bronze "Speechless", steps between the halls, and a small amphitheater. The walls and
 * the slope are from the laser scan. What stands there follows written descriptions, so the shapes are our own.
 */
const COURT: Ring = [[789.6, -477.4], [806.8, -479.8], [807.4, -475.5], [807, -452.2], [784.4, -447.6], [777.6, -449.5], [779.4, -454.9], [795.4, -458.4], [792, -473.6]]
const WALK: Ring = [[780.6, -449.4], [784.8, -447.8], [789.4, -418], [791.6, -404.6], [786.2, -403.6], [784.6, -416], [780.8, -441]]
const LAWN: Ring = [[772.4, -439], [781, -440.6], [784.6, -416], [786.2, -404.2], [776.4, -403.4], [774.4, -420]]
const WARM = new THREE.Color(0.98, 1.12, 1.22)
const BRONZE = 0x6d5333
const CAST = 0xc4bcad

export function readingStreet(site: Site): void {
  site.lay('paver', COURT, WARM, { lift: 0.02 })
  site.lay('paver', WALK, WARM, { lift: 0.021 })
  site.lay('sod', LAWN, hex(0x4c6630), { lift: 0.03 })
  bed(site, [[792.9, -471.6], [794, -471.8], [796.3, -460.8], [795.2, -460.5]], { tall: 0.5 })
  bed(site, [[805.4, -474], [806.8, -474], [806.5, -458], [805.2, -458]], { tall: 0.55, kinds: [undefined, 0x9aa67a, undefined, 0xf1ece0] })
  // Along the fronts on the boulevard.
  bed(site, [[770, -470.8], [789.8, -475.1], [789.4, -477], [769.6, -472.6]], { tall: 0.5, kinds: [undefined, 0x8d9a63, undefined, 0xb9a95a] })
  bed(site, [[808, -477.4], [815.4, -477.6], [815.4, -479.2], [808, -479]], { tall: 0.5, kinds: [undefined, 0x8d9a63, undefined, 0xb9a95a] })
  steps(site)
  amphitheater(site)
  const court = new Frame(site.skins, 799.4, -466.2, 0.985, 0.17, site.ground(799.4, -466.2) + 0.02)
  speechless(site, court)
  for (const [s, d, tone] of [[-2.6, 6.4, 0xd9cfb8], [2.6, 7.2, 0xb0583a], [3.4, -5.4, 0xd9cfb8]]) cafe(site, court, s, d, tone)
  bench(site, court.at(-3.9, 1.2, Math.PI / 2), 0, 0)
  bench(site, court.at(5, 1.4, -Math.PI / 2), 0, 0)
  bikeRack(site, new Frame(site.skins, 798, -454.4, 0.983, -0.182, site.ground(798, -454.4)), 0, 0, 5)
}

/** From the court down between the halls, a rise for each step the ground falls. */
function steps(site: Site): void {
  const f = new Frame(site.skins, 793.6, -453.7, -0.98, 0.2, site.ground(793.6, -453.7))
  const [long, run] = [11.4, 0.6]
  const pale = hex(CAST)
  for (let s = 0; s < long; s += run) {
    // Each step leans with the slope that crosses it.
    const [l, r] = [foot(site, f, s + run / 2, -2.7) + 0.07, foot(site, f, s + run / 2, 2.7) + 0.07]
    f.face('trim', [[s, l, -2.7], [s, r, 2.7], [s + run, r, 2.7], [s + run, l, -2.7]], pale)
    f.face('trim', [[s + run, l, -2.7], [s + run, r, 2.7], [s + run, r - 0.24, 2.7], [s + run, l - 0.24, -2.7]], hex(CAST, 0.62))
    f.face('trim', [[s, r, 2.7], [s, r - 0.24, 2.7], [s + run, r - 0.24, 2.7], [s + run, r, 2.7]], hex(CAST, 0.8))
    f.face('trim', [[s, l, -2.7], [s + run, l, -2.7], [s + run, l - 0.24, -2.7], [s, l - 0.24, -2.7]], hex(CAST, 0.8))
  }
  const dark = hex(0x2a2622)
  for (const d of [-2.6, 0, 2.6]) {
    const at = (s: number, up: number): P => [s, foot(site, f, s, d) + up, d]
    for (let s = 0.2; s < long; s += 2.2) {
      f.bar('trim', at(s, 0), at(s, 0.95), 0.05, dark)
      if (s + 2.2 < long) for (const up of [0.5, 0.95]) f.bar('trim', at(s, up), at(s + 2.2, up), 0.045, dark)
    }
    site.block(f.plot(0.2, long - 0.4, d - 0.05, d + 0.05), f.y + 1)
  }
}

/** Curved seats of cast concrete, set in the lawn round a paved stage. */
function amphitheater(site: Site): void {
  const [x, z] = [779.6, -417.5]
  const f = new Frame(site.skins, x, z, 0.988, -0.155, site.ground(x, z))
  const disc = Array.from({ length: 20 }, (_, i): [number, number] => [x + Math.cos((i / 10) * Math.PI) * 3.3, z + Math.sin((i / 10) * Math.PI) * 3.3])
  site.lay('paver', disc, WARM, { lift: 0.05 })
  const pale = hex(CAST)
  for (const [r, reach] of [[5.4, 0.62], [7.9, 0.46], [10.4, 0.36], [12.9, 0.28]]) {
    const n = 9
    const at = (k: number, out: number): [number, number] => [Math.sin(k) * out, -Math.cos(k) * out]
    for (let i = 0; i < n; i++) {
      const [a, b] = [-reach + (reach * 2 * i) / n, -reach + (reach * 2 * (i + 1)) / n]
      const [p, q, u, v] = [at(a, r), at(b, r), at(b, r + 0.55), at(a, r + 0.55)]
      const base = foot(site, f, ...at((a + b) / 2, r))
      const top = foot(site, f, ...at(0, r)) + 0.44
      const up = ([s, d]: [number, number], y: number): P => [s, y, d]
      f.face('trim', [up(p, top), up(q, top), up(u, top), up(v, top)], pale)
      f.face('trim', [up(p, base - 0.4), up(q, base - 0.4), up(q, top), up(p, top)], hex(CAST, 0.92))
      f.face('trim', [up(u, base - 0.4), up(v, base - 0.4), up(v, top), up(u, top)], hex(CAST, 0.92))
      if (i === 0) f.face('trim', [up(v, base - 0.4), up(p, base - 0.4), up(p, top), up(v, top)], pale)
      if (i === n - 1) f.face('trim', [up(q, base - 0.4), up(u, base - 0.4), up(u, top), up(q, top)], pale)
      const flat = [p, q, u, v].flatMap(([s, d]) => {
        const [wx, , wz] = f.world([s, 0, d])
        return [wx, wz]
      })
      site.block(flat, f.y + top)
    }
  }
}

/** A tall stack of paper in bronze, close to toppling, with sheets blown off it across the court. */
function speechless(site: Site, f: Frame): void {
  const sheets = 74
  const thick = 0.062
  let last: [number, number] = [0, 0]
  for (let i = 0; i < sheets; i++) {
    const t = i / sheets
    // It leans one way, thinks better of it, and leans the other.
    const s = Math.sin(t * 5.2) * 0.3 + t * t * 0.42 + (hash01(i * 3) - 0.5) * 0.07
    const d = Math.sin(t * 3.7 + 1) * 0.2 - 0.17 + (hash01(i * 7) - 0.5) * 0.07
    const page = f.at(s, d, Math.sin(t * 4) * 0.35 + (hash01(i * 11) - 0.5) * 0.24)
    page.box('trim', -0.55, 0.55, i * thick, (i + 1) * thick - 0.008, -0.42, 0.42, hex(BRONZE, 0.72 + hash01(i * 5) * 0.55), '')
    last = [s, d]
  }
  site.block(f.plot(-0.6, 0.6, -0.5, 0.5), f.y + sheets * thick)
  const top = sheets * thick
  // The last few lift off the top, some fly on to the arcade, and the rest have come down.
  const flying: [s: number, y: number, d: number, turn: number, lean: number][] = [
    [last[0] + 0.1, top + 0.08, last[1], 0.3, 0.12], [last[0] + 0.5, top + 0.42, last[1] - 0.3, 0.9, 0.4], [last[0] + 1.1, top + 0.7, last[1] - 0.9, 1.6, -0.35],
    [1.7, top - 0.5, -2.4, 2.1, 0.5], [0.6, 4.15, -9.1, 0.4, 0.25], [-2.6, 4.2, -8.7, 1.2, -0.2], [2.2, 4.2, -9.6, 2.4, 0.3],
  ]
  for (const [s, y, d, turn, lean] of flying) sheet(f, s, y, d, turn, lean, 0.32)
  for (let i = 0; i < 17; i++) {
    const [a, r] = [hash01(i * 13 + 2) * Math.PI * 2, 1.2 + hash01(i * 17 + 4) * 4]
    const [s, d] = [Math.cos(a) * r * 0.85, Math.sin(a) * r]
    sheet(f, s, foot(site, f, s, d) + 0.05, d, hash01(i * 19) * 6, 0.04, 0.05 + hash01(i * 23) * 0.13)
  }
  // More of them went down the steps.
  for (let i = 0; i < 8; i++) {
    const [x, z] = [792.6 - i * 1.4, -454.9 + i * 0.25 + (hash01(i * 29) - 0.5) * 2.4]
    const g = new Frame(site.skins, x, z, 1, 0, site.ground(x, z))
    sheet(g, 0, 0.13, 0, hash01(i * 31) * 6, 0.05, 0.07 + hash01(i * 37) * 0.1)
  }
}

/** One page, curling up at both ends. */
function sheet(f: Frame, s: number, y: number, d: number, turn: number, lean: number, curl: number): void {
  const g = f.at(s, d, turn, y)
  const n = 6
  const at = (i: number, side: number): P => {
    const u = (i / n) * 2 - 1
    return [u * 0.52, curl * u * u * (u > 0 ? 1 : 0.55) + lean * side * 0.4, side * 0.4]
  }
  for (let i = 0; i < n; i++) {
    const quad = [at(i, 1), at(i + 1, 1), at(i + 1, -1), at(i, -1)]
    g.face('trim', quad, hex(BRONZE, 1.1))
    g.face('trim', quad.reverse(), hex(BRONZE, 0.9))
  }
}

/** A round table under a canvas umbrella, with three chairs. */
function cafe(site: Site, f: Frame, s: number, d: number, tone: number): void {
  const y = foot(site, f, s, d) + 0.02
  const steel = hex(0x3a3f40)
  const cloth = hex(tone)
  f.round('trim', s, d, y, y + 0.05, 0.28, 0.28, steel, 10)
  f.round('trim', s, d, y, y + 2.55, 0.028, 0.028, hex(0x94623c), 6, false)
  f.round('trim', s, d, y + 0.7, y + 0.74, 0.5, 0.5, hex(0xb9b2a4), 14)
  f.round('cloth', s, d, y + 2.02, y + 2.5, 1.35, 0.04, cloth, 8)
  f.round('cloth', s, d, y + 1.86, y + 2.02, 1.35, 1.35, cloth, 8, false)
  site.block(f.plot(s - 0.42, s + 0.42, d - 0.42, d + 0.42), f.y + y + 0.74)
  for (const turn of [0.4, 2.5, 4.6]) {
    const g = f.at(s, d, turn, y)
    g.box('trim', -0.21, 0.21, 0.42, 0.45, 0.62, 1.02, steel, '')
    g.box('trim', -0.21, 0.21, 0.6, 0.86, 1.0, 1.03, steel, '')
    for (const a of [-0.19, 0.19]) for (const [b, tall] of [[0.65, 0.42], [1.0, 0.86]]) g.box('trim', a - 0.015, a + 0.015, 0, tall, b - 0.015, b + 0.015, steel, 'ut')
  }
}
