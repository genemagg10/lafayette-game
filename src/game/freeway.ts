import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from 'three/webgpu'
import { Floor } from './floor.ts'
import { Guard } from './guard.ts'
import type { Heightfield } from './height.ts'
import { Coat, LADDER, STYLES, closer, crossing } from './paint.ts'
import type { Work } from './slices.ts'
import { unpack } from './unpack.ts'

/**
 * Highway 24 as the laser survey saw it: every carriageway and ramp at its own height, on the ground
 * or on the bridges that carry it over the streets, with its barriers, girders and columns. The lane
 * lines were read off the same survey. scripts/streets/freeway packs the file, BART's tracks included.
 */

/** Everything in centimetres from the corner of the map, each number as a step from the one before it. */
interface Shape {
  /** x, z, y. */
  v: number[]
  t: number[]
}

export interface FreewayFile {
  /** Asphalt, one part on the ground and one on bridges, with how light it is and how far from the edge in 5 cm steps. */
  tiles: { i: number; j: number; parts: (Shape & { deck: number; e: number[]; c: number[] })[] }[]
  /** What stands along the edges, then x, z, y. The way off the road is on the left. */
  rims: number[][]
  under: Shape[]
  bart: Shape[]
  /** Columns: x, z, height of the road above, radius. */
  cols: [number, number, number, number][]
  /** Style, x, z. */
  lines: number[][]
  tracks: { p: number[]; b: string }[]
  /** Both edges of the platform, where its canopy starts and ends along it, and how high that is. */
  platform: { s: number[]; n: number[]; roof: [number, number]; top: number }
  /** The yellow line of each carriageway in the direction of traffic, westbound first: x, z, y. */
  ways: number[][]
}

export async function loadFreeway(base: string): Promise<FreewayFile> {
  return JSON.parse(new TextDecoder().decode(await unpack(await fetch(`${base}assets/streets/freeway.lft`)))) as FreewayFile
}

/** Metres to a piece. Bigger ones make fewer draws, smaller ones leave more out of sight. */
export const SIDE = 1024
const BARRIER = 1
const PARAPET = 2
const RAIL = 3
export const LEDGE = 4
/** How far the girders of a bridge reach below the road, and how much room it takes to stand under them. */
export const GIRDERS = 1.75
const ROOM = 2.3
/** Half the width of a crossing over a ramp, in centimetres. */
export const CROSSWALK = 200
/** Columns under the tracks are this thick, in centimetres. The freeway's are thinner. */
export const BART_COLUMN = 80

/** Cross sections, from the road out: how far past the edge, and how high. */
const PROFILES: Record<number, [out: number, up: number][]> = {
  [BARRIER]: [[0, -0.05], [0.08, 0.2], [0.17, 0.86], [0.37, 0.86], [0.55, -0.7]],
  [PARAPET]: [[-0.42, -0.02], [-0.34, 0.2], [-0.25, 0.8], [0, 0.8], [0.02, -0.05]],
  [LEDGE]: [[-0.28, -0.1], [-0.28, 0.24], [0, 0.24], [0, -0.45]],
}
/** The same as walls to run into. */
const WALLS: Record<number, { inner: number; outer: number; top: number }> = {
  [BARRIER]: { inner: 0, outer: 0.5, top: 0.86 },
  [PARAPET]: { inner: -0.42, outer: 0.02, top: 0.8 },
  [RAIL]: { inner: 0.04, outer: 0.34, top: 0.84 },
}
/** Guard rail: the folded steel band, then its posts. */
const BAND: [out: number, up: number][] = [[0.14, 0.5], [0.06, 0.58], [0.14, 0.67], [0.06, 0.76], [0.14, 0.84]]
const POST_EVERY = 1.9

export interface FreewayMaterials {
  asphalt: Material
  paint: Material
  structure: Material
}

/** A run of points, with the way off the road at each. */
interface Edge {
  kind: number
  x: number[]
  y: number[]
  z: number[]
  nx: number[]
  nz: number[]
}

