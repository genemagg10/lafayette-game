import type { Frame } from './kit.ts'
import { hash01 } from './math.ts'
import { hex, type Site } from './site.ts'

/** Downtown's street furniture is black steel. */
const STEEL = 0x24282a
const CAP = 0xd3c7b2
const WOOD = 0x8a6a48

/** Height of the ground at a spot of a frame, from the frame's own foot. */
export function foot(site: Site, f: Frame, s: number, d: number): number {
  const [x, , z] = f.world([s, 0, d])
  return site.ground(x, z) - f.y
}

/** The city's bench: six feet of black steel, with upright slats in its back. Faces the way the frame does. */
export function bench(site: Site, f: Frame, s: number, d: number): void {
  const black = hex(STEEL)
  const y = foot(site, f, s, d) + 0.03
  const half = 0.9
  for (const k of [-half + 0.08, half - 0.08]) {
    f.box('trim', s + k - 0.03, s + k + 0.03, y, y + 0.42, d + 0.14, d + 0.2, black, 'ut')
    f.box('trim', s + k - 0.03, s + k + 0.03, y, y + 0.86, d - 0.28, d - 0.22, black, 'u')
    f.box('trim', s + k - 0.03, s + k + 0.03, y + 0.62, y + 0.66, d - 0.24, d + 0.22, black, '')
  }
  f.box('trim', s - half, s + half, y + 0.41, y + 0.45, d - 0.22, d + 0.24, black, '')
  f.box('trim', s - half, s + half, y + 0.82, y + 0.87, d - 0.28, d - 0.24, black, '')
  for (let i = 0; i <= 12; i++) {
    const at = s - half + 0.12 + (i * (half * 2 - 0.24)) / 12
    f.box('trim', at - 0.022, at + 0.022, y + 0.45, y + 0.82, d - 0.27, d - 0.25, black, 'utlr')
  }
  site.block(f.plot(s - half, s + half, d - 0.28, d + 0.24), f.y + y + 0.45)
}

/** A picnic table: planks on a frame, a seat on each side. */
export function picnicTable(site: Site, f: Frame, s: number, d: number): void {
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

/** A litter bin with its lid. */
export function bin(site: Site, f: Frame, s: number, d: number): void {
  const y = foot(site, f, s, d) + 0.02
  f.round('trim', s, d, y, y + 0.86, 0.27, 0.3, hex(STEEL), 10, false)
  f.round('trim', s, d, y + 0.86, y + 1.02, 0.32, 0.12, hex(STEEL, 0.8), 10)
}

/** A square planter you can sit on, about knee high, with shrubs round the foot of its tree. */
export function planter(site: Site, f: Frame, s: number, d: number, half: number, stone: number, tint?: number): void {
  const low = Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => foot(site, f, s + a * half, d + b * half)))
  const y = foot(site, f, s, d) + 0.46
  const wall = hex(stone)
  const thick = 0.26
  for (const [s0, s1, d0, d1] of [
    [s - half, s + half, d + half - thick, d + half],
    [s - half, s + half, d - half, d - half + thick],
    [s - half, s - half + thick, d - half + thick, d + half - thick],
    [s + half - thick, s + half, d - half + thick, d + half - thick],
  ]) {
    f.box('stone', s0, s1, low - 0.1, y, d0, d1, wall, 'ut')
    f.box('trim', s0 - 0.03, s1 + 0.03, y, y + 0.07, d0 - 0.03, d1 + 0.03, hex(CAP), '')
  }
  const soil = half - thick
  f.face('turf', [[s - soil, y - 0.04, d + soil], [s + soil, y - 0.04, d + soil], [s + soil, y - 0.04, d - soil], [s - soil, y - 0.04, d - soil]], hex(0x6b513c))
  for (let i = 0; i < 12; i++) {
    const [n, m] = [hash01(i * 7 + s * 13), hash01(i * 11 + d * 17)]
    const [x, h, z] = f.world([s + (((i % 4) + 0.5) / 2 - 1) * soil * (0.86 + n * 0.1), y - 0.04, d + ((Math.floor(i / 4) + 0.5) / 1.5 - 1) * soil * (0.86 + m * 0.1)])
    site.clump(x, h, z, 0.72 + n * 0.3, 0.3 + m * 0.18, i % 3 === 0 ? tint : undefined)
  }
  site.block(f.plot(s - half, s + half, d - half, d + half), f.y + y + 0.07)
}

/** Inverted U racks in a row, along the frame. */
export function bikeRack(site: Site, f: Frame, s: number, d: number, count: number): void {
  const black = hex(STEEL)
  for (let i = 0; i < count; i++) {
    const at = s + i * 0.9
    const y = foot(site, f, at, d) + 0.02
    f.bar('trim', [at, y, d - 0.38], [at, y + 0.78, d - 0.38], 0.05, black)
    f.bar('trim', [at, y, d + 0.38], [at, y + 0.78, d + 0.38], 0.05, black)
    f.bar('trim', [at, y + 0.78, d - 0.4], [at, y + 0.78, d + 0.4], 0.05, black)
  }
  site.block(f.plot(s - 0.1, s + (count - 1) * 0.9 + 0.1, d - 0.4, d + 0.4), f.y + foot(site, f, s, d) + 0.8)
}
