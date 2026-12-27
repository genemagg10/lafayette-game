import { BufferAttribute, BufferGeometry, Mesh, type Group, type Material } from 'three/webgpu'
import { shortNormal } from './geom.ts'
import { Floor } from './floor.ts'
import type { Heightfield, Span } from './height.ts'
import type { PaintFile } from './paint.ts'
import { area, faces, shred, type Ring } from './paving.ts'
import type { Work } from './slices.ts'
import { unpack } from './unpack.ts'

/**
 * Every street, corner, cul-de-sac, median and parking lot in the shape the laser survey saw it, with
 * its gutters, curbs and sidewalks. scripts/streets packs one file per tile: a mesh of asphalt, for
 * each metre or so of its rim, what borders it there, and the paint on it (see paint.ts).
 */

export const SIDE = 512
/** The gutter lies this far below the top of the curb. */
const CURB = 0.13
/** A street rises towards its middle so rain runs off, this much a metre. */
const CROWN = 0.02
const CROWN_REACH = 3.6
/** Where two tiles meet in the middle of a street, both look and lie as they do this far from its edge. */
const JOINT = 2
/** Width of the concrete pan along a curb. */
const PAN = 0.42
/** How far its edge lies above the asphalt. */
const LIP = 0.016
/** From the gutter to the back of the curb. */
const BACK = 0.17
/** A driveway climbs from the gutter to the sidewalk over this distance. */
const RAMP = 1.3
/** Where a crosswalk meets the sidewalk, the curb is let down this far to either side. */
const PASS = 0.95

/** How far a sidewalk runs from the asphalt. From `TAR` on it is a path of old asphalt. */
const SET_BACK = [0, 1, 1.5, 2, 2.75, 0.1, 0.8, 1.5]
const TAR = 5
const WIDTHS = [0, 1.25, 1.5, 1.75, 2.25, 3, 4, 5]

export interface PavingMaterials {
  asphalt: Material
  concrete: Material
  brick: Material
}

/** What a tile needs to know about its surroundings while its edges are laid. */
export interface Edging {
  /** Where the sidewalk is brick. */
  bricked(x: number, z: number): boolean
  /** Where a driveway comes out, so the curb is let down for it. */
  drive(x: number, z: number): boolean
}

interface Tile {
  x0: number
  z0: number
  x: Float32Array
  /** Drawn height of each point. */
  y: Float32Array
  z: Float32Array
  /** How far below the ground each point lies. */
  sunk: Float32Array
  /** Four bytes a point: how light the asphalt is, how far it is to the rim, whether a curb is near. */
  look: Uint8Array
  index: Uint16Array
  rings: Uint16Array
  flags: Uint8Array
  asphalt: Floor
  /** Curbs, sidewalks and driveway ramps, once built. */
  walks: Floor | null
  /** Lines, words and parked cars, as traced. */
  paint: PaintFile
  /** Whether `mend` has been over it. */
  mended: boolean
}

/** Rim flags in the file. */
const F_CURB = 1
const F_SEAM = 2

export class Pavement {
  private readonly tiles = new Map<number, Tile>()
  private readonly height: Heightfield
  private last: Tile | null = null

  constructor(height: Heightfield) {
    this.height = height
  }

  /** `i` and `j` count tiles from the corner of the map. */
  async load(url: string, i: number, j: number): Promise<void> {
    const id = j * 64 + i
    if (this.tiles.has(id)) return
    const file = await unpack(await fetch(url))
    this.tiles.set(id, read(file, this.height.originX + i * SIDE, this.height.originZ + j * SIDE, this.height))
  }

  /** Height of the asphalt at a place, or null where there is none. */
  asphalt(x: number, z: number): number | null {
    return this.under(x, z)?.asphalt.at(x, z) ?? null
  }

  /** Height of whatever is paved at a place: asphalt, sidewalk, or the ramp of a driveway. */
  at(x: number, z: number): number | null {
    const tile = this.under(x, z)
    return tile ? (tile.asphalt.at(x, z) ?? tile.walks?.at(x, z) ?? null) : null
  }

  /** How far the curb and the sidewalk reach out from the edge of the asphalt near a place. */
  verge(x: number, z: number): number {
    const tile = this.under(x, z)
    if (!tile) return 0
    let near = 36
    let flag = 0
    tile.flags.forEach((f, k) => {
      const d = (tile.x[k] - x) ** 2 + (tile.z[k] - z) ** 2
      if (d < near) [near, flag] = [d, f]
    })
    const { curb, back, wide } = border(flag)
    const from = curb ? BACK : 0
    return wide ? Math.max(back, from) + wide : from
  }

  /** What is painted and parked on one tile. */
  paint(i: number, j: number): PaintFile | null {
    return this.tiles.get(j * 64 + i)?.paint ?? null
  }

