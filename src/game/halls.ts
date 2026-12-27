import type { Look } from './blocks.ts'
import type { Front } from './facades.ts'
import { HIGHLANDS, raiseHighlands } from './highlands.ts'
import { Frame, type Skins } from './kit.ts'
import { place } from './massing.ts'
import { hash01 } from './math.ts'
import { coverOf, raiseShop, type ShopRow } from './shops.ts'
import { SANS, SERIF, frontage, hex, words, write, type Site } from './site.ts'

/**
 * Everything outside downtown that is not a house: the boulevard's two ends, the hotel, schools,
 * churches, garages, offices and flats. Plans, heights and roofs are measured (scripts/roofs/halls.txt
 * and bake_halls.py). Walls can't be seen from the air, so their colours and windows are chosen here
 * by what a place is; only the names are known.
 */
export interface HallRow extends ShopRow {
  look: string
  /** Names on the front. */
  signs?: string[]
}

type Near = (x: number, z: number, max?: number) => { x: number; z: number; dx: number; dz: number; w: number } | null
export interface Roads {
  /** Any paving a car can use, car parks and drives included. */
  any: Near
  /** Streets with an address. */
  street: Near
  /** Whether there is asphalt at a place, or null where the streets may not have come yet. */
  asphalt(x: number, z: number): boolean | null
  /** Whether people walk there. */
  path(x: number, z: number): boolean
  /** The signs by the kerb so far, so that neighbours keep theirs apart. */
  signs: [number, number][]
}

type Finish = Partial<Look>

const GLASS_DARK = 0x2b2f33
const WHITE = 0xf6f2e8
/** Windows all round, for a building with no back. */
const ALL: [number, number][] = Array.from({ length: 8 }, (_, i) => [Math.sin((i * Math.PI) / 4), Math.cos((i * Math.PI) / 4)])

const STUCCO: Finish = { skin: 'stucco', wall: 0xe3d5ba, base: 0xc7b492, trim: 0xf6efdf }

