import type * as THREE from 'three'
import { bench, picnicTable } from './furniture.ts'
import { signStone, type HallRow, type Roads } from './halls.ts'
import { Frame, type SkinName, type Skins } from './kit.ts'
import { place } from './massing.ts'
import { hash01 } from './math.ts'
import type { Ring } from './paving.ts'
import { bed } from './planting.ts'
import { hex, type Site } from './site.ts'

/**
 * Woodbury Highlands, the homes on the hill west of downtown. They went up after the scan of 2018, and no open map
 * shows them yet. Known are two- and three-story rows, flats with covered balconies over their garages, and a clubhouse
 * of two stories with sundecks. Where each building stands is a guess, and so are its colors and windows.
 */
export const HIGHLANDS = new Set(['rows', 'condos', 'clubhouse'])

const FLOOR = 3.1
const BRONZE = hex(0x33302d)
const PANEL = hex(0x55524d)
const CONCRETE = hex(0xb7afa1)
const DOOR = hex(0x7a4a34)
const LAWN = hex(0x5b7334)

type Clad = [skin: SkinName, color: THREE.Color]
const CREAM: Clad = ['stucco', hex(0xe4dccc)]
const BRICK: Clad = ['brick', hex(0x96604c)]
/** What stands out from the walls takes turns. */
const BAYS: Clad[] = [['siding', hex(0x5c6163)], ['siding', hex(0x9b6a48)], ['brick', hex(0x9a634e)]]

const ringOf = (plot: number[]): Ring => [0, 2, 4, 6].map((k) => [plot[k], plot[k + 1]])

/** One side of a building, from its left corner for someone facing it. */
class Side {
  readonly wall: Frame
  /** Windows, doors and railings, which are too fine to cast a shadow. */
  readonly fine: Frame
  private readonly site: Site
  private readonly salt: number

  constructor(site: Site, fine: Skins, x: number, z: number, ux: number, uz: number, y: number, salt: number) {
    this.site = site
    this.wall = new Frame(site.skins, x, z, ux, uz, y)
    this.fine = new Frame(fine, x, z, ux, uz, y)
    this.salt = salt
  }

  /** Whether the hill leaves this much of the wall free. */
  private free(s: number, y: number, d: number): boolean {
    const [x, , z] = this.wall.world([s, 0, d + 0.4])
    return this.site.ground(x, z) - this.wall.y < y + 0.12
  }

  /** A window, or a glass door if it starts at the floor. Left out where the hill is in the way. */
  glass(s0: number, s1: number, y0: number, y1: number, d = 0, cols = 2, rows = 1): void {
    if (!this.free((s0 + s1) / 2, y0, d)) return
    const floor = Math.floor((y0 + 0.2) / FLOOR) * FLOOR
    this.fine.window(s0, s1, y0, y1, d, hash01(this.salt + Math.round(s0 * 7 + y0 * 31)), BRONZE, { cols, rows, floor, upstairs: true })
  }

  /** A garage door with its grooves, and paving out to the lane. */
  garage(s0: number, s1: number, d = 0): void {
    const { fine, site } = this
    fine.box('trim', s0, s1, -0.3, 2.35, d, d + 0.05, PANEL, 'bu')
    for (const y of [0.55, 1.15, 1.75]) fine.box('trim', s0, s1, y, y + 0.05, d + 0.05, d + 0.07, BRONZE, 'blr')
    const [[x0, , z0], [x1, , z1]] = [fine.world([s0 - 0.2, 0, d]), fine.world([s1 + 0.2, 0, d])]
    site.pave(x0, z0, x1, z1)
  }

  /** A slab with a railing round it and a roof over it, `y` up to where you stand. */
  balcony(s0: number, s1: number, y: number, reach: number, roof = true): void {
    const { wall, fine } = this
    wall.box('trim', s0, s1, y - 0.2, y, 0, reach, CONCRETE, 'b')
    for (const [a, b, d0, d1, ends] of [[s0, s1, reach - 0.06, reach, 'lr'], [s0, s0 + 0.06, 0, reach - 0.06, 'fb'], [s1 - 0.06, s1, 0, reach - 0.06, 'fb']] as const) {
      fine.box('trim', a, b, y + 0.1, y + 0.92, d0, d1, PANEL, ends)
      fine.box('trim', a, b, y + 1, y + 1.07, d0, d1, BRONZE, ends)
    }
    if (roof) wall.box('trim', s0 - 0.1, s1 + 0.1, y + FLOOR - 0.28, y + FLOOR - 0.1, 0, reach + 0.1, BRONZE, 'b')
  }

