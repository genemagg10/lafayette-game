import { bench } from './furniture.ts'
import { Frame, type P } from './kit.ts'
import { hash01 } from './math.ts'
import { signStone } from './halls.ts'
import { SERIF, hex, words, write, type Site } from './site.ts'
import { shellCanopy } from './stations.ts'

/**
 * The things people steer by outside downtown. Where each stands comes from the scan, the aerial
 * photograph or a street address; what it looks like from descriptions by the city and the local
 * papers (see scripts/roofs/README.md). None is copied from a photograph.
 */

/** A frame on the ground at (x, z), turned so that its front looks along (fx, fz). */
function stand(site: Site, x: number, z: number, fx = 0, fz = 1): Frame {
  const n = Math.hypot(fx, fz)
  return new Frame(site.skins, x, z, fz / n, -fx / n, site.ground(x, z))
}

const WHITE = 0xf5f2ea
const SLATE = 0x76837a

/** Lafayette Park Hotel: a dormer over every room round the mansard, and the covered drive at the front door. */
export function parkHotel(site: Site): void {
  const f = new Frame(site.skins, 2110, -890, Math.cos(0.08), -Math.sin(0.08), 104.03)
  const [slate, cream, trim, dark] = [hex(SLATE), hex(0xeadfc4), hex(0xf9f4e6), hex(0x4b5f55)]
  const [s0, s1, d0, d1] = [-26.5, 25.2, -38.5, 41.5]
  const sides: [Frame, number][] = [
    [f.at(s0, d1), s1 - s0],
    [f.at(s1, d1, Math.PI / 2), d1 - d0],
    [f.at(s1, d0, Math.PI), s1 - s0],
    [f.at(s0, d0, -Math.PI / 2), d1 - d0],
  ]
  for (const [g, wide] of sides) {
    const n = Math.round((wide - 9) / 4.5)
    for (let i = 0; i <= n; i++) {
      const s = 4.5 + ((wide - 9) * i) / n
      g.box('stucco', s - 0.95, s + 0.95, 8.6, 11, -3, -0.75, cream, 'ub')
      g.gable('shingle', s - 0.95, s + 0.95, -3.6, -0.75, 11, 0.95, slate, { over: 0.25, wall: 'stucco', wallColor: cream, trim })
      g.window(s - 0.6, s + 0.6, 9.2, 10.8, -0.75, hash01(i * 7 + wide), dark, { cols: 2, rows: 2, sill: true, floor: 8.6 })
    }
    // Bands of stone between the floors.
    for (const y of [3.35, 6.1]) g.box('trim', 0.7, wide - 0.7, y, y + 0.22, -0.82, -0.62, trim, 'b')
  }
  // The way in, on the boulevard side.
  const [dx, , dz] = sides[2][0].world([16, 0, 4])
  const door = sides[2][0].at(16, 0, 0, site.ground(dx, dz) - f.y)
  const y = door.y
  const foot = (s: number, d: number) => {
    const [x, , z] = door.world([s, 0, d])
    return site.ground(x, z) - y
  }
  door.hip('shingle', -7, 7, -0.5, 7.5, 3.7, 1.9, slate, { over: 0.7, trim, eave: 0.5 })
  for (const s of [-6.4, -2.4, 2.4, 6.4]) {
    const at = foot(s, 6.9)
    door.box('stone', s - 0.42, s + 0.42, at - 0.5, at + 1.1, 6.5, 7.3, hex(0xb9ab90))
    door.box('trim', s - 0.24, s + 0.24, at + 1.1, 3.75, 6.66, 7.14, trim)
  }
  write(site, door, -4.6, 4.6, 5.7, 6.75, 0.1, words('Lafayette Park Hotel & Spa', { ink: '#4a3f30', font: SERIF, size: 0.74 }), 1)
  // Its name by the boulevard.
  signStone(site, 2133.5, -957, 0.24, 0.97, ['Lafayette Park', 'Hotel & Spa'], { wide: 3.6, paper: '#4b5f55', ink: '#f1e3bd', body: 0xb9ab90, cap: 0xf1e9d6 })
}

