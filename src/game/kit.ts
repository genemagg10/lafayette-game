import * as THREE from 'three'
import { MeshBuilder } from './geom.ts'

/** What a surface is made of. Each skin is one mesh per tile, so a block of landmarks stays a dozen draws. */
export const SKINS = ['stucco', 'brick', 'siding', 'shingle', 'stone', 'tile', 'seam', 'trim', 'glass', 'cloth', 'neon', 'turf'] as const
export type SkinName = (typeof SKINS)[number]
export type Skins = Record<SkinName, MeshBuilder>

export function makeSkins(): Skins {
  return Object.fromEntries(SKINS.map((name) => [name, new MeshBuilder()])) as Skins
}

/** Across the front (left to right as you face it), up, and out towards you. Metres. */
export type P = [s: number, y: number, d: number]

const UV = 1 / 3.2
const ROOF = new THREE.Color(0x8d8880)

/** A square opening, or an arched one when `spring` is below the top. */
export interface Hole {
  a: number
  b: number
  y0: number
  y1: number
  arch?: boolean
}

/**
 * A place to build from. `x, z` is the foot of the front, `u` runs left to right for
 * someone facing it, and depth is negative behind the front. Every face works out its own
 * normal and lays its texture level, so tiles and courses always run true.
 */
export class Frame {
  readonly skins: Skins
  readonly x: number
  readonly z: number
  readonly ux: number
  readonly uz: number
  readonly y: number
  readonly nx: number
  readonly nz: number
  /** How much smaller than usual the pattern on its faces is: courses of stone, boards. */
  fine = 1
  private readonly o = new THREE.Vector3()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly n = new THREE.Vector3()

  constructor(skins: Skins, x: number, z: number, ux: number, uz: number, y: number) {
    this.skins = skins
    this.x = x
    this.z = z
    this.ux = ux
    this.uz = uz
    this.y = y
    this.nx = -uz
    this.nz = ux
  }

  /** The same axes with the front moved, for a wing or a tower. `turn` swings it about its own foot, anticlockwise from above. */
  at(s: number, d: number, turn = 0, y = 0): Frame {
    const [x, , z] = this.world([s, 0, d])
    const c = Math.cos(turn)
    const k = Math.sin(turn)
    const made = new Frame(this.skins, x, z, this.ux * c + this.uz * k, this.uz * c - this.ux * k, this.y + y)
    made.fine = this.fine
    return made
  }

  world([s, y, d]: P): P {
    return [this.x + this.ux * s + this.nx * d, this.y + y, this.z + this.uz * s + this.nz * d]
  }

  /** World corners of a rectangle on the ground, for walls you bump into. */
  plot(s0: number, s1: number, d0: number, d1: number): number[] {
    return ([[s0, 0, d0], [s1, 0, d0], [s1, 0, d1], [s0, 0, d1]] as P[]).flatMap((p) => {
      const [x, , z] = this.world(p)
      return [x, z]
    })
  }

