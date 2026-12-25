import { inDowntown } from './downtown.ts'
import type { SkinName } from './kit.ts'
import { hash01 } from './math.ts'

export type WallSkin = Extract<SkinName, 'stucco' | 'brick' | 'siding' | 'shingle' | 'stone'>

/** How one downtown building is dressed. Its size and the shape of its roof are measured, and live in shops.json. */
export interface Look {
  skin: WallSkin
  wall: number
  /** Street level, where a shop is often a second colour. */
  base: number
  /** What the street level is clad in, when that differs from the rest. */
  foot?: WallSkin
  trim: number
  /** Window frames. */
  sash?: number
  /** Awning cloth, and a second colour when it is striped. 0 for a building with no shops. */
  cloth: number
  stripe?: number
  /** Covering and colour of whatever slopes. Without a colour it takes the one seen from the air. */
  cover: Extract<SkinName, 'tile' | 'shingle' | 'seam'>
  roof?: number
  /** White boxes of red flowers under the upstairs windows. */
  flowers?: boolean
  /** The low roof along the front stands on posts, with a walk under it. */
  arcade?: { post: number; thick: number }
  /** Fronts that look onto their own car park instead of a street. */
  faces?: [number, number][]
  /** Nothing above the shops but wall and sign. */
  blind?: boolean
  /** Roll-up doors of this colour in place of shop windows. */
  garage?: number
  /** Windows in one long band to a floor, as on offices and classrooms. */
  ribbon?: boolean
  /** A front built by hand in landmarks.ts, which is left bare here. */
  bare?: [number, number]
}

interface Known extends Partial<Look> {
  x: number
  z: number
}

const CLAY = 0xad7159
const OCHRE = 0xdfb676
const SOUTH: [number, number] = [0, 1]
const NORTH: [number, number] = [0, -1]
const EAST: [number, number] = [1, 0]
const WEST: [number, number] = [-1, 0]

/** La Fiesta Square: warm yellow stucco, white boxes of red flowers, red awnings. */
const FIESTA: Partial<Look> = { skin: 'stucco', wall: OCHRE, base: 0xd0a566, trim: 0xf3e6c8, cloth: 0xa52a26, roof: CLAY, cover: 'tile', flowers: true }
/** The Clocktower shops: greige shingle, white trim, dark cornice. */
const CLOCK: Partial<Look> = { skin: 'shingle', wall: 0xb7ab98, base: 0xc4b9a6, trim: 0xf4f0e6, roof: 0x5b5751, cover: 'shingle' }
/** Lafayette Mercantile: cream stucco over a deep blue street level, clay tile, slate blue windows. */
const MERCANTILE: Partial<Look> = { skin: 'stucco', wall: 0xf0e8d6, base: 0x566178, trim: 0xf7f1e2, sash: 0x666b7e, cloth: 0x3b4560, roof: 0xa97a61, cover: 'tile' }
/** Plaza Center and its neighbours: cream stucco under a wide apron of orange tile. */
const PLAZA: Partial<Look> = { skin: 'stucco', wall: 0xe9dabb, base: 0xdcc8a2, trim: 0xf3ead6, roof: 0xb67f64, cover: 'tile', cloth: 0x2d5743 }

/**
 * Buildings whose real fronts we have looked at in photographs, by the middle of their map outline.
 * Everything not listed here gets a finish from the town's usual palette, which is a guess.
 */
