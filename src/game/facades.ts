import * as THREE from 'three'
import type { MeshBuilder } from './geom.ts'
import type { Skins } from './kit.ts'
import { hash01 } from './math.ts'

/** A wall that looks onto a street. Shop signs hang on these. */
export interface Front {
  x1: number
  z1: number
  x2: number
  z2: number
  /** Outward normal. */
  nx: number
  nz: number
  base: number
  /** The top of the wall. */
  top: number
  signY: number
  taken: [number, number][]
  /** There is wall above the shop for a hanging sign. */
  up: boolean
}

export interface FacadeStyle {
  wall: number
  base: number
  /** 0 means no shop at street level. */
  awning: number
  salt: number
  trim?: number
  /** A second awning colour, for stripes. */
  stripe?: number
  /** Boxes of red flowers under the upstairs windows. */
  flowers?: boolean
  /** Window frames. Left out, the town's usual ones. */
  sash?: number
  /** Directions that count as the street, for a store that looks onto its own car park. */
  faces?: [number, number][]
  /** No windows above the shops. */
  blind?: boolean
  /** Roll-up doors of this colour in place of shop windows. */
  garage?: number
  /** Windows in one long band to a floor, as on offices and classrooms. */
  ribbon?: boolean
}

/** Rooms behind the glass are this wide and tall. The glass shader reads the same numbers. */
export const ROOM_W = 4.2
export const ROOM_H = 3.3

/** The shop sign band: how high its middle is, and how tall it is. */
const SIGN_AT = 3.15
const BAND = 0.76

const FRAMES = [0x26282a, 0x2f2a25, 0x3d3a36, 0xd9d4c8]

const BLOOM = new THREE.Color(0xc22b33)
const LEAF = new THREE.Color(0x4d6a33)

class Wall {
  private readonly out: MeshBuilder
  private readonly glass: MeshBuilder
  private readonly x: number
  private readonly z: number
  private readonly ux: number
  private readonly uz: number
  private readonly nx: number
  private readonly nz: number

  constructor(out: MeshBuilder, glass: MeshBuilder, x: number, z: number, ux: number, uz: number, nx: number, nz: number) {
    this.out = out
    this.glass = glass
    this.x = x
    this.z = z
    this.ux = ux
    this.uz = uz
    this.nx = nx
    this.nz = nz
  }

  /** a, b along the wall; y; d out from the wall. Corners run counter-clockwise from outside. */
  private quad(to: MeshBuilder, corners: number[][], n: [number, number, number], color: THREE.Color, uv: number[][]): void {
    const put = (k: number) => {
      const [s, y, d] = corners[k]
      to.vertex(
        this.x + this.ux * s + this.nx * d, y, this.z + this.uz * s + this.nz * d,
        this.ux * n[0] + this.nx * n[2], n[1], this.uz * n[0] + this.nz * n[2],
        uv[k][0], uv[k][1], color,
      )
    }
    for (const k of [0, 1, 2, 0, 2, 3]) put(k)
  }

  /** A box standing `d` proud of the wall. The back is never seen, so it is not built. */
  box(a: number, b: number, y0: number, y1: number, d: number, color: THREE.Color, from = 0, to = this.out): void {
    const u = (v: number) => v / 3.2
    this.quad(to, [[a, y0, d], [b, y0, d], [b, y1, d], [a, y1, d]], [0, 0, 1], color, [[u(a), u(y0)], [u(b), u(y0)], [u(b), u(y1)], [u(a), u(y1)]])
    this.quad(to, [[a, y1, d], [b, y1, d], [b, y1, from], [a, y1, from]], [0, 1, 0], color, [[u(a), 0], [u(b), 0], [u(b), u(d)], [u(a), u(d)]])
    this.quad(to, [[a, y0, from], [b, y0, from], [b, y0, d], [a, y0, d]], [0, -1, 0], color, [[u(a), 0], [u(b), 0], [u(b), u(d)], [u(a), u(d)]])
    this.quad(to, [[a, y0, from], [a, y0, d], [a, y1, d], [a, y1, from]], [-1, 0, 0], color, [[0, u(y0)], [u(d), u(y0)], [u(d), u(y1)], [0, u(y1)]])
    this.quad(to, [[b, y0, d], [b, y0, from], [b, y1, from], [b, y1, d]], [1, 0, 0], color, [[0, u(y0)], [u(d), u(y0)], [u(d), u(y1)], [0, u(y1)]])
  }