/** One finish, or several that take turns. `cloth: 0` is a building with no shops. */
const LOOKS: Record<string, Finish[]> = {
  // Kinds of building.
  shops: [
    { ...STUCCO, cloth: 0x2d5743 },
    { skin: 'stucco', wall: 0xd7c0a0, base: 0xa98f6d, trim: 0xf3e6cb, cloth: 0x7a2f28 },
    { skin: 'siding', wall: 0xc9c3b2, base: 0x9d9583, trim: WHITE, cloth: 0x25375c },
    { skin: 'brick', wall: 0xa5634a, base: 0x8b4f3a, trim: 0xe9dfcb, cloth: 0x26282a },
    { skin: 'stucco', wall: 0xeee8dc, base: 0x8c9a94, trim: WHITE, cloth: 0x3f5a68 },
    { skin: 'shingle', wall: 0x9b8468, base: 0x7b6650, trim: 0xf0e6d2, cloth: 0x5a4030 },
  ],
  garage: [
    { skin: 'stucco', wall: 0xe9e4d8, base: 0x4a5a6c, trim: 0xf7f3ea, cloth: 0x2f4a6b, garage: 0xd8dcdc, cover: 'seam' },
    { skin: 'brick', wall: 0xb0705a, base: 0x7c4636, trim: 0xece2d0, cloth: 0x2b2b2b, garage: 0xe9e6dd, cover: 'seam' },
    { skin: 'siding', wall: 0xb9beb8, base: 0x6d7571, trim: 0xf2f0e8, cloth: 0x7a2f28, garage: 0x8d9a9c, cover: 'seam' },
    { skin: 'stucco', wall: 0xd8c39a, base: 0x9a7f57, trim: 0xf3e6cb, cloth: 0x2d5743, garage: 0xb8b2a4, cover: 'seam' },
  ],
  office: [
    { skin: 'stucco', wall: 0xdccfb8, base: 0xa89778, trim: 0xf3eada, sash: GLASS_DARK, cloth: 0, ribbon: true },
    { skin: 'brick', wall: 0x96604b, base: 0x7b4b3a, trim: 0xe2d7c3, sash: GLASS_DARK, cloth: 0, ribbon: true },
    { skin: 'shingle', wall: 0x7d6650, base: 0x665240, trim: 0xe8dcc6, cloth: 0 },
    { skin: 'stucco', wall: 0xc6bba7, base: 0x8e826c, trim: 0x5b4c3d, sash: 0x4a3d31, cloth: 0, ribbon: true },
  ],
  glass: [
    { skin: 'stucco', wall: 0xcfc6b6, base: 0x8d8577, trim: 0xe8e2d5, sash: 0x24282b, cloth: 0, ribbon: true },
    { skin: 'stucco', wall: 0xb6a68e, base: 0x877963, foot: 'stone', trim: 0xe0d6c3, sash: 0x24282b, cloth: 0, ribbon: true },
    { skin: 'brick', wall: 0xa66f58, base: 0x85543f, trim: 0xd9ccb8, sash: 0x24282b, cloth: 0, ribbon: true },
  ],
  clinic: [{ skin: 'stucco', wall: 0xe8e0d0, base: 0xb7a88c, trim: WHITE, cloth: 0, ribbon: true }],
  flats: [
    { skin: 'siding', wall: 0xbfb49e, base: 0x9d9179, trim: WHITE, cloth: 0, faces: ALL },
    { skin: 'stucco', wall: 0xd9bd92, base: 0xb4976c, trim: 0xf6ead2, cloth: 0, faces: ALL },
    { skin: 'shingle', wall: 0x8d745a, base: 0x745e48, trim: 0xeee3ce, cloth: 0, faces: ALL },
    { skin: 'siding', wall: 0x8b988f, base: 0x6f7c73, trim: 0xf1ecdf, cloth: 0, faces: ALL },
    { skin: 'stucco', wall: 0xe8dfcc, base: 0xc4b497, trim: 0x7c5d45, sash: 0x5a4433, cloth: 0, faces: ALL },
  ],
  clay: [{ skin: 'stucco', wall: 0xf0e4ca, base: 0xd6bd92, trim: 0xf8efdc, cloth: 0x7a2f28, cover: 'tile', roof: 0xb0705a }],
  brown: [{ skin: 'shingle', wall: 0x7b5f47, base: 0x634a36, trim: 0xe9dcc3, cloth: 0x2d5743 }],
  tan: [{ skin: 'stucco', wall: 0xd8c6a4, base: 0xb39d77, trim: 0xf3e8d2, cloth: 0 }],

  // The west end.
  nursery: [{ skin: 'siding', wall: 0x7a4f36, base: 0x5d3b28, trim: 0xf0e6d0, cloth: 0x2f6b3f, cover: 'seam', roof: 0x6f8a72 }],
  oakwood: [{ skin: 'stucco', wall: 0xcfb58d, base: 0x9a8468, foot: 'stone', trim: 0xf1e5cc, sash: 0x3c3128, cloth: 0, ribbon: true }],
  bentley: [{ skin: 'stucco', wall: 0xefe8d8, base: 0x2d4a78, trim: WHITE, sash: 0x2d4a78, cloth: 0, ribbon: true }],
  temple: [{ skin: 'stucco', wall: 0xe9dfca, base: 0x8a6a4c, foot: 'stone', trim: 0x6b4d36, sash: 0x4a3626, cloth: 0, ribbon: true }],
  barn: [{ skin: 'siding', wall: 0x9b3d30, base: 0x7e3026, trim: WHITE, cloth: 0, cover: 'seam', roof: 0x8d9490, garage: 0xf0ebdd, faces: [[0, 1]] }],
  veterans: [{ skin: 'stucco', wall: 0xe5d6b6, base: 0x9c8d76, foot: 'stone', trim: 0xf8f2e4, sash: 0x3a4a5c, cloth: 0 }],

  visitors: [{ skin: 'siding', wall: 0x8d5e3c, base: 0x6d5a45, foot: 'stone', trim: 0xe9dcc3, sash: 0x3f3228, cloth: 0 }],

  // Between downtown and the reservoir.
  trader: [{ skin: 'stucco', wall: 0xe2cfa9, base: 0xa7744d, foot: 'brick', trim: 0xf6ead0, cloth: 0xa8282a }],
  post: [{ skin: 'stucco', wall: 0xe5dcc8, base: 0x8f5f49, foot: 'brick', trim: 0xf3ecdc, sash: 0x3a4654, cloth: 0x2c4a7c }],
  center: [{ skin: 'stucco', wall: 0xe8d7b4, base: 0xc3a87b, trim: 0xf6ecd6, cloth: 0xa03028 }],
  cvs: [{ skin: 'stucco', wall: 0xe9dcc2, base: 0xb79d78, trim: 0xf7efdd, cloth: 0xb0b4b0 }],
  bank: [{ skin: 'brick', wall: 0xa15f47, base: 0x84492f, trim: 0xefe3cc, sash: GLASS_DARK, cloth: 0x7d1f22 }],

  // The east end.
  chapel: [{ skin: 'stucco', wall: 0xece2cd, base: 0xa7977b, foot: 'stone', trim: 0x6d5a45, cloth: 0, ribbon: true }],
  barbecue: [{ skin: 'siding', wall: 0x3f3a36, base: 0x7a4a34, foot: 'brick', trim: 0xd9c7a4, sash: 0x1f1d1b, cloth: 0x7a2f28, cover: 'seam', roof: 0x55524e }],
  mill: [{ skin: 'siding', wall: 0x93432f, base: 0x6f3223, trim: 0xf2e6cc, cloth: 0x2b2b2b, cover: 'seam', roof: 0x8b8f8c }],
  jack: [{ skin: 'stucco', wall: 0xe6d3b2, base: 0x5b3b2c, foot: 'stone', trim: 0x5b3b2c, sash: 0x2b2522, cloth: 0xc3252d }],
  pool: [{ skin: 'stucco', wall: 0xeef0ec, base: 0x2f7fb0, trim: 0x2f7fb0, cloth: 0x2f7fb0 }],
  bikes: [{ skin: 'brick', wall: 0xaa5a42, base: 0x26282a, trim: 0xf1e6d0, sash: 0x1f2123, cloth: 0xd08a1f }],
  lube: [{ skin: 'stucco', wall: 0xf1ece0, base: 0x7a1f28, trim: 0x7a1f28, cloth: 0x7a1f28, garage: 0xe4e6e4 }],
  shell: [{ skin: 'stucco', wall: 0xf2efe6, base: 0xd8d2c4, trim: 0xe9b928, sash: GLASS_DARK, cloth: 0xc9282d }],
  fire: [{ skin: 'brick', wall: 0xa4553f, base: 0x86422f, trim: 0xf3ead8, cloth: 0xa3201f, garage: 0xb3231f }],
  starbucks: [{ skin: 'siding', wall: 0x8b7a63, base: 0x5b4b3b, foot: 'stone', trim: 0xefe6d3, sash: 0x24282b, cloth: 0x1e5b41 }],
  eleven: [{ skin: 'brick', wall: 0xb5856a, base: 0x94664e, trim: 0xf4efe4, sash: 0x2c5b41, cloth: 0x2c6b49 }],
  cantina: [{ skin: 'stucco', wall: 0xe59a55, base: 0xa8452f, trim: 0xf9e7c2, sash: 0x2b6d74, cloth: 0x2b6d74, stripe: 0xf6e3b8, cover: 'tile', roof: 0xb0643f }],
  wash: [{ skin: 'stucco', wall: 0xf0efe9, base: 0x2b6fb3, trim: 0x2b6fb3, cloth: 0x2b6fb3, garage: 0x6fa9d6 }],
  tires: [{ skin: 'stucco', wall: 0xf3f0e8, base: 0xb3252a, trim: 0xb3252a, cloth: 0xb3252a, garage: 0xe6e6e2 }],
  ace: [{ skin: 'stucco', wall: 0xf0eadc, base: 0x9d9484, trim: 0xc7242b, sash: GLASS_DARK, cloth: 0xc7242b }],
  hotel: [{ skin: 'stucco', wall: 0xeadfc4, base: 0xdccda9, trim: 0xf9f4e6, sash: 0x4b5f55, cloth: 0, cover: 'shingle', roof: 0x76837a, faces: ALL }],
  brant: [{ skin: 'stucco', wall: 0xe9e4d8, base: 0x6b5545, foot: 'brick', trim: 0x4a4540, sash: 0x24282b, cloth: 0, faces: ALL }],
  storage: [{ skin: 'stucco', wall: 0xe9e1d0, base: 0xc9bfa9, trim: 0xf3eee1, cloth: 0xe06a24, garage: 0xe06a24, cover: 'seam', roof: 0x2f7f7a, faces: ALL }],

  // Churches.
  saints: [{ skin: 'brick', wall: 0xb98a6d, base: 0x9b6e54, trim: 0xf5efe2, sash: 0xf5efe2, cloth: 0 }],
  lutheran: [{ skin: 'shingle', wall: 0x8a6a4d, base: 0x9a8a72, foot: 'stone', trim: 0xefe4cd, cloth: 0 }],
  white: [{ skin: 'siding', wall: 0xf4f0e6, base: 0xd9d2c2, trim: WHITE, cloth: 0 }],
  perpetua: [{ skin: 'stucco', wall: 0xf0e6d2, base: 0xc8b38f, trim: 0x8a5a3f, sash: 0x5d3e2c, cloth: 0, cover: 'tile' }],

  // Schools: one colour to a campus, so you know which one you are in.
  lafayette: [{ skin: 'stucco', wall: 0xf0e2bf, base: 0x7fa3a3, trim: 0x3f7f86, sash: 0x2f5f66, cloth: 0, ribbon: true }],
  stanley: [{ skin: 'stucco', wall: 0xdfcba6, base: 0xa07b6b, trim: 0xf6ecd6, sash: 0x6e3536, cloth: 0, ribbon: true, cover: 'seam' }],
  springhill: [{ skin: 'stucco', wall: 0xd9d2c2, base: 0x87a083, trim: 0x3f7a4c, sash: 0x3f7a4c, cloth: 0, ribbon: true }],
  happy: [{ skin: 'siding', wall: 0xe7ddc8, base: 0xc08a63, trim: WHITE, sash: 0x8a4526, cloth: 0, ribbon: true }],
  acalanes: [{ skin: 'stucco', wall: 0xf3f0e8, base: 0x7d8ba5, trim: 0x34507f, sash: 0x2c3f66, cloth: 0, ribbon: true }],
}

