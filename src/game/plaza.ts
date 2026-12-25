import * as THREE from 'three'
import { Frame, rect } from './kit.ts'
import { SERIF, frontage, hex, words, write, type Site } from './site.ts'
import { hash01 } from './math.ts'

const TIMBER = 0x4a3426
const STONE = 0xb9ab95

/** The park's own corners: Mt. Diablo Boulevard, Golden Gate Way, Plaza Drive, Moraga Road. */
const EDGE: [number, number][] = [
  [560.2, -436.4],
  [603, -443.8],
  [604.8, -432.6],
  [610.6, -425.2],
  [606.6, -421.6],
  [600.8, -418.6],
  [560.8, -412.9],
]

/** Plaza Park: the lawn, the stage, the long vine pergola and the old mill wheel. No fountain. */
export function plazaPark(site: Site): void {
  const { skins, ground } = site
  const cx = 584
  const cz = -427.5
  const lift = 0.09
  const flat = (skin: 'stone' | 'trim' | 'turf', ring: [number, number][], up: number, color: THREE.Color) => {
    // A fan about the middle, following the ground. Rings here run clockwise on the map, so they face up.
    const mid = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0])
    const put = ([x, z]: number[]) => skins[skin].vertex(x, ground(x, z) + up, z, 0, 1, 0, x / 3.2, -z / 3.2, color)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const turn = (a[0] - mid[0]) * (b[1] - mid[1]) - (a[1] - mid[1]) * (b[0] - mid[0])
      put(mid)
      put(turn > 0 ? b : a)
      put(turn > 0 ? a : b)
    }
  }
  flat('stone', EDGE, lift, hex(0xc9b698))
  const lawn: [number, number][] = []
  for (let i = 0; i < 28; i++) {
    const t = (i / 28) * Math.PI * 2
    lawn.push([577.5 + Math.cos(t) * 11.6 - Math.sin(t) * 0.8, -426.6 + Math.sin(t) * 5.6 + Math.cos(t) * -1.6])
  }
  flat('trim', lawn.map(([x, z]) => [577.5 + (x - 577.5) * 1.05, -426.6 + (z + 426.6) * 1.08]), lift + 0.03, hex(0xa99a84))
  flat('turf', lawn, lift + 0.06, hex(0x5f7d38))

  // Frame along Plaza Drive, facing the boulevard: s runs west, d runs north into the park.
  const y = ground(cx, cz)
  const f = new Frame(skins, 602.5, -420.8, -0.9884, 0.1519, y)
  pergola(site, f)
  stage(site, f)
  wheel(site)
  statue(site)
  beds(site)
  sign(site)
  for (const [x, z, kind] of [
    [567, -431.2, 'plane'],
    [585.5, -434.6, 'plane'],
    [594, -437, 'plane'],
    [565.4, -418.6, 'gum'],
    [576, -434, 'plane'],
  ] as const) site.tree(x, z, kind)
}

/** Twin rows of dark posts under crossed beams, with wisteria over the top. */
function pergola(site: Site, f: Frame): void {
  const wood = hex(TIMBER)
  const long = 37
  const [near, far] = [4.6, 1.2]
  const bays = 9
  for (let i = 0; i <= bays; i++) {
    const s = 1.5 + (long / bays) * i
    for (const d of [near, far]) {
      const [x, , z] = f.world([s, 0, d])
      const y = site.ground(x, z) - f.y
      f.box('stone', s - 0.26, s + 0.26, y - 0.4, y + 0.55, d - 0.26, d + 0.26, hex(STONE))
      f.box('trim', s - 0.11, s + 0.11, y + 0.55, 2.9, d - 0.11, d + 0.11, wood, 'ut')
      if (d === near) site.block(f.plot(s - 0.26, s + 0.26, d - 0.26, d + 0.26), f.y + 2.8)
    }
    f.box('trim', s - 0.07, s + 0.07, 3.1, 3.3, far - 0.7, near + 0.7, wood, '')
  }
  for (const d of [near, far]) f.box('trim', 0.8, long + 2.2, 2.88, 3.12, d - 0.09, d + 0.09, wood, '')
  // Vines along the top, spilling over the park side.
  for (let i = 0; i < 26; i++) {
    const n = hash01(i * 7)
    const m = hash01(i * 13 + 2)
    const [x, y, z] = f.world([1 + (long * i) / 25 + n * 0.6, 2.95 + n * 0.12, far + 0.6 + m * 2.6])
    site.bush(x, y, z, 2.1 + m * 0.9, 0.85 + n * 0.35, m > 0.74 ? 0xa48ccc : undefined)
    if (i % 3 === 0) site.bush(x + f.nx * 1.2, y - 0.75, z + f.nz * 1.2, 0.8, 1.1, n > 0.5 ? 0xa48ccc : undefined)
  }
}