  /** Glass. UV is metres along the wall and above the floor; colour carries (seed, kind, unused) for the shader. */
  pane(a: number, b: number, y0: number, y1: number, d: number, floor: number, kind: THREE.Color): void {
    this.quad(this.glass, [[a, y0, d], [b, y0, d], [b, y1, d], [a, y1, d]], [0, 0, 1], kind, [[a, y0 - floor], [b, y0 - floor], [b, y1 - floor], [a, y1 - floor]])
  }

  /** Sloped cloth with a hanging valance and closed ends. */
  awning(to: MeshBuilder, a: number, b: number, yTop: number, drop: number, reach: number, color: THREE.Color): void {
    const yLow = yTop - drop
    const len = Math.hypot(drop, reach)
    const under = color.clone().multiplyScalar(0.45)
    const hem = color.clone().multiplyScalar(0.86)
    const uv = [[a, 0], [b, 0], [b, 1], [a, 1]]
    this.quad(to, [[a, yLow, reach], [b, yLow, reach], [b, yTop, 0.05], [a, yTop, 0.05]], [0, reach / len, drop / len], color, uv)
    this.quad(to, [[a, yTop, 0.04], [b, yTop, 0.04], [b, yLow, reach - 0.01], [a, yLow, reach - 0.01]], [0, -reach / len, -drop / len], under, uv)
    this.quad(to, [[a, yLow - 0.2, reach], [b, yLow - 0.2, reach], [b, yLow, reach], [a, yLow, reach]], [0, 0, 1], hem, uv)
    this.quad(to, [[a, yLow, 0.05], [a, yLow, reach], [a, yLow, reach], [a, yTop, 0.05]], [-1, 0, 0], hem, uv)
    this.quad(to, [[b, yLow, reach], [b, yLow, 0.05], [b, yTop, 0.05], [b, yLow, reach]], [1, 0, 0], hem, uv)
  }
}

/** A stretch of outside wall to dress, left to right as you face it from outside. */
export interface Run {
  x1: number
  z1: number
  x2: number
  z2: number
  top: number
  /** Where the wall starts, when that is a lower roof and not the street. */
  foot?: number
  /** The roof leans out over the top of the wall, so it needs no cornice. */
  eaves?: boolean
}

/** Every wall of a plain building, all the same height. */
export function runsOf(poly: number[], top: number): Run[] {
  const n = poly.length / 2
  let area = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    area += poly[i * 2] * poly[j * 2 + 1] - poly[j * 2] * poly[i * 2 + 1]
  }
  return Array.from({ length: n }, (_, i) => {
    const [a, b] = area > 0 ? [(i + 1) % n, i] : [i, (i + 1) % n]
    return { x1: poly[a * 2], z1: poly[a * 2 + 1], x2: poly[b * 2], z2: poly[b * 2 + 1], top }
  })
}

/**
 * Storefronts, windows, sills and cornices for one building, laid over its plain walls.
 * Only walls that face a street get the full shopfront. The rest get a few plain windows,
 * which is how the backs of these blocks look and keeps the triangle count down.
 */
