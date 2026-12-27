import { Frame } from './kit.ts'
import { hex, words, write, type Site } from './site.ts'

/**
 * The boulevard's gas stations. A map draws a pump canopy as one more building, and the
 * laser scan cannot see what is under it, so these are named here. Roofs and heights are the
 * scan's. Posts, pumps and lettering are ordinary ones, set out to suit the roof.
 */
interface Canopy {
  /** Across the ridge and along it, to the edge of the roof. */
  wide: number
  long: number
  /** Top of the roof at its edge, and how much higher the ridge is. */
  eave: number
  rise: number
  roof: number
  cover: 'tile' | 'shingle'
}

interface Brand {
  name: string
  ink: string
  band: number
}

const CHEVRON: Brand = { name: 'Chevron', ink: '#1d4f91', band: 0x2a5c9a }
const SHELL: Brand = { name: 'Shell', ink: '#c9282d', band: 0xf1c22c }
const UNION: Brand = { name: '76', ink: '#d9501e', band: 0xd9501e }

const CREAM = 0xf0eadc
const TILE = 0xb67f64

/** `f` stands at the middle of the canopy, with the ridge running away from its front. */
function canopy(site: Site, f: Frame, { wide, long, eave, rise, roof, cover }: Canopy, { name, ink, band }: Brand): void {
  const [w, l] = [wide / 2, long / 2]
  const cream = hex(CREAM)
  const dark = hex(0x2c2f33)
  const foot = (s: number, d: number) => {
    const [x, , z] = f.world([s, 0, d])
    return site.ground(x, z) - f.y
  }
  // The concrete pad follows the lot.
  const [m, n] = [4, 7]
  const pad = hex(0xa9a59b)
  const lay = (i: number, j: number): [number, number, number] => {
    const s = (w + 1.4) * ((2 * i) / m - 1)
    const d = (l + 0.8) * ((2 * j) / n - 1)
    return [s, foot(s, d) + 0.05, d]
  }
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) f.face('stucco', [lay(i, j + 1), lay(i + 1, j + 1), lay(i + 1, j), lay(i, j)], pad)
  // A level fascia all round, and the pitched roof standing on it.
  const base = eave - 0.62
  site.cover(f.plot(-w, w, -l, l), f.y + eave + rise / 2)
  f.box('trim', -w + 0.12, w - 0.12, base, eave - 0.1, -l + 0.12, l - 0.12, cream, 't')
  f.gable(cover, -w, w, -l, l, eave - 0.16, rise, hex(roof), { over: 0, wall: 'stucco', wallColor: cream, trim: hex(CREAM, 0.86) })
  for (const [y0, y1] of [[base - 0.02, base + 0.08]]) f.box('trim', -w + 0.08, w - 0.08, y0, y1, -l + 0.08, l - 0.08, hex(band), 't')
  const size = name.length > 3 ? 2.1 : 0.95
  const sign = site.text.panel(size * 90, 40, words(name, { ink, size: 0.92 }))
  for (const [s, d, turn, out] of [[0, l, 0, -0.1], [0, -l, Math.PI, -0.1], [w, 0, Math.PI / 2, -0.1], [-w, 0, -Math.PI / 2, -0.1]]) {
    write(site, f.at(s, d, turn), -size / 2, size / 2, base + 0.1, base + 0.5, out, sign, 0.8)
  }
  // Two islands in line under the ridge: a post at each end, and a pump between them.
  for (const mid of [-l * 0.5, l * 0.5]) {
    const y = foot(0, mid)
    f.box('stucco', -0.55, 0.55, y - 0.4, y + 0.17, mid - 2.1, mid + 2.1, hex(0xc9c5ba))
    for (const d of [mid - 1.75, mid + 1.75]) f.box('trim', -0.17, 0.17, y, base, d - 0.17, d + 0.17, cream, 'tu')
    f.box('trim', -0.29, 0.29, y + 0.17, y + 1.5, mid - 0.52, mid + 0.52, hex(0xe9e9e6))
    f.box('trim', -0.31, 0.31, y + 1.5, y + 2.05, mid - 0.56, mid + 0.56, hex(band))
    for (const side of [-1, 1]) {
      const [a, b] = side < 0 ? [-0.33, -0.28] : [0.28, 0.33]
      f.box('trim', a, b, y + 0.95, y + 1.38, mid - 0.34, mid + 0.34, dark)
      f.box('trim', a, b, y + 0.62, y + 0.86, mid - 0.4, mid + 0.4, dark)
    }
    site.block(f.plot(-0.55, 0.55, mid - 2.1, mid + 2.1), f.y + y + 2.05)
  }
}