/** Running totals of a list of steps, in metres, as x, y, z. */
export function trace(steps: ArrayLike<number>, x0: number, z0: number, from = 0): { x: number[]; y: number[]; z: number[] } {
  const line = { x: [] as number[], y: [] as number[], z: [] as number[] }
  let [x, z, y] = [0, 0, 0]
  for (let k = from; k + 2 < steps.length; k += 3) {
    x += steps[k]
    z += steps[k + 1]
    y += steps[k + 2]
    line.x.push(x0 + x / 100)
    line.z.push(z0 + z / 100)
    line.y.push(y / 100)
  }
  return line
}

/** Concrete and steel, face by face. */
export class Cast {
  private readonly position: number[] = []
  private readonly normal: number[] = []
  /** How light it is, how far above the road, whether it is steel, how much sky it sees. */
  private readonly mark: number[] = []
  private readonly index: number[] = []

  /** Corners in order around the face, as x, y, z. `up` is how high above the road each pair stands. */
  quad(a: number[], b: number[], c: number[], d: number[], up0 = 1, up1 = 1, steel = 0, open = 1, tone = 1): void {
    const o = this.position.length / 3
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const len = Math.hypot(nx, ny, nz) || 1
    this.position.push(...a, ...b, ...c, ...d)
    for (let k = 0; k < 4; k++) this.normal.push(nx / len, ny / len, nz / len)
    for (const up of [up0, up0, up1, up1]) this.mark.push(Math.min(255, tone * 128), Math.max(0, Math.min(255, up * 100)), steel * 255, open * 255)
    this.index.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }

  /** A shape from the file, smooth along its length. What looks down keeps the way it runs instead of a height. */
  shape(points: { x: number[]; y: number[]; z: number[] }, steps: number[], open: number): void {
    const o = this.position.length / 3
    const { x, y, z } = points
    const runs = (heading(x, z) / Math.PI) * 255
    const normal = new Float32Array(x.length * 3)
    const at: number[] = []
    let sum = 0
    for (const step of steps) at.push((sum += step))
    for (let k = 0; k < at.length; k += 3) {
      const [a, b, c] = [at[k], at[k + 1], at[k + 2]]
      const [ux, uy, uz] = [x[b] - x[a], y[b] - y[a], z[b] - z[a]]
      const [vx, vy, vz] = [x[c] - x[a], y[c] - y[a], z[c] - z[a]]
      for (const p of [a, b, c]) {
        normal[p * 3] += uy * vz - uz * vy
        normal[p * 3 + 1] += uz * vx - ux * vz
        normal[p * 3 + 2] += ux * vy - uy * vx
      }
      this.index.push(o + a, o + b, o + c)
    }
    for (let p = 0; p < x.length; p++) {
      const len = Math.hypot(normal[p * 3], normal[p * 3 + 1], normal[p * 3 + 2]) || 1
      this.position.push(x[p], y[p], z[p])
      this.normal.push(normal[p * 3] / len, normal[p * 3 + 1] / len, normal[p * 3 + 2] / len)
      const below = normal[p * 3 + 1] / len < -0.7
      this.mark.push(118, below ? runs : 255, 0, below ? 200 : open * 255)
    }
  }

