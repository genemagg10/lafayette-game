import * as THREE from 'three'
import type { Freeway } from './freeway.ts'
import type { Heightfield } from './height.ts'
import { UI_FONT } from './pieces.ts'
import { Ink, Metal, PLINTH, SIGN_GREEN, STEEL, TIN, bearing, facing, metalMaterial, type Cell } from './plates.ts'
import type { Deck } from './shore.ts'

/**
 * The green signs of Highway 24. Where the ones over the lanes stand, and how large and how high they
 * are, was measured in the laser scan, and so was most of what stands beside the ramps. The scan can't
 * read, so the words come from Caltrans' list of exits, each on the sign that leads to it.
 */
interface Over {
  /** A spot in the middle of the road below its front, and the way traffic runs there, in degrees. */
  x: number
  z: number
  way: number
  /** From one end to the other, in metres right of that spot, and its lower and upper edge above the road. */
  left: number
  right: number
  low: number
  high: number
  /** Where its post is, if not at the right end. */
  post?: number
  names: string[]
  /** Miles to each of them, on a sign that only says what comes next. */
  miles?: string[]
  /** The exit it leads to. */
  exit?: number
  /** What it says below the names. Without this it points to the ramp. */
  last?: string
  /** It hangs over a lane that leaves the freeway. */
  only?: true
}

/** Drawn as its shield. */
const INTERSTATE = '680'

const OVER: Over[] = [
  // Towards the bay.
  { x: 1915.9, z: -1009.3, way: -102, left: 4.8, right: 14.7, low: 5.4, high: 8.1, exit: 13, names: ['Central Lafayette', 'Moraga'], only: true },
  { x: 1616.5, z: -947.3, way: -101.6, left: 11.6, right: 18.2, low: 5.4, high: 7.8, post: 14.5, names: ['Central Lafayette', 'Acalanes Rd', 'St Stephens Dr'], miles: ['¼', '2½', '3½'] },
  { x: 930.1, z: -814.7, way: -101.6, left: 5.1, right: 12.7, low: 5.8, high: 8.5, exit: 13, names: ['Central Lafayette', 'Moraga'] },
  { x: 154.6, z: -638.1, way: -107, left: 7.4, right: 16, low: 6.5, high: 8.8, exit: 11, names: ['Acalanes Rd', 'Upper Happy Valley Rd'], last: '1½ MILES' },
  { x: -310.1, z: -495.5, way: -108, left: 1.6, right: 11.1, low: 6.2, high: 9.3, names: ['Acalanes Rd', 'St Stephens Dr', 'Camino Pablo'], miles: ['1¼', '2¼', '3½'] },
  { x: -1640.3, z: -405.5, way: -97, left: 8.5, right: 16.5, low: 6.4, high: 8.7, post: 12.8, exit: 11, names: ['Acalanes Rd', 'Upper Happy Valley Rd'], last: '½ MILE' },
  { x: -2463.3, z: -462.5, way: -78, left: -0.5, right: 7.6, low: 5.7, high: 8.4, exit: 11, names: ['Acalanes Rd', 'Upper Happy Valley Rd'] },
  // Towards Walnut Creek.
  { x: -1793.3, z: -330.4, way: 79, left: 4.4, right: 13.5, low: 6.8, high: 9.4, exit: 12, names: ['Oak Hill Rd', 'Central Lafayette'], last: '1 MILE' },
  { x: -337, z: -438.5, way: 69, left: 9.9, right: 16.7, low: 6.1, high: 8.8, post: 13.2, names: ['Oak Hill Rd', 'Pleasant Hill Rd', INTERSTATE], miles: ['¼', '1½', '3'] },
  { x: -130.1, z: -502.3, way: 73, left: 2.7, right: 12.3, low: 5.8, high: 7.7, exit: 12, names: ['Oak Hill Rd', 'Central Lafayette'] },
  { x: 698.1, z: -714.9, way: 78, left: 9.4, right: 16.1, low: 5.8, high: 8, post: 12.5, names: ['Pleasant Hill Rd', INTERSTATE], miles: ['¾', '2¼'] },
  { x: 1046, z: -780.7, way: 77, left: 6, right: 15, low: 6.2, high: 8.4, exit: 14, names: ['Pleasant Hill Rd'], last: 'NEXT RIGHT' },
  { x: 1401.7, z: -861, way: 81.5, left: 8.6, right: 17.3, low: 5.4, high: 7.4, exit: 14, names: ['Pleasant Hill Rd'], last: '½ MILE' },
  { x: 2071, z: -999.1, way: 78, left: 8.7, right: 14.8, low: 5.6, high: 8.2, exit: 14, names: ['Pleasant Hill Rd'] },
]

