import { bench, bikeRack, bin, foot } from './furniture.ts'
import { Frame } from './kit.ts'
import type { Ring } from './paving.ts'
import { SERIF, hex, words, write, type Site } from './site.ts'

/** Between the visitor center and the boat docks: a paved court and a lawn for picnics, as the aerials of 2018 and 2021 show them. */
const COURT: Ring = [[-1564, 431.5], [-1548, 431], [-1541, 428.5], [-1540, 431.5], [-1545, 434], [-1545.5, 445], [-1541.5, 449], [-1546, 450.5], [-1552, 451.5], [-1564, 454]]
const LAWN: Ring = [[-1587, 436], [-1564.2, 433], [-1564.2, 453.5], [-1574, 456.5], [-1586, 456]]
const WOOD = 0x8a6a48

export function boatingCourt(site: Site): void {
  site.lay('slab', COURT, hex(0xb5aa98), { lift: 0.02 })
  site.lay('sod', LAWN, hex(0x58722f), { lift: 0.03 })
  const [x, z] = [-1556, 443]
  // Facing the water, which is to the east.
  const f = new Frame(site.skins, x, z, 0.12, -0.993, site.ground(x, z))
  for (const [s, d] of [[-4, -14], [2, -20], [5.5, -13], [-3, -25]]) table(site, f, s, d)
  bench(site, f, -1.5, 9)
  bench(site, f, 4, 9)
  bin(site, f, 7.5, 8.6)
  bikeRack(site, f, 7, -4.5, 5)
  board(site, new Frame(site.skins, -1548.5, 434.6, 0.5, -0.866, site.ground(-1548.5, 434.6)))
}

/** The park's picnic table: planks on a frame, a seat on each side. */
function table(site: Site, f: Frame, s: number, d: number): void {
  const y = foot(site, f, s, d)
  const wood = hex(WOOD)
  for (let i = 0; i < 5; i++) f.box('trim', s - 0.95, s + 0.95, y + 0.72, y + 0.77, d - 0.37 + i * 0.15, d - 0.23 + i * 0.15, hex(WOOD, 0.92 + (i % 2) * 0.12), '')
  for (const e of [-0.72, 0.72]) f.box('trim', s - 0.95, s + 0.95, y + 0.42, y + 0.47, d + e - 0.13, d + e + 0.13, wood, '')
  for (const k of [-0.65, 0.65]) {
    f.bar('trim', [s + k, y, d - 0.62], [s + k, y + 0.72, d - 0.2], 0.08, wood)
    f.bar('trim', [s + k, y, d + 0.62], [s + k, y + 0.72, d + 0.2], 0.08, wood)
    f.bar('trim', [s + k, y + 0.4, d - 0.82], [s + k, y + 0.4, d + 0.82], 0.07, wood)
  }
  site.block(f.plot(s - 0.95, s + 0.95, d - 0.84, d + 0.84), f.y + y + 0.77)
}

/** What there is to do here, on a board between two posts at the head of the docks. */
function board(site: Site, f: Frame): void {
  const wood = hex(WOOD, 0.75)
  for (const s of [-1.05, 1.05]) f.box('trim', s - 0.08, s + 0.08, -0.4, 2.1, -0.08, 0.08, wood, 'u')
  f.box('trim', -1.15, 1.15, 0.85, 1.98, -0.04, 0.04, hex(0x5b3f28), '')
  const paint = words(['LAFAYETTE RESERVOIR', 'Boats  ·  Fishing  ·  Trails'], { ink: '#f3e3c2', font: SERIF, size: 0.5 })
  const panel = write(site, f, -1, 1, 0.98, 1.86, 0.045, paint, 0.3, 200)
  write(site, f.at(0, 0, Math.PI), -1, 1, 0.98, 1.86, 0.045, panel, 0.3)
  site.block(f.plot(-1.15, 1.15, -0.1, 0.1), f.y + 2)
}
