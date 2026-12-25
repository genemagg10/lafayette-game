import { BufferGeometry, BoxGeometry, Color, Float32BufferAttribute, Group, Matrix4, PlaneGeometry, type Material } from 'three'
import { clusterCanopy } from './downtown.ts'
import { F_BUILDING, type Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { concreteMaterial, fenceMaterial, glassMaterial, paintMaterial, shingleMaterial, sidingMaterial, solidCanopyMaterial, stuccoMaterial } from './materials.ts'
import { hash01 } from './math.ts'
import type { Work } from './slices.ts'

/**
 * The houses of Lafayette, on their real outlines. `scripts/bake-homes.py` cuts each outline
 * into overlapping wings; this file raises the walls, puts a roof on every wing, and lays out
 * windows, a garage, a front door, a driveway and planting. What the map does not say (colours,
 * windows, roof shape) follows the local ranch house: low shingle roofs, muted walls, white trim.
 *
 * Walls, roofs and glass for the whole town stay in the scene, so the hills are lived-in at any
 * distance. Everything smaller is built around the camera and dropped again behind it.
 */

/** x, z, yaw, height, 1 for a church, school or apartment block, then x, z, w, d for each wing. */
export type HomeRow = number[]

export interface RoadSpot {
  x: number
  z: number
  dx: number
  dz: number
  w: number
}

interface Wing {
  x: number
  z: number
  w: number
  d: number
  stories: number
  /** Ridge runs along local x. */
  across: boolean
  rise: number
  roof: 'gable' | 'hip' | 'flat'
}

/** An uncovered stretch of outside wall, in a frame of its own: u to the right, y up, facing `yaw`. */
interface Face {
  x: number
  z: number
  yaw: number
  /** 0 front, 1 right, 2 back, 3 left. */
  side: number
  len: number
  stories: number
}

interface Opening {
  face: Face
  u: number
  y: number
  w: number
  h: number
  kind: 'window' | 'slider' | 'door' | 'garage'
}

interface Home {
  x: number
  z: number
  yaw: number
  /** Floor level. */
  y: number
  /** Lowest ground under the walls. */
  low: number
  hall: boolean
  shed: boolean
  seed: number
  wall: number
  trim: number
  shingle: number
  door: number
  siding: boolean
  wings: Wing[]
}

const STORY = 2.8
const PITCH = 0.36
const EAVE = 0.6
const RAKE = 0.4
/** Side of a square of town whose walls and roofs are drawn together. */
const DISTRICT = 1100
/** Side of a square whose doors, trim and planting are built and dropped together. */
const YARD = 128

const STUCCO = [0xe9e2d3, 0xd9cfbd, 0xcabfa9, 0xefebe1, 0xb9b09f, 0xd8c8a8, 0xa89c88]
const SIDING = [0xf0ece2, 0xcfcabc, 0x9c9a8a, 0x8a8574, 0xa9a68c, 0xb8a78c, 0x826c55, 0x857b6c, 0xe0d6c0, 0x8c5a44]
const SHINGLE = [0x75695b, 0x645c54, 0x83745f, 0x5a5550, 0x8f7e68, 0x766c61, 0x7e6348]
const FENCE = [0x8d7458, 0x9c866a, 0x7d6a55, 0xa08f7a]
const CLAY = [0xa3593c, 0x95503a, 0xb06a48]
const DOORS = [0x5c2f27, 0x24443f, 0x3b2b22, 0x2b3a52, 0x8a3b2c, 0x1f2224, 0xb98a3c]
const HEDGE = [0xffffff, 0xd2dcc0, 0xf0e2a8, 0xbccaa8]

const pick = <T>(list: T[], n: number): T => list[Math.min(list.length - 1, Math.floor(n * list.length))]

/** Sits on y = 0 and spans one metre each way. */
const box = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
const pane = new PlaneGeometry(1, 1).translate(0, 0.5, 0)
/** The light crown of a street tree, brought down to the ground. */
const shrub = (() => {
  const geo = clusterCanopy(1)
  const { full, far } = geo.userData.crown as { full: number; far: number }
  geo.setIndex([...geo.index!.array].slice(full, full + far))
  geo.setDrawRange(0, far)
  delete geo.userData.crown
  return geo.translate(0, -0.2, 0)
})()

function solid(points: number[][]): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  geo.computeVertexNormals()
  return geo
}

/** Ridge along x, one metre up. `inset` is how far in the ridge stops: 0 is a gable. */
function roofShape(inset: number): BufferGeometry {
  const r = 0.5 - inset
  const [a, b, c, d] = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5]]
  const [p, q] = [[-r, 1, 0], [r, 1, 0]]
  const faces = [a, b, q, a, q, p, c, d, p, c, p, q]
  if (inset) faces.push(b, c, q, d, a, p)
  return solid(faces)
}

const gableRoof = roofShape(0)
/** A hip end slopes like the sides, so how far it runs in depends on how long the roof is. */
const HIPS = [0.2, 0.29, 0.38, 0.49]
const hipRoofs = HIPS.map(roofShape)
/** The wall that closes a gable at both ends. */
const gableEnds = solid([[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, 0], [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0]])

/** Copies waiting to become one draw. */
class Pile {
  private readonly mats: number[] = []
  private readonly tints: number[] = []

  add(m: Matrix4, hex: number): void {
    this.mats.push(...m.elements)
    this.tints.push(hex)
  }

  into(group: Group, geo: BufferGeometry, material: Material, shadow: boolean): void {
    const n = this.tints.length
    if (!n) return
    const mesh = new Instances(geo.clone(), material, n)
    const m = new Matrix4()
    const c = new Color()
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, m.fromArray(this.mats, i * 16))
      mesh.setColorAt(i, c.setHex(this.tints[i]))
    }
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