/** Signs where a ramp leaves: x, z, the way traffic runs, width, lower and upper edge above the ground, and what they say. */
const BESIDE: [x: number, z: number, way: number, wide: number, low: number, high: number, ...words: string[]][] = [
  [182.2, -582.6, 77, 2, 1.85, 3.05, 'EXIT', '12'],
  [2208.4, -1014.8, 82, 1.75, 2.15, 3.5, 'EXIT', '14'],
  // Not in the scan, but every exit has one.
  [768, -789.2, -101, 1.75, 2.15, 3.5, 'EXIT', '13'],
  [-2771.5, -429.5, 109, 2.25, 2.35, 4.2, 'Mt Diablo', 'Blvd'],
  [-2479.2, -380.3, 110, 2.7, 1.5, 2.9, 'Acalanes', 'Rd'],
  [2384.7, -1020.5, 97, 2.2, 2.3, 4.5, 'Pleasant', 'Hill Rd', 'SOUTH'],
  [2717.6, -1131.7, -83, 1.85, 3, 4.8, 'Pleasant', 'Hill Rd', 'NORTH'],
]

/** Where the ramps up to the freeway begin. The scan shows the first three; the rest stand where theirs must, on the right. */
const ENTRANCES: [x: number, z: number, way: number, toward: 'EAST' | 'WEST'][] = [
  [-2587.7, -521.5, 5, 'WEST'],
  [583.7, -830.2, 184, 'WEST'],
  [808.9, -701.1, 73, 'EAST'],
  [-2705.7, -613.5, 185, 'WEST'],
  [2554.9, -1140.8, 355, 'WEST'],
  [2456.3, -1346.7, 165, 'WEST'],
  [-2587.2, -383.9, 187, 'EAST'],
  [-2535.2, -259.7, 45, 'EAST'],
  [2547.5, -1021.2, 184, 'EAST'],
  [2620, -929.1, 79, 'EAST'],
]

/** Pixels of lettering to the metre: over the lanes, beside a ramp, and where it begins. */
const [FAR, NEAR, CLOSE] = [52, 72, 110]
/** Metres from the front of a sign over the lanes to its back, and out to the edge of the walk below it. */
const [DEEP, WALK] = [1.15, 1.4]
const SHEET = new THREE.Color(0xa6a8a2)
const GRATE = new THREE.Color(0x5c6160)
const EXIT_YELLOW = new THREE.Color(0xf3b41b)
/** Signs this close share a mesh. */
const SIDE = 1024
/** Both halves of an outline, given its left one from the top down. */
const mirrored = (half: [number, number][]): [number, number][] => [...half, ...half.filter(([i]) => i).reverse().map(([i, j]): [number, number] => [-i, j])]
/** California's route marker, the spade of a gold miner, in halves of its size. */
const SPADE = mirrored([[0, 1], [-0.36, 0.95], [-0.66, 0.8], [-0.73, 0.45], [-0.92, 0.08], [-0.99, -0.17], [-0.97, -0.38], [-0.85, -0.56], [-0.64, -0.71], [-0.26, -0.83], [0, -1]])
/** The shield of an interstate, its red band, and the blue below it. */
const SHIELD = mirrored([[0, 0.84], [-0.32, 0.93], [-0.62, 1], [-0.86, 0.72], [-0.97, 0.36], [-1, 0.02], [-0.92, -0.3], [-0.72, -0.6], [-0.4, -0.85], [0, -1]])
const BAND = mirrored([[0, 0.84], [-0.32, 0.93], [-0.62, 1], [-0.86, 0.72], [-0.94, 0.45]])
const FIELD = mirrored([[0, 0.34], [-0.97, 0.34], [-1, 0.02], [-0.92, -0.3], [-0.72, -0.6], [-0.4, -0.85], [0, -1]])
const [BLUE, RED, WHITE] = [new THREE.Color(0x1a3f8c), new THREE.Color(0xa81e2c), new THREE.Color(0xdcdcd6)]