/** Paper and ink of names that wear the same colours everywhere. Only the words: no logos. */
const INK: Record<string, [paper: string | null, ink: string]> = {
  'Trader Joe’s': [null, '#b3201f'],
  'CVS Pharmacy': [null, '#cc1f26'],
  'Diablo Foods': ['#f5ecd6', '#7a1f1f'],
  'Wells Fargo': ['#b41e26', '#f7d04a'],
  'U.S. Post Office': ['#f4f2ec', '#25437c'],
  'Post Office Annex': ['#f4f2ec', '#25437c'],
  'Johnny’s Donuts': ['#f6e7ec', '#b0346a'],
  Verizon: ['#1b1b1b', '#f4f4f4'],
  'Jack in the Box': ['#c3252d', '#ffffff'],
  'Jiffy Lube': ['#7a1f28', '#f7f2e6'],
  'U-Haul': ['#e06a24', '#ffffff'],
  Shell: ['#f1c22c', '#c9282d'],
  Starbucks: ['#1e5b41', '#ffffff'],
  '7-Eleven': ['#f7f5ee', '#2c6b49'],
  'Big O Tires': ['#b3252a', '#ffffff'],
  Subway: ['#1f6a43', '#f3cf2e'],
  'Lafayette Ace Hardware': [null, '#c7242b'],
  'Leslie’s Pool Supplies': ['#2f7fb0', '#ffffff'],
  'Lafayette Car Wash': ['#2b6fb3', '#ffffff'],
  'Public Storage': ['#e06a24', '#ffffff'],
  'El Charro': ['#a8452f', '#f9e7c2'],
  'Hank & Frank Bicycles': ['#26282a', '#f0a32c'],
  'State Farm': ['#c3252d', '#ffffff'],
  'Orchard Nursery': ['#2f5a38', '#f4ead0'],
}
const SHOP_INK: [string, string][] = [['#1f2a2c', '#f4efe2'], ['#f3eee0', '#23282b'], ['#24443a', '#f1e7c9'], ['#6a2622', '#f6ecd9'], ['#22344f', '#f2f0ea'], ['#efe6d2', '#6a2a20'], ['#3a332c', '#e9c77c']]

