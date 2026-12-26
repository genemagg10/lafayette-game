import { Frame } from './kit.ts'
import { hash01 } from './math.ts'
import { SERIF, hex, words, write, type Site } from './site.ts'

/**
 * Lafayette Community Garden, across the boulevard from the reservoir. The raised beds stand where the laser scan
 * shows them, in rows and in a ring round a planter. What grows in them, the fence and the signs are a guess.
 */

/** The middle of each bed, how long and wide it is, and how far it is turned, in degrees from east to south. */
const BEDS = [
  [-1486.8, -155.9, 4.7, 1.2, 118], [-1485, -155, 5.7, 1.2, 120], [-1483.1, -154, 6, 1.2, 122], [-1480.3, -154.7, 3.9, 1.1, 117],
  [-1478.5, -152.7, 5, 1.2, 119], [-1476.2, -149.4, 4.2, 1.2, 121], [-1474.1, -149.8, 4.4, 1.1, 117], [-1472.3, -148.9, 4.4, 1.1, 117],
  [-1474.7, -146.1, 2.2, 0.9, 31], [-1488.6, -150.2, 5.6, 1.3, 25], [-1484.7, -147.6, 1.6, 1, 45],
  [-1467.9, -144.6, 4, 1.3, 129], [-1465.6, -144.4, 2.4, 1, 106], [-1467.1, -141.7, 1.6, 1, 90], [-1464.5, -141.9, 4.6, 1.2, 117],
  [-1462.7, -140.7, 4.1, 1.2, 123], [-1461, -139.2, 4, 1.2, 122], [-1463.1, -148.2, 2.8, 1.1, 117], [-1461.5, -147, 3.9, 1.2, 119],
  [-1459.7, -145.9, 4.4, 1.2, 121], [-1458, -144.8, 5.2, 1.2, 121], [-1465, -149.4, 1.7, 1, 90], [-1459, -138.2, 1.8, 0.8, 98],
  [-1462.2, -154.2, 3.3, 1.2, 117], [-1459.2, -154.8, 5.4, 1.3, 120], [-1453.7, -141.9, 5.8, 1.5, 165], [-1447.9, -138, 5.4, 1.5, 75],
  [-1456.5, -136.3, 4.2, 1.3, 63], [-1457.5, -133.3, 3, 1.2, 30], [-1451.1, -133.2, 4.6, 1.1, 174], [-1461.7, -132.9, 3.2, 1.3, 5],
  [-1453.5, -131, 1.8, 0.8, 27], [-1449, -127.9, 3.2, 1.1, 30], [-1447.4, -130.1, 3.5, 1, 22], [-1444.7, -127, 4.2, 1.1, 120],
  [-1450.6, -126.2, 1.3, 1.2, 45], [-1443, -124.4, 1.5, 1.5, 0], [-1441.3, -126.9, 1.7, 0.8, 45], [-1440.1, -134, 5.5, 1.5, 48],
  [-1436, -139.4, 5, 1.2, 37], [-1434, -140.7, 3.2, 1.1, 37],
]

/** The sandy ground between the beds, along the boulevard and then back by the creek. */
const GROUND: [number, number][] = [
  [-1498, -155.9], [-1488.5, -149], [-1480.2, -144], [-1461.6, -131.4], [-1452.8, -125.2], [-1438.5, -116], [-1437.5, -129],
  [-1431.5, -139.2], [-1434.5, -143.2], [-1444, -144.5], [-1452, -149], [-1455, -158.6], [-1466, -160], [-1480, -160.5], [-1490, -162.5],
]

const SOIL = 0x4a382b

interface Crop {
  gap: number
  wide: number
  tall: number
  tints: (number | undefined)[]
  /** On poles, as beans and tomatoes are. */
  poles?: boolean
}

