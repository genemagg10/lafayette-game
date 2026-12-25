import * as THREE from 'three'
import type { Look } from './blocks.ts'
import { dressFacade, type Front, type Run } from './facades.ts'
import { Frame, type P, type Skins } from './kit.ts'
import { FRONT, Tag, holds, knit, place, roofAt, solidsOf, type Mass, type Rect, type Wing } from './massing.ts'
import { hex, type Site } from './site.ts'
import { cut, shell, type Plane } from './solid.ts'

/** One downtown building as the scan saw it. See scripts/roofs. */
export interface ShopRow {
  /** The middle of its map outline, which is how it is recognised in a tile. */
  at: [number, number]
  x: number
  z: number
  /** The level every height below is measured from, which is the ground floor on a flat lot. */
  y: number
  yaw: number
  /** Height of the wall round a flat roof. */
  rim: number
  /** x0, z0, x1, z1, eave, slopes, pitch, colour from the air. Metres. */
  wings: number[][]
  /** Machines on the roof: x, z, width, depth, height, and the roof they stand on. */
  plant: number[][]
}

const EAVES = 0.8

export class Shops {
  private readonly rows: ShopRow[]

  constructor(rows: ShopRow[]) {
    this.rows = rows
  }

  find(x: number, z: number): ShopRow | undefined {
    return this.rows.find((row) => Math.hypot(row.at[0] - x, row.at[1] - z) < 1.5)
  }
}

const rgb = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255]
const area = (w: number[]) => (w[2] - w[0]) * (w[3] - w[1])

/** What covers most of what slopes, judged by its colour. */
export function coverOf(row: ShopRow): 'tile' | 'shingle' | 'flat' {
  let clay = 0
  let other = 0
  for (const w of row.wings) {
    if (!w[5]) continue
    const [r, g, b] = rgb(w[7])
    if (r - b > 0.17 * r && r > g * 1.06) clay += area(w)
    else other += area(w)
  }
  if (clay + other < 0.08 * row.wings.reduce((sum, w) => sum + area(w), 0)) return 'flat'
  return clay > other * 0.8 ? 'tile' : 'shingle'
}

/** The colour of the sloping part, with the haze taken out. */
function slopeTint(row: ShopRow, tile: boolean): number {
  let sum = [0, 0, 0]
  let n = 0
  for (const w of row.wings) {
    if (!w[5] || !w[7]) continue
    sum = sum.map((v, i) => v + rgb(w[7])[i] * area(w))
    n += area(w)
  }
  if (!n) return tile ? 0xad7159 : 0x6b665f
  const c = sum.map((v) => v / n)
  const mean = (c[0] + c[1] + c[2]) / 3
  const level = tile ? Math.max(118, mean * 0.95) : Math.max(72, 62 + (mean - 85) * 0.9)
  const vivid = tile ? 2 : c[2] > c[0] ? 0.4 : 1.3
  return c.reduce((all, v) => (all << 8) | Math.round(Math.max(30, Math.min(228, level + (v - mean) * vivid))), 0)
}

function massOf(row: ShopRow, look: Look): Mass {
  const wings = row.wings.map(([x0, z0, x1, z1, eave, slopes, pitch]): Wing => {
    const edge = { x0, z0, x1, z1 }
    return { ...edge, edge, eave, slopes, pitch, body: null }
  })
  const mass: Mass = { x: row.x, z: row.z, yaw: row.yaw, wings, links: [], slab: 0.24, rim: row.rim }
  const toward = (side: number, [fx, fz]: [number, number]) => {
    const [ox, oz] = place(mass, 0, 0)
    const [x, z] = place(mass, side === 1 ? 1 : side === 3 ? -1 : 0, side === 0 ? 1 : side === 2 ? -1 : 0)
    return (x - ox) * fx + (z - oz) * fz > 0.7
  }
  const eaves = (wing: Wing, side: number) => (wing.slopes & (FRONT << side) ? EAVES : 0)
  knit(mass, EAVES, eaves, (wing) => {
    if (!look.arcade || !wing.slopes || wing.eave > 3.9) return false
    const { edge } = wing
    return [0, 1, 2, 3].some((side) => wing.slopes & (FRONT << side) && (side % 2 ? edge.x1 - edge.x0 : edge.z1 - edge.z0) < 11 && (!look.faces || look.faces.some((way) => toward(side, way))))
  })
  return mass
}

interface Stretch {
  side: number
  /** Where the wall stands, and what it runs from and to, left to right as you face it. */
  line: number
  a: number
  b: number
  foot: number
  top: number
  eaves: boolean
}