/** Remembers a frame on the ground and hands out matrices for things placed in it. */
class Frame {
  private c = 1
  private s = 0
  private readonly m = new Matrix4()
  private x = 0
  private y = 0
  private z = 0
  private turn = 0

  at(x: number, y: number, z: number, yaw: number): this {
    this.x = x
    this.y = y
    this.z = z
    this.turn = yaw
    this.c = Math.cos(yaw)
    this.s = Math.sin(yaw)
    return this
  }

  out(lx: number, lz: number): [number, number] {
    return [this.x + this.c * lx + this.s * lz, this.z - this.s * lx + this.c * lz]
  }

  /** Scaled, then turned by `spin` more, then moved. */
  put(lx: number, ly: number, lz: number, w: number, h: number, d: number, spin = 0): Matrix4 {
    const [x, z] = this.out(lx, lz)
    const c = spin ? Math.cos(this.turn + spin) : this.c
    const s = spin ? Math.sin(this.turn + spin) : this.s
    return this.m.set(c * w, 0, s * d, x, 0, h, 0, this.y + ly, -s * w, 0, c * d, z, 0, 0, 0, 1)
  }

  /** A board from one local point to another. `w` is its width along local x or z, whichever it does not run in. */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number): Matrix4 {
    const flat = Math.hypot(bx - ax, bz - az) || 1
    const px = -(bz - az) / flat
    const pz = (bx - ax) / flat
    const X = [(bx - ax), (by - ay), (bz - az)]
    const { c, s } = this
    const [x, z] = this.out((ax + bx) / 2, (az + bz) / 2)
    return this.m.set(
      c * X[0] + s * X[2], 0, (c * px + s * pz) * w, x,
      X[1], h, 0, this.y + (ay + by) / 2,
      -s * X[0] + c * X[2], 0, (-s * px + c * pz) * w, z,
      0, 0, 0, 1,
    )
  }
}

export class Homes {
  private readonly height: Heightfield
  private readonly nearestRoad: (x: number, z: number, max: number) => RoadSpot | null
  /** Built pieces go here, to be warmed up and shown. */
  private readonly finished: { push(piece: Group): unknown }
  private readonly homes: Home[]
  private readonly grid = new Map<string, Home[]>()
  private readonly yards = new Map<string, { group: Group | null }>()
  private yard: { key: string; work: Work } | null = null
  private readonly wallMats = [stuccoMaterial(), sidingMaterial()]
  private readonly roofMat = shingleMaterial()
  private readonly glassMat = glassMaterial(true)
  private readonly paintMat = paintMaterial()
  private readonly slabMat = concreteMaterial()
  private readonly fenceMat = fenceMaterial()
  private readonly hedgeMat = solidCanopyMaterial()

  constructor(
    rows: HomeRow[],
    height: Heightfield,
    nearestRoad: (x: number, z: number, max: number) => RoadSpot | null,
    finished: { push(piece: Group): unknown },
  ) {
    this.height = height
    this.nearestRoad = nearestRoad
    this.finished = finished
    this.homes = rows.map((row) => this.plan(row))
    for (const home of this.homes) {
      const key = this.cell(home.x, home.z)
      const list = this.grid.get(key)
      if (list) list.push(home)
      else this.grid.set(key, [home])
    }
    this.markGround()
  }

  private cell(x: number, z: number): string {
    return `${Math.floor(x / YARD)},${Math.floor(z / YARD)}`
  }

  /** Grass, oaks and paint keep off a cell with this flag. */
  private markGround(): void {
    const h = this.height
    for (const home of this.homes) {
      for (const wing of home.wings) {
        for (let u = -0.5; u <= 0.5; u += 0.25) {
          for (let v = -0.5; v <= 0.5; v += 0.25) {
            const [x, z] = place(home, wing.x + wing.w * u, wing.z + wing.d * v)
            const i = Math.round(((x - h.originX) / h.sizeX) * (h.cols - 1))
            const j = Math.round(((z - h.originZ) / h.sizeZ) * (h.rows - 1))
            if (i >= 0 && j >= 0 && i < h.cols && j < h.rows) h.flags[j * h.cols + i] |= F_BUILDING
          }
        }
      }
    }
  }