  /** Shrubs along the foot of the wall, and grass in front of them. */
  garden(s0: number, s1: number, lawn: number): void {
    this.site.lay('sod', ringOf(this.wall.plot(s0, s1, 1.5, 1.5 + lawn)), LAWN, { lift: 0.035 })
    bed(this.site, ringOf(this.wall.plot(s0, s1, 0.25, 1.5)), { tall: 0.62 })
  }
}

/** Homes in a row, three floors each: a garage and a front door, and living rooms that stand out over them. */
function rows(front: Side, back: Side, long: number, deep: number, low: number, sunny: boolean, salt: number): void {
  const n = Math.max(2, Math.round(long / 6))
  const w = long / n
  const top = 3 * FLOOR
  front.wall.mass(CREAM[0], 0, long, -deep, 0, top, CREAM[1], { y0: low, cap: BRONZE })
  for (let i = 0; i < n; i++) {
    const s = i * w
    const [skin, color] = BAYS[(i + salt) % BAYS.length]
    front.wall.box(skin, s + 0.25, s + 3.6, FLOOR - 0.35, top + 0.6, -0.4, 0.95, color, '')
    front.glass(s + 0.65, s + 3.2, FLOOR + 0.55, FLOOR + 2.5, 0.95, 3, 2)
    front.glass(s + 0.65, s + 3.2, 2 * FLOOR + 0.9, 2 * FLOOR + 2.4, 0.95, 3)
    front.garage(s + 0.55, s + 3.25)
    front.fine.box('trim', s + 4.1, s + 5.05, -0.3, 2.2, 0, 0.06, DOOR, 'bu')
    front.glass(s + 5.18, s + 5.5, 0.25, 2.2, 0, 1)
    front.balcony(s + 3.75, s + w - 0.1, FLOOR, 1.2)
    front.glass(s + 4.1, s + 5.5, FLOOR + 0.1, FLOOR + 2.25)
    front.glass(s + 4.3, s + 5.3, 2 * FLOOR + 0.9, 2 * FLOOR + 2.4, 0, 1, 2)
    // Seen from the back, the homes run the other way.
    const r = long - s - w
    back.glass(r + 0.7, r + 3.3, 0.1, 2.3, 0, 3)
    back.glass(r + 4.1, r + 5.4, 0.9, 2.3)
    if (!sunny) back.balcony(r + 0.5, r + 3.5, FLOOR, 1.7)
    back.glass(r + 0.7, r + 3.3, FLOOR + (sunny ? 0.8 : 0.1), FLOOR + 2.3, 0, 3)
    back.glass(r + 4.1, r + 5.4, FLOOR + 0.9, FLOOR + 2.4)
    back.glass(r + 0.9, r + 2.5, 2 * FLOOR + 0.9, 2 * FLOOR + 2.4)
    back.glass(r + 4.1, r + 5.4, 2 * FLOOR + 0.9, 2 * FLOOR + 2.4)
  }
  back.garden(0.3, long - 0.3, 2.4)
}

/** Two floors of flats over their garages, each with a covered balcony to the south. */
function condos(front: Side, back: Side, long: number, deep: number, low: number, sunny: boolean, salt: number): void {
  const n = Math.max(2, Math.round(long / 14))
  const w = long / n
  const top = 3 * FLOOR
  front.wall.mass(CREAM[0], 0, long, -deep, 0, top, CREAM[1], { y0: low, cap: BRONZE })
  front.wall.box(BRICK[0], -0.14, long + 0.14, low, FLOOR - 0.2, -deep - 0.14, 0.14, BRICK[1])
  // The way in, under a flat steel roof, and the gate of the garage at one end.
  const mid = long / 2
  front.glass(mid - 1.6, mid + 1.6, 0.05, 2.5, 0.14, 4)
  front.wall.box('trim', mid - 2.4, mid + 2.4, 2.7, 2.88, 0, 2.3, BRONZE, 'b')
  for (const s of [mid - 2.25, mid + 2.1]) front.wall.box('trim', s, s + 0.15, low, 2.7, 2, 2.15, BRONZE, 'tu')
  front.garage(long - 8.4, long - 3.2, 0.14)
  for (const s of [2.2, 5.4, mid - 5.4, mid + 4]) front.glass(s, s + 1.4, 1.3, 2.3, 0.14)
  const [south, north] = sunny ? [front, back] : [back, front]
  for (let i = 0; i < n; i++) {
    const s = i * w
    const [skin, color] = BAYS[(i + salt) % BAYS.length]
    for (const at of [s + 0.9, s + 5.85]) if (!sunny || Math.abs(at - mid) > 2.6) south.wall.box('trim', at, at + 0.25, low, top - 0.1, 2.05, 2.3, BRONZE, 'tu')
    south.wall.box('trim', s + 0.7, s + 6.3, top - 0.1, top + 0.1, 0, 2.45, BRONZE, 'b')
    north.wall.box(skin, s + w / 2 - 2.4, s + w / 2 + 2.4, FLOOR - 0.2, top + 0.6, -0.4, 0.9, color, '')
    if (!sunny) {
      south.glass(s + 1.3, s + 5.7, 0.1, 2.35, 0.14, 4)
      south.glass(s + 8, s + 10, 0.8, 2.3, 0.14)
    }
    for (const y of [FLOOR, 2 * FLOOR]) {
      south.balcony(s + 0.9, s + 6.1, y, 2.3, false)
      south.glass(s + 1.3, s + 5.7, y + 0.08, y + 2.4, 0, 4)
      south.glass(s + 7.5, s + 9.5, y + 0.8, y + 2.4)
      south.glass(s + 10.9, s + 12.9, y + 0.8, y + 2.4)
      north.glass(s + w / 2 - 1.8, s + w / 2 + 1.8, y + 0.7, y + 2.4, 0.9, 3)
      north.glass(s + 1.3, s + 2.9, y + 0.9, y + 2.4)
      north.glass(s + w - 2.9, s + w - 1.3, y + 0.9, y + 2.4)
    }
  }
  back.garden(0.3, long - 0.3, 3)
}

