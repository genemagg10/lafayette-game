import { BoxGeometry, BufferAttribute, BufferGeometry, Color, ExtrudeGeometry, Group, Matrix4, Mesh, PlaneGeometry, Shape, type Material } from 'three'
import { clusterCanopy } from './downtown.ts'
import { F_BUILDING, type Heightfield } from './height.ts'
import { Cover, Skin, Style, openingsOf, pick, readHome, type Home as Plan, type HomeRow, type Opening } from './homeplan.ts'
import { Instances } from './instances.ts'
import type { Shine } from './lamplight.ts'
import { concreteMaterial, fenceMaterial, glassMaterial, houseRoofMaterial, houseWallMaterial, paintMaterial, solidCanopyMaterial } from './materials.ts'
import { BACK, FRONT, LEFT, RIGHT, Tag, facesOf, off, place, roofAt, solidsOf, topAt, type Face } from './massing.ts'
import { hash01 } from './math.ts'
import { Plates, type Doors } from './numbers.ts'
import type { Work } from './slices.ts'
import { cut, shell, type Plane, type Poly } from './solid.ts'

/**
 * The houses of Lafayette, on their measured roofs. `homeplan.ts` turns each row of homes.json
 * into a house whose walls stop where the roof is; this file draws them, and lays out what stands
 * around a house: doors and trim, porch posts, decks, a driveway, fences and planting.
 *
 * Walls, roofs and glass for the whole town stay in the scene, so the hills are lived-in at any
 * distance. Everything smaller is built around the camera and dropped again behind it.
 */

export type { HomeRow }

export interface RoadSpot {
  x: number
  z: number
  dx: number
  dz: number
  w: number
}

interface Home extends Plan {
  holes: Opening[] | null
  /** On the street, as the county has it. */
  number: string
}

/** Side of a square of town whose walls and roofs are drawn together. */
const DISTRICT = 800
/** Side of a square whose doors, trim and planting are built and dropped together. */
const YARD = 128

const FENCE = [0x8d7458, 0x9c866a, 0x7d6a55, 0xa08f7a]
const HEDGE = [0xffffff, 0xd2dcc0, 0xf0e2a8, 0xbccaa8]