/** Every stretch of wall left showing, from the ground or a lower roof up to its own. */
function runsIn(mass: Mass, y: number): Run[] {
  const found: Stretch[] = []
  const bodies = mass.wings.flatMap((wing) => (wing.body ? [{ rect: wing.body, top: (x: number, z: number) => roofAt(wing, x, z) }] : []))
  for (const { box, a, b } of mass.links) bodies.push({ rect: box, top: (x, z) => Math.min(roofAt(a, x, z), roofAt(b, x, z)) })
  // Along the wall, left to right for someone facing it, and out from it.
  const spot = (side: number, line: number, u: number, out: number): [number, number] =>
    side === 0 ? [u, line + out] : side === 1 ? [line + out, -u] : side === 2 ? [-u, line - out] : [line - out, u]
  for (const wing of mass.wings) {
    const r: Rect | null = wing.body
    if (!r) continue
    for (let side = 0; side < 4; side++) {
      const line = side === 0 ? r.z1 : side === 1 ? r.x1 : side === 2 ? r.z0 : r.x0
      const [from, to] = side === 0 ? [r.x0, r.x1] : side === 1 ? [-r.z1, -r.z0] : side === 2 ? [-r.x1, -r.x0] : [r.z0, r.z1]
      const n = Math.max(1, Math.round((to - from) / 0.5))
      const step = (to - from) / n
      let run: Stretch | null = null
      for (let i = 0; i < n; i++) {
        const u = from + (i + 0.5) * step
        const [ox, oz] = spot(side, line, u, 0.12)
        let foot = 0
        for (const other of bodies) if (other.rect !== r && holds(other.rect, ox, oz)) foot = Math.max(foot, other.top(ox, oz))
        let top = wing.slopes ? roofAt(wing, ...spot(side, line, u, -0.02)) - mass.slab : wing.eave + mass.rim
        let eaves = wing.slopes > 0
        for (const other of mass.wings) {
          if (other.body || !holds(other, ox, oz)) continue
          const soffit = roofAt(other, ox, oz) - mass.slab
          if (soffit < top) [top, eaves] = [soffit, true]
        }
        if (top - foot < 0.5) {
          run = null
          continue
        }
        if (!run || Math.abs(run.foot - foot) > 0.4 || run.eaves !== eaves) {
          run = { side, line, a: from + i * step, b: 0, foot, top, eaves }
          found.push(run)
        }
        run.b = from + (i + 1) * step
        run.top = Math.min(run.top, top)
      }
    }
  }
  // Wings that share a wall share its windows.
  const runs: Stretch[] = []
  for (const next of found.sort((p, q) => p.side - q.side || p.a - q.a)) {
    const same = runs.find((run) => run.side === next.side && Math.abs(run.line - next.line) < 0.3 && next.a < run.b + 0.4 && Math.abs(run.foot - next.foot) < 0.5)
    if (!same) runs.push(next)
    else if (Math.abs(same.top - next.top) < 0.7) {
      same.b = Math.max(same.b, next.b)
      same.top = Math.min(same.top, next.top)
    } else if (next.b > same.b + 0.8) runs.push({ ...next, a: Math.max(next.a, same.b) })
  }
  return runs.map(({ side, line, a, b, foot, top, eaves }) => {
    const [x1, z1] = place(mass, ...spot(side, line, a, 0))
    const [x2, z2] = place(mass, ...spot(side, line, b, 0))
    return { x1, z1, x2, z2, top: y + top, foot: foot > 0 ? y + foot : undefined, eaves }
  })
}