/** The Memorial Gazebo of 1987, where Golden Gate Way meets the boulevard: eight sides, benches inside. */
export function memorialGazebo(site: Site): void {
  const f = stand(site, 1181.5, -543, -0.6, -0.8)
  const [white, green, deck] = [hex(WHITE), hex(0x4f6a58), hex(0xb7a78c)]
  const r = 3.45
  f.round('stone', 0, 0, -0.7, 0.32, r + 0.35, r + 0.35, deck, 8)
  const at = (i: number, k: number, y: number): P => [Math.sin((i / 4) * Math.PI) * k, y, Math.cos((i / 4) * Math.PI) * k]
  for (let i = 0; i < 8; i++) {
    const [s, , d] = at(i, r, 0)
    f.box('trim', s - 0.1, s + 0.1, 0.32, 3.55, d - 0.1, d + 0.1, white)
    const next = [at(i, r, 0), at(i + 1, r, 0)]
    f.bar('trim', at(i, r, 3.4), at(i + 1, r, 3.4), 0.24, white)
    // Curved brackets under the beam.
    for (const [a, b] of [next, [next[1], next[0]]]) {
      const t = (k: number, y: number): P => [a[0] + (b[0] - a[0]) * k, y, a[2] + (b[2] - a[2]) * k]
      f.bar('trim', t(0.02, 2.6), t(0.2, 3.32), 0.07, white)
    }
    // Railings and benches, open towards the corner and away from it.
    if (i === 7 || i === 3) continue
    const t = (k: number, y: number, q = r): P => {
      const [p, n] = [at(i, q, y), at(i + 1, q, y)]
      return [p[0] + (n[0] - p[0]) * k, y, p[2] + (n[2] - p[2]) * k]
    }
    f.bar('trim', t(0, 1.25), t(1, 1.25), 0.09, white)
    f.bar('trim', t(0, 0.5), t(1, 0.5), 0.07, white)
    for (let k = 1; k < 12; k++) f.bar('trim', t(k / 12, 0.5), t(k / 12, 1.25), 0.035, white)
    for (const q of [r - 0.35, r - 0.55]) f.bar('siding', t(0.1, 0.8, q), t(0.9, 0.8, q), 0.13, hex(0x8a6844))
  }
  f.round('shingle', 0, 0, 3.6, 6.1, r + 0.65, 0.75, green, 8)
  f.round('trim', 0, 0, 3.48, 3.62, r + 0.67, r + 0.67, white, 8)
  f.round('trim', 0, 0, 6.05, 6.5, 0.6, 0.6, white, 8)
  f.round('shingle', 0, 0, 6.45, 7, 0.85, 0.04, green, 8)
  for (const g of [f.at(0, 0, -Math.PI / 8), f.at(0, 0, Math.PI * 0.875)]) write(site, g, -1.2, 1.2, 3.2, 3.62, r * 0.924 + 0.14, words('Memorial Gazebo', { paper: '#f5f2ea', ink: '#2f4438', font: SERIF, size: 0.72 }), 0.6)
  for (let i = 0; i < 8; i++) site.block(f.plot(at(i, r, 0)[0] - 0.12, at(i, r, 0)[0] + 0.12, at(i, r, 0)[2] - 0.12, at(i, r, 0)[2] + 0.12), f.y + 3.5)
}

/** One of the town's three welcome signs: yellow cedar with the name standing off it, over a rusted steel planter. */
function welcome(site: Site, x: number, z: number, ux: number, uz: number): void {
  const f = new Frame(site.skins, x, z, ux, uz, Math.max(site.ground(x - ux * 2.4, z - uz * 2.4), site.ground(x + ux * 2.4, z + uz * 2.4)))
  const cedar = hex(0xcf9f5c)
  const rust = hex(0x8a4a2a)
  f.box('stone', -3.1, 3.1, -1, 0.75, -0.42, 0.42, hex(0xa0917a))
  f.box('trim', -3.2, 3.2, 0.75, 0.86, -0.5, 0.5, hex(0x6d6252), '')
  for (const s of [-2.5, 2.5]) f.box('trim', s - 0.13, s + 0.13, 0.8, 2.75, -0.13, 0.13, rust)
  for (let i = 0; i < 6; i++) f.box('siding', -2.9, 2.9, 0.98 + i * 0.29, 1.24 + i * 0.29, -0.09, 0.09, cedar.clone().multiplyScalar(0.92 + hash01(i * 5 + x) * 0.16), '')
  const name = site.text.panel(470, 116, words('Lafayette', { ink: '#33261b', font: SERIF, size: 0.8 }))
  for (const g of [f, f.at(0, 0, Math.PI)]) {
    write(site, g, -2.6, 2.6, 1.22, 2.5, 0.14, name, 1.5)
    g.box('trim', -3.5, 3.5, -0.9, 0.42, 0.45, 1.35, rust, 'ub')
  }
  for (let i = 0; i < 14; i++) {
    const side = i % 2 ? 0.9 : -0.9
    const [bx, by, bz] = f.world([-3.1 + (i / 13) * 6.2, 0.35, side])
    site.bush(bx, by, bz, 0.62, 0.5 + hash01(i * 3) * 0.3, i % 3 ? 0x7d9a5a : 0x9a7f9e)
  }
  site.block(f.plot(-3.5, 3.5, -1.35, 1.35), f.y + 2.7)
}
export const welcomeOakHill = (site: Site) => welcome(site, 351.5, -702, 0.57, 0.82)
export const welcomePleasantHill = (site: Site) => welcome(site, 2526, -1131.5, 0.98, -0.2)
export const welcomeAcalanes = (site: Site) => welcome(site, -2571.5, -283.5, -0.97, 0.23)