const CROPS: Crop[] = [
  { gap: 0.42, wide: 0.42, tall: 0.2, tints: [0xa9c765, 0x9cc05c, 0x8a4f58] },
  { gap: 0.55, wide: 0.6, tall: 0.42, tints: [0x6f8f7a, 0x5f8a52] },
  { gap: 0.6, wide: 0.55, tall: 1.25, tints: [undefined, 0x7a9a4a], poles: true },
  { gap: 0.8, wide: 0.95, tall: 0.34, tints: [0x7fa552, 0xd9a63c] },
  { gap: 0.5, wide: 0.5, tall: 0.36, tints: [0x8f7fc0, 0x8d9a63, 0x8d9a63] },
  { gap: 0.45, wide: 0.45, tall: 0.55, tints: [0xd8883c, 0xe0b04a, undefined, undefined, 0xc9574c] },
]

function bed(site: Site, [x, z, long, wide, turn]: number[], k: number): void {
  const [ux, uz] = [Math.cos((turn / 180) * Math.PI), Math.sin((turn / 180) * Math.PI)]
  const ends = [-0.5, 0, 0.5].map((s) => site.ground(x + ux * long * s, z + uz * long * s))
  const f = new Frame(site.skins, x, z, ux, uz, Math.max(...ends))
  const low = Math.min(...ends) - f.y - 0.1
  const [a, b] = [long / 2, wide / 2]
  f.box('siding', -a, a, low, 0.32, -b, b, hex(0x9a7a58, 0.82 + hash01(k * 7) * 0.3), '')
  f.box('stucco', -a + 0.06, a - 0.06, 0.3, 0.335, -b + 0.06, b - 0.06, hex(SOIL, 0.9 + hash01(k) * 0.25), 'u')
  site.block(f.plot(-a, a, -b, b), f.y + 0.32)
  const crop = CROPS[Math.floor(hash01(k * 13 + 5) * CROPS.length)]
  const tint = crop.tints[Math.floor(hash01(k * 5 + 2) * crop.tints.length)]
  const [rows, count] = [Math.max(1, Math.round((wide - 0.2) / crop.gap)), Math.floor((long - 0.3) / crop.gap)]
  for (let i = 0; i <= count; i++) {
    const s = count ? -a + 0.2 + ((long - 0.4) * i) / count : 0
    for (let j = 0; j < rows; j++) {
      // Something has always been picked already.
      const luck = hash01(k * 61 + i * 7 + j * 3)
      if (luck < 0.12) continue
      const d = rows > 1 ? -b + 0.22 + ((wide - 0.44) * j) / (rows - 1) : 0
      const [px, , pz] = f.world([s, 0, d])
      const size = 0.8 + luck * 0.4
      if (crop.poles) {
        f.bar('trim', [s, 0.3, d], [s, 0.45 + crop.tall, d], 0.03, hex(0xc4a56a))
        site.bush(px, f.y + 0.3, pz, crop.wide * size, crop.tall * size, tint)
      } else site.clump(px, f.y + 0.3, pz, crop.wide * size, crop.tall * size, tint)
    }
  }
}

/** Posts and wires, tall enough to keep the deer out. */
function fence(site: Site, from: [number, number], to: [number, number]): void {
  const long = Math.hypot(to[0] - from[0], to[1] - from[1])
  const [ux, uz] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long]
  const count = Math.max(1, Math.round(long / 3))
  const foot = (i: number) => site.ground(from[0] + (ux * long * i) / count, from[1] + (uz * long * i) / count)
  const f = new Frame(site.skins, from[0], from[1], ux, uz, 0)
  const [post, wire] = [hex(0x8b7458), hex(0x8f9490)]
  for (let i = 0; i <= count; i++) {
    const s = (long * i) / count
    f.box('trim', s - 0.05, s + 0.05, foot(i) - 0.4, foot(i) + 1.9, -0.05, 0.05, post)
    if (i === count) break
    const next = (long * (i + 1)) / count
    for (const y of [0.35, 0.8, 1.25, 1.7]) f.bar('trim', [s, foot(i) + y, 0], [next, foot(i + 1) + y, 0], 0.012, wire)
  }
  site.block(f.plot(0, long, -0.06, 0.06), Math.max(foot(0), foot(count)) + 1.9)
}