  private under(x: number, z: number): Tile | null {
    const { last } = this
    if (last && x >= last.x0 && z >= last.z0 && x < last.x0 + SIDE && z < last.z0 + SIDE) return last
    const i = Math.floor((x - this.height.originX) / SIDE)
    const j = Math.floor((z - this.height.originZ) / SIDE)
    const tile = i < 0 || i > 63 ? null : (this.tiles.get(j * 64 + i) ?? null)
    if (tile) this.last = tile
    return tile
  }

  /**
   * Medians, and the beds of parking lots: what lies inside a curb with no sidewalk. One that runs on
   * into the next tile is cut at the seam. The beds behind a sidewalk come with the tile.
   */
  islands(i: number, j: number): Ring[] {
    const tile = this.tiles.get(j * 64 + i)
    if (!tile) return []
    const found = (tile.paint.beds ?? []).map((bed) => shape(bed, tile.x0, tile.z0))
    const keep = (points: number[]) => {
      if (points.length < 3 || points.some((k) => tile.flags[k] >> 5)) return
      // Driveways may cross it, but a patch with hardly any curb is only a gap in the asphalt.
      if (points.filter((k) => tile.flags[k] & F_CURB).length < points.length * 0.35) return
      const ring = points.map((k): [number, number] => [tile.x[k], tile.z[k]])
      // The rim runs with the pavement on its left, so round an island it goes the other way.
      if (area(ring) < -1.5) found.push(ring)
    }
    const side = (k: number) => Math.min(tile.x[k] - tile.x0, tile.z[k] - tile.z0, tile.x0 + SIDE - tile.x[k], tile.z0 + SIDE - tile.z[k]) < 0.05
    const far = (a: number, b: number) => Math.hypot(tile.x[a] - tile.x[b], tile.z[a] - tile.z[b])
    let start = 0
    for (const n of tile.rings) {
      const at = Array.from({ length: n }, (_, k) => start + k)
      start += n
      for (const points of bays(at, side, far)) keep(points)
    }
    return found
  }

  /**
   * Close the holes in the asphalt of one tile that `gap` picks out, before it is built. Trees and parked cars
   * hid those spots from the survey. `curbed` says whether there is a curb round it.
   */
  mend(i: number, j: number, gap: (hole: Ring, curbed: boolean) => boolean): void {
    const tile = this.tiles.get(j * 64 + i)
    if (!tile || tile.mended) return
    tile.mended = true
    const { x, z, flags, look, rings, index } = tile
    const more: number[] = []
    let start = 0
    for (const n of rings) {
      const at = Array.from({ length: n }, (_, k) => start + k)
      start += n
      if (n < 3 || at.some((k) => flags[k] >> 5 || flags[k] & F_SEAM)) continue
      const hole = at.map((k): [number, number] => [x[k], z[k]])
      if (area(hole) >= 0 || !gap(hole, at.filter((k) => flags[k] & F_CURB).length >= n * 0.35)) continue
      for (const [a, b, c] of faces(hole)) {
        const [p, q, r] = [at[a], at[b], at[c]]
        const up = (x[q] - x[p]) * (z[r] - z[p]) - (z[q] - z[p]) * (x[r] - x[p]) < 0
        more.push(p, up ? q : r, up ? r : q)
      }
      for (const k of at) {
        // Two points of a seam have no edge between them.
        flags[k] = F_SEAM
        look[k * 4 + 1] = 255
        look[k * 4 + 2] = 0
      }
    }
    if (!more.length) return
    tile.index = Uint16Array.from([...index, ...more])
    tile.asphalt = new Floor(tile.x0, tile.z0, SIDE, SIDE, x, tile.y, z, tile.index)
  }

  /** Lay the asphalt of one tile, then its edges. */
  *build(i: number, j: number, group: Group, mats: PavingMaterials, edging: Edging): Work {
    const tile = this.tiles.get(j * 64 + i)
    if (!tile?.index.length) return
    const add = (geo: BufferGeometry | null, material: Material) => {
      if (!geo) return
      const mesh = new Mesh(geo, material)
      mesh.receiveShadow = true
      mesh.userData.unique = true
      group.add(mesh)
    }
    const concrete = new Strips()
    const brick = new Strips()
    const paths = new Strips()
    const floor = new Strips()
    yield* this.edges(tile, concrete, brick, paths, floor, edging)
    add(surface(tile, paths), mats.asphalt)
    yield
    add(concrete.geometry(), mats.concrete)
    add(brick.geometry(), mats.brick)
    tile.walks = floor.floor(tile.x0, tile.z0)
  }