/** A hall with a tall window, and a lower wing with a sundeck on its roof. */
function clubhouse(front: Side, back: Side, ends: Side[], long: number, deep: number, low: number): void {
  const hall = long * 0.58
  const top = FLOOR * 2 + 0.9
  front.wall.mass('stone', hall, long, -deep, 0, FLOOR + 0.3, hex(0xa79a86), { y0: low, cap: BRONZE })
  front.wall.mass(BAYS[1][0], 0, hall, -deep, 0, top, BAYS[1][1], { y0: low, cap: BRONZE, lip: 0 })
  front.wall.box('trim', -1.1, hall + 1.1, top, top + 0.24, -deep - 1.1, 1.1, BRONZE, '')
  front.glass(1.4, hall - 1.4, 0.05, top - 0.7, 0, 6, 4)
  back.glass(long - hall + 1.4, long - 1.4, 0.4, top - 0.7, 0, 6, 4)
  front.glass(hall + 1, long - 1, 0.05, 2.4, 0, 4)
  back.glass(1, long - hall - 1, 0.9, 2.4, 0, 4)
  ends[0].glass(1.8, deep - 1.8, 0.9, top - 0.7, 0, 5, 4)
  ends[1].glass(1.2, deep - 1.2, 0.9, 2.4, 0, 5)
  // The deck: a railing on three sides, and two umbrellas' worth of shade.
  const y = FLOOR + 0.36
  for (const [a, b, d0, d1] of [[hall + 0.1, long, -0.06, 0], [hall + 0.1, long, -deep, -deep + 0.06], [long - 0.06, long, -deep + 0.06, -0.06]]) {
    front.fine.box('trim', a, b, y + 0.1, y + 0.9, d0, d1, PANEL)
    front.fine.box('trim', a, b, y + 0.98, y + 1.05, d0, d1, BRONZE)
  }
  for (const d of [-deep * 0.3, -deep * 0.7]) {
    front.wall.round('trim', hall + (long - hall) / 2, d, y, y + 2.5, 0.04, 0.04, BRONZE, 6, false)
    front.wall.round('trim', hall + (long - hall) / 2, d, y + 2.15, y + 2.6, 1.5, 0, hex(0xd8cdb6), 8)
  }
  back.garden(0.3, long - 0.3, 3)
}