export function communityGarden(site: Site): void {
  site.lay('sod', GROUND, hex(0xa3926f), { lift: 0.03 })
  BEDS.forEach((each, k) => bed(site, each, k))

  // The round planter in the middle of the ring.
  const heart = new Frame(site.skins, -1452.4, -136.9, 1, 0, site.ground(-1452.4, -136.9))
  heart.round('stone', 0, 0, -0.4, 0.42, 1.75, 1.7, hex(0xb3a58e), 20)
  heart.round('stucco', 0, 0, 0.4, 0.44, 1.5, 1.5, hex(SOIL), 20)
  site.block(heart.plot(-1.45, 1.45, -1.45, 1.45), heart.y + 0.42)
  for (let i = 0; i < 14; i++) {
    const [turn, r] = [i * 2.4, 0.35 + 0.95 * Math.sqrt((i + 0.5) / 14)]
    site.clump(heart.x + Math.cos(turn) * r, heart.y + 0.42, heart.z + Math.sin(turn) * r, 0.62, 0.4, [0x8f7fc0, 0xe0b04a, undefined, 0xd8603c][i % 4])
  }

  // A long bench to pot and sort on, where the scan has the tallest thing in the garden.
  const bench = new Frame(site.skins, -1444.2, -121.6, Math.cos(0.49), Math.sin(0.49), site.ground(-1444.2, -121.6))
  const wood = hex(0x8a6844)
  bench.box('siding', -3, 3, 0.78, 0.86, -0.45, 0.45, wood, '')
  for (const s of [-2.8, 0, 2.8]) for (const d of [-0.36, 0.36]) bench.box('trim', s - 0.05, s + 0.05, -0.4, 0.78, d - 0.05, d + 0.05, wood)
  site.block(bench.plot(-3, 3, -0.45, 0.45), bench.y + 0.86)
  for (let i = 0; i < 9; i++) {
    const s = -2.6 + i * 0.64
    bench.round('tile', s, 0.12 - (i % 3) * 0.16, 0.86, 1.04, 0.09, 0.12, hex(0xb5633f), 8)
    const [px, , pz] = bench.world([s, 0, 0.12 - (i % 3) * 0.16])
    if (i % 4 !== 3) site.clump(px, bench.y + 1.02, pz, 0.28, 0.2, [undefined, 0xa9c765, 0x6f8f7a][i % 3])
  }

  // Along the shoulder of the boulevard, with the gate by the ring, where the beds leave the way open.
  const [left, right]: [number, number][] = [[-1467.6, -134.7], [-1465.4, -133.2]]
  const front: [number, number][] = [[-1499.3, -155.4], [-1488.7, -148.4], [-1480.4, -143.4], left, right, [-1461.8, -130.8], [-1453, -124.6], [-1437.4, -114.5]]
  for (let i = 0; i < front.length - 1; i++) if (front[i] !== left) fence(site, front[i], front[i + 1])
  gate(site, left, right)
}

function gate(site: Site, left: [number, number], right: [number, number]): void {
  const wide = Math.hypot(right[0] - left[0], right[1] - left[1])
  const f = new Frame(site.skins, left[0], left[1], (right[0] - left[0]) / wide, (right[1] - left[1]) / wide, site.ground(...left))
  const wood = hex(0x7d6245)
  for (const s of [-0.1, wide + 0.1]) f.box('trim', s - 0.1, s + 0.1, -0.5, 2.75, -0.1, 0.1, wood)
  f.bar('trim', [-0.5, 2.42, 0], [wide + 0.5, 2.42, 0], 0.16, wood)
  f.box('siding', -0.35, wide + 0.35, 2.56, 3.16, -0.04, 0.04, hex(0x3f5a45), '')
  const name = site.text.panel(330, 66, words(['Lafayette', 'Community Garden'], { ink: '#f3ead2', font: SERIF, size: 0.74 }))
  for (const g of [f, f.at(wide, 0, Math.PI)]) write(site, g, -0.3, wide + 0.3, 2.59, 3.13, 0.05, name, 0.5)
}
