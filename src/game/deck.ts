import { Frame } from './kit.ts'
import { SANS, hex, words, write, type Site } from './site.ts'

/**
 * The parking deck between First and Second Street. From the boulevard you drive straight onto its roof;
 * on Golden Gate Way, seven metres lower, it is a building. scripts/streets/deck.py took it out of the ground.
 */
const TOP = 91.22
/** Its open sides, each with the building on the left of the way it runs seen from above. */
const FRONT: [number, number][] = [[885.3, -422.4], [937.1, -425.5]]
const EAST: [number, number][] = [[937.1, -425.5], [936.6, -437.2], [932.4, -437.4], [931.9, -448.4]]
const WEST: [number, number][] = [[884.5, -446.8], [885.3, -422.4]]
const edge = (x: number) => -422.4 - (x - 885.3) * 0.0598

/** Where its floor spans the gap between the walls and the ground they hold back. */
export const DECK_FLOORS = [
  ...Array.from({ length: 8 }, (_, i) => {
    const [x0, x1] = [885.4 + i * 6.45, 885.4 + (i + 1) * 6.45]
    const south = edge(x1) - 0.1
    return { x: (x0 + x1) / 2, z: (south - 431.2) / 2, w: x1 - x0, d: south + 431.2, y: TOP }
  }),
  { x: 932.4, z: -434.2, w: 8.4, d: 6, y: TOP },
  { x: 929, z: -443.1, w: 6.4, d: 11.8, y: TOP },
  { x: 889.2, z: -438.95, w: 9.2, d: 15.5, y: TOP },
]

const WALL = 0xd2c3a8
const CONCRETE = 0xa7a297

/** One side: columns, bands of wall, and the dark of the two parking levels between them. `end` closes the one that meets the bank. */
function side(site: Site, a: [number, number], b: [number, number], low: number, entry = -1, end?: 'start' | 'finish'): Frame {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1])
  const f = new Frame(site.skins, a[0], a[1], (b[0] - a[0]) / w, (b[1] - a[1]) / w, TOP - 7.1)
  const wall = hex(WALL)
  const bays = Math.max(1, Math.round(w / 6.5))
  const bay = w / bays
  const dark = hex(0x1c1d1f)
  // Upper level, always clear of the ground; the lower one only along the street.
  f.box('stucco', 0, w, 6.15, 8.15, -0.3, 0, wall, 'u')
  f.box('trim', -0.05, w + 0.05, 8.15, 8.25, -0.38, 0.08, hex(CONCRETE), '')
  f.box('stucco', 0, w, low ? 2.95 : -1, 4.35, -0.3, 0, wall, low ? '' : 'u')
  // The dark stops inside the corner columns, or it would show through the wall round the corner.
  const [p, q] = [0.34, w - 0.34]
  f.face('trim', [[p, 4, -1.6], [q, 4, -1.6], [q, 7.08, -1.6], [p, 7.08, -1.6]], dark)
  f.face('trim', [[p, 7.08, -0.3], [p, 7.08, -1.6], [q, 7.08, -1.6], [q, 7.08, -0.3]], dark)
  f.face('trim', [[p, -0.6, -0.3], [p, 7.08, -0.3], [p, 7.08, -1.6], [p, -0.6, -1.6]], dark)
  f.face('trim', [[q, -0.6, -1.6], [q, 7.08, -1.6], [q, 7.08, -0.3], [q, -0.6, -0.3]], dark)
  f.face('trim', [[p, 4.35, -1.6], [p, 4.35, -0.3], [q, 4.35, -0.3], [q, 4.35, -1.6]], hex(CONCRETE, 0.35))
  if (low) f.face('trim', [[p, -0.6, -1.6], [q, -0.6, -1.6], [q, 3, -1.6], [p, 3, -1.6]], dark)
  for (let i = 0; i < bays; i++) {
    const [s0, s1] = [i * bay, (i + 1) * bay]
    // The bay at the corner is solid: the bank it holds back comes right up behind it.
    if (low && i !== entry) f.box('stucco', s0, s1, -1, i ? 1 : 2.95, -0.3, 0, wall, 'u')
    for (const y of i === entry || !low ? [5] : [1.45, 5]) f.box('trim', s0, s1, y, y + 0.05, -0.18, -0.12, hex(0x55585a), '')
  }
  // The bank behind the way in would show, so the dark comes forward there.
  if (entry >= 0) f.face('trim', [[entry * bay, -0.6, -0.4], [(entry + 1) * bay, -0.6, -0.4], [(entry + 1) * bay, 3, -0.4], [entry * bay, 3, -0.4]], dark)
  for (let i = 0; i <= bays; i++) {
    const s = Math.min(w - 0.3, Math.max(0.3, i * bay))
    f.box('stucco', s - 0.3, s + 0.3, -1, 7.2, -0.35, 0.14, hex(WALL, 0.92), 'u')
  }
  if (end) f.box('stucco', end === 'start' ? 0 : w - 0.36, end === 'start' ? 0.36 : w, -1, 7.1, -1.75, -0.1, wall, 'u')
  site.block(f.plot(0, w, -0.35, 0.14), TOP + 1.1)
  return f
}

export function parkingDeck(site: Site): void {
  const f = side(site, FRONT[0], FRONT[1], 1, 1)
  for (let i = 1; i < EAST.length; i++) side(site, EAST[i - 1], EAST[i], 0, -1, i === EAST.length - 1 ? 'finish' : undefined)
  side(site, WEST[0], WEST[1], 0, -1, 'start')
  const bay = 51.9 / 8
  write(site, f, bay + 0.7, bay * 2 - 0.7, 3.2, 4.1, 0.03, words('PARKING', { paper: '#2c4f86', ink: '#f4f1ea', font: SANS, size: 0.66 }), 0.8)
  f.box('trim', bay + 0.3, bay * 2 - 0.3, 2.72, 2.84, -0.2, 0.3, hex(0xe0b23a), '')
  for (const floor of DECK_FLOORS) {
    const [x0, x1, z0, z1] = [floor.x - floor.w / 2, floor.x + floor.w / 2, floor.z - floor.d / 2, floor.z + floor.d / 2]
    const y = floor.y + (floor.d > 10.5 ? 0.004 : 0)
    const put = (x: number, z: number) => site.skins.trim.vertex(x, y, z, 0, 1, 0, x / 3, z / 3, hex(CONCRETE))
    for (const [x, z] of [[x0, z1], [x1, z1], [x1, z0], [x0, z1], [x1, z0], [x0, z0]]) put(x, z)
    // Its edge toward the boulevard slopes down onto the asphalt.
    for (const [x, out] of [[x0, 0], [x1, 0], [x1, 1.5], [x0, 0], [x1, 1.5], [x0, 1.5]]) site.skins.trim.vertex(x, y - out * 0.3, z0 - out, 0, 0.958, -0.287, x / 3, (z0 - out) / 3, hex(CONCRETE))
  }
  // The row of stalls along the front.
  const white = hex(0xe9e6dd)
  for (let i = 1; i < 18; i++) f.box('trim', i * 2.75 + 0.6, i * 2.75 + 0.7, 7.12, 7.135, -5.9, -0.7, white, 'u')
}