export function dressFacade(
  skins: Pick<Skins, 'trim' | 'glass' | 'cloth'>,
  runs: Run[],
  style: FacadeStyle,
  ground: (x: number, z: number) => number,
  road: (x: number, z: number) => { x: number; z: number } | null,
): Front[] {
  const { trim, glass, cloth } = skins
  const fronts: Front[] = []
  const wallColor = new THREE.Color(style.wall)
  const baseColor = new THREE.Color(style.base).multiplyScalar(0.92)
  const frame = new THREE.Color(style.sash ?? FRAMES[Math.floor(hash01(style.salt + 21) * FRAMES.length) % FRAMES.length])
  const trimColor = style.trim == null ? wallColor.clone().lerp(new THREE.Color(0xf3eee2), 0.55) : new THREE.Color(style.trim)
  const awningColor = new THREE.Color(style.awning)
  const stripe = style.stripe == null ? null : new THREE.Color(style.stripe)
  runs.forEach(({ x1, z1, x2, z2, top: yTop, foot, eaves }, i) => {
    const len = Math.hypot(x2 - x1, z2 - z1)
    if (len < 1.6) return
    const ux = (x2 - x1) / len
    const uz = (z2 - z1) / len
    const nx = -uz
    const nz = ux
    const mx = (x1 + x2) / 2
    const mz = (z1 + z2) / 2
    const near = len > 3.4 ? road(mx + nx * 2, mz + nz * 2) : null
    const toRoad = near ? (near.x - mx) * nx + (near.z - mz) * nz : -1
    const faces = style.faces?.some(([fx, fz]) => fx * nx + fz * nz > 0.8) ?? false
    const street = faces || (near != null && toRoad > 0 && toRoad < 30 && toRoad > Math.hypot(near.x - mx, near.z - mz) * 0.72)
    const floor = foot ?? Math.max(ground(x1, z1), ground(x2, z2), ground(mx, mz)) - 0.02
    const rise = yTop - floor
    // Cap and cornice run right round the roof line.
    if (!eaves) {
      wallAt(x1, z1).box(-0.12, len + 0.12, yTop - 0.16, yTop + 0.06, 0.2, trimColor)
      if (street && rise > 1.5) wallAt(x1, z1).box(-0.06, len + 0.06, yTop - 0.52, yTop - 0.4, 0.1, trimColor)
    }
    if (rise < 2.4) return
    const wall = wallAt(x1, z1)
    const salt = style.salt + i * 37
    const shop = street && style.awning !== 0 && foot == null
    let upFrom = floor
    if (shop) {
      if (style.garage != null) workshop(wall, len, floor, rise, salt, baseColor, frame, trimColor, new THREE.Color(style.garage))
      else shopfront(wall, cloth, len, floor, rise, salt, baseColor, frame, trimColor, awningColor, stripe)
      upFrom = floor + 3.55
      fronts.push({ x1, z1, x2, z2, nx, nz, base: floor, top: yTop, signY: floor + Math.min(SIGN_AT, rise - 0.37), taken: [], up: yTop - floor > 5 })
    }
    if (style.ribbon) ribbons(wall, len, upFrom, eaves ? yTop - 0.4 : yTop, salt, shop, frame, trimColor)
    else if (!style.blind) windows(wall, len, upFrom, eaves ? yTop - 0.4 : yTop, salt, street, shop, frame, trimColor, street && style.flowers ? cloth : null)

    function wallAt(x: number, z: number): Wall {
      return new Wall(trim, glass, x, z, ux, uz, nx, nz)
    }
  })
  return fronts
}