  private *edges(tile: Tile, concrete: Strips, brick: Strips, paths: Strips, floor: Strips, edging: Edging): Work {
    const rings: Rim[][] = []
    let start = 0
    for (const n of tile.rings) {
      rings.push(rim(tile, start, n, edging))
      start += n
    }
    yield
    const paving = (p: Rim) => (edging.bricked(p.x, p.z) ? brick : concrete)
    for (const whole of yield* fit(rings, tile.x0, tile.z0)) this.fill(whole, paving(whole[0]), floor, tile)
    // Between two walks that meet at an odd corner a little ground stays bare. Those gaps come with the tile.
    for (const gap of tile.paint.scraps ?? []) {
      const ring = shape(gap, tile.x0, tile.z0)
      this.slab(ring, edging.bricked(...ring[0]) ? brick : concrete, floor)
    }
    let laid = 0
    for (const ring of rings) {
      let along = 0
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]
        const b = ring[(k + 1) % ring.length]
        const step = Math.hypot(b.x - a.x, b.z - a.z)
        if (a.seam && b.seam) continue
        if (step > 0.01) this.edge(a, b, along, step, tile.asphalt, concrete, a.tar && b.tar ? paths : paving(a), floor)
        along += step
        if (++laid % 240 === 0) yield
      }
    }
  }

  /** Pave an island from curb to curb. One that runs on into the next tile is paved right up to the seam. */
  private fill(ring: Rim[], paving: Strips, floor: Strips, { x0, z0 }: Tile): void {
    const last = (v: number, from: number) => Math.min(v - from, from + SIDE - v) < 0.05
    const edge = ring.map((p): [number, number] => {
      const back = p.curb ? BACK : 0
      return [p.x + (p.seam && last(p.x, x0) ? 0 : p.nx * back), p.z + (p.seam && last(p.z, z0) ? 0 : p.nz * back)]
    })
    this.slab(edge, paving, floor)
  }

  /** Pave a shape all over. The slabs run with its longest side. */
  private slab(edge: Ring, paving: Strips, floor: Strips): void {
    let [ux, uz, long] = [1, 0, 0]
    edge.forEach(([x, z], k) => {
      const [u, v] = edge[(k + 1) % edge.length]
      const len = Math.hypot(u - x, v - z)
      if (len > long) [ux, uz, long] = [(u - x) / len, (v - z) / len, len]
    })
    const side = ([x, z]: number[]) => x * uz - z * ux
    const first = Math.min(...edge.map(side)) - 1
    const spot = ([x, z]: number[]): Spot => [x, this.height.top(x, z) + 0.004, z]
    const mark = (p: number[]) => [p[0] * ux + p[1] * uz, side(p) - first]
    shred(edge, faces(edge), 2.6, (a, b, c) => {
      for (const into of [paving, floor]) into.face([a, b, c].map(spot), [a, b, c].map(mark))
    })
  }

  /** The gutter, the curb and the sidewalk between two points of the rim. */
  private edge(a: Rim, b: Rim, along: number, step: number, asphalt: Floor, concrete: Strips, paving: Strips, floor: Strips): void {
    const spot = (p: Rim, out: number, y: (ground: number) => number): Spot => {
      const x = p.x + p.nx * out
      const z = p.z + p.nz * out
      return [x, y(this.height.top(x, z)), z]
    }
    const quad = (into: Strips, t0: number, y0: (p: Rim) => (g: number) => number, t1: number, y1: (p: Rim) => (g: number) => number, mark = 0) =>
      into.quad(spot(a, t0, y0(a)), spot(b, t0, y0(b)), spot(a, t1, y1(a)), spot(b, t1, y1(b)), along, step, mark + t0, mark + t1)
    const pan = (lift: number) => (p: Rim) => (g: number) => g - p.sunk + lift
    // The curb is let down where a driveway or a crosswalk crosses it.
    const top = (p: Rim) => (g: number) => g + 0.004 - (p.sunk - 0.02) * p.cut
    const flat = () => (g: number) => g + 0.004
    const curbed = a.curb && b.curb
    if (curbed) {
      const lip = (p: Rim): Spot => {
        const [x, y, z] = spot(p, -PAN, pan(0)(p))
        return [x, (asphalt.at(x, z) ?? y) + LIP, z]
      }
      gutter(asphalt, concrete, lip(a), lip(b), spot(a, 0, pan(0.012)(a)), spot(b, 0, pan(0.012)(b)), along, step)
      quad(concrete, 0, pan(0.012), 0.03, top)
      quad(concrete, 0.03, top, BACK, top)
      quad(floor, 0, top, BACK, top)
    }
    const from = curbed ? BACK : 0
    if (a.cut || b.cut) {
      const ramp = (into: Strips) => into.quad(spot(a, from, top(a)), spot(b, from, top(b)), spot(a, RAMP, flat()), spot(b, RAMP, flat()), along, step, 1 + from, 1 + RAMP)
      ramp(concrete)
      ramp(floor)
    }
    if (!a.wide || !b.wide || a.wide + b.wide < 0.05) return
    const start = a.cut || b.cut ? RAMP : from
    const wide = Math.max(a.wide, b.wide)
    const tar = a.tar && b.tar
    const rows = tar ? 2 : Math.max(1, Math.ceil(wide / 2.6))
    const across = (p: Rim, t: number) => {
      const near = Math.max(p.back, start)
      return near + (Math.max(near, p.back + p.wide) - near) * t
    }
    for (let q = 0; q < rows; q++) {
      const [t0, t1] = [q / rows, (q + 1) / rows]
      const corners = [spot(a, across(a, t0), flat()), spot(b, across(b, t0), flat()), spot(a, across(a, t1), flat()), spot(b, across(b, t1), flat())] as const
      // A path frays at both edges, so it wants to know how far those are.
      if (tar) paving.quad(...corners, along, step, q ? wide / 2 : 0, q ? 0 : wide / 2)
      else paving.quad(...corners, along, step, 1 + across(a, t0), 1 + across(a, t1))
      floor.quad(...corners, along, step, 0, 0)
    }
  }
}