  /** A flat convex face, corners anticlockwise from the side you see. */
  face(skin: SkinName, pts: P[], color: THREE.Color): void {
    const { a, b, n, o } = this
    n.set(0, 0, 0)
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      const q = pts[(i + 1) % pts.length]
      n.x += (p[1] - q[1]) * (p[2] + q[2])
      n.y += (p[2] - q[2]) * (p[0] + q[0])
      n.z += (p[0] - q[0]) * (p[1] + q[1])
    }
    if (n.lengthSq() < 1e-8) return
    n.normalize()
    this.fan(skin, pts, color, n, o, a, b)
  }

  private fan(skin: SkinName, pts: P[], color: THREE.Color, n: THREE.Vector3, o: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): void {
    if (Math.abs(n.y) > 0.996) a.set(1, 0, 0)
    else a.set(n.z, 0, -n.x).normalize()
    b.crossVectors(n, a)
    const nx = this.ux * n.x + this.nx * n.z
    const nz = this.uz * n.x + this.nz * n.z
    const put = (p: P) => {
      o.set(p[0], p[1], p[2])
      const [x, y, z] = this.world(p)
      this.skins[skin].vertex(x, y, z, nx, n.y, nz, o.dot(a) * UV * this.fine, o.dot(b) * UV * this.fine, color)
    }
    for (let i = 1; i < pts.length - 1; i++) {
      put(pts[0])
      put(pts[i])
      put(pts[i + 1])
    }
  }

  /** `open` drops faces nobody can see: f front, b back, l left, r right, t top, u underside. */
  box(skin: SkinName, s0: number, s1: number, y0: number, y1: number, d0: number, d1: number, color: THREE.Color, open = 'u'): void {
    if (!open.includes('f')) this.face(skin, [[s0, y0, d1], [s1, y0, d1], [s1, y1, d1], [s0, y1, d1]], color)
    if (!open.includes('b')) this.face(skin, [[s1, y0, d0], [s0, y0, d0], [s0, y1, d0], [s1, y1, d0]], color)
    if (!open.includes('l')) this.face(skin, [[s0, y0, d0], [s0, y0, d1], [s0, y1, d1], [s0, y1, d0]], color)
    if (!open.includes('r')) this.face(skin, [[s1, y0, d1], [s1, y0, d0], [s1, y1, d0], [s1, y1, d1]], color)
    if (!open.includes('t')) this.face(skin, [[s0, y1, d1], [s1, y1, d1], [s1, y1, d0], [s0, y1, d0]], color)
    if (!open.includes('u')) this.face(skin, [[s0, y0, d0], [s1, y0, d0], [s1, y0, d1], [s0, y0, d1]], color)
  }

  /** A front wall with openings cut through it, and the thickness of the wall showing inside each one. */
  wall(skin: SkinName, outline: [number, number][], holes: Hole[], d: number, color: THREE.Color, reveal = 0.3): void {
    const cut = holes.map(rim)
    const flat = [...outline, ...cut.flat()]
    const v = (pts: [number, number][]) => pts.map(([s, y]) => new THREE.Vector2(s, y))
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(v(outline), cut.map(v))) {
      const p = [flat[i], flat[j], flat[k]]
      const turn = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])
      const order = turn > 0 ? p : [p[0], p[2], p[1]]
      this.face(skin, order.map(([s, y]) => [s, y, d] as P), color)
    }
    if (reveal <= 0) return
    const inner = color.clone().multiplyScalar(0.82)
    for (const ring of cut) {
      for (let i = 0; i < ring.length; i++) {
        const [s0, y0] = ring[i]
        const [s1, y1] = ring[(i + 1) % ring.length]
        this.face(skin, [[s0, y0, d - reveal], [s1, y1, d - reveal], [s1, y1, d], [s0, y0, d]], inner)
      }
    }
  }

  /** A flat shape cut out and given a thickness, from `d0` at the back to `d1` at the front. Outline runs anticlockwise. */
  slab(skin: SkinName, outline: [number, number][], d0: number, d1: number, color: THREE.Color): void {
    this.wall(skin, outline, [], d1, color)
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(outline.map(([s, y]) => new THREE.Vector2(s, y)), [])) {
      const p = [outline[i], outline[j], outline[k]]
      const turn = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])
      const order = turn < 0 ? p : [p[0], p[2], p[1]]
      this.face(skin, order.map(([s, y]) => [s, y, d0] as P), color)
    }
    for (let i = 0; i < outline.length; i++) {
      const [s0, y0] = outline[i]
      const [s1, y1] = outline[(i + 1) % outline.length]
      this.face(skin, [[s0, y0, d1], [s0, y0, d0], [s1, y1, d0], [s1, y1, d1]], color)
    }
  }

  /** Four walls, a flat roof just inside them and a coping round the top. */
  mass(skin: SkinName, s0: number, s1: number, d0: number, d1: number, y1: number, color: THREE.Color, { roof = ROOF, cap = color, open = '', y0 = -1.6, lip = 0.14 }: { roof?: THREE.Color; cap?: THREE.Color; open?: string; y0?: number; lip?: number } = {}): void {
    this.box(skin, s0, s1, y0, y1, d0, d1, color, `tu${open}`)
    this.face('trim', [[s0, y1 - 0.02, d1], [s1, y1 - 0.02, d1], [s1, y1 - 0.02, d0], [s0, y1 - 0.02, d0]], roof)
    if (lip <= 0) return
    const t = 0.3
    const [a, b] = [y1 - 0.14, y1 + 0.16]
    this.box('trim', s0 - lip, s1 + lip, a, b, d1 - t, d1 + lip, cap)
    this.box('trim', s0 - lip, s1 + lip, a, b, d0 - lip, d0 + t, cap)
    this.box('trim', s0 - lip, s0 + t, a, b, d0 + t, d1 - t, cap, 'ufb')
    this.box('trim', s1 - t, s1 + lip, a, b, d0 + t, d1 - t, cap, 'ufb')
  }

  /** Glass. The shader reads metres along the wall and above the floor, a seed, and 0 for a shop or 1 for upstairs. */
  pane(s0: number, s1: number, y0: number, y1: number, d: number, seed: number, upstairs = false, floor = 0): void {
    const kind = new THREE.Color(seed, upstairs ? 1 : 0, 0)
    const corners: P[] = [[s0, y0, d], [s1, y0, d], [s1, y1, d], [s0, y1, d]]
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z] = this.world(corners[k])
      this.skins.glass.vertex(x, y, z, this.nx, 0, this.nz, corners[k][0] + 200, corners[k][1] - floor, kind)
    }
  }

  /** Glass in a frame, with bars. `cols` and `rows` count the lights. */
  window(
    s0: number, s1: number, y0: number, y1: number, d: number, seed: number, frame: THREE.Color,
    { cols = 1, rows = 1, upstairs = true, bar = 0.07, sill = false, floor = 0 }: { cols?: number; rows?: number; upstairs?: boolean; bar?: number; sill?: boolean; floor?: number } = {},
  ): void {
    this.pane(s0, s1, y0, y1, d + 0.03, seed, upstairs, floor)
    const t = bar
    const out = d + 0.1
    this.box('trim', s0 - t, s0 + t * 0.4, y0 - t, y1 + t, d, out, frame, 'ub')
    this.box('trim', s1 - t * 0.4, s1 + t, y0 - t, y1 + t, d, out, frame, 'ub')
    this.box('trim', s0, s1, y1 - t * 0.4, y1 + t, d, out, frame, 'blr')
    this.box('trim', s0, s1, y0 - t, y0 + t * 0.4, d, out, frame, 'blr')
    for (let i = 1; i < cols; i++) {
      const s = s0 + ((s1 - s0) * i) / cols
      this.box('trim', s - t * 0.3, s + t * 0.3, y0, y1, d, out - 0.02, frame, 'utb')
    }
    for (let i = 1; i < rows; i++) {
      const y = y0 + ((y1 - y0) * i) / rows
      this.box('trim', s0, s1, y - t * 0.3, y + t * 0.3, d, out - 0.02, frame, 'lrb')
    }
    if (sill) this.box('trim', s0 - 0.14, s1 + 0.14, y0 - 0.16, y0 - 0.04, d, d + 0.2, frame, 'b')
  }

  /**
   * A hipped roof over a rectangle. `over` is how far the eaves reach past the walls, and `inset`
   * how far in the slopes stop, which leaves a flat top for a second tier to stand on.
   */
  hip(
    skin: SkinName, s0: number, s1: number, d0: number, d1: number, y: number, rise: number, color: THREE.Color,
    { over = 0.5, inset = Infinity, eave = 0.16, trim = color, curl = 0 }: { over?: number; inset?: number; eave?: number; trim?: THREE.Color; curl?: number } = {},
  ): void {
    const [a, b, f, g] = [s0 - over, s1 + over, d0 - over, d1 + over]
    const top = y + eave
    const max = Math.min(b - a, g - f) / 2
    const k = Math.min(inset, max)
    // A curled roof kicks out flat at the eaves before it climbs.
    const rings: [number, number][] = curl > 0 ? [[0, 0], [k * 0.3, rise * 0.3 * (1 - curl)], [k, rise]] : [[0, 0], [k, rise]]
    for (let i = 0; i < rings.length - 1; i++) {
      const [i0, h0] = rings[i]
      const [i1, h1] = rings[i + 1]
      const p = (inn: number, h: number): P[] => [[a + inn, top + h, g - inn], [b - inn, top + h, g - inn], [b - inn, top + h, f + inn], [a + inn, top + h, f + inn]]
      const lo = p(i0, h0)
      const hi = p(i1, h1)
      for (let e = 0; e < 4; e++) this.face(skin, [lo[e], lo[(e + 1) % 4], hi[(e + 1) % 4], hi[e]], color)
    }
    if (k < max) this.face(skin, [[a + k, top + rise, g - k], [b - k, top + rise, g - k], [b - k, top + rise, f + k], [a + k, top + rise, f + k]], color)
    this.box('trim', a, b, y, top, f, g, trim, 'ut')
    this.face('trim', [[a, y, f], [b, y, f], [b, y, g], [a, y, g]], trim.clone().multiplyScalar(0.6))
  }

  /** A pitched roof with its ridge running along `axis`, and the wall that fills each gable. */
  gable(
    skin: SkinName, s0: number, s1: number, d0: number, d1: number, y: number, rise: number, color: THREE.Color,
    { axis = 'd', over = 0.4, wall, wallColor, trim = color, thick = 0.16 }: { axis?: 's' | 'd'; over?: number; wall?: SkinName; wallColor?: THREE.Color; trim?: THREE.Color; thick?: number } = {},
  ): void {
    const alongD = axis === 'd'
    const [lo, hi] = alongD ? [s0, s1] : [d0, d1]
    const [e0, e1] = alongD ? [d0 - over, d1 + over] : [s0 - over, s1 + over]
    const mid = (lo + hi) / 2
    const half = (hi - lo) / 2
    const pitch = rise / half
    const wide = half + over
    const drop = pitch * over
    const p = (across: number, h: number, along: number): P => (alongD ? [across, h, along] : [along, h, across])
    // Seen from the front, d grows towards you; seen from the side, the hand of the axes swaps.
    const put = (pts: P[], c: THREE.Color, s: SkinName) => this.face(s, alongD ? pts : pts.slice().reverse(), c)
    const peak = y + rise + thick
    const foot = y - drop + thick
    put([p(mid - wide, foot, e1), p(mid, peak, e1), p(mid, peak, e0), p(mid - wide, foot, e0)], color, skin)
    put([p(mid, peak, e1), p(mid + wide, foot, e1), p(mid + wide, foot, e0), p(mid, peak, e0)], color, skin)
    const under = trim.clone().multiplyScalar(0.6)
    put([p(mid - wide, foot - thick, e0), p(mid, peak - thick, e0), p(mid, peak - thick, e1), p(mid - wide, foot - thick, e1)], under, 'trim')
    put([p(mid, peak - thick, e0), p(mid + wide, foot - thick, e0), p(mid + wide, foot - thick, e1), p(mid, peak - thick, e1)], under, 'trim')
    for (const [side, along] of [[1, e1], [-1, e0]] as const) {
      const quadA = [p(mid - wide, foot - thick, along), p(mid, peak - thick, along), p(mid, peak, along), p(mid - wide, foot, along)]
      const quadB = [p(mid, peak - thick, along), p(mid + wide, foot - thick, along), p(mid + wide, foot, along), p(mid, peak, along)]
      for (const q of [quadA, quadB]) put(side > 0 ? q : q.slice().reverse(), trim, 'trim')
    }
    put([p(mid - wide, foot - thick, e0), p(mid - wide, foot - thick, e1), p(mid - wide, foot, e1), p(mid - wide, foot, e0)], trim, 'trim')
    put([p(mid + wide, foot - thick, e1), p(mid + wide, foot - thick, e0), p(mid + wide, foot, e0), p(mid + wide, foot, e1)], trim, 'trim')
    if (!wall) return
    const [w0, w1] = alongD ? [d0, d1] : [s0, s1]
    put([p(lo, y, w1), p(hi, y, w1), p(mid, y + rise, w1)], wallColor ?? color, wall)
    put([p(hi, y, w0), p(lo, y, w0), p(mid, y + rise, w0)], wallColor ?? color, wall)
  }

  /** A post, turret or cone. */
  round(skin: SkinName, s: number, d: number, y0: number, y1: number, r0: number, r1: number, color: THREE.Color, sides = 8, cap = true): void {
    const at = (i: number, r: number, y: number): P => {
      const t = (i / sides) * Math.PI * 2
      return [s + Math.sin(t) * r, y, d + Math.cos(t) * r]
    }
    for (let i = 0; i < sides; i++) {
      if (r1 > 0.001) this.face(skin, [at(i, r0, y0), at(i + 1, r0, y0), at(i + 1, r1, y1), at(i, r1, y1)], color)
      else this.face(skin, [at(i, r0, y0), at(i + 1, r0, y0), [s, y1, d]], color)
    }
    if (cap && r1 > 0.001) this.face(skin, Array.from({ length: sides }, (_, i) => at(i, r1, y1)), color)
  }

  /** One smooth body cast through rings, from the foot up or from a shoulder out: middle, then half as wide and half as deep. */
  cast(skin: SkinName, rings: [s: number, y: number, d: number, wide: number, deep: number][], color: THREE.Color, sides = 14): void {
    const { a, b, n } = this
    const at = (k: number, i: number): THREE.Vector3 => {
      const [s, y, d, wide, deep] = rings[k]
      const t = (i / sides) * Math.PI * 2
      return new THREE.Vector3(s + Math.sin(t) * wide, y, d + Math.cos(t) * deep)
    }
    const put = (k: number, i: number) => {
      const p = at(k, i)
      a.subVectors(at(k, i + 1), at(k, i - 1))
      b.subVectors(at(Math.min(rings.length - 1, k + 1), i), at(Math.max(0, k - 1), i))
      n.crossVectors(a, b).normalize()
      const [x, y, z] = this.world([p.x, p.y, p.z])
      this.skins[skin].vertex(x, y, z, this.ux * n.x + this.nx * n.z, n.y, this.uz * n.x + this.nz * n.z, (i / sides) * UV, p.y * UV, color)
    }
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < sides; i++) for (const [u, v] of [[k, i], [k, i + 1], [k + 1, i + 1], [k, i], [k + 1, i + 1], [k + 1, i]]) put(u, v)
    }
  }

  /** A straight bar between two points, square in section. */
  bar(skin: SkinName, p: P, q: P, t: number, color: THREE.Color): void {
    const dir = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    const len = dir.length()
    if (len < 0.01) return
    dir.divideScalar(len)
    const side = new THREE.Vector3(-dir.z, 0, dir.x)
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
    side.normalize()
    const lift = new THREE.Vector3().crossVectors(side, dir).normalize()
    const at = (o: P, a: number, b: number): P => [o[0] + (side.x * a + lift.x * b) * t, o[1] + (side.y * a + lift.y * b) * t, o[2] + (side.z * a + lift.z * b) * t]
    const ring: [number, number][] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = ring[i]
      const [a1, b1] = ring[(i + 1) % 4]
      this.face(skin, [at(p, a1, b1), at(p, a0, b0), at(q, a0, b0), at(q, a1, b1)], color)
    }
    this.face(skin, ring.map(([a, b]) => at(q, a, b)).reverse(), color)
    this.face(skin, ring.map(([a, b]) => at(p, a, b)), color)
  }

  /** A sloped cloth awning with a valance. Give a second colour for stripes. */
  awning(s0: number, s1: number, yTop: number, drop: number, reach: number, d: number, color: THREE.Color, stripe?: THREE.Color): void {
    const n = stripe ? Math.max(2, Math.round((s1 - s0) / 0.42)) : 1
    const low = yTop - drop
    for (let i = 0; i < n; i++) {
      const a = s0 + ((s1 - s0) * i) / n
      const b = s0 + ((s1 - s0) * (i + 1)) / n
      const c = stripe && i % 2 ? stripe : color
      const hem = c.clone().multiplyScalar(0.86)
      this.face('cloth', [[a, low, d + reach], [b, low, d + reach], [b, yTop, d + 0.05], [a, yTop, d + 0.05]], c)
      this.face('cloth', [[a, low - 0.24, d + reach], [b, low - 0.24, d + reach], [b, low, d + reach], [a, low, d + reach]], hem)
      this.face('cloth', [[a, yTop - 0.02, d + 0.05], [b, yTop - 0.02, d + 0.05], [b, low - 0.02, d + reach], [a, low - 0.02, d + reach]], c.clone().multiplyScalar(0.45))
    }
    const end = color.clone().multiplyScalar(0.8)
    this.face('cloth', [[s0, low, d], [s0, low, d + reach], [s0, yTop, d]], end)
    this.face('cloth', [[s1, low, d + reach], [s1, low, d], [s1, yTop, d]], end)
  }

  /** Half a dome of cloth over a door or a shop window. */
  dome(s0: number, s1: number, y0: number, rise: number, reach: number, d: number, color: THREE.Color): void {
    const mid = (s0 + s1) / 2
    const half = (s1 - s0) / 2
    const at = (i: number, j: number): P => {
      const t = Math.PI * (i / 8)
      const e = (Math.PI / 2) * (j / 4)
      return [mid - Math.cos(t) * half * Math.cos(e), y0 + Math.sin(e) * rise, d + Math.sin(t) * reach * Math.cos(e)]
    }
    for (let j = 0; j < 4; j++) for (let i = 0; i < 8; i++) this.face('cloth', [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], i % 2 ? color : color.clone().multiplyScalar(0.92))
    for (let i = 0; i < 8; i++) {
      const [a, b] = [at(i, 0), at(i + 1, 0)]
      this.face('cloth', [[a[0], y0 - 0.22, a[2]], [b[0], y0 - 0.22, b[2]], b, a], color.clone().multiplyScalar(0.84))
    }
  }
}

function rim(h: Hole): [number, number][] {
  if (!h.arch) return [[h.a, h.y0], [h.a, h.y1], [h.b, h.y1], [h.b, h.y0]]
  const mid = (h.a + h.b) / 2
  const r = (h.b - h.a) / 2
  const spring = h.y1 - r
  const pts: [number, number][] = [[h.b, h.y0], [h.a, h.y0]]
  for (let i = 0; i <= 12; i++) {
    const t = Math.PI * (1 - i / 12)
    pts.push([mid + Math.cos(t) * r, spring + Math.sin(t) * r])
  }
  return pts
}

/** The outline of a plain rectangular wall. */
export const rect = (s0: number, s1: number, y0: number, y1: number): [number, number][] => [[s0, y0], [s1, y0], [s1, y1], [s0, y1]]