const KNOWN: Known[] = [
  // Safeway: a cream box behind a long tiled arcade on square columns.
  { x: 486.2, z: -537.7, ...PLAZA, wall: 0xeadfc6, base: 0xe2d2b2, roof: 0xb88266, cloth: 0xe2d2b2, sash: 0x3a3a3a, arcade: { post: 0xeadfc6, thick: 0.62 }, faces: [SOUTH], blind: true },
  // La Fiesta Square and the shops east of it.
  { x: 438.1, z: -406.9, ...FIESTA },
  { x: 440, z: -387.7, ...FIESTA },
  { x: 449.4, z: -403.8, skin: 'stucco', wall: 0xefe7d6, base: 0xe4dac6, trim: 0xffffff, cloth: 0x2d5743, stripe: 0xeee6d2 },
  { x: 458.2, z: -405.6, skin: 'stucco', wall: 0xf1ebdd, base: 0xd9d0bf, trim: 0xffffff, cloth: 0x26282a, roof: 0x7b756c, cover: 'shingle' },
  { x: 472.5, z: -409.6, skin: 'stucco', wall: 0xb9cbd3, base: 0xdfe5e4, trim: 0xffffff, cloth: 0x3f5a68 },
  { x: 482.1, z: -400.1, skin: 'stucco', wall: 0xf3efe5, base: 0xe9e2d2, trim: 0xffffff, cloth: 0x2d5743, roof: CLAY, cover: 'tile' },
  { x: 490.2, z: -412.4, skin: 'brick', wall: 0x9a4a38, base: 0x7e3a2c, trim: 0x3a3634, sash: 0x26282a, cloth: 0x2b2b2b },
  { x: 506, z: -359.4, ...FIESTA, wall: 0xd9b986, cloth: 0x25375c, roof: 0x7d7973, cover: 'shingle', flowers: false },
  { x: 522.2, z: -407.8, skin: 'stucco', wall: 0xbdb6a8, base: 0x9d968a, trim: 0x55534f, sash: 0x2b2b2b, cloth: 0x2f2f2f },
  // The Clocktower and its neighbours.
  { x: 286.5, z: -365, ...CLOCK, cloth: 0x8f2b28 },
  { x: 261.9, z: -372.3, ...CLOCK, wall: 0xc2b6a2, cloth: 0x8f2b28 },
  { x: 251.3, z: -368.3, ...CLOCK, cloth: 0x2a4168 },
  { x: 366.4, z: -391.3, skin: 'stucco', wall: 0xf0ede4, base: 0x5a5d61, trim: 0x5a5d61, sash: 0x2b2d30, cloth: 0x2d5f42 },
  { x: 395.6, z: -399.5, skin: 'siding', wall: 0x4f3e31, base: 0x44352a, trim: 0xefe9dc, sash: 0xefe9dc, cloth: 0, roof: 0x77614a, cover: 'shingle' },
  // Lafayette Mercantile.
  { x: 177.7, z: -350.2, ...MERCANTILE },
  { x: 133.4, z: -350.7, ...MERCANTILE },
  // Town Center, either side of Dewing Avenue: brown shingled flats, then gray ones over stone.
  { x: 192.6, z: -481.7, skin: 'shingle', wall: 0x836b54, base: 0xb9a588, foot: 'stucco', trim: 0xefe6d4, cloth: 0x5a4030, roof: 0x6b635a, cover: 'shingle' },
  { x: 105.3, z: -470.6, skin: 'siding', wall: 0xc4bbab, base: 0xa1947f, foot: 'stone', trim: 0xf1ece0, cloth: 0x4a4f55, roof: 0x77736c, cover: 'shingle' },
  // Pizza Antica in brick, with tan gabled shops on both sides.
  { x: 157.1, z: -413.2, skin: 'brick', wall: 0xa2553f, base: 0x8b4632, trim: 0xe9dfcb, sash: 0x2f2a25, cloth: 0x26352b, roof: 0x5b534b, cover: 'shingle' },
  { x: 171.8, z: -414.6, skin: 'stucco', wall: 0xcdb78f, base: 0xb39a70, trim: 0xf1e8d2, cloth: 0x2b2b2b, roof: 0x5b534b, cover: 'shingle' },
  { x: 133.5, z: -407.3, skin: 'stucco', wall: 0xcdb78f, base: 0xb39a70, trim: 0xf1e8d2, cloth: 0x2b2b2b, roof: 0x5b534b, cover: 'shingle' },
  { x: 218, z: -420.8, skin: 'stucco', wall: 0xf3efe5, base: 0x6f9c97, trim: 0x2f6350, sash: 0x2f6350, cloth: 0x2f6350, roof: 0x7b766d, cover: 'seam' },
  // A low dark pavilion under deep eaves.
  { x: 25.3, z: -393, skin: 'shingle', wall: 0x6a5241, base: 0x5a4536, trim: 0x3f3129, cloth: 0x5a4536, roof: 0x5f554b, cover: 'shingle', arcade: { post: 0x4b3a2e, thick: 0.3 } },
  // Painted over from end to end: see unityMural in art.ts.
  { x: 358.1, z: -448.6, bare: EAST },
  { x: 330.5, z: -444.9, skin: 'siding', wall: 0x8c5a48, base: 0x6d4537, trim: 0xe8dcc6, cloth: 0x5a2a24 },
  // Whole Foods: brown shingle along a covered walk. McCaulou's and Plaza Center: orange tile.
  { x: 682.8, z: -621.9, skin: 'shingle', wall: 0x88705a, base: 0x76604c, trim: 0x5b4a3b, cloth: 0x76604c, roof: 0x5c534a, cover: 'shingle', faces: [SOUTH, WEST] },
  { x: 571.5, z: -594.5, ...PLAZA, arcade: { post: 0x74352a, thick: 0.34 }, faces: [SOUTH, EAST] },
  { x: 621.3, z: -584.4, ...PLAZA, faces: [SOUTH, NORTH] },
  { x: 643.1, z: -498.3, ...PLAZA, wall: 0xe0c79c, faces: [SOUTH, NORTH] },
  // White painted brick with one arched window.
  { x: 675.5, z: -424.3, bare: NORTH, skin: 'brick', wall: 0xf1eee7, base: 0xe6e2d8, trim: 0x33312e, sash: 0x26282a, cloth: 0x26282a },
  // The shops behind the pumps of the two downtown gas stations, finished to go with the tiled canopies
  // in stations.ts. No photograph of these two.
  { x: 652.6, z: -432.2, ...PLAZA, cloth: 0xdcc8a2, faces: [WEST] },
  { x: 722.8, z: -523.3, ...PLAZA, cloth: 0xdcc8a2, faces: [SOUTH] },
  // Moraga Road.
  { x: 611.5, z: -265.9, skin: 'stucco', wall: 0xdccaa8, base: 0xc3ab84, trim: 0xf1e6ce, cloth: 0x2d5743, roof: 0x9d6a4e, cover: 'tile' },
  { x: 596.8, z: -353.9, skin: 'siding', wall: 0xf3f1eb, base: 0xe4e0d6, trim: 0xffffff, sash: 0x2b2b2b, cloth: 0x26282a, roof: 0x34343a, cover: 'shingle' },
  { x: 584.5, z: -326.2, skin: 'siding', wall: 0xf3f1eb, base: 0xe4e0d6, trim: 0xffffff, sash: 0x2b2b2b, cloth: 0x26282a, roof: 0x34343a, cover: 'shingle' },
  // Merrill Gardens, in the Prairie style, and the shingled offices up the boulevard from it.
  { x: 1031.6, z: -588.5, skin: 'stucco', wall: 0xd2bf9b, base: 0xa08e73, foot: 'stone', trim: 0x5b4a3a, sash: 0x4a3d31, cloth: 0x5e4a35, roof: 0x6e665c, cover: 'shingle' },
  { x: 876.6, z: -570.8, skin: 'shingle', wall: 0x7b6652, base: 0x6b5846, trim: 0x4c3e32, cloth: 0, roof: 0x665b4f, cover: 'shingle' },
]