type Spot = readonly [number, number, number]

/** A shape from the file: its first corner, then the steps to the others, in centimetres. */
function shape(row: number[], x: number, z: number): Ring {
  const ring: Ring = []
  for (let k = 0; k < row.length; k += 2) ring.push([(x += row[k] / 100), (z += row[k + 1] / 100)])
  return ring
}

/** How light the asphalt of a path is, a little more than that of most streets. */
const FADED = 150

/** The asphalt of a tile, and in the same mesh the paths beside it. */
function surface({ x, y, z, look, index }: Tile, paths: Strips): BufferGeometry {
  const n = x.length
  const count = n + paths.count
  const position = new Float32Array(count * 3)
  for (let k = 0; k < n; k++) position.set([x[k], y[k], z[k]], k * 3)
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(position, 3))
  if (paths.count) {
    const looks = new Uint8Array(count * 4)
    const faces = new (count > 65535 ? Uint32Array : Uint16Array)(index.length + paths.index.length)
    looks.set(look)
    faces.set(index)
    position.set(paths.position, n * 3)
    for (let k = 0; k < paths.count; k++) looks.set([FADED, paths.uv[k * 2 + 1] * 20, 0, 255], (n + k) * 4)
    paths.index.forEach((v, k) => (faces[index.length + k] = n + v))
    geo.setAttribute('look', new BufferAttribute(looks, 4, true))
    geo.setIndex(new BufferAttribute(faces, 1))
  } else {
    geo.setAttribute('look', new BufferAttribute(look, 4, true))
    geo.setIndex(new BufferAttribute(index, 1))
  }
  geo.computeVertexNormals()
  return geo
}

/**
 * The gutter between two points, a to b along the asphalt and c to d along the curb. Asphalt runs straight from
 * corner to corner of its triangles and not over every dip and bump of the ground, so where it would come up
 * through the gutter, the gutter bends over it.
 */
function gutter(asphalt: Floor, into: Strips, a: Spot, b: Spot, c: Spot, d: Spot, along: number, step: number, bends = 2): void {
  const [x, y, z] = middle(a, b)
  const road = bends ? asphalt.at(x, z) : null
  if (road === null || road + LIP / 4 < y) {
    into.quad(a, b, c, d, along, step, -PAN, 0)
    return
  }
  const over: Spot = [x, road + LIP, z]
  const half = middle(c, d)
  gutter(asphalt, into, a, over, c, half, along, step / 2, bends - 1)
  gutter(asphalt, into, over, b, half, d, along + step / 2, step / 2, bends - 1)
}

const middle = (a: Spot, b: Spot): Spot => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]

/** A point of the rim, with the way out of the pavement. */
interface Rim {
  x: number
  z: number
  nx: number
  nz: number
  sunk: number
  curb: boolean
  seam: boolean
  /** Gap between the pavement and the sidewalk, and how wide the walk is. */
  back: number
  wide: number
  /** Whether it is a path of asphalt. */
  tar: boolean
  /** 1 where the curb is let down for a driveway or a crosswalk. */
  cut: number
}

/** A ring as it is. Where it meets the next tile, each bay that comes in from there: a median that runs on. */
function* bays<T>(ring: T[], seam: (p: T) => boolean, far: (a: T, b: T) => number): Generator<T[]> {
  const cut = ring.findIndex(seam)
  if (cut < 0) {
    yield ring
    return
  }
  let run: T[] = []
  for (let k = 0; k <= ring.length; k++) {
    const p = ring[(cut + k) % ring.length]
    run.push(p)
    if (k === 0 || !seam(p)) continue
    if (run.length > 3 && far(run[0], p) < 8) yield run
    run = [p]
  }
}