/** Over Easy: a ribbon of rusted steel that winds over itself, on the corner of Pleasant Hill Road. */
export function overEasy(site: Site): void {
  const f = stand(site, 2546.5, -911.5, 0.94, -0.34)
  const rust = [hex(0x8f4b2b), hex(0x7a3d22)]
  f.box('stucco', -2, 2, -0.8, 0.28, -0.95, 0.95, hex(0xb8b2a6))
  const n = 56
  const path = (t: number): [number, number, number] => {
    const a = t * Math.PI * 4
    return [Math.sin(a) * (1.75 - t * 0.35), 0.45 + 1.55 * (1 - Math.cos(a * 0.75)) + t * 0.5, Math.cos(a * 0.5) * 0.85]
  }
  // A flat band stood on edge, so it reads from the road as well as from the side.
  const rim = (t: number): P[] => {
    const [p, q] = [path(t - 0.004), path(t + 0.004)]
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
    const [nx, ny] = [(-(q[1] - p[1]) / long) * 0.2, ((q[0] - p[0]) / long) * 0.2]
    const [x, y, z] = path(t)
    return [[x + nx, y + ny, z + 0.2], [x - nx, y - ny, z + 0.2], [x - nx, y - ny, z - 0.2], [x + nx, y + ny, z - 0.2]]
  }
  for (let i = 0; i < n; i++) {
    const [p, q] = [rim(i / n), rim((i + 1) / n)]
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4
      f.face('trim', [p[k], q[k], q[m], p[m]], rust[k & 1])
    }
  }
  site.block(f.plot(-2, 2, -0.95, 0.95), f.y + 3)
}

/** The Brant's namesake at Dolores Drive: a tall steel cone cut with geese, lit from inside, by mosaic planters. */
export function brant(site: Site): void {
  const f = stand(site, -268.8, -323.4, 0.37, 0.93)
  const steel = hex(0xc6cbcb)
  f.round('stone', 0, 0, -0.6, 0.35, 0.95, 0.95, hex(0x8d8577), 16)
  f.round('trim', 0, 0, 0.35, 4.05, 0.62, 0.16, steel, 16)
  // Geese climbing round it, dark by day and glowing at night.
  for (let i = 0; i < 9; i++) {
    const t = i / 9
    const g = f.at(0, 0, i * 1.9)
    const y = 0.9 + t * 2.7
    const r = 0.62 - ((y - 0.35) / 3.7) * 0.46 + 0.02
    const k = 0.3 * (1 - t * 0.45)
    const goose = site.text.panel(60, 44, (c, w, h) => {
      c.strokeStyle = '#ffd68a'
      c.lineWidth = h * 0.12
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.beginPath()
      c.moveTo(w * 0.08, h * 0.3)
      c.quadraticCurveTo(w * 0.34, h * 0.2, w * 0.5, h * 0.62)
      c.quadraticCurveTo(w * 0.66, h * 0.2, w * 0.92, h * 0.3)
      c.moveTo(w * 0.5, h * 0.62)
      c.lineTo(w * 0.5, h * 0.9)
      c.stroke()
    })
    write(site, g, -k, k, y, y + k * 1.4, r, goose, 2.4)
  }
  // Black birds on blue.
  for (const s of [-3.6, 3.6]) {
    f.box('stucco', s - 1.5, s + 1.5, -0.7, 0.75, -0.6, 0.6, hex(0x2f6f9e))
    write(site, f, s - 1.45, s + 1.45, 0.05, 0.7, 0.61, (c, w, h) => {
      for (let y = 0; y < h; y += 7) {
        for (let x = 0; x < w; x += 7) {
          c.fillStyle = ['#2f7fb8', '#3b93c6', '#2a6a9d', '#66b3d4'][Math.floor(hash01(x * 3 + y * 17 + s) * 4)]
          c.fillRect(x, y, 6, 6)
        }
      }
      c.fillStyle = '#14181c'
      for (let i = 0; i < 6; i++) {
        const [x, y] = [w * (0.1 + i * 0.16), h * (0.32 + hash01(i * 9) * 0.4)]
        c.beginPath()
        c.ellipse(x, y, 11, 5, -0.4, 0, 7)
        c.ellipse(x + 9, y - 6, 4, 4, 0, 0, 7)
        c.fill()
      }
    }, 0.4)
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = f.world([s - 1.1 + i * 0.73, 0.7, 0])
      site.bush(x, y, z, 0.7, 0.75, 0x7f9a57)
    }
    site.block(f.plot(s - 1.5, s + 1.5, -0.6, 0.6), f.y + 0.8)
  }
  site.block(f.plot(-0.95, 0.95, -0.95, 0.95), f.y + 4)
}