/** The flagstone stage at the Golden Gate Way end, with its low wall to sit on. */
function stage(site: Site, f: Frame): void {
  const g = f.at(5.5, 10.6)
  const stone = hex(0xb39d80)
  const ring = Array.from({ length: 17 }, (_, i) => {
    const t = (i / 16) * Math.PI
    return [Math.cos(t) * 4.6, Math.sin(t) * 3.6] as const
  })
  for (let i = 0; i < 16; i++) {
    const [a, b] = [ring[i], ring[i + 1]]
    g.face('stone', [[a[0], 0.55, a[1]], [a[0], -0.4, a[1]], [b[0], -0.4, b[1]], [b[0], 0.55, b[1]]], stone)
    g.face('stone', [[0, 0.55, 0], [a[0], 0.55, a[1]], [b[0], 0.55, b[1]]], hex(0xd0bea0))
    g.face('stone', [[0, 0.55, 0], [b[0], 0.55, b[1]], [a[0], 0.55, a[1]]], hex(0xd0bea0))
  }
  g.box('stone', -4.9, 4.9, -0.4, 0.98, -0.5, 0, hex(STONE), 'u')
  g.box('trim', -5, 5, 0.98, 1.08, -0.6, 0.1, hex(0xd8ccb6), 'u')
  site.block(g.plot(-4.9, 4.9, -0.5, 0), g.y + 0.98)
}

/** The millstone wheel from Elam Brown's mill, set against its wall by the corner. */
function wheel(site: Site): void {
  const x = 565.8
  const z = -426.4
  const f = new Frame(site.skins, x, z, -0.35, -0.9367, site.ground(x, z) + 0.05)
  const stone = hex(STONE)
  f.box('stone', -2.6, 2.6, -0.4, 1.25, -0.5, 0, stone, 'u')
  f.box('trim', -2.7, 2.7, 1.25, 1.36, -0.6, 0.1, hex(0xd8ccb6), 'u')
  const iron = hex(0x6b4a34)
  const n = 20
  const r = 1.18
  const ring: [number, number][] = []
  for (let i = 0; i < n; i++) ring.push([Math.cos((i / n) * Math.PI * 2) * r, 1.5 + Math.sin((i / n) * Math.PI * 2) * r])
  for (let i = 0; i < n; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % n]]
    f.bar('trim', [a[0], a[1], 0.22], [b[0], b[1], 0.22], 0.2, iron)
  }
  for (let i = 0; i < 4; i++) {
    const t = (i / 4) * Math.PI
    f.bar('trim', [Math.cos(t) * r, 1.5 + Math.sin(t) * r, 0.22], [-Math.cos(t) * r, 1.5 - Math.sin(t) * r, 0.22], 0.12, iron)
  }
  f.box('trim', -0.18, 0.18, 1.32, 1.68, 0.06, 0.4, iron)
  write(site, f, -2.35, -1.35, 0.35, 0.95, 0.02, words(['MILL', '1853'], { paper: '#57462f', ink: '#e8d6a8', font: SERIF, size: 0.62 }), 0.2, 120)
  site.block(f.plot(-2.6, 2.6, -0.5, 0.35), f.y + 1.3)
}