/** What a rim flag says: a curb, a seam between tiles, and the sidewalk behind it. */
export function border(flag: number): { curb: boolean; seam: boolean; back: number; wide: number; tar: boolean } {
  const back = (flag >> 2) & 7
  return { curb: (flag & F_CURB) !== 0, seam: (flag & F_SEAM) !== 0, back: SET_BACK[back], wide: WIDTHS[flag >> 5], tar: back >= TAR }
}

/** One closed ring, with points added where a driveway or a crosswalk crosses it. */
function rim(tile: Tile, start: number, n: number, edging: Edging): Rim[] {
  const { x, z, sunk, flags } = tile
  const way = outward(x, z, flags, start, n)
  const ring: Rim[] = []
  const ramps = (tile.paint.ramps ?? []).map(([u, v]) => [tile.x0 + u / 100, tile.z0 + v / 100])
  /** Whether a car or a wheelchair comes over the curb here. */
  const low = (p: Rim) => edging.drive(p.x + p.nx * 0.7, p.z + p.nz * 0.7) || ramps.some(([u, v]) => Math.hypot(p.x - u, p.z - v) < PASS)
  const point = (k: number): Rim => {
    const i = start + k
    const f = flags[i]
    return { x: x[i], z: z[i], nx: way[k * 2], nz: way[k * 2 + 1], sunk: sunk[i], cut: 0, ...border(f) }
  }
  for (let k = 0; k < n; k++) {
    const a = point(k)
    const b = point((k + 1) % n)
    ring.push(a)
    if (!a.curb || !b.curb || (a.seam && b.seam)) continue
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    const steps = Math.max(1, Math.round(len / 0.35))
    let was = low(a)
    if (was) a.cut = 1
    for (let s = 1; s < steps; s++) {
      const t = s / steps
      const mid = blend(a, b, t)
      const is = low(mid)
      if (is === was) continue
      const before = blend(a, b, (s - 1) / steps)
      before.cut = was ? 1 : 0
      mid.cut = is ? 1 : 0
      if (s > 1) ring.push(before)
      ring.push(mid)
      was = is
    }
  }
  return ring
}

/** In square metres. Anything larger is a block of the town and no island. */
const LARGE = 2500
/** Metres between the places on a rim that a sidewalk across from it looks at. */
const LOOK = 0.7
const CELL = 8

/**
 * Keep every sidewalk to its own side. Where the ground between two streets is narrow, or an island is small, the
 * widths the survey gives would lay a walk over the one across from it and out into the traffic beyond. So a walk
 * goes as far as the largest circle that touches its curb and no other, and at a corner halfway across. Gives back
 * the islands that are to be paved whole.
 */