const stand = (site: Site, x: number, z: number, yaw: number, y: number) => new Frame(site.skins, x, z, Math.cos(yaw), -Math.sin(yaw), y)

/** The corner of the boulevard and Golden Gate Way, across from the Park Theater. */
export function plazaChevron(site: Site): void {
  canopy(site, stand(site, 630.1, -437, -0.1909, 90.63), { wide: 7, long: 14, eave: 4.58, rise: 0.74, roof: TILE, cover: 'tile' }, CHEVRON)
}

export function boulevard76(site: Site): void {
  canopy(site, stand(site, 714.9, -502.5, 0.1638, 92.38), { wide: 8, long: 15, eave: 4.82, rise: 1.16, roof: TILE, cover: 'tile' }, UNION)
}

/** The east end, at Mt. Diablo Boulevard and Hampton Road: a flat roof, with the shop in halls.json behind it. */
export function shellCanopy(site: Site): void {
  canopy(site, stand(site, 1657.6, -801.5, 0.4113, site.ground(1657.6, -801.5)), { wide: 13.4, long: 16, eave: 4.86, rise: 0.12, roof: 0xc9c7bf, cover: 'shingle' }, SHELL)
}

/** At Stanley Boulevard and Pleasant Hill Road, by the high school. */
export function stanleyShell(site: Site): void {
  canopy(site, stand(site, 2421, -1580.8, 0.4041, site.ground(2421, -1580.8)), { wide: 10.5, long: 16, eave: 4.4, rise: 0.12, roof: 0xd6d3ca, cover: 'shingle' }, SHELL)
}

/** The west end, by Happy Valley Road: a hipped shop with its canopy reaching out to the boulevard. */
export function westChevron(site: Site): void {
  const f = stand(site, -92.4, -376.3, 0.164, 100.95)
  const roof = 0x9b8b76
  const cream = hex(0xe9e0cd)
  const [s0, s1, d0, d1] = [-10.2, 11.7, -7.7, 0.7]
  f.box('stucco', s0, s1, -0.9, 3.86, d0, d1, cream, 'tu')
  f.box('stucco', s1, 16.7, -0.9, 3.86, d0, -2.8, cream, 'tul')
  f.hip('shingle', s0, s1, d0, d1, 3.94, 1.66, hex(roof), { over: 0.8, trim: hex(CREAM) })
  f.gable('shingle', 9, 16.7, d0, -2.8, 4.1, 0.95, hex(roof), { axis: 's', over: 0.7, wall: 'stucco', wallColor: cream, trim: hex(CREAM) })
  site.block(f.plot(s0, s1, d0, d1), f.y + 5)
  site.block(f.plot(s1, 16.7, d0, -2.8), f.y + 4.6)
  // The shop looks out past the pumps.
  const front = f.at(0, d1)
  const frame = hex(0x3a3d40)
  for (const [a, b, seed] of [[-9.4, -6.6, 11], [-5.8, -3, 12], [-0.8, 2.2, 14], [3, 6, 15], [6.8, 10.8, 16]]) front.window(a, b, 0.5, 2.75, 0, seed, frame, { cols: 2, upstairs: false })
  front.window(-2.7, -1.1, 0.02, 2.75, 0, 13, frame, { cols: 2, upstairs: false })
  canopy(site, f.at(-4.25, 8.4), { wide: 8.5, long: 13.4, eave: 4.3, rise: 0.89, roof, cover: 'shingle' }, CHEVRON)
}