/** The Marquis de Lafayette in bronze, hat in hand. */
function statue(site: Site): void {
  const x = 590.6
  const z = -429.8
  const f = new Frame(site.skins, x, z, -0.9864, 0.1644, site.ground(x, z) + 0.05)
  const bronze = hex(0x5d4a30)
  f.box('stone', -0.62, 0.62, -0.3, 0.3, -0.62, 0.62, hex(STONE, 0.95))
  f.box('stone', -0.46, 0.46, 0.3, 1.15, -0.46, 0.46, hex(STONE))
  write(site, f, -0.4, 0.4, 0.5, 0.95, 0.47, words(['LAFAYETTE'], { paper: '#57462f', ink: '#e8d6a8', font: SERIF, size: 0.42 }), 0.2, 160)
  const y = 1.15
  for (const s of [-0.12, 0.13]) f.round('trim', s, s > 0 ? 0.08 : -0.02, y, y + 0.85, 0.085, 0.11, bronze, 7)
  f.round('trim', 0, 0, y + 0.72, y + 1.12, 0.27, 0.17, bronze, 9)
  f.round('trim', 0, 0, y + 1.05, y + 1.5, 0.17, 0.23, bronze, 9)
  f.round('trim', 0, 0, y + 1.5, y + 1.62, 0.1, 0.08, bronze, 8)
  f.round('trim', 0, 0.01, y + 1.6, y + 1.74, 0.09, 0.12, bronze, 9)
  f.round('trim', 0, 0.01, y + 1.74, y + 1.88, 0.12, 0.05, bronze, 9)
  f.bar('trim', [-0.24, y + 1.45, 0], [-0.36, y + 1.02, 0.1], 0.11, bronze)
  f.bar('trim', [0.24, y + 1.45, 0], [0.34, y + 1.1, 0.12], 0.11, bronze)
  f.bar('trim', [0.34, y + 1.1, 0.12], [0.2, y + 1.0, 0.36], 0.09, bronze)
  f.bar('trim', [-0.36, y + 1.02, 0.1], [-0.36, y + 0.1, 0.24], 0.035, bronze)
  site.block(f.plot(-0.62, 0.62, -0.62, 0.62), f.y + 1.2)
}

function beds(site: Site): void {
  const spots: [number, number, number, number, number][] = [
    [598.6, -437.4, 4.6, 1.5, 0.16],
    [573.6, -434.2, 5.4, 1.3, 0.16],
    [607, -426.6, 2.6, 1.2, -0.9],
  ]
  let k = 0
  for (const [x, z, long, wide, turn] of spots) {
    const f = new Frame(site.skins, x, z, -Math.cos(turn), Math.sin(turn), site.ground(x, z))
    f.box('stone', -long / 2, long / 2, -0.3, 0.42, -wide / 2, wide / 2, hex(STONE))
    for (let i = 0; i < 9; i++) {
      const n = hash01(++k * 7)
      const m = hash01(k * 11 + 3)
      const [px, py, pz] = f.world([((i + 0.5) / 9 - 0.5) * (long - 0.5), 0.36, (n - 0.5) * (wide - 0.7)])
      site.bush(px, py, pz, 0.7 + n * 0.4, 0.45 + m * 0.4, [undefined, 0xd8574e, undefined, 0xe8c04e, 0xa48ccc][k % 5])
    }
    site.block(f.plot(-long / 2, long / 2, -wide / 2, wide / 2), f.y + 0.42)
  }
}

/** The name on a low wall at the corner of the boulevard and Moraga Road. */
function sign(site: Site): void {
  const x = 563.9
  const z = -432.2
  const f = new Frame(site.skins, x, z, -0.6, 0.8, site.ground(x, z))
  f.box('stone', -1.9, 1.9, -0.4, 0.95, -0.42, 0, hex(STONE), 'u')
  f.box('trim', -2, 2, 0.95, 1.05, -0.5, 0.08, hex(0xd8ccb6), 'u')
  write(site, f, -1.65, 1.65, 0.26, 0.8, 0.02, words('PLAZA PARK', { ink: '#2a241c', font: SERIF, size: 0.8 }), 0.4, 120)
  site.block(f.plot(-1.9, 1.9, -0.42, 0), f.y + 0.95)
}

const CLAP = 0xd9d3c2