function* fit(rings: Rim[][], x0: number, z0: number): Generator<void, Rim[][]> {
  // Places along all rims: x, z, the way out, whether there is a walk, which ring, and which side of it.
  const at: number[] = []
  const cells = new Map<number, number[]>()
  const cell = (x: number, z: number) => Math.floor((x - x0) / CELL) + Math.floor((z - z0) / CELL) * 4096
  rings.forEach((ring, r) => {
    ring.forEach((a, k) => {
      const b = ring[(k + 1) % ring.length]
      const long = Math.hypot(b.x - a.x, b.z - a.z)
      if (long < 0.01 || (a.seam && b.seam)) return
      const [nx, nz] = [(b.z - a.z) / long, (a.x - b.x) / long]
      const steps = Math.ceil(long / LOOK)
      for (let s = 0; s < steps; s++) {
        const [x, z] = [a.x + ((b.x - a.x) * s) / steps, a.z + ((b.z - a.z) * s) / steps]
        const key = cell(x, z)
        const here = cells.get(key)
        if (here) here.push(at.length)
        else cells.set(key, [at.length])
        at.push(x, z, nx, nz, a.wide && b.wide ? 1 : 0, r, k)
      }
    })
  })
  const full: Rim[][] = []
  const size = (ring: Rim[]) => -area(ring.map((p) => [p.x, p.z]))
  let seen = 0
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]
    const n = ring.length
    // What the survey calls concrete all over needs no walks.
    for (const whole of bays(ring, (p) => p.seam, (a, b) => Math.hypot(a.x - b.x, a.z - b.z))) {
      if (!whole.every((p) => p.seam || p.wide >= WIDTHS[7]) || !(size(whole) > 0 && size(whole) < LARGE)) continue
      full.push(whole)
      for (const p of whole) p.wide = 0
    }
    // Everybody looks at the rims as they were surveyed, so the order makes no difference.
    const room = ring.map((p, k) => (p.wide ? free(p, r, k, (k + n - 1) % n) : null))
    const tight = room.filter(Boolean).length
    if (tight > n * 0.6 && !ring.some((p) => p.seam) && size(ring) > 0) {
      full.push(ring)
      for (const p of ring) p.wide = 0
    } else if (tight) {
      const more: Rim[] = []
      ring.forEach((a, k) => {
        const b = ring[(k + 1) % n]
        more.push(a)
        const long = Math.hypot(b.x - a.x, b.z - a.z)
        // Between the ends of a long side there may be more room, or less.
        const parts = Math.round(long / 1.5)
        if (!a.wide || !b.wide || (a.seam && b.seam) || parts < 2 || (!room[k] && !room[(k + 1) % n])) return
        // Where the rim bends, the far edge of the walk already lies this far along the side.
        const lean = (p: Rim, found: Room | null) => ((p.nx * (b.x - a.x) + p.nz * (b.z - a.z)) / long) * (found?.room ?? p.back + p.wide) + 0.3
        const [first, last] = [lean(a, room[k]), long + lean(b, room[(k + 1) % n]) - 0.6]
        for (let s = 1; s < parts; s++) {
          if ((long * s) / parts < first || (long * s) / parts > last) continue
          const p = { ...blend(a, b, s / parts), nx: (b.z - a.z) / long, nz: (a.x - b.x) / long, cut: a.cut }
          more.push(narrow(p, free(p, r, k, k)))
        }
      })
      ring.forEach((p, k) => narrow(p, room[k]))
      ring.splice(0, n, ...more)
    }
    seen += n
    if (seen > 400) {
      seen = 0
      yield
    }
  }
  return full

  /** How far a walk can go from here, where that is less than it is wide, and whether another rim faces it. */
  function free(p: Rim, r: number, side: number, before: number): Room | null {
    const want = p.back + p.wide
    const long = Math.hypot(p.nx, p.nz) || 1
    const [ux, uz] = [p.nx / long, p.nz / long]
    const corner = long > 1.08
    const reach = want * long * 2
    let room = want
    let facing = false
    for (let i = Math.floor((p.x - reach - x0) / CELL); i <= Math.floor((p.x + reach - x0) / CELL); i++) {
      for (let j = Math.floor((p.z - reach - z0) / CELL); j <= Math.floor((p.z + reach - z0) / CELL); j++) {
        for (const q of cells.get(i + j * 4096) ?? []) {
          const [dx, dz] = [at[q] - p.x, at[q + 1] - p.z]
          const ahead = dx * ux + dz * uz
          if (ahead < 0.05) continue
          // The sides that meet here are not across from it.
          if (at[q + 5] === r && (at[q + 6] === side || at[q + 6] === before)) continue
          // Nor is one that bends away a little.
          const turned = at[q + 2] * ux + at[q + 3] * uz
          if (turned > 0.5) continue
          let most: number
          if (at[q + 4] && !corner) most = (dx * dx + dz * dz) / (2 * ahead * long)
          else if (Math.abs(dx * uz - dz * ux) < LOOK * 0.65) most = at[q + 4] ? ahead / long / 2 : ahead / long - BACK
          else continue
          if (most >= room) continue
          room = most
          facing = turned < -0.3
        }
      }
    }
    return room < want ? { room: Math.max(0, room), facing } : null
  }
}

interface Room {
  room: number
  facing: boolean
}

function narrow(p: Rim, found: Room | null): Rim {
  if (!found) return p
  const least = Math.min(p.wide, 1.2)
  // A strip of green between the curb and the walk goes first.
  if (found.facing && found.room - p.back < least) p.back = Math.max(0, found.room - least)
  p.wide = Math.max(0.01, found.room - p.back)
  return p
}

function blend(a: Rim, b: Rim, t: number): Rim {
  const mix = (p: number, q: number) => p + (q - p) * t
  return { ...(t < 0.5 ? a : b), x: mix(a.x, b.x), z: mix(a.z, b.z), nx: mix(a.nx, b.nx), nz: mix(a.nz, b.nz), sunk: mix(a.sunk, b.sunk), back: mix(a.back, b.back), wide: a.wide && b.wide ? mix(a.wide, b.wide) : 0, seam: false, cut: 0 }
}

/**
 * For each point of a ring, the way out of the pavement, long enough to keep corners square. Where the ring turns
 * to run along the seam to the next tile there is no corner: the rim goes on over there, and both ends of it lie
 * right on the seam.
 */