  column(x: number, z: number, low: number, high: number, r: number, sides = 14): void {
    const o = this.position.length / 3
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2
      const [nx, nz] = [Math.cos(a), Math.sin(a)]
      for (const y of [low, high]) {
        this.position.push(x + nx * r, y, z + nz * r)
        this.normal.push(nx, 0, nz)
        this.mark.push(128, 200, 0, y === high ? 110 : 215)
      }
      if (k < sides) this.index.push(o + k * 2, o + k * 2 + 1, o + k * 2 + 2, o + k * 2 + 2, o + k * 2 + 1, o + k * 2 + 3)
    }
  }

  /** Set it all up as one mesh. */
  set(group: Group, material: Material): void {
    if (!this.index.length) return
    const count = this.position.length / 3
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3))
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3))
    geo.setAttribute('mark', new BufferAttribute(new Uint8Array(this.mark), 4, true))
    geo.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index), 1))
    const mesh = new Mesh(geo, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

/** One `Cast` for each piece of the map. */
export class Casts {
  private readonly tiles = new Map<string, Cast>()
  private readonly height: Heightfield

  constructor(height: Heightfield) {
    this.height = height
  }

  at(x: number, z: number): Cast {
    const key = `${Math.floor((x - this.height.originX) / SIDE)},${Math.floor((z - this.height.originZ) / SIDE)}`
    let cast = this.tiles.get(key)
    if (!cast) this.tiles.set(key, (cast = new Cast()))
    return cast
  }

  /** Girders, walls and slabs as they come in the file. */
  *shapes(list: Shape[]): Work {
    for (const { v, t } of list) {
      const points = trace(v, this.height.originX, this.height.originZ)
      this.at(points.x[0], points.z[0]).shape(points, t, 0.42)
      yield
    }
  }

  /** What stands along the edges, if it is one of `kinds`. */
  *borders(rims: number[][], kinds: number[]): Work {
    for (const row of rims) {
      if (!kinds.includes(row[0])) continue
      const { x, y, z, nx, nz } = edge(row[0], trace(row, this.height.originX, this.height.originZ, 1))
      for (let k = 1; k < x.length; k++) border(this.at((x[k] + x[k - 1]) / 2, (z[k] + z[k - 1]) / 2), row[0], [k - 1, k].map((i) => [x[i], y[i], z[i], nx[i], nz[i]]), k === 1, k === x.length - 1)
      yield
    }
  }

  columns(list: FreewayFile['cols'], wanted: (radius: number) => boolean): void {
    const { originX, originZ } = this.height
    for (const [cx, cz, top, r] of list) {
      if (!wanted(r)) continue
      const [x, z] = [originX + cx / 100, originZ + cz / 100]
      this.at(x, z).column(x, z, this.height.sample(x, z) - 0.8, top / 100 - 1.2, r / 100)
    }
  }

  *set(root: Group, material: Material): Work {
    for (const cast of this.tiles.values()) {
      cast.set(root, material)
      yield
    }
  }
}

export class Freeway {
  /** The yellow line of each carriageway in the direction of traffic, westbound first. */
  readonly ways: { x: number[]; y: number[]; z: number[] }[]
  readonly guard = new Guard()
  private readonly pillars: { x: number; z: number; y: number; r: number }[] = []
  private readonly file: FreewayFile
  private readonly height: Heightfield
  private readonly floor: Floor
  private readonly pieces: { position: number[]; look: number[]; index: number[] }[]

  constructor(file: FreewayFile, height: Heightfield) {
    this.file = file
    this.height = height
    const { originX, originZ } = height
    const all = { x: [] as number[], y: [] as number[], z: [] as number[], index: [] as number[] }
    const pieces = new Map<string, { position: number[]; look: number[]; index: number[] }>()
    for (const { i, j, parts } of file.tiles) {
      const key = `${(i * 512) / SIDE | 0},${(j * 512) / SIDE | 0}`
      let piece = pieces.get(key)
      if (!piece) pieces.set(key, (piece = { position: [], look: [], index: [] }))
      for (const part of parts) {
        const from = all.x.length
        const own = piece.position.length / 3
        const { x, y, z } = trace(part.v, originX, originZ)
        for (let k = 0; k < x.length; k++) {
          all.x.push(x[k])
          all.y.push(y[k])
          all.z.push(z[k])
          piece.position.push(x[k], y[k], z[k])
          // Only a road that lies on the ground crumbles at its edge.
          piece.look.push(part.c[k], part.e[k], part.deck ? 255 : 0, 255)
        }
        const corner: number[] = []
        let at = 0
        for (const step of part.t) corner.push((at += step))
        for (let k = 0; k < corner.length; k += 3) {
          const [a, b, c] = [corner[k], corner[k + 1], corner[k + 2]]
          const up = (z[b] - z[a]) * (x[c] - x[a]) - (x[b] - x[a]) * (z[c] - z[a]) > 0
          for (const p of [a, up ? b : c, up ? c : b]) {
            all.index.push(from + p)
            piece.index.push(own + p)
          }
        }
      }
    }
    this.pieces = [...pieces.values()]
    let [z0, z1] = [Infinity, -Infinity]
    for (const z of all.z) {
      z0 = Math.min(z0, z)
      z1 = Math.max(z1, z)
    }
    this.floor = new Floor(originX, z0, height.sizeX, z1 - z0, new Float32Array(all.x), new Float32Array(all.y), new Float32Array(all.z), new Uint32Array(all.index))
    this.ways = file.ways.map((way) => trace(way, originX, originZ))
    const drop = (x: number, y: number, z: number) => this.at(x, z) === null && height.sample(x, z) < y - 1.9
    for (const row of file.rims) if (WALLS[row[0]]) this.guard.add(trace(row, originX, originZ, 1), WALLS[row[0]], drop)
    for (const [cx, cz, top, r] of file.cols) this.pillars.push({ x: originX + cx / 100, z: originZ + cz / 100, y: top / 100 - 8.2, r: r / 100 })
  }

  /** Columns near a spot. Each is given as if it stood 7 m tall, so that it ends under the road it carries. */
  *columns(x: number, z: number, reach: number): Iterable<{ x: number; z: number; y: number; r: number }> {
    for (const pillar of this.pillars) if (Math.abs(pillar.x - x) < reach + pillar.r && Math.abs(pillar.z - z) < reach + pillar.r) yield pillar
  }

  /** The post of a sign, for whoever might walk into it. */
  stand(x: number, z: number, y: number, r: number): void {
    this.pillars.push({ x, z, y, r })
  }

  /** Height of the road at a place, or null where there is none. */
  at(x: number, z: number): number | null {
    return this.floor.at(x, z)
  }

  /** Shut the banks under its bridges where there is no room to stand. */
  shut(block: (poly: number[], top: number) => void): Work {
    return shutBanks(this.file.under, this.floor, this.height, block)
  }

  /** Lay it, a piece at a time. */
  *build(root: Group, mats: FreewayMaterials): Work {
    for (const { position, look, index } of this.pieces.splice(0)) {
      const geo = new BufferGeometry()
      geo.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
      geo.setAttribute('look', new BufferAttribute(new Uint8Array(look), 4, true))
      geo.setIndex(new BufferAttribute(new Uint16Array(index), 1))
      geo.computeVertexNormals()
      const mesh = new Mesh(geo, mats.asphalt)
      mesh.receiveShadow = true
      root.add(mesh)
      yield
    }
    yield* this.stripe(root, mats.paint)
    const casts = new Casts(this.height)
    yield* casts.borders(this.file.rims, [BARRIER, PARAPET, RAIL])
    yield* casts.shapes(this.file.under)
    casts.columns(this.file.cols, (r) => r < BART_COLUMN)
    yield
    yield* casts.set(root, mats.structure)
  }

  /** The lane lines, cut where one piece meets the next. */
  private *stripe(root: Group, material: Material): Work {
    const { originX, originZ } = this.height
    const coats = new Map<string, Coat>()
    const floor = (x: number, z: number) => this.at(x, z) ?? this.height.sample(x, z)
    for (const line of this.file.lines) {
      const style = line[0] === LADDER ? crossing(LADDER, CROSSWALK) : STYLES[line[0]]
      let [x, z] = [0, 0]
      const points: number[] = []
      for (let k = 1; k < line.length; k += 2) {
        x += line[k]
        z += line[k + 1]
        points.push(originX + x / 100, originZ + z / 100)
      }
      const close = closer(points, floor)
      const tile = (k: number) => `${Math.floor((close[k * 2] - originX) / SIDE)},${Math.floor((close[k * 2 + 1] - originZ) / SIDE)}`
      const n = close.length / 2
      let along = 0
      for (let from = 0; from < n - 1; ) {
        const key = tile(from)
        let to = from + 1
        while (to < n - 1 && tile(to) === key) to++
        let coat = coats.get(key)
        if (!coat) coats.set(key, (coat = new Coat(floor)))
        const part = close.slice(from * 2, to * 2 + 2)
        coat.ribbon(part, style, along)
        for (let k = 2; k < part.length; k += 2) along += Math.hypot(part[k] - part[k - 2], part[k + 1] - part[k - 1])
        from = to
      }
      yield
    }
    for (const coat of coats.values()) {
      coat.dry(root, material)
      yield
    }
  }
}

/**
 * Strips a metre wide where the ground comes too close to a bridge to stand under it, each shut up to just below
 * the road. Whoever climbed the bank any farther would come out on top.
 */
export function* shutBanks(shapes: Shape[], floor: Floor, height: Heightfield, block: (poly: number[], top: number) => void): Work {
  for (const { v } of shapes) {
    const { x, z } = trace(v, height.originX, height.originZ)
    const [x0, x1, z0, z1] = [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)].map(Math.round)
    for (let i = x0; i < x1; i++) {
      let [from, top] = [z0, Infinity]
      for (let j = z0; j <= z1; j++) {
        const road = floor.at(i + 0.5, j + 0.5) ?? Infinity
        const room = road - height.sample(i + 0.5, j + 0.5)
        if (room > 0.5 && room < ROOM) {
          if (top === Infinity) from = j
          top = Math.min(top, road - 1.4)
        } else if (top < Infinity) {
          block([i, from, i + 1, from, i + 1, j, i, j], top)
          top = Infinity
        }
      }
    }
    yield
  }
}