/** A false front: the flat board face a frontier shop put up to look taller than its roof. */
function falseFront(f: Frame, s0: number, s1: number, top: number, color: THREE.Color, trim: THREE.Color): void {
  const y = top - 0.5
  f.slab('siding', [[s0, 3.1], [s1, 3.1], [s1, y], [s0, y]], -0.25, 0.02, color)
  f.box('trim', s0 - 0.1, s1 + 0.1, y - 0.06, y + 0.14, -0.3, 0.26, trim)
  f.box('trim', s0, s1, y - 0.3, y - 0.2, 0, 0.1, trim, 'b')
}

/** Plaza Way's old row, from Golden Gate Way west: the Wayside Inn, the Geils Building, the Pioneer Store. */
export function plazaRow(site: Site): void {
  site.pave(625.8, -404.4, 613, -402.9)
  site.pave(613, -402.6, 598, -400.8)
  site.pave(598, -400.6, 568.2, -397)
  wayside(site)
  geils(site)
  pioneer(site)
}

function shopWindows(f: Frame, s0: number, s1: number, bays: number, frame: THREE.Color, seed: number, top = 2.6): void {
  const bay = (s1 - s0) / bays
  for (let i = 0; i < bays; i++) {
    const a = s0 + i * bay
    const door = i === bays >> 1
    if (door) f.window(a + 0.35, a + bay - 0.35, 0.06, top - 0.2, 0, seed + i * 0.21, frame, { cols: 1, upstairs: false })
    else {
      f.box('trim', a + 0.16, a + bay - 0.16, 0, 0.5, 0, 0.08, frame.clone().multiplyScalar(0.8), 'ub')
      f.window(a + 0.24, a + bay - 0.24, 0.58, top, 0, seed + i * 0.21, frame, { cols: 2, upstairs: false })
    }
  }
}

function porch(f: Frame, s0: number, s1: number, y: number, reach: number, posts: number, wood: THREE.Color, roof: THREE.Color): void {
  f.face('shingle', [[s0 - 0.2, y, reach], [s1 + 0.2, y, reach], [s1 + 0.2, y + 0.75, 0], [s0 - 0.2, y + 0.75, 0]], roof)
  f.face('trim', [[s0 - 0.2, y + 0.65, 0], [s1 + 0.2, y + 0.65, 0], [s1 + 0.2, y - 0.1, reach], [s0 - 0.2, y - 0.1, reach]], wood.clone().multiplyScalar(0.55))
  f.box('trim', s0 - 0.2, s1 + 0.2, y - 0.24, y, reach - 0.12, reach, wood, '')
  for (let i = 0; i <= posts; i++) {
    const s = s0 + 0.1 + ((s1 - s0 - 0.2) * i) / posts
    f.box('trim', s - 0.07, s + 0.07, -0.4, y - 0.1, reach - 0.2, reach - 0.06, wood, 'ut')
    if (i < posts) f.bar('trim', [s, y - 0.75, reach - 0.13], [s + 0.6, y - 0.2, reach - 0.13], 0.07, wood)
    if (i > 0) f.bar('trim', [s, y - 0.75, reach - 0.13], [s - 0.6, y - 0.2, reach - 0.13], 0.07, wood)
  }
}