/** Sits on y = 0 and spans one metre each way. */
const box = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
const pane = new PlaneGeometry(1, 1).translate(0, 0.5, 0)
/** A letterbox with a round top, half a metre long and 1 m wide and high before scaling. */
const letterbox = new Shape().moveTo(-0.5, 0).lineTo(0.5, 0).lineTo(0.5, 0.56).absarc(0, 0.56, 0.5, 0, Math.PI, false).lineTo(-0.5, 0)
const mailbox = new ExtrudeGeometry(letterbox, { depth: 1, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, -0.5).rotateY(Math.PI / 2)
const PLAQUE = new Color(0x0a6b4b)
/** What the lantern by a door throws. */
const LANTERN = [2.5, 1.62, 0.84] as const
const DARK = new Color(0x23272a)
/** The light crown of a street tree, brought down to the ground. */
const shrub = (() => {
  const geo = clusterCanopy(1)
  const { full, far } = geo.userData.crown as { full: number; far: number }
  geo.setIndex([...geo.index!.array].slice(full, full + far))
  geo.setDrawRange(0, far)
  delete geo.userData.crown
  return geo.translate(0, -0.2, 0)
})()

/** Flat pieces of many houses on their way to one mesh. Twenty bytes a corner: place, normal, paint. */
class Skins {
  private readonly at: number[] = []
  private readonly facing: number[] = []
  private readonly tints: number[] = []
  private readonly index: number[] = []

  /** `finish` is a Skin or a Cover, for the material to look up. */
  add(home: Plan, poly: Poly, [a, b, c]: Plane, hex: number, finish: number): void {
    const cos = Math.cos(home.yaw)
    const sin = Math.sin(home.yaw)
    const first = this.at.length / 3
    const n = [Math.round((cos * a + sin * c) * 127), Math.round(b * 127), Math.round((-sin * a + cos * c) * 127)]
    for (let i = 0; i < poly.length; i += 3) {
      this.at.push(home.x + cos * poly[i] + sin * poly[i + 2], home.y + poly[i + 1], home.z - sin * poly[i] + cos * poly[i + 2])
      this.facing.push(n[0], n[1], n[2], 0)
      this.tints.push((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, finish)
    }
    for (let i = 2; i < poly.length / 3; i++) this.index.push(first, first + i - 1, first + i)
  }

  /** An upright box standing on `y0`, without its underside. */
  block(home: Plan, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, hex: number, finish: number): void {
    this.add(home, [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], [0, 0, 1, z1], hex, finish)
    this.add(home, [x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], [1, 0, 0, x1], hex, finish)
    this.add(home, [x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0], [0, 0, -1, -z0], hex, finish)
    this.add(home, [x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0], [-1, 0, 0, -x0], hex, finish)
    this.add(home, [x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0], [0, 1, 0, y1], hex, finish)
  }

  into(group: Group, material: Material, shadow: boolean): void {
    if (!this.index.length) return
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.at), 3))
    geo.setAttribute('normal', new BufferAttribute(new Int8Array(this.facing), 4, true))
    geo.setAttribute('paint', new BufferAttribute(new Uint8Array(this.tints), 4, true))
    geo.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
    const mesh = new Mesh(geo, material)
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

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

/** What the houses want to know about the town around them. */
export interface Neighborhood {
  nearestRoad(x: number, z: number, max: number): RoadSpot | null
  /** Where a drive or a path from a house comes out: the nearest road again, but beside a bridge and not on it. */
  access(x: number, z: number, max: number): RoadSpot | null
  /** Height of the asphalt, as surveyed, or null beside it. */
  street(x: number, z: number): number | null
  /** How far the curb and the sidewalk reach out from the edge of the asphalt near a place. */
  verge(x: number, z: number): number
  onTrail(x: number, z: number): boolean
  /** In a creek, or where the bank falls away to it beside a bridge. */
  inCreek(x: number, z: number): boolean
}

/** A straight strip of concrete on the ground, from a to b. */
interface Strip {
  ax: number
  az: number
  bx: number
  bz: number
  w: number
  /** How much further it reaches on its right than in the middle, where it meets the street at an angle. */
  skew?: number
}

/** The last metres of a driveway run down to the gutter. */
const APRON = 1.3

export class Homes {
  private readonly height: Heightfield
  private readonly town: Neighborhood
  /** Built pieces go here, to be warmed up and shown. */
  private readonly finished: { push(piece: Group): unknown }
  private readonly homes: Home[]
  private readonly grid = new Map<string, Home[]>()
  private readonly yards = new Map<string, { group: Group | null }>()
  private yard: { key: string; work: Work } | null = null
  private readonly wallMat = houseWallMaterial()
  private readonly roofMat = houseRoofMaterial()
  private readonly glassMat = glassMaterial(true)
  private readonly paintMat = paintMaterial()
  private readonly slabMat = concreteMaterial()
  private readonly fenceMat = fenceMaterial()
  private readonly hedgeMat = solidCanopyMaterial()

  constructor(
    rows: HomeRow[],
    height: Heightfield,
    town: Neighborhood,
    finished: { push(piece: Group): unknown },
  ) {
    this.height = height
    this.town = town
    this.finished = finished
    this.homes = rows.map((row) => this.settle(row))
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
    for (const home of this.homes) {
      for (const wing of home.wings) {
        for (let u = -0.5; u <= 0.5; u += 0.25) {
          for (let v = -0.5; v <= 0.5; v += 0.25) {
            const { x0, z0, x1, z1 } = wing.edge
            const [x, z] = place(home, x0 + (x1 - x0) * (u + 0.5), z0 + (z1 - z0) * (v + 0.5))
            this.height.mark(x, z, F_BUILDING)
          }
        }
      }
    }
  }

  /** Reads a house and stands it on the hill. */
  private settle(row: HomeRow): Home {
    const home: Home = { ...readHome(row), holes: null, number: '' }
    // Cut into the hill at the back and stand on a footing at the front, about two parts to one.
    let lo = Infinity
    let hi = -Infinity
    for (const { edge } of home.wings) {
      for (const u of [0, 0.5, 1]) {
        for (const v of [0, 0.5, 1]) {
          const [px, pz] = place(home, edge.x0 + (edge.x1 - edge.x0) * u, edge.z0 + (edge.z1 - edge.z0) * v)
          const g = this.height.sample(px, pz)
          lo = Math.min(lo, g)
          hi = Math.max(hi, g)
        }
      }
    }
    home.low = lo
    home.y = lo + (hi - lo) * 0.66 + 0.16
    // Nobody steps down out of the ground to their own front door.
    const { edge } = home.wings[0]
    home.y = Math.min(hi + 0.16, Math.max(home.y, this.height.sample(...place(home, (edge.x0 + edge.x1) / 2, edge.z1 + 0.5)) + 0.12))
    return home
  }

  private openings(home: Home): Opening[] {
    home.holes ??= openingsOf(home, (lx, lz) => this.height.sample(...place(home, lx, lz)) - home.y)
    return home.holes
  }

  /** World x and z of a point `away` metres in front of a wall. */
  private spot(home: Home, face: Face, u: number, away: number): [number, number] {
    return place(home, ...off(face, u, away))
  }

  /** Front doors around a spot: the sill, and which way the door looks. */
  doorsNear(x: number, z: number, reach: number): { x: number; y: number; z: number; nx: number; nz: number }[] {
    return this.homes.flatMap((home) => {
      if (Math.hypot(home.x - x, home.z - z) > reach) return []
      const door = this.openings(home).find((hole) => hole.kind === 'door')
      if (!door) return []
      const [dx, dz] = this.spot(home, door.face, door.u, 0)
      const [ox, oz] = this.spot(home, door.face, door.u, 1)
      return [{ x: dx, y: home.y + door.y, z: dz, nx: ox - dx, nz: oz - dz }]
    })
  }

  private onFace(frame: Frame, home: Home, face: Face): Frame {
    const [x, z] = place(home, face.x, face.z)
    return frame.at(x, home.y, z, home.yaw + face.yaw)
  }

  /** Two porches in three have their light on, and one garage in four. */
  private *lanterns(home: Home): Iterable<Shine> {
    const lot = hash01(home.seed + 61)
    for (const { kind, face, u, y, w } of this.openings(home)) {
      if (kind === 'door' ? lot > 0.68 : kind !== 'garage' || lot > 0.25) continue
      for (const side of kind === 'door' ? [-1] : [-1, 1]) {
        // The light stands a little off the wall, or the wall would hide it from the walk.
        const [x, z] = this.spot(home, face, u + side * (w / 2 + (kind === 'door' ? 0.35 : 0.4)), 0.45)
        yield { x, y: home.y + y + 1.9, z, color: LANTERN, reach: 8, kind: 'globe' }
      }
    }
  }

  /**
   * Walls, roofs, glass and garage doors for all of town, nearest districts first. `kindle` is told
   * about the lanterns at their doors.
   */
  *raise(x: number, z: number, kindle: (shines: Shine[]) => void): Work {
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
      const walls = new Skins()
      const roofs = new Skins()
      const glass = new Pile()
      const doors = new Pile()
      const frame = new Frame()
      const lit: Shine[] = []
      let k = 0
      for (const home of list) {
        this.build(home, walls, roofs)
        lit.push(...this.lanterns(home))
        for (const hole of this.openings(home)) {
          if (hole.kind === 'door') continue
          this.onFace(frame, home, hole.face)
          const m = frame.put(hole.u, hole.y, hole.kind === 'garage' ? 0.03 : 0.045, hole.w, hole.h, 1)
          if (hole.kind === 'garage') doors.add(m, home.garage)
          else glass.add(m, 0xffffff)
        }
        if (++k % 3 === 0) yield
      }
      walls.into(group, this.wallMat, true)
      yield
      roofs.into(group, this.roofMat, true)
      yield
      glass.into(group, pane, this.glassMat, false)
      doors.into(group, pane, this.paintMat, false)
      kindle(lit)
      this.finished.push(group)
      yield
    }
  }

  /** The skin of one house: walls up to the underside of the roof, and the roof. */
  private build(home: Home, walls: Skins, roofs: Skins): void {
    const drop = home.y - home.low
    const { solids, wings } = solidsOf(home, drop + 0.7)
    shell(solids, (tag) => tag === Tag.Wall || tag === Tag.Top, (poly, on, tag, owner) => {
      const wing = wings[owner]
      if (tag === Tag.Top) {
        // A nearly level roof holds gravel or a membrane, whatever its neighbours wear.
        const level = on[1] > 0.996
        roofs.add(home, poly, on, level && home.cover !== Cover.Metal ? soften(home.roof) : home.roof, level && home.cover !== Cover.Metal ? Cover.Gravel : home.cover)
        return
      }
      let rest = poly
      const band = (y: number, hex: number, skin: number, below: boolean) => {
        const level: Plane = [0, 1, 0, y]
        const piece = cut(rest, level, below ? 1 : -1)
        if (piece.length) walls.add(home, piece, on, hex, skin)
        rest = cut(rest, level, below ? -1 : 1)
      }
      // A footing shows for a hand or two. Where the hill falls away further there is a lower floor.
      if (drop < 1.7) band(-0.12, 0xa8a294, Skin.Concrete, true)
      const { base, peak } = home
      if (base && rest.length && (base.all || on[2] > 0.9)) band(base.top, base.tint, base.skin, true)
      const gable = peak && (on[2] ? !(wing.slopes & (on[2] > 0 ? FRONT : BACK)) && wing.slopes & (LEFT | RIGHT) : !(wing.slopes & (on[0] > 0 ? RIGHT : LEFT)) && wing.slopes & (FRONT | BACK))
      if (peak && gable && rest.length) band(wing.eave + 0.05, peak.tint, peak.skin, false)
      if (rest.length) walls.add(home, rest, on, home.wall, home.skin)
    })
    this.chimney(home, walls)
  }

  /** Brick on a ranch, stone or stucco on the grander ones, near the ridge. */
  private chimney(home: Home, walls: Skins): void {
    const { style, seed } = home
    if (style === Style.Shed || style === Style.Hall || hash01(seed + 77) > (style === Style.Ranch || style === Style.Split ? 0.72 : 0.6)) return
    const { edge } = home.wings[0]
    const [w, d] = [edge.x1 - edge.x0, edge.z1 - edge.z0]
    const across = w >= d
    const along = 0.5 + (hash01(seed + 78) - 0.5) * 0.7
    const side = hash01(seed + 79) > 0.5 ? 0.38 : 0.62
    const [cx, cz] = across ? [edge.x0 + w * along, edge.z0 + d * side] : [edge.x0 + w * side, edge.z0 + d * along]
    const wide = style === Style.Ranch ? 1.35 : 1
    const [hw, hd] = across ? [wide / 2, 0.36] : [0.36, wide / 2]
    const low = Math.min(topAt(home, cx - hw, cz - hd), topAt(home, cx + hw, cz + hd), topAt(home, cx - hw, cz + hd), topAt(home, cx + hw, cz - hd))
    if (low === -Infinity) return
    const top = topAt(home, cx, cz) + 1.05
    const plastered = style === Style.Mediterranean || style === Style.Farmhouse || (style === Style.Modern && home.skin === Skin.Stucco)
    const [skin, tint] = plastered ? [Skin.Stucco, home.wall] : home.base && home.base.skin !== Skin.Stucco ? [home.base.skin, home.base.tint] : [Skin.Brick, pick([0x93604a, 0x7f5443, 0x8a6a58], hash01(seed + 80))]
    walls.block(home, cx - hw, low - 0.2, cz - hd, cx + hw, top, cz + hd, tint, skin)
    walls.block(home, cx - hw - 0.06, top, cz - hd - 0.06, cx + hw + 0.06, top + 0.12, cz + hd + 0.06, 0x8d877b, Skin.Concrete)
  }

  /** Solid outlines and roof heights, for whatever walks, drives or lands inside a rectangle of town. */
  *walls(x0: number, z0: number, x1: number, z1: number): Iterable<{ poly: number[]; roof: number }> {
    for (const home of this.within(x0, z0, x1, z1)) {
      const outline = (r: { x0: number; z0: number; x1: number; z1: number }) => [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].flatMap(([u, v]) => place(home, u, v))
      for (const wing of home.wings) {
        if (!wing.body) continue
        const { x0, z0, x1, z1 } = wing.body
        // Between the eaves and the ridge, so a landing sinks into neither by much.
        const crest = Math.max(roofAt(wing, (x0 + x1) / 2, (z0 + z1) / 2), wing.eave)
        yield { poly: outline(wing.body), roof: home.y + wing.eave + (crest - wing.eave) * 0.62 }
      }
      for (const link of home.links) yield { poly: outline(link.box), roof: home.y + Math.min(link.a.eave, link.b.eave) }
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
      for (const { edge } of home.wings) if (lx > edge.x0 - pad && lx < edge.x1 + pad && lz > edge.z0 - pad && lz < edge.z1 + pad) return true
    }
    return false
  }

  /** Outlines of driveways and front paths, and a car on some drives, inside a rectangle of town. */
  *gardens(x0: number, z0: number, x1: number, z1: number): Generator<void, { drives: number[][]; walks: number[][]; cars: { x: number; z: number; heading: number; seed: number }[] }, void> {
    const drives: number[][] = []
    const walks: number[][] = []
    const cars: { x: number; z: number; heading: number; seed: number }[] = []
    for (const home of this.within(x0, z0, x1, z1)) {
      yield
      const walk = this.walk(home)
      if (walk) walks.push(outline(walk, 0.15))
      const drive = this.driveway(home)
      if (!drive) continue
      drives.push(outline(drive, 0.3))
      const { ax, az, bx, bz, w } = drive
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 6.5 || hash01(home.seed + 60) < 0.62) continue
      const side = w > 4 ? (hash01(home.seed + 61) > 0.5 ? 0.26 : -0.26) * w : 0
      const t = 3.6 / len
      const x = ax + (bx - ax) * t + (-(bz - az) / len) * side
      const z = az + (bz - az) * t + ((bx - ax) / len) * side
      const heading = Math.atan2(bx - ax, -(bz - az)) + (hash01(home.seed + 62) > 0.4 ? Math.PI : 0)
      if (!this.town.onTrail(x, z)) cars.push({ x, z, heading, seed: home.seed })
    }
    return { drives, walks, cars }
  }

  /** Straight runs of board fence round the back garden, as ax, az, bx, bz. One side stays open for a gate. */
  private fence(home: Home): [number, number, number, number][] {
    if (home.style === Style.Shed || home.style === Style.Hall || hash01(home.seed + 300) > 0.8) return []
    let [x0, x1, z0] = [0, 0, 0]
    for (const wing of home.wings) {
      x0 = Math.min(x0, wing.edge.x0)
      x1 = Math.max(x1, wing.edge.x1)
      z0 = Math.min(z0, wing.edge.z0)
    }
    const clear = ([ax, az, bx, bz]: [number, number, number, number]) => {
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 2)
      for (let i = 0; i <= steps; i++) {
        const [x, z] = [ax + ((bx - ax) * i) / steps, az + ((bz - az) * i) / steps]
        if (this.touches(x, z, 0.5) || this.town.onTrail(x, z) || this.town.inCreek(x, z)) return false
        const road = this.town.nearestRoad(x, z, 14)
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
  private driveway(home: Home): (Strip & { y: number }) | null {
    const hole = this.openings(home).find((item) => item.kind === 'garage')
    if (!hole) return null
    const [ax, az] = this.spot(home, hole.face, hole.u, 0.02)
    const [fx, fz] = this.spot(home, hole.face, hole.u, 1.02)
    const w = Math.min(5.2, hole.w + 0.3)
    const road = this.town.access(ax, az, 60)
    let bx = ax + (fx - ax) * 7
    let bz = az + (fz - az) * 7
    if (road) {
      const dist = Math.hypot(road.x - ax, road.z - az)
      const square = ((road.x - ax) * (fx - ax) + (road.z - az) * (fz - az)) / (dist || 1)
      const len = dist - road.w / 2 + 0.3
      if (square > 0.6 && len > 1.5 && len < 45) {
        bx = ax + ((road.x - ax) / dist) * len
        bz = az + ((road.z - az) / dist) * len
      } else if (home.style === Style.Shed || dist < 9) return null
    } else if (home.style === Style.Shed) return null
    let len = Math.hypot(bx - ax, bz - az)
    let skew = 0
    const [dx, dz] = [(bx - ax) / len, (bz - az) / len]
    // The road list only knows about where the street is. Its edge is wherever the asphalt begins.
    const reach = (from: number, to: number, ...sides: number[]) => {
      for (let d = from; d < to; d += 0.25) if (sides.some((side) => this.town.street(ax + dx * d - dz * side, az + dz * d + dx * side) !== null)) return d
      return 0
    }
    let near = reach(1.5, len + 6, -w / 2, 0, w / 2)
    if (!near) {
      // Another street than the nearest may lie ahead, a little further on.
      const far = reach(len + 6, 32, -w / 2, 0, w / 2)
      if (far && this.free(ax, az, ax + dx * far, az + dz * far, 2.5, 1)) near = far
    }
    if (near) {
      const [left, right] = [-w / 2, w / 2].map((side) => reach(near, near + w * 1.2, side))
      len = left && right ? (left + right) / 2 : near
      skew = left && right ? (right - left) / 2 : 0
    }
    bx = ax + dx * len
    bz = az + dz * len
    // Nobody drives through the neighbour's kitchen, or a creek.
    return this.free(ax, az, bx, bz, 2.5, 1) ? { ax, az, bx, bz, w, skew, y: home.y + hole.y } : null
  }

  /** From the front step out to the street, or over to the driveway where a neighbour or a creek is in the way. */
  private walk(home: Home): Strip | null {
    const entry = this.openings(home).find((hole) => hole.kind === 'door')
    if (!entry) return null
    const [ax, az] = this.spot(home, entry.face, entry.u, 1.9)
    const to = (x: number, z: number, short: number, beyond: number, most: number): Strip | null => {
      const dist = Math.hypot(x - ax, z - az)
      const [dx, dz] = [(x - ax) / dist, (z - az) / dist]
      let len = dist - short
      // It ends where the asphalt begins, or at the sidewalk along it.
      for (let d = 0; d < dist + beyond; d += 0.1) {
        const [u, v] = [ax + dx * d, az + dz * d]
        if (this.town.street(u, v) === null) continue
        len = d - this.town.verge(u, v)
        break
      }
      if (len <= 1 || len >= most) return null
      const [bx, bz] = [ax + dx * len, az + dz * len]
      return this.free(ax, az, bx, bz, 1, 0.4) ? { ax, az, bx, bz, w: 1.2 } : null
    }
    const road = this.town.access(ax, az, 40)
    const out = road && to(road.x, road.z, road.w / 2 + (road.w > 5 ? 1.4 : 0), 6, 26)
    if (out || !road) return out
    const drive = this.driveway(home)
    if (!drive) return null
    const { x, z } = nearestOn(ax, az, drive)
    return to(x, z, drive.w / 2 - 0.1, -drive.w / 2, 12)
  }

  /** Whether a strip of ground stays `pad` metres off every wall and out of the creeks, from `start` metres on. */
  private free(ax: number, az: number, bx: number, bz: number, start: number, pad: number): boolean {
    const len = Math.hypot(bx - ax, bz - az)
    for (let d = start; d < len; d += 1.5) {
      const [x, z] = [ax + ((bx - ax) * d) / len, az + ((bz - az) * d) / len]
      if (this.touches(x, z, pad) || this.town.inCreek(x, z)) return false
    }
    return true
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
    const trim = new Skins()
    const paint = new Pile()
    const slab = new Pile()
    const hedge = new Pile()
    const boards = new Pile()
    const mail = new Pile()
    const frame = new Frame()
    for (const home of this.grid.get(key) ?? []) {
      this.trimRoofs(home, trim)
      this.solar(home, frame, paint)
      yield
      this.porches(home, frame, paint, slab)
      const holes = this.openings(home)
      for (const hole of holes) {
        this.onFace(frame, home, hole.face)
        this.trimOpening(home, hole, frame, paint, slab)
      }
      yield
      this.pave(home, slab, paint, mail)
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
    trim.into(group, this.wallMat, false)
    paint.into(group, box, this.paintMat, false)
    slab.into(group, box, this.slabMat, false)
    boards.into(group, box, this.fenceMat, true)
    hedge.into(group, shrub, this.hedgeMat, false)
    mail.into(group, mailbox, this.paintMat, true)
    yield
    this.number(key, group)
    this.yards.set(key, { group })
    this.finished.push(group)
  }

  /** The painted edge of the roof and the boards under its eaves. */
  private trimRoofs(home: Home, trim: Skins): void {
    const { solids } = solidsOf(home, 0.2)
    const under = home.style === Style.Modern ? 0x9a7650 : fade(home.trim)
    shell(solids, (tag) => tag === Tag.Edge || tag === Tag.Soffit, (poly, on, tag) => {
      if (tag === Tag.Soffit) return trim.add(home, poly, on, under, Skin.Plain)
      // Where two roofs meet a hand apart, the step is flashing in the colour of the roof, not a painted board.
      const n = poly.length / 3
      const mid = [0, 1, 2].map((k) => poly.reduce((sum, v, i) => (i % 3 === k ? sum + v / n : sum), 0))
      const step = topAt(home, mid[0] + on[0] * 0.15, mid[2] + on[2] * 0.15) > mid[1] - 0.45
      trim.add(home, poly, on, step ? shade(home.roof, 0.85) : home.trim, Skin.Plain)
    })
  }

  /** Panels on the slope of the main roof that looks south, on about one roof in four. */
  private solar(home: Home, frame: Frame, paint: Pile): void {
    if (home.style === Style.Shed || home.style === Style.Hall || hash01(home.seed + 90) < 0.74) return
    const wing = home.wings[0]
    const { edge, slopes, pitch } = wing
    const [w, d] = [edge.x1 - edge.x0, edge.z1 - edge.z0]
    // South is +z in the world.
    const facing: [number, number, number][] = [[FRONT, 0, 1], [RIGHT, 1, 0], [BACK, 0, -1], [LEFT, -1, 0]]
    const best = facing.filter(([bit]) => slopes & bit).map(([, x, z]) => ({ x, z, south: -Math.sin(home.yaw) * x + Math.cos(home.yaw) * z })).sort((a, b) => b.south - a.south)[0]
    if (!best || best.south < 0.5) return
    const across = best.x ? FRONT | BACK : LEFT | RIGHT
    const alone = !(slopes & (best.x ? (best.x > 0 ? LEFT : RIGHT) : best.z > 0 ? BACK : FRONT))
    // A hip shortens the slope as well as the ridge.
    const run = Math.min((best.x ? w : d) / (alone ? 1 : 2), slopes & across ? (best.x ? d : w) / 2 : Infinity)
    const long = Math.min((best.x ? d : w) * (slopes & across ? 0.32 : 0.5), 7)
    if (run < 3 || long < 2.5) return
    const [mx, mz] = [(edge.x0 + edge.x1) / 2, (edge.z0 + edge.z1) / 2]
    const at = (t: number): [number, number, number] => {
      const x = best.x ? (best.x > 0 ? edge.x1 : edge.x0) - best.x * run * t : mx
      const z = best.z ? (best.z > 0 ? edge.z1 : edge.z0) - best.z * run * t : mz
      return [x, wing.eave + pitch * run * t + 0.06, z]
    }
    const [a, b] = [at(0.22), at(0.8)]
    // Only where nothing taller stands on that part of the roof.
    if ([a, b].some(([x, y, z]) => topAt(home, x, z) > y + 0.05)) return
    frame.at(home.x, home.y, home.z, home.yaw)
    paint.add(frame.beam(...a, ...b, long, 0.07), 0x18202e)
  }

  /** Posts, a beam and a floor for every wing that is roof without walls. */
  private porches(home: Home, frame: Frame, paint: Pile, slab: Pile): void {
    for (const wing of home.wings) {
      if (wing.body) continue
      const r = wing.edge
      const open = (x: number, z: number) => home.wings.every((other) => other === wing || x < other.edge.x0 || x > other.edge.x1 || z < other.edge.z0 || z > other.edge.z1)
      const [w, d] = [r.x1 - r.x0, r.z1 - r.z0]
      const [px, pz] = place(home, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2)
      const fall = Math.max(0.15, home.y - this.height.sample(px, pz))
      frame.at(home.x, home.y, home.z, home.yaw)
      if (fall < 2.5) slab.add(frame.put((r.x0 + r.x1) / 2, -fall - 0.4, (r.z0 + r.z1) / 2, w - 0.3, fall + 0.38, d - 0.3), 0xffffff)
      const stout = home.style === Style.Mediterranean ? 0.42 : home.style === Style.Traditional ? 0.24 : 0.14
      const tint = home.style === Style.Mediterranean ? home.wall : home.trim
      const edge = (ax: number, az: number, bx: number, bz: number) => {
        const long = Math.hypot(bx - ax, bz - az)
        const n = Math.max(1, Math.round(long / 2.7))
        let run: number[] | null = null
        for (let i = 0; i <= n; i++) {
          const [x, z] = [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]
          const free = open(x, z)
          if (free) {
            const top = roofAt(wing, x, z) - home.slab
            const down = Math.max(0, home.y - this.height.sample(...place(home, x, z)))
            paint.add(frame.put(x, fall < 2.5 ? -0.02 : -down - 0.3, z, stout, top + (fall < 2.5 ? 0.02 : down + 0.3), stout), tint)
            if (home.style === Style.Traditional && home.base) slab.add(frame.put(x, -0.02, z, 0.46, 0.95, 0.46), 0xd8cfbe)
            if (run) paint.add(frame.beam(run[0], run[1] - 0.12, run[2], x, top - 0.12, z, 0.14, 0.24), tint)
            run = [x, top, z]
          } else run = null
        }
      }
      const s = 0.28
      if (open((r.x0 + r.x1) / 2, r.z1 + 0.1)) edge(r.x0 + s, r.z1 - s, r.x1 - s, r.z1 - s)
      if (open((r.x0 + r.x1) / 2, r.z0 - 0.1)) edge(r.x0 + s, r.z0 + s, r.x1 - s, r.z0 + s)
    }
  }

  private trimOpening(home: Home, hole: Opening, frame: Frame, paint: Pile, slab: Pile): void {
    const { u, y, w, h, kind } = hole
    const { style, sash, trim } = home
    const n = hash01(home.seed + 21)
    const upright = style === Style.Traditional || style === Style.Farmhouse || style === Style.Cottage
    if (kind === 'window' || kind === 'slider') {
      const bare = style === Style.Modern || style === Style.Mediterranean || style === Style.Hall
      const jamb = bare ? 0.06 : upright ? 0.13 : 0.08
      const casing = bare ? sash : trim
      for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + jamb / 2 - 0.01), y - (kind === 'window' ? 0.03 : 0), 0.04, jamb, h + 0.06, bare ? 0.09 : 0.11), casing)
      paint.add(frame.put(u, y + h - 0.01, 0.04, w + jamb * 2 + (upright ? 0.12 : 0), jamb * 1.15, bare ? 0.09 : 0.14), casing)
      if (kind === 'window') paint.add(frame.put(u, y - 0.08, 0.06, w + jamb * 2 + (bare ? 0 : 0.12), 0.08, bare ? 0.1 : 0.2), style === Style.Mediterranean ? 0xd9cdb8 : casing)
      const bar = (x: number, y0: number, bw: number, bh: number) => paint.add(frame.put(x, y0, 0.055, bw, bh, 0.045), sash)
      // The sash itself, then how it opens: sliders side by side, or one above the other.
      for (const s of [-1, 1]) bar(u + s * (w / 2 - 0.025), y, 0.05, h)
      bar(u, y, w, 0.05)
      bar(u, y + h - 0.05, w, 0.05)
      if (upright && kind === 'window' && h > 1) {
        const pairs = w > 1.4 ? 2 : 1
        if (pairs === 2) bar(u, y, 0.13, h)
        bar(u, y + h * 0.5, w, 0.055)
        for (let i = 0; i < pairs; i++) {
          const mid = pairs === 2 ? u + (i - 0.5) * w * 0.5 : u
          bar(mid, style === Style.Farmhouse ? y : y + h * 0.5, 0.028, style === Style.Farmhouse ? h : h * 0.5)
        }
      } else if (w > 0.9) {
        const bars = w > 1.9 && kind === 'window' && n > 0.4 ? 2 : 1
        for (let i = 1; i <= bars; i++) bar(u + w * (i / (bars + 1) - 0.5), y, 0.055, h)
      }
      const shutters = kind === 'window' && hole.face.side === 0 && h > 1 && w < 1.9 && (style === Style.Cottage ? n > 0.4 : style === Style.Traditional ? n > 0.55 : style === Style.Ranch ? n > 0.75 : false)
      if (shutters && Math.abs(u) + w / 2 + 0.6 < hole.face.len / 2) for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + jamb + 0.2), y - 0.04, 0.04, 0.36, h + 0.1, 0.06), home.door)
      if (kind === 'slider') this.deck(home, hole, frame, paint, slab)
      return
    }
    if (kind === 'garage') {
      for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + 0.06), y, 0.03, 0.13, h + 0.12, 0.1), trim)
      paint.add(frame.put(u, y + h, 0.03, w, 0.13, 0.1), trim)
      const tone = shade(home.garage, 0.86)
      for (let i = 1; i < 4; i++) paint.add(frame.put(u, y + (h * i) / 4 - 0.02, 0.035, w, 0.03, 0.025), tone)
      // Raised panels on the older doors, plain planks on a modern one.
      if (style !== Style.Modern) {
        const across = Math.round(w / 0.62)
        for (let i = 1; i < across; i++) paint.add(frame.put(u + w * (i / across - 0.5), y + 0.05, 0.035, 0.03, h - 0.1, 0.02), tone)
      }
      for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + 0.4), y + 1.8, 0.12, 0.15, 0.28, 0.17), 0x26282a)
      return
    }
    for (const s of [-1, 1]) paint.add(frame.put(u + s * (w / 2 + 0.05), y, 0.03, 0.12, h + 0.1, 0.12), trim)
    paint.add(frame.put(u, y + h, 0.03, w, 0.12, 0.12), trim)
    paint.add(frame.put(u, y + 0.02, 0.02, w, h, 0.08), home.door)
    paint.add(frame.put(u + w * 0.36, y + 1, 0.08, 0.06, 0.16, 0.06), 0xc8a968)
    paint.add(frame.put(u - w / 2 - 0.35, y + 1.75, 0.1, 0.13, 0.26, 0.16), 0x26282a)
    // A landing, and steps down to wherever the ground is.
    const deep = 1.5
    const [gx, gz] = this.spot(home, hole.face, u, deep + 0.4)
    const drop = Math.max(0.2, home.y + y - this.height.sample(gx, gz))
    slab.add(frame.put(u, y - drop - 0.4, deep / 2, w + 1.4, drop + 0.4, deep), 0xffffff)
    const steps = Math.min(9, Math.ceil(drop / 0.19) - 1)
    for (let i = 1; i <= steps; i++) slab.add(frame.put(u, y - drop - 0.4, deep + 0.3 * i - 0.15, w + 0.7, drop + 0.4 - i * 0.19, 0.3), 0xffffff)
  }

  /** Where the hill falls away behind a sliding door there is a timber deck. On the level, a patio. */
  private deck(home: Home, hole: Opening, frame: Frame, paint: Pile, slab: Pile): void {
    if (hole.y < -0.1 || hole.y > 1) return
    const { face, u, w } = hole
    const deep = 3
    const half = Math.min(face.len / 2, 4)
    const mid = Math.max(-face.len / 2 + half, Math.min(face.len / 2 - half, u))
    const [ox, oz] = this.spot(home, face, mid, deep)
    const fall = home.y - this.height.sample(ox, oz)
    if (fall < -0.1 || fall > 6 || this.touches(...this.spot(home, face, mid, deep + 1.2), 0)) return
    if (fall < 0.7) {
      slab.add(frame.put(u, -fall - 0.5, deep / 2, Math.min(half * 2, w + 2.4), fall + 0.47, deep), 0xffffff)
      return
    }
    const wood = 0x8a6d50
    paint.add(frame.put(mid, -0.24, deep / 2, half * 2, 0.2, deep), wood)
    const posts = Math.max(1, Math.round((half * 2) / 2.4))
    for (let i = 0; i <= posts; i++) {
      const x = mid + (i / posts - 0.5) * (half * 2 - 0.14)
      paint.add(frame.put(x, -fall - 0.4, deep - 0.1, 0.13, fall + 1.36, 0.13), wood)
    }
    for (const y of [0.9, 0.62, 0.36, 0.1]) {
      const [t, d] = y === 0.9 ? [0.07, 0.12] : [0.03, 0.03]
      paint.add(frame.put(mid, y, deep - 0.1, half * 2, t, d), wood)
      for (const s of [-1, 1]) paint.add(frame.put(mid + s * (half - 0.07), y, deep / 2, d, t, deep - 0.1), wood)
    }
  }

  /** The driveway, laid over the ground in short slabs, a walk to the door, and a letterbox. */
  private pave(home: Home, slab: Pile, paint: Pile, mail: Pile): void {
    const m = new Matrix4()
    const strip = ({ ax, az, bx, bz, w, skew = 0 }: Strip, from: number | null) => {
      const whole = Math.hypot(bx - ax, bz - az)
      if (whole < 0.6) return
      const [dx, dz] = [(bx - ax) / whole, (bz - az) / whole]
      const at = (d: number, side: number): [number, number] => [ax + dx * d - dz * side, az + dz * d + dx * side]
      const level = (d: number, side: number): number => {
        const g = this.height.sample(...at(d, side)) + 0.05
        // Ramp from the floor to the ground over the first few metres.
        return from === null || d > 6 ? g : g + (Math.max(from, g) - g) * (1 - d / 6)
      }
      // Its right side lies `lean` further along than its middle, its left side as much less.
      const lay = (d0: number, d1: number, thick: number, lean = 0, [r, s] = [level(d1 - lean, -w / 2), level(d1 + lean, w / 2)]) => {
        const [p, q] = [level(d0 - lean, -w / 2), level(d0 + lean, w / 2)]
        const mid = (d0 + d1) / 2
        m.set(
          dz * w - dx * lean * 2, 0, dx * (d1 - d0), ax + dx * mid,
          (p + r - q - s) / 2, thick, (r + s - p - q) / 2, (p + q + r + s) / 4 - thick,
          -dx * w - dz * lean * 2, 0, dz * (d1 - d0), az + dz * mid,
          0, 0, 0, 1,
        )
        slab.add(m, 0xf4efe6)
      }
      // A driveway ends along the edge of the street, and runs down to it.
      const lean = Math.abs(skew)
      const len = from === null || whole < APRON + lean + 2 ? whole : whole - APRON - lean
      const n = Math.max(1, Math.round(len / 2.4))
      for (let i = 0; i < n; i++) {
        // The ground gives way to whatever lies in it, so a deep slab would show its sides.
        lay((len * i) / n, (len * (i + 1)) / n + 0.02, from !== null && i < Math.min(3, n - 1) ? 1.2 : 0.07)
      }
      if (len === whole) return
      if (lean > 0.05) lay(len - lean, whole - APRON, 0.067, skew)
      const street = (side: number) => {
        const [x, z] = at(whole + 0.1 + (skew * side * 2) / w, side)
        return (this.town.street(x, z) ?? this.height.sample(x, z)) + 0.03
      }
      lay(whole - APRON - 0.02, whole, 0.067, skew, [street(-w / 2), street(w / 2)])
    }
    const drive = this.driveway(home)
    if (drive) strip(drive, drive.y)
    const walk = this.walk(home)
    if (walk) strip(walk, null)
    const post = this.letterbox(home)
    if (!post) return
    paint.add(post.put(0, 0, 0, 0.1, 1.05, 0.1), 0x5a4636)
    mail.add(post.put(0, 1.02, 0, 0.5, 0.26, 0.21), pick([0x1f2224, 0xe8e4da, 0x24443f, 0x8d9290], hash01(home.seed + 41)))
    paint.add(post.put(-0.1, 1.12, 0.12, 0.03, 0.2, 0.015), 0xb3231f)
    paint.add(post.put(-0.04, 1.27, 0.12, 0.13, 0.06, 0.015), 0xb3231f)
  }

  /** Where the letterbox stands: by the mouth of a long drive, its door to the street. */
  private letterbox(home: Home): Frame | null {
    const drive = this.driveway(home)
    if (!drive) return null
    const len = Math.hypot(drive.bx - drive.ax, drive.bz - drive.az)
    if (len < 7.5) return null
    const [nx, nz] = [-(drive.bz - drive.az) / len, (drive.bx - drive.ax) / len]
    const back = Math.max(1.9, this.town.verge(drive.bx, drive.bz) + 0.4) - (drive.skew ?? 0)
    const [px, pz] = [drive.bx + nx * (drive.w / 2 + 0.6) - nz * back, drive.bz + nz * (drive.w / 2 + 0.6) + nx * back]
    if (this.town.inCreek(px, pz)) return null
    return new Frame().at(px, this.height.sample(px, pz), pz, Math.atan2(nx, nz))
  }

  /**
   * Where `count` carts wait for the truck, for the first house in a rectangle of town that has room for them: side by
   * side along the edge of the street, across the driveway from the letterbox. Nowhere if nobody lives there.
   */
  carts(x0: number, z0: number, x1: number, z1: number, count: number): { x: number; z: number; facing: number }[] {
    for (const home of this.within(x0, z0, x1, z1)) {
      const drive = this.driveway(home)
      if (!drive) continue
      const { ax, az, bx, bz, w } = drive
      const len = Math.hypot(bx - ax, bz - az)
      const [dx, dz] = [(bx - ax) / len, (bz - az) / len]
      const row: { x: number; z: number; facing: number }[] = []
      for (let n = 0; n < count; n++) {
        const side = w / 2 + 0.65 + n * 0.84
        const [px, pz] = [bx + dz * side, bz - dx * side]
        let d = -4
        while (d < 4 && this.town.street(px + dx * d, pz + dz * d) === null) d += 0.2
        const [x, z] = [px + dx * (d - 0.6), pz + dz * (d - 0.6)]
        if (d === -4 || d >= 4 || this.touches(x, z, 0.4) || this.town.inCreek(x, z)) break
        row.push({ x, z, facing: Math.atan2(dx, dz) })
      }
      if (row.length === count) return row
    }
    return []
  }

  /** Give every house its number. The county's points lie within a few metres of the house they belong to. */
  address(doors: Doors[]): void {
    const nearest = new Map<Home, number>()
    for (const { at } of doors) {
      for (let i = 0; i < at.length; i += 3) {
        const [x, z] = [at[i + 1], at[i + 2]]
        let own: Home | null = null
        let far = 28
        for (const home of this.within(x - far, z - far, x + far, z + far)) {
          const d = home.style === Style.Shed ? Infinity : Math.hypot(home.x - x, home.z - z)
          if (d < far) [own, far] = [home, d]
        }
        if (!own || far >= (nearest.get(own) ?? Infinity)) continue
        nearest.set(own, far)
        own.number = String(at[i])
      }
    }
    // Yards that were laid out before the numbers came.
    for (const [key, { group }] of this.yards) {
      if (!group) continue
      const extra = new Group()
      extra.name = 'yards'
      this.number(key, extra)
      group.add(extra)
    }
  }

  /** The numbers of one square of town, on the letterbox and by the garage or the front door. */
  private number(key: string, group: Group): void {
    const plates = new Plates()
    const frame = new Frame()
    for (const home of this.grid.get(key) ?? []) {
      if (!home.number) continue
      const post = this.letterbox(home)
      if (post) for (const side of [1, -1]) plates.add(home.number, post.put(0, 0.86, side * 0.056, 1, 1, 1, side < 0 ? Math.PI : 0), 0.19, PLAQUE)
      const holes = this.openings(home)
      const hole = holes.find((item) => item.kind === 'garage') ?? holes.find((item) => item.kind === 'door')
      if (!hole) continue
      const u = hole.u + hole.w / 2 + (hole.kind === 'garage' ? 0.42 : 0.45)
      if (u + 0.35 > hole.face.len / 2) continue
      this.onFace(frame, home, hole.face)
      plates.add(home.number, frame.put(u, hole.y + 1.55, 0.06, 1, 1, 1), 0.2, DARK)
    }
    const mesh = plates.mesh()
    if (mesh) group.add(mesh)
  }

  /** Shrubs along the front and side walls, clear of the doors. */
  private plant(home: Home, holes: Opening[], hedge: Pile): void {
    if (home.style === Style.Shed) return
    const frame = new Frame()
    for (const face of facesOf(home)) {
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

const tone = new Color()

function shade(hex: number, by: number): number {
  return tone.setHex(hex).multiplyScalar(by * by).getHex()
}

/** The underside of an eave: the trim colour, out of the sun. */
const fade = (hex: number) => shade(hex, 0.94)

/** Gravel and membranes are greyer than the shingle beside them. */
function soften(hex: number): number {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]
  const mean = (c[0] + c[1] + c[2]) / 3
  return c.reduce((all, v) => (all << 8) | Math.round(mean + (v - mean) * 0.55), 0)
}

/** The closest point to (x, z) on the middle line of a strip. */
function nearestOn(x: number, z: number, { ax, az, bx, bz }: Strip): { x: number; z: number } {
  const [dx, dz] = [bx - ax, bz - az]
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
  return { x: ax + dx * t, z: az + dz * t }
}

/** The corners of a strip, `more` wider on either side. */
function outline({ ax, az, bx, bz, w, skew = 0 }: Strip, more: number): number[] {
  const len = Math.hypot(bx - ax, bz - az)
  const nx = (-(bz - az) / len) * (w / 2 + more)
  const nz = ((bx - ax) / len) * (w / 2 + more)
  const [ox, oz] = [((bx - ax) / len) * skew, ((bz - az) / len) * skew]
  return [ax + nx, az + nz, bx + nx + ox, bz + nz + oz, bx - nx - ox, bz - nz - oz, ax - nx, az - nz]
}