const saltOf = (row: ShopRow) => Math.abs(Math.round(row.x * 10) * 31 + Math.round(row.z * 10)) % 99991

function lookOf(row: HallRow, salt: number): Look {
  const list = LOOKS[row.look] ?? LOOKS.shops
  const roof = coverOf(row)
  return { skin: 'stucco', wall: 0xe3d5ba, base: 0xc7b492, trim: 0xf6efdf, cloth: 0, cover: roof === 'shingle' ? 'shingle' : 'tile', ...list[Math.floor(hash01(salt + 3) * list.length) % list.length] }
}

/** The side of a building, square to its walls, that looks most nearly at the street. */
function streetSide(row: ShopRow, { street }: Roads): [number, number] | null {
  const at = street(row.x, row.z, 95)
  if (!at) return null
  let best: [number, number] | null = null
  let most = -Infinity
  const [ox, oz] = place(row, 0, 0)
  for (const [u, v] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const [x, z] = place(row, u, v)
    const facing = (x - ox) * (at.x - row.x) + (z - oz) * (at.z - row.z)
    if (facing > most) [most, best] = [facing, [x - ox, z - oz]]
  }
  return best
}

/** Builds one of them. `glazing` takes the parts too fine to cast a shadow. */
export function raiseHall(site: Site, row: HallRow, glazing: Pick<Skins, 'trim' | 'glass' | 'cloth'>, roads: Roads): Front[] {
  if (row.look === 'solar') return sunRoof(site, row), []
  if (row.look.startsWith('cover')) return shelter(site, row, LOOKS[row.look.slice(6)]?.[0]), []
  if (row.look === 'tank') return tank(site, row), []
  if (HIGHLANDS.has(row.look)) return raiseHighlands(site, row, glazing, roads), []
  const salt = saltOf(row)
  const look = lookOf(row, salt)
  if (!look.faces) {
    const side = streetSide(row, roads)
    if (side) look.faces = [side]
  }
  const { fronts } = raiseShop(site, row, look, glazing, salt, (x, z) => roads.any(x, z, 40))
  if (row.signs) {
    // A building with no shops has its name by the kerb only, unless there is no room for a sign there.
    const stands = byKerb(site, row, !look.cloth, roads)
    if (look.cloth || !stands) hangNames(site, fronts, row.signs, look.faces?.[0])
  }
  return fronts
}