/** Two storeys of brown shingle with white sash and shutters, 1894: a broad front under its own roof, and a low wing behind. */
function wayside(site: Site): void {
  const { f } = frontage(site, 625.8, -404.4, 613, -402.9)
  const [a, b] = [-0.1, 11.6]
  const mid = (a + b) / 2
  const brown = hex(0x7c5f47)
  const white = hex(0xeee7d6)
  const green = hex(0x33473a)
  const slate = hex(0x5b5148)
  f.box('shingle', a, b, -1.6, 5.6, -6.1, -0.3, brown, 'utf')
  f.wall('shingle', rect(a, b, -1.6, 5.6), [], -0.3, brown, 0)
  f.gable('shingle', a, b, -6.1, -0.3, 5.6, 1.5, slate, { axis: 's', wall: 'shingle', wallColor: brown, trim: white, over: 0.4 })
  f.box('shingle', a, b, -2.6, 2.8, -18.6, -6.1, brown, 'utf')
  f.gable('shingle', a, b, -18.6, -6.1, 2.8, 1.85, slate, { wall: 'shingle', wallColor: brown, trim: white, over: 0.35 })
  const g = f.at(0, -0.3)
  for (const s of [a, b - 0.16]) g.box('trim', s, s + 0.16, -0.6, 5.5, -0.1, 0.08, white, 'ub')
  g.box('trim', a, b, 2.95, 3.15, 0, 0.1, white, 'b')
  shopWindows(g, a + 0.7, b - 0.7, 4, white, 0.42)
  for (let i = 0; i < 4; i++) {
    const s = a + 0.9 + i * 2.9
    g.window(s, s + 1.1, 3.65, 5.1, 0, 0.13 + i * 0.19, white, { cols: 2, rows: 2, sill: true, floor: 3 })
    for (const at of [s - 0.46, s + 1.2]) g.box('trim', at, at + 0.36, 3.6, 5.15, 0, 0.07, green, 'b')
  }
  write(site, g, mid - 1.9, mid + 1.9, 2.72, 3.16, 0.14, words('WAYSIDE INN · 1894', { paper: '#33473a', ink: '#f0e2bd', font: SERIF, rim: '#d9b871', size: 0.6 }))
  for (const s of [-1, 1]) {
    const h = s < 0 ? f.at(a, -18.6, -Math.PI / 2) : f.at(b, -0.3, Math.PI / 2)
    const [low, high] = s < 0 ? [1.4, 14.4] : [6.9, 2.4]
    for (let i = 0; i < 3; i++) h.window(low + i * 3.8, low + 1.1 + i * 3.8, 0.9, 2.3, 0, 0.2 + i * 0.13, white, { cols: 2, rows: 2, sill: true })
    h.window(high, high + 1.1, 3.7, 5.1, 0, 0.3, white, { cols: 2, rows: 2, sill: true, floor: 3 })
  }
  umbrellas(site, f, [[1.6, 2.6], [5.7, 2.9], [9.4, 2.6]])
  site.block(f.plot(a, b, -6.1, -0.3), f.y + 6.4)
  site.block(f.plot(a, b, -18.6, -6.1), f.y + 3.7)
}

/** Market umbrellas over the tables along Plaza Way. */
function umbrellas(site: Site, f: Frame, spots: [number, number][]): void {
  const canvas = hex(0xe9e0cb)
  const wood = hex(TIMBER)
  for (const [s, d] of spots) {
    const [x, , z] = f.world([s, 0, d])
    const y = site.ground(x, z) - f.y + 0.05
    f.round('trim', s, d, y, y + 0.74, 0.05, 0.04, wood, 6)
    f.round('trim', s, d, y + 0.74, y + 0.78, 0.45, 0.45, hex(0xd9cfba), 10)
    f.round('trim', s, d, y + 0.78, y + 2.5, 0.03, 0.025, wood, 5)
    f.round('cloth', s, d, y + 2.25, y + 2.85, 1.45, 0.04, canvas, 8)
    for (const k of [-0.8, 0.8]) f.box('trim', s + k - 0.2, s + k + 0.2, y + 0.4, y + 0.46, d - 0.2, d + 0.2, wood)
  }
}

/** The Geils Building, a tavern from the 1880s: one flat-topped storey behind a plain board front. */
function geils(site: Site): void {
  const frame = frontage(site, 611, -402.1, 600.4, -400.9)
  const f = frame.f.at(-0.9, 1.1)
  const w = 10.2
  const wall = hex(0xb9b7a2)
  const white = hex(0xefe9da)
  f.mass('siding', 0, w, -13.2, -0.25, 4.2, wall, { cap: hex(0xb9b7a2, 0.85) })
  f.box('siding', 0, w, -2, 3.3, -16, -13.2, wall, '')
  f.box('siding', 1.8, w, -2, 2.6, -22, -16, wall, '')
  f.wall('siding', rect(0, w, -1.6, 3.1), [], 0, wall, 0)
  falseFront(f, 0, w, 5.1, wall, white)
  shopWindows(f, 0.6, w - 0.6, 3, white, 0.63)
  f.awning(0.3, w - 0.3, 3.05, 0.55, 1.1, 0.02, hex(0x4d5a49))
  write(site, f, w / 2 - 2.5, w / 2 + 2.5, 3.45, 4.12, 0.04, words('GEILS BUILDING', { ink: '#2c3428', font: SERIF, size: 0.74 }), 0.3)
  site.block(f.plot(0, w, -13.2, 0), f.y + 4.2)
  site.block(f.plot(0, w, -22, -13.2), f.y + 2.8)
}