export function outward(x: Float32Array, z: Float32Array, flags: Uint8Array, start: number, n: number): Float32Array {
  const out = new Float32Array(n * 2)
  for (let k = 0; k < n; k++) {
    const i = start + k
    const a = start + ((k + n - 1) % n)
    const b = start + ((k + 1) % n)
    let [px, pz] = [x[i] - x[a], z[i] - z[a]]
    let [qx, qz] = [x[b] - x[i], z[b] - z[i]]
    const [lp, lq] = [Math.hypot(px, pz) || 1, Math.hypot(qx, qz) || 1]
    px /= lp
    pz /= lp
    qx /= lq
    qz /= lq
    if (flags[i] & F_SEAM && (flags[a] ^ flags[b]) & F_SEAM) {
      const [ux, uz] = flags[a] & F_SEAM ? [px, pz] : [qx, qz]
      if (flags[a] & F_SEAM) [px, pz] = [qx, qz]
      else [qx, qz] = [px, pz]
      const over = ux * pz - uz * px
      if (Math.abs(over) > 0.5) {
        out[k * 2] = ux / over
        out[k * 2 + 1] = uz / over
        continue
      }
    }
    let [nx, nz] = [pz + qz, -(px + qx)]
    const len = Math.hypot(nx, nz)
    if (len < 0.2) [nx, nz] = [qz, -qx]
    else {
      nx /= len
      nz /= len
    }
    const stretch = Math.min(1.6, 1 / Math.max(0.3, nx * qz - nz * qx))
    out[k * 2] = nx * stretch
    out[k * 2 + 1] = nz * stretch
  }
  return out
}

/** The way a face looks whose sides, or diagonals, run from a to b and from c to d. */
function facing(a: Spot, b: Spot, c: Spot, d: Spot): Spot {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const [vx, vy, vz] = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]
  const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
  const len = Math.hypot(nx, ny, nz)
  return len > 1e-9 ? [nx / len, ny / len, nz / len] : [0, 1, 0]
}

/** Ribbons with their own length and breadth as texture coordinates, in metres. */
class Strips {
  readonly position: number[] = []
  readonly uv: number[] = []
  readonly index: number[] = []
  private readonly normal: number[] = []

  get count(): number {
    return this.position.length / 3
  }

  /** a to b runs along, c and d lie further out. */
  quad(a: Spot, b: Spot, c: Spot, d: Spot, along: number, step: number, t0: number, t1: number): void {
    const o = this.position.length / 3
    this.position.push(...a, ...b, ...c, ...d)
    this.uv.push(along, t0, along + step, t0, along, t1, along + step, t1)
    // The rim runs with the pavement on its left, so this points up, or back at the street.
    const n = facing(a, d, b, c)
    for (let k = 0; k < 4; k++) this.normal.push(...shortNormal(...n))
    this.index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
  }

  /** Three corners, in the order that looks up. */
  face(corners: Spot[], uv: number[][]): void {
    const o = this.position.length / 3
    const n = facing(corners[0], corners[1], corners[0], corners[2])
    corners.forEach((p, k) => {
      this.position.push(...p)
      this.uv.push(uv[k][0], uv[k][1])
      this.normal.push(...shortNormal(...n))
      this.index.push(o + k)
    })
  }

  geometry(): BufferGeometry | null {
    if (!this.index.length) return null
    const count = this.position.length / 3
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3))
    geo.setAttribute('normal', new BufferAttribute(new Int8Array(this.normal), 4, true))
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2))
    geo.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index), 1))
    return geo
  }

  floor(x0: number, z0: number): Floor {
    const n = this.position.length / 3
    const [x, y, z] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
    for (let k = 0; k < n; k++) {
      x[k] = this.position[k * 3]
      y[k] = this.position[k * 3 + 1]
      z[k] = this.position[k * 3 + 2]
    }
    return new Floor(x0, z0, SIDE, SIDE, x, y, z, Uint32Array.from(this.index))
  }
}