type Pen = CanvasRenderingContext2D

const heavy = (px: number) => `700 ${px}px ${UI_FONT}`

function border(g: Pen, w: number, h: number, line: number, round: number): void {
  g.lineWidth = line
  g.beginPath()
  g.roundRect(line * 1.3, line * 1.3, w - line * 2.6, h - line * 2.6, round)
  g.stroke()
}

/** An arrow with its middle at `x, y`, turned from pointing up. */
function arrow(g: Pen, x: number, y: number, size: number, turn: number): void {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.beginPath()
  for (const [i, j] of [[-0.1, 0.5], [-0.1, -0.08], [-0.34, 0.1], [-0.34, -0.12], [0, -0.5], [0.34, -0.12], [0.34, 0.1], [0.1, -0.08], [0.1, 0.5]]) g.lineTo(i * size, j * size)
  g.fill()
  g.restore()
}

/** What a sign over the lanes says line by line, how far apart its lines are, and where the first begins, in pixels. */
function lines({ low, high, names, miles, last, only }: Over) {
  const said = last ? [...names, last] : names
  const room = (high - low) * FAR - 22 - (only ? 38 : 0)
  const pitch = Math.min(miles ? 48 : 36, room / said.length)
  return { said, pitch, top: 6 + (room - pitch * said.length) / 2 }
}

/** Names in rows: with the number of the exit in the corner, or with the miles to each. */
function panel(ink: Ink, sign: Over): Cell {
  const { left, right, low, high, exit, miles, last, only } = sign
  const { said, pitch, top } = lines(sign)
  const [w, h] = [Math.round((right - left) * FAR), Math.round((high - low) * FAR)]
  /** As large as its row allows, and the width there is for it. */
  const fit = (text: string, wide: number) => {
    const size = Math.min(31, pitch * 0.9)
    return Math.min(size, (size * wide) / ink.measure(heavy(size), text))
  }
  return ink.cell(w, h, (g) => {
    border(g, w, h, 3, 13)
    if (miles) {
      for (const [i, text] of said.entries()) {
        const size = fit(text, w - 108)
        const y = top + pitch * (i + 0.5) + size * 0.35
        g.font = heavy(size)
        g.textAlign = 'left'
        if (text !== INTERSTATE) g.fillText(text, 22, y)
        g.textAlign = 'right'
        g.fillText(miles[i], w - 22, y)
      }
      return
    }
    // The number has a box of its own in the corner.
    const [tab, deep] = [82, 25]
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(w - tab, 4)
    g.lineTo(w - tab, deep)
    g.lineTo(w - 4, deep)
    g.stroke()
    g.textAlign = 'center'
    g.font = heavy(18)
    g.fillText(`EXIT ${exit}`, w - tab / 2 - 1, 20)
    const leads = !last && !only
    if (leads && said.length === 1) {
      // A single name, with the arrow below it.
      const size = fit(said[0], w - 40)
      const foot = deep + 4 + pitch
      g.font = heavy(size)
      g.fillText(said[0], w / 2, foot - pitch / 2 + size * 0.35)
      arrow(g, w / 2, (foot + h) / 2 - 3, h - foot - 18, Math.PI / 4)
      return
    }
    const wide = w - (leads ? 84 : 40)
    for (const [i, text] of said.entries()) {
      const size = fit(text, wide) * (text === last ? 0.84 : 1)
      g.font = heavy(size)
      g.fillText(text, (leads ? wide : w) / 2, top + pitch * (i + 0.5) + size * 0.35)
    }
    if (leads) arrow(g, w - 44, (h + deep) / 2, Math.min(58, h - deep - 16), Math.PI / 4)
  })
}

/** Black on yellow, for the plate that crosses the foot of a panel. */
function exitOnly(ink: Ink, w: number, h: number): Cell {
  return ink.cell(w, h, (g) => {
    border(g, w, h, 2, 7)
    g.textAlign = 'center'
    g.font = heavy(30)
    g.fillText('EXIT', w * 0.27, h / 2 + 10.5)
    g.fillText('ONLY', w * 0.73, h / 2 + 10.5)
    arrow(g, w / 2, h / 2, 32, Math.PI)
  })
}