/** Builds one of them, with its front to the lane. `glazing` takes the parts too fine to cast a shadow. */
export function raiseHighlands(site: Site, row: HallRow, glazing: Pick<Skins, 'trim' | 'glass'>, roads: Roads): void {
  const [x0, z0, x1, z1] = row.wings[0]
  const [long, deep] = [x1 - x0, z1 - z0]
  const salt = Math.abs(Math.round(row.x + row.z))
  const lane = roads.any(row.x, row.z, 60)
  const [ux, uz] = [Math.cos(row.yaw), -Math.sin(row.yaw)]
  const way = lane && (lane.x - row.x) * -uz + (lane.z - row.z) * ux < 0 ? -1 : 1
  const corner = (s: number, d: number) => place(row, way * s + (x0 + x1) / 2, way * d + (z0 + z1) / 2)
  const along = (d: number) => [0, 0.25, 0.5, 0.75, 1].map((t) => site.ground(...corner((t - 0.5) * long, d)))
  // Level with the lane. Behind, the hill may stand higher than that, or fall away.
  const y = Math.max(...along(deep / 2 + 0.6)) + 0.06
  const low = Math.min(...along(deep / 2), ...along(-deep / 2)) - y - 0.6
  const fine = { ...site.skins, trim: glazing.trim, glass: glazing.glass }
  const side = (s: number, d: number, sx: number, sz: number) => new Side(site, fine, ...corner(s, d), sx * way, sz * way, y, salt)
  const front = side(-long / 2, deep / 2, ux, uz)
  const back = side(long / 2, -deep / 2, -ux, -uz)
  const ends = [side(-long / 2, -deep / 2, -uz, ux), side(long / 2, deep / 2, uz, -ux)]
  const sunny = front.wall.nz > 0
  if (row.look === 'rows') rows(front, back, long, deep, low, sunny, salt)
  else if (row.look === 'condos') condos(front, back, long, deep, low, sunny, salt)
  else clubhouse(front, back, ends, long, deep, low)
  if (row.look !== 'clubhouse') {
    for (const end of ends) {
      for (const floor of [0, 1, 2]) for (const s of [deep * 0.28, deep * 0.72]) end.glass(s - 0.7, s + 0.7, floor * FLOOR + 0.9, floor * FLOOR + 2.4, floor || row.look === 'rows' ? 0 : 0.14)
    }
    // Machines on the roof, one to a home.
    for (let s = 3; s < long; s += 6) front.wall.box('trim', s, s + 1, 3 * FLOOR, 3 * FLOOR + 0.95, -deep / 2 - 0.5, -deep / 2 + 0.5, CONCRETE)
  }
  site.block(front.wall.plot(0, long, -deep, 0), y + (row.look === 'clubhouse' ? FLOOR * 2 + 0.9 : 3 * FLOOR))
}

/** The name of the place, on the island where its lanes part. */
export function highlandsSign(site: Site): void {
  signStone(site, -583, -237.6, 0.98, 0.2, ['Woodbury', 'Highlands'], { wide: 3.6, paper: '#33302d', ink: '#efe6d2', body: 0xa79a86, cap: 0x33302d })
}

/** Vista Park: the raised beds of a community garden, a bocce court and picnic tables. Known are these, not how it is laid out. */
export function vistaPark(site: Site): void {
  const f = new Frame(site.skins, -623.6, -277.2, 0.97, -0.243, 0)
  const level = (s0: number, s1: number, d0: number, d1: number) => {
    const plot = f.plot(s0, s1, d0, d1)
    return Math.max(...[0, 2, 4, 6].map((k) => site.ground(plot[k], plot[k + 1])))
  }
  site.lay('sod', ringOf(f.plot(-20, 20, -6.4, 6.2)), LAWN, { lift: 0.03 })
  // The court has a curb of timber and crushed oyster shells.
  const court = level(-13, 11.4, 1.6, 5.4) + 0.08
  const timber = hex(0x7c6248)
  f.box('trim', -13, 11.4, court - 1.4, court, 1.6, 5.4, hex(0xcbbd9f), 'u')
  for (const [s0, s1, d0, d1] of [[-13.15, 11.55, 1.45, 1.6], [-13.15, 11.55, 5.4, 5.55], [-13.15, -13, 1.6, 5.4], [11.4, 11.55, 1.6, 5.4]]) f.box('trim', s0, s1, court - 1.4, court + 0.22, d0, d1, timber)
  for (const [i, [s, d]] of [[-2.2, 3.4], [-1.7, 3.9], [-2.6, 4.1], [-1.2, 3.1], [6, 3.6]].entries()) f.round('trim', s, d, court, court + 0.11, 0.06, 0.03, hex(i === 4 ? 0xf4f1e8 : i % 2 ? 0x9c2f2b : 0x2f5a3c), 6)
  for (const [s, d] of [[13.6, -1.4], [17.6, -2.4]]) picnicTable(site, f, s, d)
  bench(site, f, -16, -4.6)
  for (let i = 0; i < 8; i++) {
    const [s, d] = [-9 + Math.floor(i / 2) * 3.6, -5 + (i % 2) * 2.4]
    const y = level(s, s + 2.4, d, d + 1.1)
    f.box('trim', s, s + 2.4, y - 0.8, y + 0.42, d, d + 1.1, timber)
    f.face('turf', [[s + 0.06, y + 0.43, d + 1.04], [s + 2.34, y + 0.43, d + 1.04], [s + 2.34, y + 0.43, d + 0.06], [s + 0.06, y + 0.43, d + 0.06]], hex(0x57432f))
    for (let k = 0; k < 5; k++) {
      const [x, , z] = f.world([s + 0.3 + k * 0.45, 0, d + 0.55])
      site.clump(x, y + 0.42, z, 0.5, 0.25 + hash01(i * 7 + k) * 0.35, [0x6f8f4a, 0x8aa35a, 0x9a5a4c][(i * 3 + k) % 3])
    }
    site.block(f.plot(s, s + 2.4, d, d + 1.1), y + 0.42)
  }
}