function shopfront(
  wall: Wall,
  cloth: MeshBuilder,
  len: number,
  y: number,
  rise: number,
  salt: number,
  base: THREE.Color,
  frame: THREE.Color,
  trim: THREE.Color,
  awning: THREE.Color,
  stripe: THREE.Color | null,
): void {
  const head = Math.min(2.78, rise - 0.75)
  const bays = Math.max(1, Math.round(len / ROOM_W))
  const bay = len / bays
  const pier = Math.min(0.3, bay * 0.1)
  // The sign band ties the shops together.
  wall.box(0, len, y + head, y + head + BAND, 0.13, trim)
  wall.box(0, len, y + head + BAND, y + head + BAND + 0.1, 0.22, trim)
  for (let b = 0; b <= bays; b++) {
    const at = b * bay
    const a = Math.max(0, at - pier)
    const c = Math.min(len, at + pier)
    wall.box(a, c, y - 0.7, y + head, 0.16, base)
    wall.box(a - 0.03, c + 0.03, y - 0.7, y + 0.24, 0.2, base)
  }
  const kind = new THREE.Color()
  for (let b = 0; b < bays; b++) {
    const a = b * bay + (b === 0 ? pier * 0.9 : pier)
    const c = (b + 1) * bay - (b === bays - 1 ? pier * 0.9 : pier)
    const wide = c - a
    if (wide < 0.7) continue
    const seed = hash01(salt + b * 13)
    kind.setRGB(seed, 0, 0)
    const door = wide > 2 && (b + (salt & 1)) % 2 === 0
    const sill = 0.46
    if (door) {
      const mid = a + wide * (0.32 + hash01(salt + b * 5) * 0.36)
      const half = 0.52
      wall.pane(mid - half, mid + half, y + 0.06, y + 2.2, 0.03, y, kind)
      wall.box(mid - half - 0.07, mid - half, y, y + 2.26, 0.09, frame)
      wall.box(mid + half, mid + half + 0.07, y, y + 2.26, 0.09, frame)
      wall.box(mid - half, mid + half, y - 0.4, y + 0.1, 0.07, frame)
      wall.box(mid + half - 0.16, mid + half - 0.12, y + 0.8, y + 1.35, 0.13, trim)
      for (const [s, e] of [[a, mid - half - 0.07], [mid + half + 0.07, c]]) {
        if (e - s < 0.25) continue
        wall.box(s, e, y - 0.7, y + sill, 0.1, base)
        wall.pane(s, e, y + sill, y + 2.2, 0.03, y, kind)
      }
    } else {
      wall.box(a, c, y - 0.7, y + sill, 0.1, base)
      wall.pane(a, c, y + sill, y + 2.2, 0.03, y, kind)
      const cuts = Math.max(1, Math.round(wide / 1.7))
      for (let m = 1; m < cuts; m++) {
        const at = a + (wide * m) / cuts
        wall.box(at - 0.03, at + 0.03, y + sill, y + 2.2, 0.08, frame)
      }
    }
    // Transom lights over the main glass.
    wall.box(a, c, y + 2.2, y + 2.28, 0.09, frame)
    if (head > 2.45) wall.pane(a, c, y + 2.28, y + head, 0.03, y, kind)
  }
  // One awning colour per building, over some of the bays.
  const run = hash01(salt + 2)
  if (run > 0.3) {
    for (let b = 0; b < bays; b++) {
      if (run < 0.65 && hash01(salt + b * 3) > 0.6) continue
      const [a, c] = [b * bay + 0.16, (b + 1) * bay - 0.16]
      const n = stripe ? Math.max(3, Math.round((c - a) / 0.45)) : 1
      for (let i = 0; i < n; i++) wall.awning(cloth, a + ((c - a) * i) / n, a + ((c - a) * (i + 1)) / n, y + head + 0.02, 0.62, 1.15, stripe && i % 2 ? stripe : awning)
    }
  }
}

/** A repair shop or a warehouse: wide roll-up doors, and an office with a glass door at one end. */
function workshop(wall: Wall, len: number, y: number, rise: number, salt: number, base: THREE.Color, frame: THREE.Color, trim: THREE.Color, paint: THREE.Color): void {
  const head = Math.min(3, rise - 0.6)
  const bays = Math.max(1, Math.round(len / 4.8))
  const bay = len / bays
  const office = bays > 1 ? (salt & 1 ? bays - 1 : 0) : -1
  const groove = paint.clone().multiplyScalar(0.72)
  const kind = new THREE.Color()
  wall.box(0, len, y - 0.7, y + 0.3, 0.05, base)
  for (let b = 0; b < bays; b++) {
    const mid = (b + 0.5) * bay
    const half = Math.min(1.75, bay / 2 - 0.35)
    if (half < 0.6) continue
    if (b === office) {
      kind.setRGB(hash01(salt + b), 0, 0)
      wall.pane(mid - half, mid + half, y + 0.1, y + 2.3, 0.07, y, kind)
      for (const s of [mid - half, mid - half + 1.1, mid + half]) wall.box(s - 0.05, s + 0.05, y, y + 2.35, 0.12, frame)
      wall.box(mid - half - 0.05, mid + half + 0.05, y + 2.3, y + 2.42, 0.14, frame)
      continue
    }
    wall.box(mid - half, mid + half, y - 0.5, y + head, 0.07, paint)
    for (let h = 0.5; h < head - 0.1; h += 0.5) wall.box(mid - half, mid + half, y + h, y + h + 0.05, 0.085, groove)
    for (const s of [mid - half - 0.12, mid + half]) wall.box(s, s + 0.12, y - 0.5, y + head, 0.14, trim)
    wall.box(mid - half - 0.12, mid + half + 0.12, y + head, y + head + 0.14, 0.14, trim)
  }
}