function inkOf(name: string): [string | null, string] {
  return INK[name] ?? SHOP_INK[Math.floor(hash01(name.length * 31 + name.charCodeAt(0) * 7 + name.charCodeAt(name.length - 1)) * SHOP_INK.length)]
}

/** Names in a row along the widest front that looks at the street, each over its own share of the windows. */
function hangNames(site: Site, fronts: Front[], names: string[], side?: [number, number]): void {
  const long = (f: Front) => Math.hypot(f.x2 - f.x1, f.z2 - f.z1)
  const worth = (f: Front) => long(f) * (side && f.nx * side[0] + f.nz * side[1] > 0.7 ? 3 : 1)
  const open = fronts.map((front) => ({ front, room: long(front) * 0.94, names: [] as string[] }))
  open.sort((a, b) => worth(b.front) - worth(a.front))
  for (const name of names) {
    const need = Math.min(5, 1 + name.length * 0.3)
    const spot = open.find((item) => item.room > need) ?? open[0]
    if (!spot) return
    spot.names.push(name)
    spot.room -= need + 0.4
  }
  for (const { front, names: here } of open) {
    if (!here.length) continue
    const { f, w } = frontage(site, front.x1, front.z1, front.x2, front.z2)
    const floor = front.base - f.y
    const rise = front.top - front.base
    here.forEach((name, i) => {
      const share = w / here.length
      const mid = (i + 0.5) * share
      const [paper, ink] = inkOf(name)
      // The first name on a tall wall goes up large, where you read it from the road.
      const tall = rise > 5.2 ? Math.min(1.5, rise - 4.1) : Math.min(0.92, Math.max(0.6, rise - 2.6))
      const wide = Math.min(share * 0.92, Math.max(1.6, name.length * tall * 0.5 + tall * 0.8))
      const y = rise > 5.2 ? floor + 3.75 : front.signY - f.y - tall / 2 + 0.04
      const paint = words(name, paper ? { paper, ink, font: name.length % 3 ? SANS : SERIF, size: 0.62 } : { ink, font: SERIF, size: 0.86 })
      write(site, f, mid - wide / 2, mid + wide / 2, y, y + tall, paper ? 0.2 : 0.17, paint, 0.8, 72)
      if (paper) f.box('trim', mid - wide / 2 - 0.05, mid + wide / 2 + 0.05, y - 0.05, y + tall + 0.05, 0, 0.18, hex(0x3a3734), 'b')
    })
  }
}

/** Paper, ink and masonry of the signs that stand on their own. */
const STONES: Record<string, Stone> = {
  acalanes: { paper: '#24407f', ink: '#ffffff', body: 0xc9c2b2, cap: 0x24376e },
  stanley: { paper: '#6e2f33', ink: '#f6ecd6', skin: 'brick', body: 0xa5634a, cap: 0xe9dfcb },
  springhill: { paper: '#2f6b3f', ink: '#ffffff' },
  happy: { paper: '#f4ead2', ink: '#a5491f', skin: 'siding', body: 0x8a6844 },
  lafayette: { paper: '#2f6f78', ink: '#fdf3d6' },
  bentley: { paper: '#22386a', ink: '#ffffff' },
  brant: { paper: '#2b2d2c', ink: '#d9c08a', skin: 'brick', body: 0x6b5545 },
  oakwood: { paper: '#4a3626', ink: '#efdcae' },
}

/**
 * A sign by the kerb, square to the street so that drivers read it from both ways. Shops share a board
 * on posts, a line each; schools, churches and offices have a low one on masonry.
 */