/** What a tile's file holds, before any of it is laid on the ground. */
export function open(buffer: ArrayBuffer, x0: number, z0: number) {
  const view = new DataView(buffer)
  const n = view.getUint16(4, true)
  const rims = view.getUint16(6, true)
  const faces = view.getUint32(8, true)
  const loops = view.getUint16(12, true)
  const bytes = new Uint8Array(buffer, 16)
  let at = 0
  const take = (count: number) => {
    const part = bytes.subarray(at, at + count)
    at += count
    return part
  }
  /** Differences from one value to the next, small ones near zero, low bytes first. */
  const steps = (count: number) => {
    const lo = take(count)
    const hi = take(count)
    return (k: number) => {
      const v = lo[k] | (hi[k] << 8)
      return (v >>> 1) ^ -(v & 1)
    }
  }
  const lens = take(loops * 2)
  const rings = new Uint16Array(loops)
  for (let k = 0; k < loops; k++) rings[k] = lens[k * 2] | (lens[k * 2 + 1] << 8)
  const x = new Float32Array(n)
  const z = new Float32Array(n)
  for (const [axis, from] of [[x, x0], [z, z0]] as const) {
    const step = steps(n)
    let sum = 0
    for (let k = 0; k < n; k++) {
      sum += step(k)
      axis[k] = from + sum / 50
    }
  }
  const edge = take(n)
  const curb = take(n)
  const tone = take(n)
  const flags = take(rims)
  const index = new Uint16Array(faces * 3)
  const [first, second, third] = [steps(faces), steps(faces), steps(faces)]
  let a = 0
  for (let k = 0; k < faces; k++) {
    a += first(k)
    const b = a + second(k)
    index[k * 3] = a
    index[k * 3 + 1] = b
    index[k * 3 + 2] = b + third(k)
  }
  const paint = JSON.parse(new TextDecoder().decode(bytes.subarray(at))) as PaintFile
  return { x, z, rings, edge, curb, tone, flags, index, paint }
}

/**
 * Mark what runs along the side of a tile as a seam, where the file does not say so itself, or a curb
 * and a sidewalk would be laid straight across the street there. Gives back the points between two
 * seams, which are in the middle of the pavement and not at its edge.
 */
function joints(x: Float32Array, z: Float32Array, rings: Uint16Array, flags: Uint8Array, x0: number, z0: number): Set<number> {
  const inside = new Set<number>()
  // Points are kept to two centimetres, so one on the side may lie a little inside it.
  const sides = (k: number) => [x[k] - x0, x0 + SIDE - x[k], z[k] - z0, z0 + SIDE - z[k]].map((d) => d < 0.05)
  let start = 0
  for (const n of rings) {
    let before = false
    let first = false
    let here = sides(start)
    for (let k = 0; k < n; k++) {
      const [a, b] = [start + k, start + ((k + 1) % n)]
      const next = sides(b)
      const along = here.some((on, s) => on && next[s])
      if (along) {
        flags[a] |= F_SEAM
        flags[b] |= F_SEAM
        if (before) inside.add(a)
      }
      if (k === 0) first = along
      before = along
      here = next
    }
    if (before && first) inside.add(start)
    start += n
  }
  return inside
}

/** The triangles of a tile, without the ones where a path goes over a creek on planks. */
function offPlanks(index: Uint16Array, x: Float32Array, y: Float32Array, z: Float32Array, spans: Span[]): Uint16Array {
  const on = (px: number, pz: number) => spans.some((span) => span.floor(px, pz) !== null)
  const keep: number[] = []
  for (let i = 0; i < index.length; i += 3) {
    const at = index.subarray(i, i + 3)
    const [a, b, c] = at
    if (on((x[a] + x[b] + x[c]) / 3, (z[a] + z[b] + z[c]) / 3)) continue
    // One that reaches past the side of the deck would hang down to the creek.
    if (Math.max(y[a], y[b], y[c]) - Math.min(y[a], y[b], y[c]) > 1 && at.some((k) => on(x[k], z[k]))) continue
    keep.push(a, b, c)
  }
  return Uint16Array.from(keep)
}

function read(buffer: ArrayBuffer, x0: number, z0: number, height: Heightfield): Tile {
  const file = open(buffer, x0, z0)
  const { x, z, rings, edge, curb, tone, flags, paint } = file
  const spans = height.spansIn(x0, z0, x0 + SIDE, z0 + SIDE)
  // The file marks those that are a corner of the next tile, so that both lie at the same height there.
  for (const k of joints(x, z, rings, flags, x0, z0)) if (!edge[k]) edge[k] = JOINT * 20
  const n = x.length
  const y = new Float32Array(n)
  const sunk = new Float32Array(n)
  const look = new Uint8Array(n * 4)
  for (let k = 0; k < n; k++) {
    sunk[k] = (curb[k] / 15) * CURB - CROWN * Math.min(CROWN_REACH, edge[k] / 20)
    y[k] = (spans.length ? height.top(x[k], z[k], true) : height.sample(x[k], z[k])) - sunk[k]
    // The pictures the tone was read from end before the far side of the reservoir, and left it black there.
    look[k * 4] = tone[k] < 40 ? 128 : tone[k]
    look[k * 4 + 1] = edge[k]
    look[k * 4 + 2] = curb[k] * 17
    look[k * 4 + 3] = 255
  }
  const planks = spans.filter((span) => span.hides)
  const index = planks.length ? offPlanks(file.index, x, y, z, planks) : file.index
  return { x0, z0, x, y, z, sunk, look, index, rings, flags, asphalt: new Floor(x0, z0, SIDE, SIDE, x, y, z, index), walks: null, paint, mended: false }
}