/** A band of glass on every floor, split by thin bars, with a sill below and a sunshade above. */
function ribbons(wall: Wall, len: number, from: number, yTop: number, salt: number, shop: boolean, frame: THREE.Color, trim: THREE.Color): void {
  if (len < 3.2) return
  const [a, b] = [0.7, len - 0.7]
  const lights = Math.max(1, Math.round((b - a) / 1.5))
  const kind = new THREE.Color()
  let level = 0
  for (let y = from + (shop ? 0.75 : 0.95); y + 1.5 < yTop - 0.3; y += 3.3) {
    level += 1
    for (let i = 0; i < lights; i += 3) {
      kind.setRGB(hash01(salt + i * 7 + level * 5), 1, 0)
      wall.pane(a + ((b - a) * i) / lights, a + ((b - a) * Math.min(lights, i + 3)) / lights, y, y + 1.5, 0.02, y - 0.9, kind)
    }
    for (let i = 0; i <= lights; i++) {
      const s = a + ((b - a) * i) / lights
      wall.box(s - 0.04, s + 0.04, y, y + 1.5, 0.07, frame)
    }
    wall.box(a - 0.06, b + 0.06, y - 0.12, y, 0.14, trim)
    wall.box(a - 0.06, b + 0.06, y + 1.5, y + 1.62, 0.22, trim)
  }
}

function windows(
  wall: Wall,
  len: number,
  from: number,
  yTop: number,
  salt: number,
  street: boolean,
  shop: boolean,
  frame: THREE.Color,
  trim: THREE.Color,
  flowers: MeshBuilder | null,
): void {
  const spacing = street ? 2.5 : 4.6
  const count = Math.floor((len - 0.8) / spacing)
  if (count < 1) return
  const pitch = len / count
  const half = street ? 0.62 : 0.5
  const kind = new THREE.Color()
  let level = 0
  for (let y = from + (shop ? 0.75 : 1.0); y + 1.5 < yTop - 0.45; y += 3.05) {
    level += 1
    for (let k = 0; k < count; k++) {
      if (!street && hash01(salt + k * 7 + level) > 0.62) continue
      const at = (k + 0.5) * pitch
      kind.setRGB(hash01(salt + k * 11 + level * 5), 1, 0)
      wall.pane(at - half, at + half, y, y + 1.45, 0.02, y - 0.9, kind)
      wall.box(at - half - 0.09, at - half, y - 0.02, y + 1.47, 0.08, frame)
      wall.box(at + half, at + half + 0.09, y - 0.02, y + 1.47, 0.08, frame)
      wall.box(at - half - 0.09, at + half + 0.09, y + 1.45, y + 1.54, 0.08, frame)
      if (street) {
        wall.box(at - half, at + half, y + 0.7, y + 0.75, 0.06, frame)
        wall.box(at - half - 0.18, at + half + 0.18, y - 0.13, y, 0.17, trim)
        wall.box(at - half - 0.12, at + half + 0.12, y + 1.54, y + 1.72, 0.1, trim)
        if (!flowers) continue
        wall.box(at - half - 0.05, at + half + 0.05, y - 0.42, y - 0.12, 0.36, trim)
        for (let i = 0; i < 6; i++) {
          const n = hash01(salt + k * 31 + i * 7)
          const a = at - half + (i / 6) * half * 2
          wall.box(a, a + 0.24, y - 0.16, y + 0.02 + n * 0.14, 0.32 + n * 0.1, i % 3 === 1 ? LEAF : BLOOM, 0.05, flowers)
        }
      } else wall.box(at - half - 0.09, at + half + 0.09, y - 0.1, y, 0.1, frame)
    }
  }
}