  private plan(row: HomeRow): Home {
    const [x, z, yaw, tall, hall] = row
    const seed = Math.round(x * 10) * 31 + Math.round(z * 10)
    const n = (k: number) => hash01(seed + k * 101)
    const plans: Wing[] = []
    let area = 0
    for (let i = 5; i + 3 < row.length; i += 4) {
      plans.push({ x: row[i], z: row[i + 1], w: row[i + 2], d: row[i + 3], stories: 1, across: row[i + 2] >= row[i + 3], rise: 0, roof: 'gable' })
      area += row[i + 2] * row[i + 3]
    }
    const shed = !hall && area < 62
    const stories = hall ? Math.max(1, Math.min(3, Math.round((tall || 5) / 3.6))) : shed ? 1 : tall > 6.1 || (!tall && n(1) > 0.8) ? 2 : 1
    const hip = n(2) > 0.62
    // A few flat-roofed moderns from the 1950s and 60s.
    const modern = !hall && !shed && n(3) > 0.95
    plans.forEach((wing, i) => {
      wing.stories = i === 0 || n(20 + i) > 0.55 ? stories : 1
      const span = Math.min(wing.w, wing.d)
      wing.roof = modern || span > 19 ? 'flat' : hip ? 'hip' : 'gable'
      wing.rise = wing.roof === 'flat' ? 0.35 : PITCH * (span / 2 + EAVE)
    })
    const home: Home = {
      x, z, yaw, seed, shed,
      y: 0,
      low: 0,
      hall: hall === 1,
      siding: n(4) > 0.45,
      wall: 0,
      trim: n(6) > 0.2 ? 0xf3f0e8 : 0x4a4038,
      shingle: n(7) > 0.93 ? pick(CLAY, n(8)) : pick(SHINGLE, n(8)),
      door: pick(DOORS, n(9)),
      wings: plans,
    }
    home.wall = pick(home.siding ? SIDING : STUCCO, n(5))
    if (home.trim < 0x808080 && home.wall < 0x909090) home.trim = 0xf3f0e8
    // Cut into the hill at the back and stand on a footing at the front, about two parts to one.
    let lo = Infinity
    let hi = -Infinity
    for (const wing of plans) {
      for (const u of [-0.5, 0, 0.5]) {
        for (const v of [-0.5, 0, 0.5]) {
          const [px, pz] = place(home, wing.x + wing.w * u, wing.z + wing.d * v)
          const g = this.height.sample(px, pz)
          lo = Math.min(lo, g)
          hi = Math.max(hi, g)
        }
      }
    }
    home.low = lo
    home.y = lo + (hi - lo) * 0.66 + 0.16
    return home
  }