/** Komorebi, light through leaves: six sheets of coloured glass turning round one post. */
export function komorebi(site: Site): void {
  const f = stand(site, -799, -100.6, 0.49, 0.87)
  f.round('stone', 0, 0, -0.6, 0.3, 1.1, 1.1, hex(0x9a9184), 18)
  f.round('trim', 0, 0, 0.3, 3.6, 0.09, 0.09, hex(0xb9bebd), 10)
  const glass = [0x3f9e6b, 0x8fc04a, 0xe0b93c, 0x3f8fae, 0x59b39b, 0xd9803a]
  glass.forEach((color, i) => {
    const g = f.at(0, 0, (i / 6) * Math.PI * 2)
    const tall = [1.95, 1.1, 1.6, 0.95, 1.75, 1.3][i]
    const y = 1.1 + (i % 3) * 0.35
    const leaf: [number, number][] = [[0.12, y], [0.75, y + tall * 0.12], [1.05, y + tall * 0.55], [0.7, y + tall], [0.12, y + tall * 0.86]]
    g.slab('neon', leaf, -0.02, 0.02, hex(color, 0.5))
  })
  site.block(f.plot(-1.1, 1.1, -1.1, 1.1), f.y + 3)
}

/** Friendly Gathering: bright birds sitting in a row at Brown Avenue, some on a ledge and some on a pole. */
export function birdRow(site: Site): void {
  const f = stand(site, 1299.5, -635.8, 0.14, 0.99)
  const coats = [0xd9402f, 0x2f7fc0, 0xf0b52c, 0x3f9a5a, 0x8a4fa8, 0xe8742c, 0x2aa7a0]
  f.box('stucco', -4, 4, -0.7, 0.8, -0.35, 0.35, hex(0xc9bfae))
  f.box('trim', -4.1, 4.1, 0.8, 0.92, -0.45, 0.45, hex(0x8f8574), '')
  const bird = (s: number, y: number, d: number, color: number, k: number) => {
    const c = hex(color)
    // Breast, neck and a round head, from the feet up.
    const rings: [number, number][] = [[0.1, 0.1], [0.2, 0.22], [0.34, 0.27], [0.48, 0.23], [0.58, 0.14], [0.66, 0.15], [0.76, 0.17], [0.86, 0.13], [0.92, 0.04]]
    for (let i = 1; i < rings.length; i++) f.round('trim', s, d, y + rings[i - 1][0] * k, y + rings[i][0] * k, rings[i - 1][1] * k, rings[i][1] * k, i > 4 ? hex(color, 1.15) : c, 10, i === rings.length - 1)
    for (const o of [-1, 1]) f.bar('trim', [s + o * 0.24 * k, y + 0.44 * k, d + 0.02], [s + o * 0.2 * k, y + 0.2 * k, d - 0.24 * k], 0.13 * k, hex(color, 0.72))
    f.bar('trim', [s, y + 0.74 * k, d + 0.1 * k], [s, y + 0.7 * k, d + 0.3 * k], 0.06 * k, hex(0xf2b233))
    f.bar('trim', [s, y + 0.3 * k, d - 0.12 * k], [s, y + 0.1 * k, d - 0.5 * k], 0.12 * k, hex(color, 0.7))
    for (const o of [-0.07, 0.07]) f.box('trim', s + o * k - 0.015, s + o * k + 0.015, y, y + 0.14 * k, d - 0.015, d + 0.015, hex(0x2a2a2a))
  }
  coats.forEach((c, i) => bird(-3.4 + i * 1.13, 0.92, 0, c, 1.05 + hash01(i * 11) * 0.35))
  f.round('siding', 5.6, -0.4, -0.8, 7.4, 0.15, 0.12, hex(0x6b5440), 8)
  f.box('siding', 4.4, 6.8, 6.6, 6.76, -0.48, -0.32, hex(0x6b5440), '')
  coats.slice(2).forEach((c, i) => bird(4.6 + i * 0.5, 6.76, -0.4, c, 0.75))
  site.block(f.plot(-4.1, 4.1, -0.45, 0.45), f.y + 0.95)
}