function byKerb(site: Site, row: HallRow, low: boolean, { any, street, asphalt, path, signs }: Roads): boolean {
  const names = row.signs!.slice(0, 4)
  const at = street(row.x, row.z, 95)
  if (!at) return false
  const away = Math.hypot(row.x - at.x, row.z - at.z) || 1
  const [nx, nz] = [(row.x - at.x) / away, (row.z - at.z) / away]
  const longest = Math.max(...names.map((n) => n.length))
  const wide = low ? Math.min(4.2, 1.5 + longest * 0.13) : Math.min(3.4, 1.4 + longest * 0.11)
  const out = at.w / 2 + 2.3 + wide / 2
  // Along the kerb from the middle of the lot, to the first green spot that is not up against the building. On a narrow
  // strip the sign runs along the street. The asphalt of the lot will do if there is no green, as long as it is not in a
  // drive: the sign gets a small island there.
  const spots = [0, 0.5, 1, 1.5, 2, 3, 4, 5]
    .flatMap((back) => [0, 3, -3, 6, -6, 9, -9, 12, -12, 15, -15, 18, -18, 21, -21].map((slide) => [at.x + nx * (out + back) - nz * slide, at.z + nz * (out + back) + nx * slide]))
    .filter(([x, z]) => !inPlan(row, x, z, wide / 2 + 0.6) && signs.every(([sx, sz]) => Math.hypot(sx - x, sz - z) > 9))
  const clear = ([x, z]: number[], lane?: number) => {
    const near = any(x, z, 40)
    return !near || Math.hypot(near.x - x, near.z - z) > (lane ?? near.w / 2) + wide / 2 + 0.4
  }
  const lawn = ([x, z]: number[], ux: number, uz: number) =>
    [-1, 0, 1].every((s) =>
      [-0.4, 0.4].every((t) => {
        const [px, pz] = [x + ux * s * (wide / 2 + 0.1) - uz * t, z + uz * s * (wide / 2 + 0.1) + ux * t]
        return asphalt(px, pz) === false && !path(px, pz)
      }),
    )
  const green = (ux: number, uz: number) => spots.find((spot) => lawn(spot, ux, uz) && clear(spot, 1))
  const across = green(nx, nz)
  const along = across ? undefined : green(-nz, nx)
  const spot = across ?? along ?? spots.find((spot) => clear(spot))
  if (!spot) return false
  const [x, z] = spot
  const [ux, uz] = along ? [-nz, nx] : [nx, nz]
  signs.push([x, z])
  if (asphalt(x, z)) new Frame(site.skins, x, z, ux, uz, site.ground(x, z)).box('stucco', -wide / 2 - 0.9, wide / 2 + 0.9, -0.5, 0.15, -0.8, 0.8, hex(0xc6c0b4))
  if (low) signStone(site, x, z, ux, uz, names, { wide, ...STONES[row.look] })
  else tenants(site, x, z, ux, uz, names, wide)
  return true
}

function inPlan(row: ShopRow, x: number, z: number, pad: number): boolean {
  const [c, s] = [Math.cos(row.yaw), Math.sin(row.yaw)]
  const [u, v] = [c * (x - row.x) - s * (z - row.z), s * (x - row.x) + c * (z - row.z)]
  return row.wings.some(([x0, z0, x1, z1]) => u > x0 - pad && u < x1 + pad && v > z0 - pad && v < z1 + pad)
}

function tenants(site: Site, x: number, z: number, ux: number, uz: number, names: string[], wide: number): void {
  const f = new Frame(site.skins, x, z, ux, uz, site.ground(x, z))
  const line = names.length > 1 ? 0.58 : 0.95
  const [half, y0] = [wide / 2, names.length > 1 ? 1.25 : 1.9]
  const y1 = y0 + line * names.length
  const post = hex(0x4c4a45)
  for (const s of [-half - 0.08, half + 0.08]) f.box('trim', s - 0.09, s + 0.09, -0.6, y1 + 0.25, -0.09, 0.09, post)
  f.box('trim', -half, half, y0 - 0.08, y1 + 0.08, -0.08, 0.08, post, '')
  f.box('trim', -half - 0.3, half + 0.3, y1 + 0.25, y1 + 0.36, -0.2, 0.2, post, '')
  f.box('stone', -half - 0.3, half + 0.3, -0.6, 0.35, -0.3, 0.3, hex(0x9a8d78))
  names.forEach((name, i) => {
    const [paper, ink] = inkOf(name)
    const y = y1 - line * (i + 1)
    const panel = write(site, f, -half, half, y + 0.03, y + line - 0.03, 0.1, words(name, { paper: paper ?? '#f5efe0', ink, size: 0.6 }), 1, 80)
    write(site, f.at(0, 0, Math.PI), -half, half, y + 0.03, y + line - 0.03, 0.1, panel, 1)
  })
  site.block(f.plot(-half - 0.3, half + 0.3, -0.3, 0.3), f.y + y1)
}

