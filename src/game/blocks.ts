import { inDowntown } from './downtown.ts'
import { Frame, type SkinName } from './kit.ts'
import { hex, type Site } from './site.ts'
import { hash01 } from './math.ts'

export type WallSkin = Extract<SkinName, 'stucco' | 'brick' | 'siding' | 'shingle' | 'stone'>

/** How one downtown building is dressed. */
export interface Look {
  skin: WallSkin
  wall: number
  /** Street level, where a shop is often a second colour. */
  base: number
  trim: number
  /** Awning cloth, and a second colour when it is striped. */
  cloth: number
  stripe?: number
  roof: number
  /** `skirt` is a band of tile or shingle round a flat roof, `hip` a full roof on a four-sided plan. */
  top: 'flat' | 'skirt' | 'hip'
  cover: Extract<SkinName, 'tile' | 'shingle' | 'seam'>
  stories?: 1 | 2 | 3
  /** White boxes of red flowers under the upstairs windows. */
  flowers?: boolean
}

interface Known extends Partial<Look> {
  x: number
  z: number
}

const CLAY = 0x96573f
const SLATE = 0x6b665f
const OCHRE = 0xdfb676

/** La Fiesta Square: warm yellow stucco, white boxes of red flowers, red awnings. */
const FIESTA: Partial<Look> = { skin: 'stucco', wall: OCHRE, base: 0xd0a566, trim: 0xf3e6c8, cloth: 0xa52a26, roof: CLAY, top: 'skirt', cover: 'tile', stories: 2, flowers: true }
/** The Clocktower shops: greige shingle, white trim, dark cornice. */
const CLOCK: Partial<Look> = { skin: 'shingle', wall: 0xb7ab98, base: 0xc4b9a6, trim: 0xf4f0e6, roof: 0x4b4844, top: 'skirt', cover: 'shingle', stories: 2 }

/**
 * Buildings whose real fronts we have looked at in photographs, by the middle of their map outline.
 * Everything not listed here gets a finish from the town's usual palette, which is a guess.
 */
const KNOWN: Known[] = [
  { x: 438.1, z: -406.9, ...FIESTA },
  { x: 440, z: -387.7, ...FIESTA },
  { x: 449.4, z: -403.8, skin: 'stucco', wall: 0xefe7d6, base: 0xe4dac6, trim: 0xffffff, cloth: 0x2d5743, stripe: 0xeee6d2, top: 'flat', stories: 2 },
  { x: 458.2, z: -405.6, skin: 'stucco', wall: 0xf1ebdd, base: 0xd9d0bf, trim: 0xffffff, cloth: 0x26282a, top: 'flat', stories: 1 },
  { x: 506, z: -359.4, ...FIESTA, wall: 0xd9b986, cloth: 0x25375c, roof: 0x77736d, cover: 'shingle', flowers: false },
  { x: 286.5, z: -365, ...CLOCK, cloth: 0x232323 },
  { x: 261.9, z: -372.3, ...CLOCK, wall: 0xc2b6a2, cloth: 0x8f2b28 },
  { x: 251.3, z: -368.3, ...CLOCK, cloth: 0x2a4168 },
  { x: 630.1, z: -437, skin: 'stucco', wall: 0xf3efe6, base: 0xe6e0d3, trim: 0xffffff, cloth: 0x33403c, top: 'flat', stories: 1 },
]

/** Finishes seen up and down the boulevard, weighted by how often they turn up. */
const USUAL: [number, Partial<Look>][] = [
  [3, { skin: 'stucco', wall: 0xe3d2b0, base: 0xc8b391, trim: 0xf6efdf, roof: CLAY, top: 'skirt', cover: 'tile' }],
  [3, { skin: 'stucco', wall: 0xd9b98a, base: 0xb99667, trim: 0xf3e6cb, roof: CLAY, top: 'skirt', cover: 'tile' }],
  [2, { skin: 'stucco', wall: 0xeee7d8, base: 0xcfc4ae, trim: 0xffffff, roof: 0x9c978e, top: 'flat', cover: 'tile' }],
  [2, { skin: 'stucco', wall: 0xb9ab96, base: 0x94836c, trim: 0xefe7d6, roof: 0x9c978e, top: 'flat', cover: 'tile' }],
  [2, { skin: 'shingle', wall: 0xa99a84, base: 0xbdb09c, trim: 0xf2ecdf, roof: SLATE, top: 'skirt', cover: 'shingle' }],
  [2, { skin: 'shingle', wall: 0x83684f, base: 0x9b8164, trim: 0xece2cf, roof: 0x55504a, top: 'hip', cover: 'shingle' }],
  [2, { skin: 'brick', wall: 0xa5634a, base: 0x8b4f3a, trim: 0xe9dfcb, roof: 0x9c978e, top: 'flat', cover: 'tile' }],
  [1, { skin: 'brick', wall: 0xe2dacb, base: 0xcfc5b4, trim: 0xffffff, roof: 0x9c978e, top: 'flat', cover: 'tile' }],
  [2, { skin: 'siding', wall: 0xcfc6b4, base: 0xb5a68e, trim: 0xf6f1e6, roof: SLATE, top: 'hip', cover: 'shingle' }],
  [1, { skin: 'siding', wall: 0x7c8a80, base: 0x66746b, trim: 0xefe9db, roof: 0x55504a, top: 'skirt', cover: 'shingle' }],
]
const TOTAL = USUAL.reduce((sum, [share]) => sum + share, 0)
const CLOTH = [0x8f2b28, 0x2d5743, 0x25375c, 0x26282a, 0x6d5a33, 0x7a3e24]