/** Blossoms: steel stems opening into flowers, by the turning to Risa Road. */
export function blossoms(site: Site): void {
  const f = stand(site, -845.6, -41, 0.3, 0.95)
  f.round('stone', 0, 0, -0.6, 0.25, 1.5, 1.5, hex(0x9a9184), 18)
  const petals = [0xd8433c, 0xf0a63a, 0xe06a8f]
  for (let i = 0; i < 3; i++) {
    const [s, d] = [Math.sin(i * 2.1) * 0.7, Math.cos(i * 2.1) * 0.6]
    const y = 3.2 + i * 0.75
    f.bar('trim', [s * 0.4, 0.2, d * 0.4], [s, y, d], 0.12, hex(0x5c7a66))
    for (let k = 0; k < 7; k++) {
      const [a, b] = [(k / 7) * Math.PI * 2, ((k + 0.5) / 7) * Math.PI * 2]
      const e = ((k + 1) / 7) * Math.PI * 2
      const tip: P = [s + Math.sin(b) * 0.95, y + 0.5, d + Math.cos(b) * 0.95]
      const [p, q]: P[] = [[s + Math.sin(a) * 0.32, y + 0.12, d + Math.cos(a) * 0.32], [s + Math.sin(e) * 0.32, y + 0.12, d + Math.cos(e) * 0.32]]
      const mid: P = [s, y, d]
      const c = hex(petals[i], k % 2 ? 1 : 0.86)
      for (const face of [[mid, p, tip], [mid, tip, q], [tip, p, mid], [q, tip, mid]]) f.face('trim', face, c)
    }
    f.round('trim', s, d, y + 0.02, y + 0.28, 0.2, 0.12, hex(0xf3d267), 8)
  }
  site.block(f.plot(-1.5, 1.5, -1.5, 1.5), f.y + 3)
}

function flag(site: Site, x: number, z: number, tall: number, stripes: string[] | 'us' | 'bear'): void {
  const f = stand(site, x, z, 0.4, 0.9)
  f.round('trim', 0, 0, -0.5, tall, 0.07, 0.045, hex(0xd9dcda), 8)
  f.round('trim', 0, 0, tall, tall + 0.16, 0.09, 0.03, hex(0xd2a93a), 8)
  const cloth = site.text.panel(150, 86, (c, w, h) => {
    if (stripes === 'us') {
      for (let i = 0; i < 13; i++) {
        c.fillStyle = i % 2 ? '#f4f1ea' : '#b3242f'
        c.fillRect(0, (h * i) / 13, w, h / 13 + 1)
      }
      c.fillStyle = '#27386a'
      c.fillRect(0, 0, w * 0.4, (h * 7) / 13)
      c.fillStyle = '#ffffff'
      for (let i = 0; i < 30; i++) c.fillRect(w * (0.03 + (i % 6) * 0.062), h * (0.05 + Math.floor(i / 6) * 0.1), 2.4, 2.4)
    } else if (stripes === 'bear') {
      c.fillStyle = '#f4f1ea'
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#b3242f'
      c.fillRect(0, h * 0.84, w, h * 0.16)
      c.beginPath()
      c.arc(w * 0.14, h * 0.18, h * 0.08, 0, 7)
      c.fill()
      c.fillStyle = '#6b4a2f'
      c.fillRect(w * 0.32, h * 0.36, w * 0.36, h * 0.2)
      c.fillRect(w * 0.64, h * 0.32, w * 0.1, h * 0.14)
      for (const s of [0.34, 0.42, 0.56, 0.63]) c.fillRect(w * s, h * 0.5, w * 0.045, h * 0.18)
    } else {
      stripes.forEach((color, i) => {
        c.fillStyle = color
        c.fillRect(0, (h * i) / stripes.length, w, h / stripes.length + 1)
      })
    }
  })
  // Two folds, so that it hangs like cloth from any side.
  const [y0, y1] = [tall - 1.35, tall - 0.12]
  const half = (a: number, b: number) => ({ ...cloth, x: cloth.x + cloth.w * a, w: cloth.w * (b - a) })
  const pts: [number, number][] = [[0.06, 0], [0.8, 0.2], [1.5, -0.05], [2.1, 0.16]]
  for (let i = 0; i < 3; i++) {
    const [[s0, d0], [s1, d1]] = [pts[i], pts[i + 1]]
    const part = half(i / 3, (i + 1) / 3)
    const corners: P[] = [[s0, y0 - i * 0.05, d0], [s1, y0 - i * 0.05 - 0.05, d1], [s1, y1 - i * 0.05 - 0.05, d1], [s0, y1 - i * 0.05, d0]]
    site.text.hang(part, corners.map((p) => f.world(p)), 0.3)
    // Seen from behind it reads the other way round, as a flag does.
    const back = corners.map(([s, y, d]): P => [s, y, d - 0.02])
    site.text.hang({ ...part, x: part.x + part.w, w: -part.w }, [back[1], back[0], back[3], back[2]].map((p) => f.world(p)), 0.3)
  }
}

/** The Veterans Memorial Building: three flags on the corner of Risa Road, and its name facing the boulevard. */
export function veteransHall(site: Site): void {
  flag(site, -841, -43, 10.5, 'us')
  flag(site, -839.4, -40.4, 9, 'bear')
  flag(site, -842.6, -45.6, 9, ['#1f2a4f', '#1f2a4f', '#c9a64a'])
  signStone(site, -792.4, -58.8, 0.9, -0.44, ['Lafayette Veterans', 'Memorial Building'], { wide: 4, paper: '#33404d', ink: '#efe2bd', body: 0x9c8d76 })
}