  /** The parts of each wing's outside wall that no other wing covers. */
  private faces(home: Home): Face[] {
    const out: Face[] = []
    for (const wing of home.wings) {
      const x0 = wing.x - wing.w / 2
      const x1 = wing.x + wing.w / 2
      const z0 = wing.z - wing.d / 2
      const z1 = wing.z + wing.d / 2
      for (let side = 0; side < 4; side++) {
        const alongX = side % 2 === 0
        const plane = side === 0 ? z1 : side === 1 ? x1 : side === 2 ? z0 : x0
        const probe = plane + (side < 2 ? 0.3 : -0.3)
        let open: [number, number][] = [alongX ? [x0, x1] : [z0, z1]]
        for (const other of home.wings) {
          if (other === wing) continue
          const [px, pw, qx, qw] = alongX ? [other.z, other.d, other.x, other.w] : [other.x, other.w, other.z, other.d]
          if (probe < px - pw / 2 || probe > px + pw / 2) continue
          open = open.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, qx - qw / 2)], [Math.max(a, qx + qw / 2), b]]).filter(([a, b]) => b - a > 0.9)
        }
        for (const [a, b] of open) {
          const mid = (a + b) / 2
          out.push({ x: alongX ? mid : plane, z: alongX ? plane : mid, yaw: (side * Math.PI) / 2, side, len: b - a, stories: wing.stories })
        }
      }
    }
    return out
  }

  /** Where the doors and windows go. The same every time it is asked. */
  private openings(home: Home): Opening[] {
    const faces = this.faces(home)
    const out: Opening[] = []
    const n = (k: number) => hash01(home.seed + k * 37 + 5)
    const front = faces.filter((face) => face.side === 0)
    const taken = new Map<Face, [number, number][]>()
    const take = (face: Face, u: number, w: number, h: number, kind: Opening['kind'], y = 0) => {
      out.push({ face, u, y, w, h, kind })
      const list = taken.get(face) ?? []
      list.push([u - w / 2 - 0.45, u + w / 2 + 0.45])
      taken.set(face, list)
    }
    let garage: Face | undefined
    if (!home.hall) {
      // The narrowest front wing that fits two cars is nearly always the garage.
      garage = front.filter((face) => face.len >= 5.8).sort((a, b) => a.len - b.len)[0]
      const single = !garage ? front.filter((face) => face.len >= 3.4).sort((a, b) => a.len - b.len)[0] : undefined
      if (garage) {
        const spare = garage.len - 5.6
        take(garage, spare < 1.6 ? 0 : (garage.x < 0 ? -1 : 1) * (spare / 2), 4.9, 2.2, 'garage')
      } else if (single && (home.shed || front.length > 1 || single.len > 8)) {
        garage = single
        take(single, single.len > 6 ? (single.len / 2 - 1.8) : 0, 2.6, 2.15, 'garage')
      }
    }
    if (!home.shed) {
      const entry = front.filter((face) => face !== garage && face.len > 2).sort((a, b) => b.len - a.len)[0] ?? front.sort((a, b) => b.len - a.len)[0]
      if (entry) {
        const busy = taken.get(entry)?.[0]
        const [a, b] = busy ? (busy[0] + entry.len / 2 > entry.len / 2 - busy[1] ? [-entry.len / 2, busy[0]] : [busy[1], entry.len / 2]) : [-entry.len / 2, entry.len / 2]
        if (b - a > 1.6) take(entry, a + (b - a) * (b - a < 4 ? 0.5 : 0.3 + n(1) * 0.4), home.hall ? 2 : 1.05, 2.12, 'door')
      }
    }
    for (const face of faces) {
      const wide = face.side === 0 ? 2.1 : face.side === 2 ? 1.7 : 1.15
      const bays = Math.floor((face.len - 0.5) / (home.shed ? 5 : home.hall ? 3.1 : 3.4))
      for (let floor = 0; floor < face.stories; floor++) {
        for (let i = 0; i < bays; i++) {
          const u = ((i + 0.5) / bays - 0.5) * face.len
          const odd = hash01(home.seed + Math.round(face.x * 7 + face.z * 13) + face.side * 5 + i * 3 + floor * 17)
          const slider = floor === 0 && face.side === 2 && odd > 0.66 && !home.hall && !home.shed
          const w = slider ? 2.4 : home.hall ? 1.8 : Math.min(wide * (0.7 + odd * 0.5), face.len / bays - 0.7)
          if (w < 0.5) continue
          if (floor === 0 && taken.get(face)?.some(([a, b]) => u + w / 2 > a && u - w / 2 < b)) continue
          if (!slider && odd < (face.side === 0 ? 0.04 : 0.22) && !home.hall) continue
          const h = slider ? 2.1 : odd > 0.86 && face.side !== 0 ? 0.7 : 1.3
          const y = slider ? 0.02 : 2.18 - h
          // Not where the hill has been cut away and stands against the wall.
          if (floor === 0) {
            const [px, pz] = this.spot(home, face, u, 0.5)
            if (this.height.sample(px, pz) > home.y + y + 0.15) continue
          }
          out.push({ face, u, y: y + floor * STORY, w, h, kind: slider ? 'slider' : 'window' })
        }
      }
    }
    return out
  }

  /** World x and z of a point `out` metres in front of a wall. */
  private spot(home: Home, face: Face, u: number, away: number): [number, number] {
    const c = Math.cos(face.yaw)
    const s = Math.sin(face.yaw)
    return place(home, face.x + c * u + s * away, face.z - s * u + c * away)
  }

  private onFace(frame: Frame, home: Home, face: Face): Frame {
    const [x, z] = place(home, face.x, face.z)
    return frame.at(x, home.y, z, home.yaw + face.yaw)
  }

  /** Walls, roofs, glass and garage doors for all of town, nearest districts first. */
  *raise(x: number, z: number): Work {
    const districts = new Map<string, Home[]>()
    for (const home of this.homes) {
      const key = `${Math.floor(home.x / DISTRICT)},${Math.floor(home.z / DISTRICT)}`
      const list = districts.get(key)
      if (list) list.push(home)
      else districts.set(key, [home])
    }
    const far = (list: Home[]) => Math.min(...list.map((home) => Math.hypot(home.x - x, home.z - z)))
    const order = [...districts.values()].map((list) => ({ list, d: far(list) })).sort((a, b) => a.d - b.d)
    for (const { list } of order) {
      const group = new Group()
      group.name = 'homes'
      const walls = [new Pile(), new Pile()]
      const ends = [new Pile(), new Pile()]
      const gables = new Pile()
      const hips = HIPS.map(() => new Pile())
      const flats = new Pile()
      const glass = new Pile()
      const doors = new Pile()
      const frame = new Frame()
      let k = 0
      for (const home of list) {
        const skin = home.siding ? 1 : 0
        frame.at(home.x, home.y, home.z, home.yaw)
        for (const wing of home.wings) {
          const top = wallTop(home, wing)
          const foot = home.y - home.low + 0.7
          walls[skin].add(frame.put(wing.x, -foot, wing.z, wing.w, top + foot, wing.d), home.wall)
          const long = wing.across ? wing.w : wing.d
          const span = wing.across ? wing.d : wing.w
          const spin = wing.across ? 0 : Math.PI / 2
          if (wing.roof === 'flat') {
            flats.add(frame.put(wing.x, top, wing.z, wing.w + 1.1, wing.rise, wing.d + 1.1), home.hall ? 0x9b968c : home.shingle)
          } else {
            const base = top - PITCH * EAVE
            if (wing.roof === 'hip') {
              const inset = Math.min(0.5, (span / 2 + EAVE) / (long + EAVE * 2))
              const at = HIPS.reduce((best, v, i) => (Math.abs(v - inset) < Math.abs(HIPS[best] - inset) ? i : best), 0)
              hips[at].add(frame.put(wing.x, base, wing.z, long + EAVE * 2, wing.rise, span + EAVE * 2, spin), home.shingle)
            } else {
              gables.add(frame.put(wing.x, base, wing.z, long + RAKE * 2, wing.rise, span + EAVE * 2, spin), home.shingle)
              ends[skin].add(frame.put(wing.x, top, wing.z, long, (PITCH * span) / 2, span, spin), home.wall)
            }
          }
        }
        if (!home.shed && !home.hall && hash01(home.seed + 77) > 0.45) {
          const main = home.wings[0]
          const along = (hash01(home.seed + 78) - 0.5) * 0.6
          const top = wallTop(home, main)
          const [cx, cz] = main.across ? [main.x + main.w * along, main.z - main.d * 0.16] : [main.x - main.w * 0.16, main.z + main.d * along]
          walls[0].add(frame.put(cx, top, cz, main.across ? 1.3 : 0.75, main.rise + 0.7, main.across ? 0.75 : 1.3), 0x8a5a48)
        }
        for (const hole of this.openings(home)) {
          if (hole.kind === 'door') continue
          this.onFace(frame, home, hole.face)
          const m = frame.put(hole.u, hole.y, hole.kind === 'garage' ? 0.03 : 0.045, hole.w, hole.h, 1)
          if (hole.kind === 'garage') doors.add(m, home.trim > 0x808080 ? 0xe8e4da : 0x6a5a4a)
          else glass.add(m, 0xffffff)
        }
        if (++k % 12 === 0) yield
      }
      for (const skin of [0, 1]) {
        walls[skin].into(group, box, this.wallMats[skin], true)
        ends[skin].into(group, gableEnds, this.wallMats[skin], true)
      }
      yield
      gables.into(group, gableRoof, this.roofMat, true)
      hips.forEach((pile, i) => pile.into(group, hipRoofs[i], this.roofMat, true))
      flats.into(group, box, this.roofMat, true)
      yield
      glass.into(group, pane, this.glassMat, false)
      doors.into(group, pane, this.paintMat, false)
      this.finished.push(group)
      yield
    }
  }

  /** Solid outlines and roof heights, for whatever walks, drives or lands inside a rectangle of town. */
  *walls(x0: number, z0: number, x1: number, z1: number): Iterable<{ poly: number[]; roof: number }> {
    for (const home of this.within(x0, z0, x1, z1)) {
      for (const wing of home.wings) {
        const poly: number[] = []
        for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) poly.push(...place(home, wing.x + wing.w * u, wing.z + wing.d * v))
        yield { poly, roof: home.y + wallTop(home, wing) + wing.rise * 0.62 }
      }
      for (const [ax, az, bx, bz] of this.fence(home)) {
        const len = Math.hypot(bx - ax, bz - az)
        const [nx, nz] = [(-(bz - az) / len) * 0.12, ((bx - ax) / len) * 0.12]
        const top = Math.max(this.height.sample(ax, az), this.height.sample(bx, bz)) + 1.75
        yield { poly: [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz], roof: top }
      }
    }
  }

  private *within(x0: number, z0: number, x1: number, z1: number): Iterable<Home> {
    for (let j = Math.floor(z0 / YARD); j <= Math.floor(z1 / YARD); j++) {
      for (let i = Math.floor(x0 / YARD); i <= Math.floor(x1 / YARD); i++) {
        for (const home of this.grid.get(`${i},${j}`) ?? []) if (home.x >= x0 && home.x < x1 && home.z >= z0 && home.z < z1) yield home
      }
    }
  }

  /** True within `pad` metres of a wall. */
  touches(x: number, z: number, pad: number): boolean {
    for (const home of this.within(x - 45, z - 45, x + 45, z + 45)) {
      const c = Math.cos(home.yaw)
      const s = Math.sin(home.yaw)
      const lx = c * (x - home.x) - s * (z - home.z)
      const lz = s * (x - home.x) + c * (z - home.z)
      for (const wing of home.wings) if (Math.abs(lx - wing.x) < wing.w / 2 + pad && Math.abs(lz - wing.z) < wing.d / 2 + pad) return true
    }
    return false
  }

  /** Driveway outlines, a car on some of them, and where the garden trees stand, inside a rectangle of town. `lush` is the share of trees to plant. */
  gardens(x0: number, z0: number, x1: number, z1: number, lush: number): { drives: number[][]; cars: { x: number; z: number; heading: number; seed: number }[]; trees: { x: number; z: number; size: number }[] } {
    const drives: number[][] = []
    const cars: { x: number; z: number; heading: number; seed: number }[] = []
    const trees: { x: number; z: number; size: number }[] = []
    for (const home of this.within(x0, z0, x1, z1)) {
      const drive = this.driveway(home)
      if (drive) {
        const { ax, az, bx, bz, w } = drive
        const len = Math.hypot(bx - ax, bz - az)
        const nx = (-(bz - az) / len) * (w / 2 + 0.3)
        const nz = ((bx - ax) / len) * (w / 2 + 0.3)
        drives.push([ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz])
        if (len > 6.5 && hash01(home.seed + 60) > 0.62) {
          const side = w > 4 ? (hash01(home.seed + 61) > 0.5 ? 0.26 : -0.26) * w : 0
          const t = 3.6 / len
          cars.push({
            x: ax + (bx - ax) * t + (-(bz - az) / len) * side,
            z: az + (bz - az) * t + ((bx - ax) / len) * side,
            heading: Math.atan2(bx - ax, -(bz - az)) + (hash01(home.seed + 62) > 0.4 ? Math.PI : 0),
            seed: home.seed,
          })
        }
      }
      if (home.shed) continue
      const reach = home.wings.reduce((r, wing) => Math.max(r, Math.abs(wing.x) + wing.w / 2, Math.abs(wing.z) + wing.d / 2), 0)
      for (let i = 0; i < 6; i++) {
        const n = (k: number) => hash01(home.seed + 400 + i * 19 + k)
        if (n(0) > lush) continue
        // Two in front, the others round the back.
        const ang = i < 2 ? (n(1) - 0.5) * 2.2 : Math.PI + (n(1) - 0.5) * 3
        const away = reach + 2.5 + n(2) * (i < 2 ? 7 : 15)
        const [x, z] = place(home, Math.sin(ang) * away, Math.cos(ang) * away)
        if (this.touches(x, z, 2.2)) continue
        const road = this.nearestRoad(x, z, 14)
        if (road && Math.hypot(road.x - x, road.z - z) < road.w / 2 + 2.2) continue
        if (drive && gap(x, z, drive) < drive.w / 2 + 1) continue
        trees.push({ x, z, size: 0.7 + n(3) * n(3) * 1.5 })
      }
    }
    return { drives, cars, trees }
  }

  /** Straight runs of board fence round the back garden, as ax, az, bx, bz. One side stays open for a gate. */
  private fence(home: Home): [number, number, number, number][] {
    if (home.shed || home.hall || hash01(home.seed + 300) > 0.8) return []
    let [x0, x1, z0] = [0, 0, 0]
    for (const wing of home.wings) {
      x0 = Math.min(x0, wing.x - wing.w / 2)
      x1 = Math.max(x1, wing.x + wing.w / 2)
      z0 = Math.min(z0, wing.z - wing.d / 2)
    }
    const clear = ([ax, az, bx, bz]: [number, number, number, number]) => {
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 2)
      for (let i = 0; i <= steps; i++) {
        const [x, z] = [ax + ((bx - ax) * i) / steps, az + ((bz - az) * i) / steps]
        if (this.touches(x, z, 0.5)) return false
        const road = this.nearestRoad(x, z, 14)
        if (road && Math.hypot(road.x - x, road.z - z) < road.w / 2 + 2.4) return false
      }
      return true
    }
    for (const [side, back] of [[2.8, 13], [2.2, 9], [1.2, 6]]) {
      const [a, b, c, d, e] = [[x0 - side, z0 + 2.2], [x0 - side, z0 - back], [x1 + side, z0 - back], [x1 + side, z0 + 2.2], [x1 + 0.7, z0 + 2.2]].map(([u, v]) => place(home, u, v))
      const runs: [number, number, number, number][] = [[...a, ...b], [...b, ...c], [...c, ...d]]
      if (runs.every(clear)) return [...runs, [...d, ...e]]
    }
    return []
  }

  /** From the garage door to the edge of the street, or a short apron when the street is round a corner. */
  private driveway(home: Home): { ax: number; az: number; bx: number; bz: number; w: number } | null {
    const hole = this.openings(home).find((item) => item.kind === 'garage')
    if (!hole) return null
    const [ax, az] = this.spot(home, hole.face, hole.u, 0.02)
    const [fx, fz] = this.spot(home, hole.face, hole.u, 1.02)
    const w = Math.min(5.2, hole.w + 0.3)
    const road = this.nearestRoad(ax, az, 60)
    let bx = ax + (fx - ax) * 7
    let bz = az + (fz - az) * 7
    if (road) {
      const dist = Math.hypot(road.x - ax, road.z - az)
      const square = ((road.x - ax) * (fx - ax) + (road.z - az) * (fz - az)) / (dist || 1)
      const len = dist - road.w / 2 + 0.3
      if (square > 0.6 && len > 1.5 && len < 45) {
        bx = ax + ((road.x - ax) / dist) * len
        bz = az + ((road.z - az) / dist) * len
      } else if (home.shed || dist < 9) return null
    } else if (home.shed) return null
    let len = Math.hypot(bx - ax, bz - az)
    const [dx, dz] = [(bx - ax) / len, (bz - az) / len]
    // Stop short of any street the corners would poke into, such as one that bends away.
    for (let d = 1.5; d < len; d += 0.5) {
      const poke = [-w / 2, 0, w / 2].some((side) => {
        const [px, pz] = [ax + dx * d - dz * side, az + dz * d + dx * side]
        const near = this.nearestRoad(px, pz, 12)
        return near !== null && Math.hypot(near.x - px, near.z - pz) < near.w / 2
      })
      if (!poke) continue
      len = d - 0.4
      bx = ax + dx * len
      bz = az + dz * len
      break
    }
    // Nobody drives through the neighbour's kitchen.
    for (let d = 2.5; d < len; d += 2) if (this.touches(ax + ((bx - ax) * d) / len, az + ((bz - az) * d) / len, 1)) return null
    return { ax, az, bx, bz, w }
  }

  /** Build trim, doors and planting near a point, for about `ms` milliseconds, and drop what is far behind. */
  tend(x: number, z: number, reach: number, ms: number): void {
    const away = (key: string) => {
      const [i, j] = key.split(',').map(Number)
      return Math.hypot(Math.max(i * YARD - x, x - (i + 1) * YARD, 0), Math.max(j * YARD - z, z - (j + 1) * YARD, 0))
    }
    for (const [key, { group }] of this.yards) {
      // One without a parent is still on its way to the scene.
      if (!group?.parent || away(key) < reach + 70) continue
      group.removeFromParent()
      group.traverse((obj) => (obj as Partial<Instances>).geometry?.dispose())
      this.yards.delete(key)
    }
    const until = performance.now() + ms
    do {
      if (!this.yard) {
        let near = reach
        let next = ''
        const n = Math.ceil(reach / YARD)
        const ci = Math.floor(x / YARD)
        const cj = Math.floor(z / YARD)
        for (let j = cj - n; j <= cj + n; j++) {
          for (let i = ci - n; i <= ci + n; i++) {
            const key = `${i},${j}`
            if (!this.grid.has(key) || this.yards.has(key)) continue
            const d = away(key)
            if (d >= near) continue
            near = d
            next = key
          }
        }
        if (!next) return
        this.yards.set(next, { group: null })
        this.yard = { key: next, work: this.dress(next) }
      }
      if (this.yard.work.next().done) this.yard = null
    } while (performance.now() < until)
  }

  private *dress(key: string): Work {
    const group = new Group()
    group.name = 'yards'
    const paint = new Pile()
    const slab = new Pile()
    const hedge = new Pile()
    const boards = new Pile()
    const frame = new Frame()
    for (const home of this.grid.get(key) ?? []) {
      this.trimRoofs(home, frame, paint)
      const holes = this.openings(home)
      for (const hole of holes) {
        this.onFace(frame, home, hole.face)
        this.trimOpening(home, hole, frame, paint, slab)
      }
      yield
      this.pave(home, holes, slab, paint)
      this.plant(home, holes, hedge)
      const stain = pick(FENCE, hash01(home.seed + 301))
      for (const [ax, az, bx, bz] of this.fence(home)) {
        const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 2.4))
        const [dx, dz] = [(bx - ax) / n, (bz - az) / n]
        for (let i = 0; i < n; i++) {
          const [px, pz] = [ax + dx * i, az + dz * i]
          const y = this.height.sample(px, pz)
          frame.at(px, 0, pz, 0)
          boards.add(frame.beam(0, y - 0.35, 0, dx, this.height.sample(px + dx, pz + dz) - 0.35, dz, 0.05, 2.1), stain)
        }
      }
      yield
    }
    paint.into(group, box, this.paintMat, false)
    slab.into(group, box, this.slabMat, false)
    boards.into(group, box, this.fenceMat, true)
    hedge.into(group, shrub, this.hedgeMat, false)
    this.yards.set(key, { group })
    this.finished.push(group)
  }

  /** Gutters and barge boards, and solar panels on the odd roof. */
  private trimRoofs(home: Home, frame: Frame, paint: Pile): void {
    frame.at(home.x, home.y, home.z, home.yaw)
    for (const wing of home.wings) {
      const top = wallTop(home, wing)
      if (wing.roof === 'flat') {
        paint.add(frame.put(wing.x, top - 0.02, wing.z, wing.w + 1.16, 0.26, wing.d + 1.16), home.trim)
        continue
      }
      const over = wing.roof === 'hip' ? EAVE : RAKE
      const long = (wing.across ? wing.w : wing.d) / 2 + over
      const span = (wing.across ? wing.d : wing.w) / 2 + EAVE
      const eave = top - PITCH * EAVE - 0.17
      const at = (l: number, s: number): [number, number] => (wing.across ? [wing.x + l, wing.z + s] : [wing.x + s, wing.z + l])
      const board = (l0: number, s0: number, y0: number, l1: number, s1: number, y1: number) => {
        const [ax, az] = at(l0, s0)
        const [bx, bz] = at(l1, s1)
        paint.add(frame.beam(ax, y0, az, bx, y1, bz, 0.07, 0.19), home.trim)
      }
      for (const s of [-1, 1]) {
        board(-long, s * span, eave, long, s * span, eave)
        if (wing.roof === 'hip') board(s * long, -span, eave, s * long, span, eave)
        else for (const t of [-1, 1]) board(s * long, t * span, eave, s * long, 0, eave + wing.rise)
      }
    }
    if (home.shed || home.hall || hash01(home.seed + 90) < 0.72) return
    const main = home.wings[0]
    if (main.roof !== 'gable') return
    // On the slope that looks south, which is +z in the world.
    const south = main.across ? Math.sign(Math.cos(home.yaw)) || 1 : Math.sign(-Math.sin(home.yaw)) || 1
    const span = (main.across ? main.d : main.w) / 2
    const long = main.across ? main.w : main.d
    const wide = Math.min(long * 0.6, 7)
    const top = wallTop(home, main) + 0.07
    const [s0, s1] = [span * 0.8, span * 0.2]
    const y = (s: number) => top + PITCH * (span - s)
    const point = (s: number): [number, number] => (main.across ? [main.x, main.z + south * s] : [main.x + south * s, main.z])
    const [ax, az] = point(s0)
    const [bx, bz] = point(s1)
    paint.add(frame.beam(ax, y(s0), az, bx, y(s1), bz, wide, 0.08), 0x18202e)
  }

  private trimOpening(home: Home, hole: Opening, frame: Frame, paint: Pile, slab: Pile): void {
    const { u, y, w, h, kind } = hole
    const trim = home.trim
    const jamb = kind === 'garage' ? 0.16 : 0.1
    paint.add(frame.put(u - w / 2 - jamb / 2, y, 0.03, jamb, h + jamb, 0.12), trim)
    paint.add(frame.put(u + w / 2 + jamb / 2, y, 0.03, jamb, h + jamb, 0.12), trim)
    paint.add(frame.put(u, y + h, 0.03, w, jamb, 0.12), trim)
    if (kind === 'window' || kind === 'slider') {
      if (kind === 'window') paint.add(frame.put(u, y - 0.09, 0.06, w + 0.34, 0.09, 0.2), trim)
      const bars = kind === 'slider' ? 1 : w > 1.5 ? 2 : w > 0.95 ? 1 : 0
      for (let i = 1; i <= bars; i++) paint.add(frame.put(u + w * (i / (bars + 1) - 0.5), y, 0.05, 0.055, h, 0.05), trim)
      return
    }
    if (kind === 'garage') {
      const tone = home.trim > 0x808080 ? 0xd3cec2 : 0x54473a
      for (let i = 1; i < 4; i++) paint.add(frame.put(u, (h * i) / 4 - 0.02, 0.035, w, 0.035, 0.03), tone)
      for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + 0.42), 1.85, 0.12, 0.16, 0.3, 0.18), 0x26282a)
      return
    }
    paint.add(frame.put(u, 0.02, 0.02, w, h, 0.08), home.door)
    paint.add(frame.put(u + w * 0.36, 1, 0.08, 0.06, 0.16, 0.06), 0xc8a968)
    // A landing with a small roof on two posts, and steps down to wherever the ground is.
    const deep = 1.7
    const wide = w + 1.7
    const [gx, gz] = this.spot(home, hole.face, u, deep + 0.4)
    const drop = Math.max(0.2, home.y - this.height.sample(gx, gz))
    slab.add(frame.put(u, -drop - 0.4, deep / 2, wide, drop + 0.4, deep), 0xffffff)
    const steps = Math.min(9, Math.ceil(drop / 0.19) - 1)
    for (let i = 1; i <= steps; i++) slab.add(frame.put(u, -drop - 0.4, deep + 0.3 * i - 0.15, w + 0.7, drop + 0.4 - i * 0.19, 0.3), 0xffffff)
    if (home.hall || hash01(home.seed + 33) < 0.3) return
    paint.add(frame.put(u, 2.42, deep / 2 + 0.1, wide + 0.3, 0.16, deep + 0.3), trim)
    for (const s of [-1, 1]) paint.add(frame.put(u + (s * (wide - 0.24)) / 2, 0, deep - 0.12, 0.14, 2.44, 0.14), trim)
  }

  /** The driveway, laid over the ground in short slabs, a walk to the door, and a letterbox. */
  private pave(home: Home, holes: Opening[], slab: Pile, paint: Pile): void {
    const m = new Matrix4()
    const strip = (ax: number, az: number, bx: number, bz: number, w: number, from: number | null) => {
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 0.6) return
      const n = Math.max(1, Math.round(len / 2.4))
      const [dx, dz] = [(bx - ax) / len, (bz - az) / len]
      const level = (d: number, side: number): number => {
        const g = this.height.sample(ax + dx * d - dz * side, az + dz * d + dx * side) + 0.09
        // Ramp from the floor to the ground over the first few metres.
        return from === null || d > 6 ? g : g + (Math.max(from, g) - g) * (1 - d / 6)
      }
      for (let i = 0; i < n; i++) {
        const d0 = (len * i) / n
        const d1 = (len * (i + 1)) / n + 0.02
        const [p, q, r, s] = [level(d0, -w / 2), level(d0, w / 2), level(d1, -w / 2), level(d1, w / 2)]
        const mid = (d0 + d1) / 2
        const thick = from !== null && i < 3 ? 1.2 : 0.3
        m.set(
          dz * w, 0, dx * (d1 - d0), ax + dx * mid,
          (p + r - q - s) / 2, thick, (r + s - p - q) / 2, (p + q + r + s) / 4 - thick,
          -dx * w, 0, dz * (d1 - d0), az + dz * mid,
          0, 0, 0, 1,
        )
        slab.add(m, 0xf4efe6)
      }
    }
    const drive = this.driveway(home)
    if (drive) strip(drive.ax, drive.az, drive.bx, drive.bz, drive.w, home.y)
    const entry = holes.find((hole) => hole.kind === 'door')
    if (!entry) return
    const [sx, sz] = this.spot(home, entry.face, entry.u, 1.9)
    const road = this.nearestRoad(sx, sz, 40)
    if (road) {
      const dist = Math.hypot(road.x - sx, road.z - sz)
      const len = dist - road.w / 2 - (road.w > 5 ? 1.4 : 0)
      const [ex, ez] = [sx + ((road.x - sx) / dist) * len, sz + ((road.z - sz) / dist) * len]
      let clear = len > 1 && len < 26
      for (let d = 1; clear && d < len; d += 1.5) clear = !this.touches(sx + ((ex - sx) * d) / len, sz + ((ez - sz) * d) / len, 0.4)
      if (clear) strip(sx, sz, ex, ez, 1.2, null)
    }
    if (!drive || Math.hypot(drive.bx - drive.ax, drive.bz - drive.az) < 7.5) return
    const len = Math.hypot(drive.bx - drive.ax, drive.bz - drive.az)
    const [nx, nz] = [-(drive.bz - drive.az) / len, (drive.bx - drive.ax) / len]
    const [px, pz] = [drive.bx + nx * (drive.w / 2 + 0.6) - nz * 1.9, drive.bz + nz * (drive.w / 2 + 0.6) + nx * 1.9]
    const post = new Frame().at(px, this.height.sample(px, pz), pz, Math.atan2(nx, nz))
    paint.add(post.put(0, 0, 0, 0.1, 1.05, 0.1), 0x5a4636)
    paint.add(post.put(0, 1.02, 0, 0.5, 0.24, 0.22), pick([0x1f2224, 0xe8e4da, 0x24443f], hash01(home.seed + 41)))
  }

  /** Shrubs along the front and side walls, clear of the doors. */
  private plant(home: Home, holes: Opening[], hedge: Pile): void {
    if (home.shed) return
    const frame = new Frame()
    for (const face of this.faces(home)) {
      if (face.side === 2) continue
      const blocks = holes.filter((hole) => hole.face.x === face.x && hole.face.z === face.z && hole.face.side === face.side && (hole.kind === 'door' || hole.kind === 'garage'))
      for (let u = -face.len / 2 + 0.7; u < face.len / 2 - 0.5; u += 1.25) {
        const n = hash01(home.seed + Math.round(u * 31 + face.x * 11) + face.side)
        if (n > (face.side === 0 ? 0.78 : 0.4)) continue
        if (blocks.some((hole) => Math.abs(hole.u - u) < hole.w / 2 + 1.3)) continue
        const [x, z] = this.spot(home, face, u, 0.85)
        const size = 0.36 + n * 0.32
        frame.at(x, this.height.sample(x, z) - 0.05, z, n * 40)
        hedge.add(frame.put(0, 0, 0, size * 1.25, size * (0.9 + n * 0.7), size * 1.25), pick(HEDGE, hash01(home.seed + Math.round(u * 7))))
      }
    }
  }
}

function place(home: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(home.yaw)
  const s = Math.sin(home.yaw)
  return [home.x + c * lx + s * lz, home.z - s * lx + c * lz]
}

function wallTop(home: Home, wing: Wing): number {
  return wing.stories * (home.hall ? 3.4 : STORY) + (home.shed ? -0.25 : 0)
}

/** Distance from a point to the middle line of a driveway. */
function gap(x: number, z: number, line: { ax: number; az: number; bx: number; bz: number }): number {
  const dx = line.bx - line.ax
  const dz = line.bz - line.az
  const t = Math.max(0, Math.min(1, ((x - line.ax) * dx + (z - line.az) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - line.ax - dx * t, z - line.az - dz * t)
}