interface Stone {
  wide?: number
  tall?: number
  paper?: string
  ink?: string
  font?: string
  skin?: 'stone' | 'brick' | 'stucco' | 'siding'
  body?: number
  cap?: number
  size?: number
}

/** A free-standing sign on a masonry base, lettered on both faces. It runs along (ux, uz) from its middle. */
export function signStone(site: Site, x: number, z: number, ux: number, uz: number, lines: string[], { wide = 3, tall = 0.62 * lines.length + 0.25, paper = '#efe6d2', ink = '#33291f', font = SERIF, skin = 'stone', body = 0x9a8d78, cap = 0x6d6252, size = 0.62 }: Stone = {}): Frame {
  const f = new Frame(site.skins, x, z, ux, uz, Math.max(site.ground(x - (ux * wide) / 2, z - (uz * wide) / 2), site.ground(x + (ux * wide) / 2, z + (uz * wide) / 2)))
  const half = wide / 2
  f.box(skin, -half - 0.25, half + 0.25, -0.7, 0.5, -0.28, 0.28, hex(body))
  f.box('trim', -half - 0.32, half + 0.32, 0.5, 0.6, -0.34, 0.34, hex(cap), '')
  f.box('trim', -half - 0.06, half + 0.06, 0.6, 0.6 + tall + 0.12, -0.14, 0.14, hex(cap), 'u')
  const panel = write(site, f, -half, half, 0.66, 0.66 + tall, 0.16, words(lines, { paper, ink, font, size }), 0.6, 80)
  write(site, f.at(0, 0, Math.PI), -half, half, 0.66, 0.66 + tall, 0.16, panel, 0.6)
  site.block(f.plot(-half - 0.25, half + 0.25, -0.28, 0.28), f.y + 1.2)
  return f
}

/** A flat roof on posts, over parked cars or the way from one classroom to the next. A school's wear its colour. */
function shelter(site: Site, row: ShopRow, { trim = 0xe6dccb, sash = 0x6d5d4c }: Finish = {}): void {
  const f = new Frame(site.skins, row.x, row.z, Math.cos(row.yaw), -Math.sin(row.yaw), row.y)
  const edge = hex(trim)
  const steel = hex(sash)
  row.wings.forEach(([x0, z0, x1, z1, eave, , , rgb], i) => {
    f.box('trim', x0, x1, eave - 0.26, eave, z0, z1, edge, 't')
    f.face('trim', [[x0, eave, z1], [x1, eave, z1], [x1, eave, z0], [x0, eave, z0]], hex(rgb))
    site.cover(f.plot(x0, x1, z0, z1), f.y + eave)
    const alongX = x1 - x0 > z1 - z0
    const [a, b, near, far] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1]
    const bays = Math.max(1, Math.round((b - a - 0.8) / 4.4))
    for (let k = 0; k <= bays; k++) {
      for (const across of [near + 0.35, far - 0.35]) {
        const along = a + 0.4 + ((b - a - 0.8) * k) / bays
        const [x, z] = alongX ? [along, across] : [across, along]
        // Where two roofs cross, the way between them stays open.
        if (row.wings.some((w, j) => j !== i && x > w[0] && x < w[2] && z > w[1] && z < w[3])) continue
        const foot = site.ground(...place(row, x, z)) - f.y
        f.box('trim', x - 0.06, x + 0.06, foot - 0.3, eave - 0.26, z - 0.06, z + 0.06, steel, 'tu')
      }
    }
  })
}