/** The number on an interstate's shield. */
function route(ink: Ink, wide: number, tall: number): Cell {
  const [w, h] = [Math.round(wide * NEAR), Math.round(tall * NEAR)]
  return ink.cell(w, h, (g) => {
    g.textAlign = 'center'
    g.font = heavy(h * 0.5)
    g.fillText(INTERSTATE, w / 2, h * 0.73, w * 0.8)
  })
}

/** Words on the left and an arrow that leads to the ramp. */
function beside(ink: Ink, wide: number, tall: number, words: string[]): Cell {
  const [w, h] = [Math.round(wide * NEAR), Math.round(tall * NEAR)]
  return ink.cell(w, h, (g) => {
    border(g, w, h, 3, 11)
    const pitch = (h - 18) / words.length
    const size = Math.min(34, pitch * 0.92, ...words.map((word) => (34 * (w - 26 - (word === words[words.length - 1] ? 40 : 0))) / ink.measure(heavy(34), word)))
    g.font = heavy(size)
    for (const [i, word] of words.entries()) g.fillText(word, 13, 9 + pitch * (i + 0.5) + size * 0.35)
    const short = words[0] === 'EXIT'
    arrow(g, w - (short ? 30 : 27), short ? h / 2 + 8 : h - 9 - pitch / 2, short ? 48 : 34, Math.PI / 4)
  })
}

/** Everything on the post where a ramp to the freeway begins. */
function entrance(ink: Ink) {
  const plate = (w: number, h: number, draw: (g: Pen, w: number, h: number) => void) => {
    const [pw, ph] = [Math.round(w * CLOSE), Math.round(h * CLOSE)]
    return ink.cell(pw, ph, (g) => {
      g.textAlign = 'center'
      draw(g, pw, ph)
    })
  }
  const word = (text: string) =>
    plate(0.62, 0.3, (g, w, h) => {
      border(g, w, h, 2, 5)
      g.font = heavy(23)
      g.fillText(text, w / 2, h / 2 + 8)
    })
  return {
    head: plate(1.22, 0.76, (g, w, h) => {
      border(g, w, h, 2.5, 8)
      g.font = heavy(25)
      g.fillText('FREEWAY', w / 2, h / 2 - 7)
      g.fillText('ENTRANCE', w / 2, h / 2 + 24, w - 14)
    }),
    EAST: word('EAST'),
    WEST: word('WEST'),
    spade: plate(0.62, 0.66, (g, w, h) => {
      g.lineWidth = 3
      g.lineJoin = 'round'
      g.beginPath()
      for (const [i, j] of SPADE) g.lineTo(w / 2 + i * (w / 2 - 4), h / 2 - j * (h / 2 - 4))
      g.closePath()
      g.stroke()
      g.font = heavy(34)
      g.fillText('24', w / 2, h / 2 + 12)
    }),
    arrow: plate(0.5, 0.38, (g, w, h) => {
      border(g, w, h, 2, 5)
      arrow(g, w / 2, h / 2, 30, Math.PI / 4)
    }),
  }
}