/** Builds one measured building and dresses its walls. Gives back the shopfronts, and the height of its main roof. */
export function raiseShop(
  site: Site,
  row: ShopRow,
  look: Look,
  facing: Pick<Skins, 'trim' | 'glass' | 'cloth'>,
  salt: number,
  road: (x: number, z: number) => { x: number; z: number } | null,
): { fronts: Front[]; top: number } {
  const mass = massOf(row, look)
  let lo = Infinity
  for (const { edge } of mass.wings) {
    for (const u of [0, 0.5, 1]) {
      for (const v of [0, 0.5, 1]) {
        lo = Math.min(lo, site.ground(...place(mass, edge.x0 + (edge.x1 - edge.x0) * u, edge.z0 + (edge.z1 - edge.z0) * v)))
      }
    }
  }
  const y = row.y
  const f = new Frame(site.skins, mass.x, mass.z, Math.cos(mass.yaw), -Math.sin(mass.yaw), y)
  const wall = hex(look.wall)
  const base = hex(look.base)
  const trim = hex(look.trim)
  const under = hex(look.trim, 0.62)
  const slope = hex(look.roof ?? slopeTint(row, look.cover === 'tile'))
  const { solids, wings } = solidsOf(mass, y - lo + 0.8)
  const flats = new Map(mass.wings.map((wing, i) => [wing, membrane(row.wings[i][7])]))
  shell(solids, () => true, (poly, on, tag, owner) => {
    const wing = wings[owner]
    const pts = (from: number[]): P[] => Array.from({ length: from.length / 3 }, (_, i) => [from[i * 3], from[i * 3 + 1], from[i * 3 + 2]])
    if (tag === Tag.Top) f.face(wing.slopes ? look.cover : 'trim', pts(poly), wing.slopes ? slope : flats.get(wing)!)
    else if (tag === Tag.Wall) {
      // The street level is its own colour: a plinth on a low shop, the whole floor on a taller one.
      const line: Plane = [0, 1, 0, wing.eave > 5.2 ? 3.4 : 0.75]
      const [low, high] = [cut(poly, line, 1), cut(poly, line, -1)]
      if (low.length) f.face(look.foot ?? look.skin, pts(low), base)
      if (high.length) f.face(look.skin, pts(high), wall)
    } else f.face('trim', pts(poly), tag === Tag.Soffit ? under : trim)
    void on
  })
  // Nothing on a roof is seen from the street, but everything is from the hills.
  const metal = new THREE.Color(0xa9aaa6)
  for (const [x, z, w, d, h, at] of row.plant) f.box('trim', x - w / 2, x + w / 2, at - 0.1, at + h, z - d / 2, z + d / 2, metal)
  for (const wing of mass.wings) {
    if (!wing.body) {
      posts(site, f, mass, wing, look)
      continue
    }
    const { x0, z0, x1, z1 } = wing.body
    site.block([[x0, z0], [x1, z0], [x1, z1], [x0, z1]].flatMap(([u, v]) => place(mass, u, v)), y + Math.max(wing.eave, roofAt(wing, (x0 + x1) / 2, (z0 + z1) / 2) * 0.6 + wing.eave * 0.4))
  }
  const style = { wall: look.wall, base: look.base, awning: look.cloth, salt, trim: look.trim, stripe: look.stripe, flowers: look.flowers, sash: look.sash, faces: look.faces, blind: look.blind, garage: look.garage, ribbon: look.ribbon }
  const runs = runsIn(mass, y).filter(({ x1, z1, x2, z2 }) => !look.bare || (x2 - x1) * look.bare[1] - (z2 - z1) * look.bare[0] < 0.8 * Math.hypot(x2 - x1, z2 - z1))
  return { fronts: dressFacade(facing, runs, style, site.ground, road), top: y + mass.wings[0].eave + (mass.wings[0].slopes ? 0 : mass.rim) }
}

/** Roofing felt and gravel, from its colour seen from the air. */
function membrane(seen: number): THREE.Color {
  if (!seen) return hex(0xb4b0a8)
  const c = rgb(seen)
  const mean = (c[0] + c[1] + c[2]) / 3
  const level = Math.max(96, Math.min(206, mean * 0.95))
  return hex(c.reduce((all, v) => (all << 8) | Math.round(level + (v - mean) * 0.5), 0))
}

/** Columns along the low edge of a covered walk, and the beam they carry. */
function posts(site: Site, f: Frame, mass: Mass, wing: Wing, look: Look): void {
  const { post, thick } = look.arcade!
  const color = hex(post)
  const { edge } = wing
  const free = (x: number, z: number) => mass.wings.every((other) => other === wing || !holds(other.edge, x, z))
  for (let side = 0; side < 4; side++) {
    if (!(wing.slopes & (FRONT << side))) continue
    const alongX = side % 2 === 0
    const inn = 0.35 + thick / 2
    const line = side === 0 ? edge.z1 - inn : side === 1 ? edge.x1 - inn : side === 2 ? edge.z0 + inn : edge.x0 + inn
    const [a, b] = alongX ? [edge.x0 + inn, edge.x1 - inn] : [edge.z0 + inn, edge.z1 - inn]
    const n = Math.max(1, Math.round((b - a) / 4.4))
    const spot = (t: number): [number, number] => (alongX ? [a + (b - a) * t, line] : [line, a + (b - a) * t])
    const out = side < 2 ? inn + 0.1 : -inn - 0.1
    const head = roofAt(wing, ...spot(0.5)) - mass.slab
    for (let i = 0; i <= n; i++) {
      const [x, z] = spot(i / n)
      if (!free(alongX ? x : x + out, alongX ? z + out : z)) continue
      const t = thick / 2
      const foot = site.ground(...place(mass, x, z)) - f.y
      f.box(look.skin === 'stucco' ? 'stucco' : 'trim', x - t, x + t, foot - 0.5, head, z - t, z + t, color)
      f.box('trim', x - t - 0.07, x + t + 0.07, foot - 0.5, foot + 0.32, z - t - 0.07, z + t + 0.07, hex(post, 0.86))
    }
    const [mx, mz] = spot(0.5)
    const half = (b - a) / 2
    const t = thick * 0.42
    f.box('trim', mx - (alongX ? half : t), mx + (alongX ? half : t), head - 0.34, head + 0.05, mz - (alongX ? t : half), mz + (alongX ? t : half), color, '')
  }
}