/** Solar panels over parked cars: thin tilted decks on a line of steel posts. */
function sunRoof(site: Site, row: ShopRow): void {
  const steel = hex(0xc9ccc9)
  const cell = hex(0x18233a)
  const line = hex(0x66728a)
  const f = new Frame(site.skins, row.x, row.z, Math.cos(row.yaw), -Math.sin(row.yaw), row.y)
  for (const [x0, z0, x1, z1, eave, slopes, pitch] of row.wings) {
    // Most tip one way, a few are level. 8 climbs from the left edge, 2 from the right, 1 from the front, 4 from the back.
    const y = (x: number, z: number) => eave + pitch * (slopes & 8 ? x - x0 : slopes & 2 ? x1 - x : slopes & 1 ? z1 - z : slopes & 4 ? z - z0 : 0)
    const deck = (a: number, b: number, c: number, d: number, up: number, thick: number, color: typeof steel) => {
      const p = (x: number, z: number, h: number): [number, number, number] => [x, y(x, z) + h, z]
      const [lo, hi] = [up, up + thick]
      f.face('trim', [p(a, d, hi), p(b, d, hi), p(b, c, hi), p(a, c, hi)], color)
      f.face('trim', [p(a, c, lo), p(b, c, lo), p(b, d, lo), p(a, d, lo)], steel)
      f.face('trim', [p(a, d, lo), p(b, d, lo), p(b, d, hi), p(a, d, hi)], steel)
      f.face('trim', [p(b, c, lo), p(a, c, lo), p(a, c, hi), p(b, c, hi)], steel)
      f.face('trim', [p(a, c, lo), p(a, d, lo), p(a, d, hi), p(a, c, hi)], steel)
      f.face('trim', [p(b, d, lo), p(b, c, lo), p(b, c, hi), p(b, d, hi)], steel)
    }
    deck(x0, x1, z0, z1, -0.12, 0.1, cell)
    const alongX = x1 - x0 > z1 - z0
    const [n, m] = [Math.round((x1 - x0) / 2), Math.round((z1 - z0) / 2)]
    for (let i = 1; i < n; i++) deck(x0 + ((x1 - x0) * i) / n - 0.03, x0 + ((x1 - x0) * i) / n + 0.03, z0, z1, -0.02, 0.012, line)
    for (let i = 1; i < m; i++) deck(x0, x1, z0 + ((z1 - z0) * i) / m - 0.03, z0 + ((z1 - z0) * i) / m + 0.03, -0.02, 0.012, line)
    const long = alongX ? x1 - x0 : z1 - z0
    const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2]
    site.cover(f.plot(x0, x1, z0, z1), f.y + y(cx, cz))
    // A post about every nine metres, on the line between two stalls.
    const posts = Math.max(1, Math.round(long / 9))
    const stalls = Math.max(1, Math.round(long / 2.6))
    for (let i = 0; i < posts; i++) {
      const at = (stalls * (i + 0.5)) / posts
      const t = long * ((at < stalls / 2 ? Math.floor(at) : Math.ceil(at)) / stalls - 0.5)
      const [x, z] = alongX ? [cx + t, cz] : [cx, cz + t]
      const top = y(x, z) - 0.14
      const [wx, wz] = place(row, x, z)
      const foot = site.ground(wx, wz) - f.y
      f.box('trim', x - 0.13, x + 0.13, foot - 0.4, top, z - 0.13, z + 0.13, steel)
      f.box('trim', x - 0.3, x + 0.3, foot - 0.4, foot + 0.7, z - 0.3, z + 0.3, hex(0xb9b5aa))
      site.block(f.plot(x - 0.3, x + 0.3, z - 0.3, z + 0.3), f.y + foot + 0.7)
      // One arm across under the deck, following its tilt.
      if (alongX) f.bar('trim', [x, y(x, z0 + 0.6) - 0.22, z0 + 0.6], [x, y(x, z1 - 0.6) - 0.22, z1 - 0.6], 0.2, steel)
      else f.bar('trim', [x0 + 0.6, y(x0 + 0.6, z) - 0.22, z], [x1 - 0.6, y(x1 - 0.6, z) - 0.22, z], 0.2, steel)
    }
  }
}

/** A covered reservoir: a round steel tank under a shallow cone. */
function tank(site: Site, row: ShopRow): void {
  const x0 = Math.min(...row.wings.map((w) => w[0]))
  const z0 = Math.min(...row.wings.map((w) => w[1]))
  const x1 = Math.max(...row.wings.map((w) => w[2]))
  const z1 = Math.max(...row.wings.map((w) => w[3]))
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2]
  const r = Math.min(x1 - x0, z1 - z0) / 2
  const [x, z] = place(row, cx, cz)
  const top = Math.max(3, row.wings[0][4])
  const f = new Frame(site.skins, x, z, 1, 0, row.y)
  const green = hex(0x7d8a70)
  f.round('trim', 0, 0, -2.5, top, r, r, green, 40, false)
  f.round('trim', 0, 0, top, top + r * 0.07, r + 0.15, 0, hex(0x97a289), 40)
  f.round('trim', 0, 0, top - 0.25, top, r + 0.16, r + 0.16, hex(0x6a765f), 40, false)
  const ring = Array.from({ length: 16 }, (_, i) => [x + Math.cos((i / 8) * Math.PI) * r, z + Math.sin((i / 8) * Math.PI) * r]).flat()
  site.block(ring, row.y + top)
}