export function lookFor(x: number, z: number, salt: number): Look | null {
  if (!inDowntown(x, z)) return null
  const known = KNOWN.find((item) => Math.hypot(item.x - x, item.z - z) < 1.5)
  let pick = hash01(salt + 31) * TOTAL
  const usual = USUAL.find(([share]) => (pick -= share) <= 0)?.[1] ?? USUAL[0][1]
  const cloth = CLOTH[Math.floor(hash01(salt + 7) * CLOTH.length) % CLOTH.length]
  const striped = hash01(salt + 17) > 0.72
  const base: Look = { skin: 'stucco', wall: 0xe3d2b0, base: 0xc8b391, trim: 0xf6efdf, roof: 0x9c978e, top: 'flat', cover: 'tile', cloth, stripe: striped ? 0xefe7d3 : undefined }
  if (!known) return { ...base, ...usual }
  return { ...base, stripe: undefined, ...known }
}

/**
 * A band of roof leaning out from the top of the walls, mitred at every corner. `poly` may run
 * either way round.
 */
export function skirtRoof(site: Pick<Site, 'skins'>, poly: number[], yTop: number, look: Look): void {
  const n = poly.length / 2
  let area = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    area += poly[i * 2] * poly[j * 2 + 1] - poly[j * 2] * poly[i * 2 + 1]
  }
  // Seen from outside, every wall runs left to right.
  const pts = Array.from({ length: n }, (_, i) => (area > 0 ? n - 1 - i : i)).map((i) => [poly[i * 2], poly[i * 2 + 1]])
  const [reach, drop, rise] = [0.75, 0.55, 0.62]
  const roof = hex(look.roof)
  const trim = hex(look.trim)
  const turnAt = (i: number) => {
    const [a, b, c] = [pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n]]
    const u = [b[0] - a[0], b[1] - a[1]]
    const v = [c[0] - b[0], c[1] - b[1]]
    // Positive where the wall turns away from you, an outside corner.
    const t = Math.atan2(-(u[0] * v[1] - u[1] * v[0]), u[0] * v[0] + u[1] * v[1])
    return Math.max(-1.2, Math.min(1.2, Math.tan(Math.max(-1.7, Math.min(1.7, t)) / 2)))
  }
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 0.4) continue
    const f = new Frame(site.skins, a[0], a[1], (b[0] - a[0]) / len, (b[1] - a[1]) / len, yTop)
    const [k0, k1] = [turnAt(i), turnAt((i + 1) % n)]
    const lo = (d: number, y: number): [number, number, number][] => [[-k0 * d, y, d], [len + k1 * d, y, d]]
    const [p, q] = lo(reach, -drop)
    const [r, s] = lo(-0.35, rise)
    f.face(look.cover, [p, q, s, r], roof)
    const [t, u] = lo(-0.55, rise)
    f.face('trim', [r, s, u, t], roof)
    const [p1, q1] = lo(reach, -drop - 0.16)
    f.face('trim', [p1, q1, q, p], trim)
    const [w0, w1] = lo(0, -drop - 0.16)
    f.face('trim', [w0, w1, q1, p1], hex(look.trim, 0.6))
  }
}

/** A full hipped roof, for a plan with four sides. Returns false when the plan is anything else. */
export function hipRoof(site: Pick<Site, 'skins'>, poly: number[], yTop: number, look: Look): boolean {
  if (poly.length !== 8) return false
  const e = [0, 1, 2, 3].map((i) => {
    const j = (i + 1) % 4
    return [poly[j * 2] - poly[i * 2], poly[j * 2 + 1] - poly[i * 2 + 1]]
  })
  const len = e.map(([x, z]) => Math.hypot(x, z))
  const square = Math.abs(e[0][0] * e[1][0] + e[0][1] * e[1][1]) / (len[0] * len[1] || 1)
  if (square > 0.16 || Math.abs(len[0] - len[2]) > 1.2 || Math.abs(len[1] - len[3]) > 1.2 || Math.min(len[0], len[1]) > 22) return false
  const back = e[0][0] * e[1][1] - e[0][1] * e[1][0] > 0
  // Stand on whichever end of the first wall is its left as you face it.
  const at = back ? 2 : 0
  const dir = back ? -1 : 1
  const f = new Frame(site.skins, poly[at], poly[at + 1], (dir * e[0][0]) / len[0], (dir * e[0][1]) / len[0], yTop)
  const rise = Math.min(3.4, Math.min(len[0], len[1]) * 0.22)
  f.hip(look.cover, 0, len[0], -len[1], 0, -0.1, rise, hex(look.roof), { over: 0.7, trim: hex(look.trim), eave: 0.2 })
  return true
}

/** Shops the map leaves out, from La Fiesta Square's own leasing pages. Which door is whose is approximate. */
export const TENANTS: [string, number, number][] = [
  ['Bluemercury', 441, -417],
  ["J. McLaughlin", 448.5, -418],
  ["Chico's", 456, -419],
  ['Papillon Coffee & Tea', 432, -404],
  ['SLIVER Pizzeria', 526, -372],
  ['The Shade Store', 527, -350],
  ['Sharp Bicycle', 490, -371],
  ['Lafayette Scoop', 434, -392],
  ['Solano Jewelers', 527, -362],
  ['StretchLab', 294, -391],
  ['Vintage Vida', 272, -387],
  ['Level Up', 260, -386],
]