/** The Pioneer Store and its neighbours: a tall board front, a gabled shop, and two low flat ones. */
function pioneer(site: Site): void {
  const { f, w } = frontage(site, 598, -400.6, 568.2, -397)
  const white = hex(0xefe9da)
  const slate = hex(0x6a6258)
  const shops: [number, number, number, number][] = [
    [-1, 5.6, 6.95, 0xc9a883],
    [5.6, 12.6, 4.35, 0xf0ead9],
    [12.6, 23, 4.8, 0x7d8b8f],
    [23, w + 0.6, 3.95, 0xb8a88c],
  ]
  // Behind the first two, a pitched roof each; behind the rest, one flat roof.
  for (const [k, [a, b, top, color]] of shops.entries()) {
    const wall = hex(color)
    if (k < 2) {
      const eave = 4.35
      f.box('siding', a, b, -1.6, eave, -17, 0, wall, 'utf')
      f.gable('shingle', a, b, -17, k ? 0 : -0.25, eave, 1.85, slate, { trim: white, over: k ? 0.3 : 0, wall: 'siding', wallColor: wall })
      f.wall('siding', rect(a, b, -1.6, k ? eave : 3.1), [], 0, wall, 0)
      site.block(f.plot(a, b, -17, 0), f.y + 5.4)
    } else {
      f.mass('siding', a, b, -26, -0.25, 3.45, wall, { cap: hex(color, 0.8) })
      f.wall('siding', rect(a, b, -1.6, 3.1), [], 0, wall, 0)
      site.block(f.plot(a, b, -26, 0), f.y + 3.5)
    }
    if (k !== 1) falseFront(f, a, b, top, wall, white)
    f.box('trim', a, a + 0.14, -0.4, (k === 1 ? 4.3 : top) - 0.5, 0, 0.1, white, 'ub')
    shopWindows(f, a + 0.5, b - 0.4, k < 2 ? 2 : 3, k ? white : hex(0x3a3029), 0.2 + a * 0.03)
  }
  // A cross roof runs along the back of the block.
  f.box('siding', 3.4, 21.6, 3, 4.6, -18.4, -13.6, hex(CLAP), 'ub')
  f.gable('shingle', 3.4, 21.6, -18.4, -13.6, 4.6, 1.55, slate, { axis: 's', trim: white, over: 0.35, wall: 'siding', wallColor: hex(CLAP) })
  porch(f, -1, 12.6, 2.75, 2.5, 5, hex(0xe6dcc6), slate)
  porch(f, 23, w + 0.4, 2.8, 1.9, 3, hex(0xe6dcc6), slate)
  f.window(8.5, 9.7, 4.6, 5.5, 0.02, 0.44, white, { cols: 2, rows: 1, floor: 3.3 })
  write(site, f, 0, 4.6, 4.2, 5.2, 0.04, words('SIDEBOARD', { ink: '#33291f', font: SERIF, size: 0.72 }), 0.5)
  write(site, f, 6.4, 11.8, 3.62, 4.3, 0.04, words('PIONEER STORE', { ink: '#6b2620', font: SERIF, size: 0.76 }), 0.4)
  write(site, f, 14.6, 21, 3.3, 4, 0.04, words('PLAZA WAY', { ink: '#f1ead8', font: SERIF, size: 0.74 }), 0.4)
  umbrellas(site, f, [[14.4, 2.6], [18, 2.8], [21.4, 2.5]])
}