/** The way a long shape runs, as an angle from the x axis towards z, from 0 to pi. */
function heading(x: number[], z: number[]): number {
  const mean = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / list.length
  const [mx, mz] = [mean(x), mean(z)]
  let [xx, xz, zz] = [0, 0, 0]
  for (let k = 0; k < x.length; k++) {
    xx += (x[k] - mx) ** 2
    xz += (x[k] - mx) * (z[k] - mz)
    zz += (z[k] - mz) ** 2
  }
  return (Math.atan2(2 * xz, xx - zz) / 2 + Math.PI) % Math.PI
}

/** One length of barrier, parapet or guard rail. */
function border(cast: Cast, kind: number, ends: number[][], first: boolean, last: boolean): void {
  const at = ([x, y, z, nx, nz]: number[], [out, up]: [number, number]) => [x + nx * out, y + up, z + nz * out]
  const [a, b] = ends
  if (kind === RAIL) {
    for (let k = 1; k < BAND.length; k++) cast.quad(at(a, BAND[k - 1]), at(b, BAND[k - 1]), at(b, BAND[k]), at(a, BAND[k]), BAND[k - 1][1], BAND[k][1], 1)
    const len = Math.hypot(b[0] - a[0], b[2] - a[2])
    const n = Math.max(1, Math.round(len / POST_EVERY))
    for (let k = 0; k < n; k++) {
      const p = a.map((v, i) => v + ((b[i] - v) * (k + 0.5)) / n)
      const [tx, tz] = [(b[0] - a[0]) / len, (b[2] - a[2]) / len]
      const corner = (out: number, along: number, up: number) => [p[0] + p[3] * out + tx * along, p[1] + up, p[2] + p[4] * out + tz * along]
      const ring = [[0.15, -0.08], [0.15, 0.08], [0.33, 0.08], [0.33, -0.08]]
      ring.forEach(([o, s], q) => {
        const [o2, s2] = ring[(q + 1) % 4]
        cast.quad(corner(o, s, -0.5), corner(o2, s2, -0.5), corner(o2, s2, 0.82), corner(o, s, 0.82), 0, 0.82, 0, 1, 0.55)
      })
    }
    return
  }
  const shape = PROFILES[kind]
  if (!shape) return
  for (let k = 1; k < shape.length; k++) cast.quad(at(a, shape[k - 1]), at(b, shape[k - 1]), at(b, shape[k]), at(a, shape[k]), shape[k - 1][1], shape[k][1])
  for (const [end, is] of [[a, first], [b, last]] as const) {
    if (!is) continue
    const [p, q, r, s] = shape.length > 4 ? [shape[0], shape[2], shape[3], shape[4]] : shape
    cast.quad(at(end, p), at(end, q), at(end, r), at(end, s))
  }
}

/** Find the way out at every point, stretched so that corners stay square. */
function edge(kind: number, line: { x: number[]; y: number[]; z: number[] }): Edge {
  const { x, z } = line
  const n = x.length
  const [nx, nz]: [number[], number[]] = [[], []]
  const way = (a: number, b: number) => {
    const [dx, dz] = [x[b] - x[a], z[b] - z[a]]
    const len = Math.hypot(dx, dz) || 1
    return [dz / len, -dx / len]
  }
  for (let k = 0; k < n; k++) {
    const p = way(Math.max(0, k - 1), Math.max(1, k))
    const q = way(Math.min(n - 2, k), Math.min(n - 1, k + 1))
    let [ox, oz] = [p[0] + q[0], p[1] + q[1]]
    const len = Math.hypot(ox, oz) || 1
    ox /= len
    oz /= len
    const stretch = 1 / Math.max(0.6, ox * q[0] + oz * q[1])
    nx.push(ox * stretch)
    nz.push(oz * stretch)
  }
  return { kind, ...line, nx, nz }
}