export function fireFlag(site: Site): void {
  flag(site, 1737.5, -836.5, 8, 'us')
}

/** The bell tower of Lafayette United Methodist on Moraga Road. The scan puts its point at about 13 m. */
export function methodistTower(site: Site): void {
  const f = new Frame(site.skins, 547.6, -207.4, 1, -0.12, site.ground(547.6, -207.4))
  const white = hex(0xf4f0e6)
  const slate = hex(0x5d5a56)
  const w = 2
  f.box('siding', -w, w, -0.8, 8, -w, w, white, 'ut')
  for (let i = 0; i < 4; i++) {
    const g = f.at(0, 0, (i * Math.PI) / 2)
    g.box('trim', -0.7, 0.7, 5.4, 7.3, w, w + 0.05, hex(0x3a3f42), 'b')
    for (let k = 0; k < 6; k++) g.box('trim', -0.7, 0.7, 5.5 + k * 0.3, 5.62 + k * 0.3, w + 0.05, w + 0.14, white, 'b')
    g.box('trim', -w - 0.12, w + 0.12, 7.85, 8.1, w, w + 0.18, white, 'b')
  }
  f.hip('shingle', -w, w, -w, w, 8.1, 4.1, slate, { over: 0.25, trim: white })
  f.box('trim', -0.05, 0.05, 12.2, 13.5, -0.05, 0.05, white)
  f.box('trim', -0.36, 0.36, 12.95, 13.06, -0.05, 0.05, white, '')
}

/** Saint Perpetua's cross, on the north end of its ridge. */
export function perpetuaCross(site: Site): void {
  const f = new Frame(site.skins, 1025.6, 749, 0.94, 0.34, site.ground(1025.6, 749))
  const [clay, white] = [hex(0xb0705a), hex(0xf0e6d2)]
  f.box('stucco', -0.9, 0.9, 6.5, 9.2, -0.9, 0.9, white, 'u')
  f.hip('tile', -0.9, 0.9, -0.9, 0.9, 9.2, 0.8, clay, { over: 0.25 })
  f.box('trim', -0.07, 0.07, 9.9, 11.7, -0.07, 0.07, hex(0x3b2f27))
  f.box('trim', -0.5, 0.5, 11, 11.14, -0.07, 0.07, hex(0x3b2f27), '')
}

const FIELD: [number, number][] = [[2504.9, -1821.3], [2550.3, -1839], [2590.2, -1736.7], [2544.8, -1719.1]]