/** Finishes seen up and down the boulevard under a tiled roof, a shingled one, and a flat one, weighted by how often they turn up. */
const USUAL: Record<'tile' | 'shingle' | 'flat', [number, Partial<Look>][]> = {
  tile: [
    [3, { skin: 'stucco', wall: 0xe3d2b0, base: 0xc8b391, trim: 0xf6efdf }],
    [2, { skin: 'stucco', wall: 0xd9b98a, base: 0xb99667, trim: 0xf3e6cb }],
    [2, { skin: 'stucco', wall: 0xeee7d8, base: 0xcfc4ae, trim: 0x6d4f39 }],
  ],
  shingle: [
    [2, { skin: 'shingle', wall: 0xa99a84, base: 0xbdb09c, trim: 0xf2ecdf }],
    [2, { skin: 'shingle', wall: 0x83684f, base: 0x9b8164, trim: 0xece2cf }],
    [2, { skin: 'siding', wall: 0xcfc6b4, base: 0xb5a68e, trim: 0xf6f1e6 }],
    [1, { skin: 'siding', wall: 0x7c8a80, base: 0x66746b, trim: 0xefe9db }],
    [1, { skin: 'stucco', wall: 0xd8c7a6, base: 0xb09a76, trim: 0x5a4a3c }],
  ],
  flat: [
    [3, { skin: 'stucco', wall: 0xeee7d8, base: 0xcfc4ae, trim: 0xffffff }],
    [3, { skin: 'stucco', wall: 0xd9c6a2, base: 0xb39c76, trim: 0xf3e6cb }],
    [2, { skin: 'stucco', wall: 0xb9ab96, base: 0x94836c, trim: 0xefe7d6 }],
    [2, { skin: 'brick', wall: 0xa5634a, base: 0x8b4f3a, trim: 0xe9dfcb }],
    [1, { skin: 'brick', wall: 0xe2dacb, base: 0xcfc5b4, trim: 0xffffff }],
    [1, { skin: 'siding', wall: 0x8f8a7d, base: 0x767166, trim: 0xf1ebdd }],
  ],
}
const CLOTH = [0x8f2b28, 0x2d5743, 0x25375c, 0x26282a, 0x6d5a33, 0x7a3e24]

/** `roof` is what the scan and the photographs from the air say is up there. */
export function lookFor(x: number, z: number, salt: number, roof: keyof typeof USUAL = 'flat'): Look | null {
  if (!inDowntown(x, z)) return null
  const known = KNOWN.find((item) => Math.hypot(item.x - x, item.z - z) < 1.5)
  const list = USUAL[roof]
  let pick = hash01(salt + 31) * list.reduce((sum, [share]) => sum + share, 0)
  const usual = list.find(([share]) => (pick -= share) <= 0)?.[1] ?? list[0][1]
  const cloth = CLOTH[Math.floor(hash01(salt + 7) * CLOTH.length) % CLOTH.length]
  const striped = hash01(salt + 17) > 0.72
  const base: Look = { skin: 'stucco', wall: 0xe3d2b0, base: 0xc8b391, trim: 0xf6efdf, cover: roof === 'shingle' ? 'shingle' : 'tile', cloth, stripe: striped ? 0xefe7d3 : undefined }
  if (!known) return { ...base, ...usual }
  return { ...base, stripe: undefined, ...known }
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