/** Put them all up, and give back what there is to stand on. */
export function* raiseGuides(root: THREE.Group, freeway: Freeway, height: Heightfield): Generator<void, Deck[]> {
  const ink = new Ink(1536)
  const tiles = new Map<string, Metal>()
  const tile = (x: number, z: number) => {
    const key = `${Math.floor(x / SIDE)},${Math.floor(z / SIDE)}`
    let metal = tiles.get(key)
    if (!metal) tiles.set(key, (metal = new Metal()))
    return metal
  }
  const decks: Deck[] = []
  for (const sign of OVER) {
    const { x, z, way, left, right, low, high, names, post = right - 0.75 } = sign
    const metal = tile(x, z)
    const [dx, dz] = bearing(way)
    const road = freeway.at(x, z) ?? height.top(x, z)
    const at = facing(x, road, z, dx, dz)
    const [mid, up, wide, tall] = [(left + right) / 2, (low + high) / 2, right - left, high - low]
    // A closed box of sheet metal, whose front is the sign.
    metal.box(at, mid, up, -DEEP / 2, wide / 2, tall / 2, DEEP / 2, SHEET)
    metal.plate(at, mid, up, 0.02, wide, tall, panel(ink, sign), SIGN_GREEN)
    if (sign.only) {
      const [w, h] = [wide - 0.34, 0.8]
      metal.plate(at, mid, low + 0.17 + h / 2, 0.035, w, h, exitOnly(ink, Math.round(w * FAR), Math.round(h * FAR)), EXIT_YELLOW)
    }
    const shield = names.indexOf(INTERSTATE)
    if (shield >= 0) {
      const { pitch, top } = lines(sign)
      const [w, h] = [(pitch * 1.08) / FAR, (pitch * 0.88) / FAR]
      const [r, y] = [left + 22 / FAR + w / 2, high - (top + pitch * (shield + 0.5)) / FAR]
      metal.plate(at, r, y, 0.04, w + 0.05, h + 0.05, null, WHITE, SHIELD)
      metal.plate(at, r, y, 0.06, w, h, null, RED, BAND)
      metal.plate(at, r, y, 0.06, w, h, route(ink, w, h), BLUE, FIELD)
    }
    // The walk under it, for whoever changes a lamp, and the lamps along its edge.
    metal.box(at, mid, low - 0.06, WALK / 2 + 0.02, wide / 2, 0.035, WALK / 2, GRATE)
    for (let k = 0; k < 4; k++) {
      const r = left + wide * ((k + 0.5) / 4)
      metal.box(at, r, low + 0.06, WALK - 0.12, 0.3, 0.07, 0.11, GRATE)
      metal.box(at, r, low - 0.16, WALK / 2, 0.04, 0.07, WALK / 2, GRATE)
    }
    const [px, , pz] = at(post, 0, -DEEP * 0.6)
    const foot = height.top(px, pz)
    metal.tube([px, foot - 0.5, pz], [px, foot + 0.18, pz], 0.56, 0.54, 12, PLINTH)
    metal.tube([px, foot + 0.1, pz], [px, road + low + 0.1, pz], 0.32, 0.28, 12, STEEL)
    freeway.stand(px, pz, foot, 0.34)
    const turn = ((way + 90) * Math.PI) / 180
    const slab = (near: number, w: number, y: number): Deck => {
      const [cx, , cz] = at(mid, 0, near)
      return { x: cx, z: cz, w, d: wide, y: road + y, turn }
    }
    decks.push(slab(-DEEP / 2, DEEP, high), slab(WALK / 2, WALK, low - 0.025))
    yield
  }
  /** A plate on the front of its posts, with a bare back. */
  const hang = (metal: Metal, x: number, z: number, way: number, w: number, y: number, h: number, cell: Cell, corners?: typeof SPADE) => {
    const [dx, dz] = bearing(way)
    const ground = height.top(x, z)
    metal.plate(facing(x, ground, z, dx, dz), 0, y, 0.07, w, h, cell, SIGN_GREEN, corners)
    metal.plate(facing(x, ground, z, -dx, -dz), 0, y, -0.055, w, h, null, TIN, corners)
  }
  const post = (metal: Metal, x: number, z: number, top: number, r: number) => {
    const y = height.top(x, z)
    metal.tube([x, y - 0.2, z], [x, y + top, z], r, r, 5, TIN)
    freeway.stand(x, z, y, r)
  }
  for (const [x, z, way, wide, low, high, ...words] of BESIDE) {
    const metal = tile(x, z)
    const [dx, dz] = bearing(way)
    for (const s of [-1, 1]) post(metal, x - dz * s * wide * 0.3, z + dx * s * wide * 0.3, high - 0.1, 0.05)
    hang(metal, x, z, way, wide, (low + high) / 2, high - low, beside(ink, wide, high - low, words))
  }
  yield
  const parts = entrance(ink)
  for (const [x, z, way, toward] of ENTRANCES) {
    const metal = tile(x, z)
    post(metal, x, z, 3.3, 0.045)
    hang(metal, x, z, way, 1.22, 2.92, 0.76, parts.head)
    hang(metal, x, z, way, 0.62, 2.37, 0.3, parts[toward])
    hang(metal, x, z, way, 0.62, 1.88, 0.66, parts.spade, SPADE)
    hang(metal, x, z, way, 0.5, 1.33, 0.38, parts.arrow)
  }
  yield
  const material = metalMaterial(ink.texture())
  for (const metal of tiles.values()) {
    const geo = metal.geometry()
    if (!geo) continue
    const mesh = new THREE.Mesh(geo, material)
    mesh.name = 'freeway-signs'
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
  return decks
}