/** The Dons' field at Acalanes: green turf with its yard lines, a red track round it, goalposts and stands. */
export function donsField(site: Site): void {
  const [a, b, , e] = FIELD
  const wide = Math.hypot(b[0] - a[0], b[1] - a[1])
  const long = Math.hypot(e[0] - a[0], e[1] - a[1])
  const cx = (FIELD[0][0] + FIELD[2][0]) / 2
  const cz = (FIELD[0][1] + FIELD[2][1]) / 2
  // Across the field is s, along it is d.
  const f = new Frame(site.skins, cx, cz, (b[0] - a[0]) / wide, (b[1] - a[1]) / wide, site.ground(cx, cz))
  const y = (s: number, d: number) => {
    const [x, , z] = f.world([s, 0, d])
    return site.ground(x, z) - f.y
  }
  const patch = (skin: 'turf' | 'stucco' | 'trim', q: [number, number][], up: number, color: ReturnType<typeof hex>) => f.face(skin, q.map(([s, d]): P => [s, y(s, d) + up, d]), color)
  const [w, l] = [wide / 2, long / 2]
  const grass = [hex(0x2f5a38), hex(0x37673f)]
  const rows = 22
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < 8; i++) {
      const [s0, s1] = [-w + (wide * i) / 8, -w + (wide * (i + 1)) / 8]
      const [d0, d1] = [-l + (long * j) / rows, -l + (long * (j + 1)) / rows]
      patch('turf', [[s0, d1], [s1, d1], [s1, d0], [s0, d0]], 0.1, grass[(j >> 1) & 1])
    }
  }
  // Two straights and two half circles, from the edge of the turf out to the outer lane.
  const track = hex(0xa9533f)
  const straight = l - 14
  const lane = (t: number, k: number): [number, number] => {
    // t runs once round, from 0 to 1.
    const R = w - 1.5 + k
    const half = Math.PI * R
    const around = 2 * (2 * straight + half)
    let u = t * around
    if (u < 2 * straight) return [R, -straight + u]
    u -= 2 * straight
    if (u < half) return [Math.cos(u / R) * R, straight + Math.sin(u / R) * R]
    u -= half
    if (u < 2 * straight) return [-R, straight - u]
    u -= 2 * straight
    return [-Math.cos(u / R) * R, -straight - Math.sin(u / R) * R]
  }
  const n = 96
  for (let i = 0; i < n; i++) {
    const [t0, t1] = [i / n, (i + 1) / n]
    patch('stucco', [lane(t0, 0), lane(t1, 0), lane(t1, 8.4), lane(t0, 8.4)], 0.07, track)
    for (const k of [1.6, 2.9, 4.2, 5.5, 6.8]) patch('trim', [lane(t0, k), lane(t1, k), lane(t1, k + 0.07), lane(t0, k + 0.07)], 0.1, hex(0xe9ddd0))
  }
  const white = hex(0xf2f2ec)
  const [hw, hl] = [Math.min(24.4, w - 0.6), Math.min(54.9, l - 0.6)]
  const strip = (s0: number, s1: number, d0: number, d1: number) => {
    const m = Math.max(1, Math.round(Math.max(s1 - s0, d1 - d0) / 6))
    for (let i = 0; i < m; i++) {
      const alongS = s1 - s0 > d1 - d0
      const at = (k: number) => (alongS ? s0 + ((s1 - s0) * k) / m : d0 + ((d1 - d0) * k) / m)
      patch('trim', alongS ? [[at(i), d1], [at(i + 1), d1], [at(i + 1), d0], [at(i), d0]] : [[s0, at(i + 1)], [s1, at(i + 1)], [s1, at(i)], [s0, at(i)]], 0.13, white)
    }
  }
  const goal = hl - 9.14
  for (let i = 0; i <= 20; i++) strip(-hw, hw, -goal + (goal * i) / 10 - 0.09, -goal + (goal * i) / 10 + 0.09)
  for (const s of [-hw, hw]) strip(s - 0.1, s + 0.1, -hl, hl)
  for (const d of [-hl, hl]) strip(-hw, hw, d - 0.08, d + 0.08)
  // Blue ends, as the school's colours are blue and white.
  for (const side of [-1, 1]) {
    const [d0, d1] = side < 0 ? [-hl + 0.2, -goal - 0.2] : [goal + 0.2, hl - 0.2]
    for (let i = 0; i < 8; i++) patch('turf', [[-hw + (hw * i) / 4, d1], [-hw + (hw * (i + 1)) / 4, d1], [-hw + (hw * (i + 1)) / 4, d0], [-hw + (hw * i) / 4, d0]], 0.115, hex(0x2a4474))
    const g = side * hl
    const at = y(0, g)
    const gold = hex(0xf0cf3f)
    f.bar('trim', [0, at, g + side * 1.2], [0, at + 3.05, g], 0.16, gold)
    f.bar('trim', [-2.85, at + 3.05, g], [2.85, at + 3.05, g], 0.12, gold)
    for (const s of [-2.85, 2.85]) f.bar('trim', [s, at + 3.05, g], [s, at + 9.1, g], 0.1, gold)
  }
  // Stands along the school side, five rows of planks.
  const s0 = -w - 9.2
  const foot = y(s0, 0)
  for (let i = 0; i < 6; i++) f.box('trim', s0 - 0.75 * (i + 1), s0 - 0.75 * i, foot - 0.4, foot + 0.45 * (i + 1), -22, 22, hex(i % 2 ? 0xb9bdbd : 0xa8adad), 'u')
  site.block(f.plot(s0 - 4.5, s0, -22, 22), f.y + foot + 2.7)
}

/** Lafayette Elementary's playground, between the two buildings of 2019: a climbing tower with a slide, under a yellow shade. */
export function schoolPlay(site: Site): void {
  const f = stand(site, 640.8, -153.2)
  const ring = (s0: number, s1: number, d0: number, d1: number) => {
    const q = f.plot(s0, s1, d0, d1)
    return [0, 2, 4, 6].map((k): [number, number] => [q[k], q[k + 1]])
  }
  site.lay('slab', ring(-8, 8.2, 6.7, 11.8), hex(0xc6bfb1), { lift: 0.02 })
  site.lay('sod', ring(-7.4, 7.6, -6.4, 6.6), hex(0x775d44), { lift: 0.04 })
  const timber = hex(0x7c6248)
  for (const [s0, s1, d0, d1] of [[-7.55, 7.75, -6.55, -6.4], [-7.55, 7.75, 6.6, 6.75], [-7.55, -7.4, -6.4, 6.6], [7.6, 7.75, -6.4, 6.6]]) f.box('trim', s0, s1, -0.5, 0.18, d0, d1, timber)

  // The shade: four posts, and a sail that rises to a point.
  const [c, e] = [-2.3, -0.3]
  const steel = hex(0xb9bdbb)
  const eaves: P[] = [[c - 2.9, 3.4, e + 3.5], [c + 2.9, 3.4, e + 3.5], [c + 2.9, 3.4, e - 3.5], [c - 2.9, 3.4, e - 3.5]]
  eaves.forEach((p, i) => {
    const q = eaves[(i + 1) % 4]
    const top: P = [c, 4.7, e]
    f.face('cloth', [p, q, top], hex(0xf2cf2e))
    f.face('cloth', [top, q, p], hex(0xd9b52a))
    f.round('trim', p[0], p[2], -0.4, 3.42, 0.07, 0.07, steel, 8)
  })
  site.cover(f.plot(c - 2.9, c + 2.9, e - 3.5, e + 3.5), f.y + 3.4)

  // The tower, with steps on one side, a slide on the other and a ladder at the back.
  const [blue, red] = [hex(0x2a6a9c), hex(0xc8442f)]
  f.box('trim', c - 0.8, c + 0.8, 1.1, 1.22, e - 0.8, e + 0.8, blue, '')
  for (const s of [-0.75, 0.75]) for (const d of [-0.75, 0.75]) f.box('trim', c + s - 0.05, c + s + 0.05, -0.3, 2.25, e + d - 0.05, e + d + 0.05, steel)
  for (const y of [1.7, 2.15]) f.bar('trim', [c - 0.75, y, e + 0.75], [c + 0.75, y, e + 0.75], 0.06, red)
  for (let k = 1; k < 5; k++) f.box('trim', c - 0.8 - 0.3 * k, c - 0.5 - 0.3 * k, 1.16 - 0.24 * k, 1.22 - 0.24 * k, e - 0.4, e + 0.4, blue, '')
  for (const d of [-0.42, 0.42]) f.bar('trim', [c - 0.8, 1.16, e + d], [c - 2, 0.16, e + d], 0.1, steel)
  const slide: [number, number][] = [[c + 0.8, 1.2], [c + 2.8, 0.34], [c + 3.4, 0.28]]
  for (let k = 0; k < 2; k++) {
    const [[s0, y0], [s1, y1]] = [slide[k], slide[k + 1]]
    f.face('trim', [[s0, y0, e + 0.3], [s1, y1, e + 0.3], [s1, y1, e - 0.3], [s0, y0, e - 0.3]], red)
    f.face('trim', [[s0, y0 - 0.02, e - 0.3], [s1, y1 - 0.02, e - 0.3], [s1, y1 - 0.02, e + 0.3], [s0, y0 - 0.02, e + 0.3]], red)
    for (const d of [-0.32, 0.32]) f.bar('trim', [s0, y0 + 0.08, e + d], [s1, y1 + 0.08, e + d], 0.12, red)
  }
  for (const s of [-0.4, 0.4]) f.bar('trim', [c + s, 0, e - 1.5], [c + s, 1.2, e - 0.8], 0.06, steel)
  for (let k = 1; k < 5; k++) f.bar('trim', [c - 0.4, 0.24 * k, e - 1.5 + 0.14 * k], [c + 0.4, 0.24 * k, e - 1.5 + 0.14 * k], 0.05, steel)
  site.block(f.plot(c - 0.8, c + 0.8, e - 0.8, e + 0.8), f.y + 1.22)
  bench(site, f, 5, 5.4)
}

const GRAVES: [number, number][] = [[2196, -955], [2290, -958], [2290, -868], [2196, -868]]

/** Lafayette Cemetery, beside the hotel: rows of stones under old trees, and a gate on the boulevard. */
export function cemetery(site: Site): void {
  const [[x0, z0], , [x1, z1]] = GRAVES
  const greys = [0xb9b5ab, 0xa39f95, 0x8b8a86, 0xcfc9bd, 0xd9d4ca]
  let i = 0
  for (let z = z0; z < z1; z += 5.2) {
    for (let x = x0; x < x1; x += 3.1) {
      i++
      if (hash01(i * 7) < 0.42 || Math.abs(z + 915) < 4) continue
      const px = x + (hash01(i * 3) - 0.5) * 1.1
      const pz = z + (hash01(i * 5) - 0.5) * 0.9
      const f = stand(site, px, pz, (hash01(i * 13) - 0.5) * 0.12, -1)
      const c = hex(greys[Math.floor(hash01(i * 17) * greys.length)])
      const [w, h] = [0.26 + hash01(i * 19) * 0.22, 0.55 + hash01(i * 23) * 0.55]
      if (hash01(i * 29) < 0.3) f.box('trim', -w - 0.1, w + 0.1, -0.2, 0.12, -0.2, 0.2, c)
      else {
        f.box('trim', -w - 0.08, w + 0.08, -0.3, 0.12, -0.17, 0.17, c)
        f.box('trim', -w, w, 0.12, h * 0.82, -0.08, 0.08, c)
        f.box('trim', -w * 0.72, w * 0.72, h * 0.82, h, -0.08, 0.08, c)
      }
    }
  }
  signStone(site, 2196, -959.5, -0.97, 0.2, ['Lafayette', 'Cemetery'], { wide: 3, paper: '#2d312e', ink: '#e7dfc9', body: 0x8d8577 })
}

export const shell = shellCanopy
