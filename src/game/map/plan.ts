import { ARROWS, BRICKS, LADDER, RAIL, STYLES, SYMBOLS, YELLOW, sides, type PaintFile } from '../paint.ts'
import { SIDE, border, open, outward } from '../pavement.ts'
import { unpack } from '../unpack.ts'
import { INKS } from './colors.ts'

/** A line of paint, or many of the same sort. Widths in metres. */
export interface Stroke {
  path: Path2D
  color: string
  width: number
  dash?: number[]
}

/** One tile of town from straight above, close up: the same surveyed streets, paint and parked cars as in the town. */
export interface Leaf {
  asphalt: Path2D
  curb: Path2D
  walks: Path2D
  /** Crosswalks first. */
  paint: Stroke[]
  arrows: Path2D
  cars: { path: Path2D; color: string }[]
  glass: Path2D
}

export interface Box {
  x0: number
  z0: number
  x1: number
  z1: number
}

/** Tiles kept. A big screen shows about twenty. */
const KEEP = 48
const BACK_OF_CURB = 0.17
const CAR = { long: 4.5, wide: 1.8 }
const CARS = ['#f7f8f8', '#cfd4d7', '#9aa3a8', '#7b8790', '#a9b9c6', '#c98f86']

export class Plan {
  private readonly leaves = new Map<string, Leaf | null>()
  private readonly base: string
  private readonly west: number
  private readonly north: number
  private readonly paved: Set<string>
  /** Another tile has come in. */
  onLeaf = () => {}

  constructor(base: string, west: number, north: number, paved: number[][]) {
    this.base = base
    this.west = west
    this.north = north
    this.paved = new Set(paved.map(([i, j]) => `${i}_${j}`))
  }

  /** The tiles in a box that are here, and whether that is all of them. The rest are sent for. */
  within({ x0, z0, x1, z1 }: Box): { leaves: Leaf[]; whole: boolean } {
    const leaves: Leaf[] = []
    let whole = true
    const cell = (v: number, from: number) => Math.floor((v - from) / SIDE)
    for (let j = cell(z0, this.north); j <= cell(z1, this.north); j++) {
      for (let i = cell(x0, this.west); i <= cell(x1, this.west); i++) {
        const key = `${i}_${j}`
        if (!this.paved.has(key)) continue
        const leaf = this.leaves.get(key)
        if (leaf) {
          leaves.push(leaf)
          // Last used goes to the back of the queue.
          this.leaves.delete(key)
          this.leaves.set(key, leaf)
        } else {
          whole = false
          if (leaf === undefined) void this.fetch(key, i, j)
        }
      }
    }
    return { leaves, whole }
  }

  private async fetch(key: string, i: number, j: number): Promise<void> {
    this.leaves.set(key, null)
    try {
      const file = await unpack(await fetch(`${this.base}assets/streets/${key}.lft`))
      this.leaves.set(key, trace(file, this.west + i * SIDE, this.north + j * SIDE))
      for (const old of this.leaves.keys()) {
        if (this.leaves.size <= KEEP) break
        this.leaves.delete(old)
      }
      this.onLeaf()
    } catch (err) {
      this.leaves.delete(key)
      console.warn('map tile unavailable', key, err)
    }
  }
}

/** Whether both ends lie on the line where one tile stops and the next begins. */
const cut = (a: number, b: number, from: number) => [from, from + SIDE].some((v) => Math.abs(a - v) < 0.06 && Math.abs(b - v) < 0.06)

function trace(file: ArrayBuffer, x0: number, z0: number): Leaf {
  const { x, z, rings, flags, paint } = open(file, x0, z0)
  const asphalt = new Path2D()
  const curb = new Path2D()
  const walks = new Path2D()
  let start = 0
  for (const n of rings) {
    const out = outward(x, z, flags, start, n)
    for (let k = 0; k < n; k++) {
      const [a, b] = [start + k, start + ((k + 1) % n)]
      if (k) asphalt.lineTo(x[a], z[a])
      else asphalt.moveTo(x[a], z[a])
      const [p, q] = [border(flags[a]), border(flags[b])]
      if ((p.seam && q.seam) || cut(x[a], x[b], x0) || cut(z[a], z[b], z0)) continue
      curb.moveTo(x[a], z[a])
      curb.lineTo(x[b], z[b])
      if (!p.wide || !q.wide) continue
      const m = (k + 1) % n
      const from = [p, q].map(({ back, curb: high }) => Math.max(back, high ? BACK_OF_CURB : 0))
      const to = [from[0] + p.wide, from[1] + q.wide]
      walks.moveTo(x[a] + out[k * 2] * from[0], z[a] + out[k * 2 + 1] * from[0])
      walks.lineTo(x[b] + out[m * 2] * from[1], z[b] + out[m * 2 + 1] * from[1])
      walks.lineTo(x[b] + out[m * 2] * to[1], z[b] + out[m * 2 + 1] * to[1])
      walks.lineTo(x[a] + out[k * 2] * to[0], z[a] + out[k * 2 + 1] * to[0])
      walks.closePath()
    }
    asphalt.closePath()
    start += n
  }
  return { asphalt, curb, walks, ...coat(paint, x0, z0) }
}

/** Draw on from corner to corner of a line. */
export function follow(g: CanvasPath, line: ArrayLike<number>): void {
  g.moveTo(line[0], line[1])
  for (let k = 2; k < line.length; k += 2) g.lineTo(line[k], line[k + 1])
}

/** Everything painted or parked. */
function coat(file: PaintFile, x0: number, z0: number): Pick<Leaf, 'paint' | 'arrows' | 'cars' | 'glass'> {
  const strokes = new Map<string, Stroke & { order: number }>()
  const stroke = (order: number, color: string, width: number, dash?: number[]): Path2D => {
    const key = `${order} ${color} ${width} ${dash}`
    let found = strokes.get(key)
    if (!found) strokes.set(key, (found = { order, path: new Path2D(), color, width, dash }))
    return found.path
  }
  for (const line of file.lines) {
    const [code, half] = line
    const { outer, tint, period = 0, dash = 0, mode } = STYLES[code & 15]
    const color = code >= 16 || tint === YELLOW ? INKS.yellow : INKS.white
    // A pair of stripes reads as one line from up here.
    const path = stroke(2, color, Math.min((half || outer) / 50, 0.34), period && !mode ? [dash / 10, (period - dash) / 10] : undefined)
    let [px, pz] = [line[3], line[4]]
    path.moveTo(x0 + px / 100, z0 + pz / 100)
    for (let k = 5; k < line.length; k += 2) path.lineTo(x0 + (px += line[k]) / 100, z0 + (pz += line[k + 1]) / 100)
  }
  for (const row of file.crossings ?? []) {
    const [kind, rungs] = [row[0] & 15, row[1]]
    const color = row[0] >= 16 ? INKS.yellow : INKS.white
    const { left, right, half } = sides(row, x0, z0)
    const between = (share: number) => left.map((v, k) => v + (right[k] - v) * share)
    if (kind === BRICKS) follow(stroke(0, INKS.brick, half / 50), between(0.5))
    if (kind === LADDER) follow(stroke(0, color, half / 50, [STYLES[LADDER].dash! / 10, (rungs - STYLES[LADDER].dash!) / 10]), between(0.5))
    else if (kind !== BRICKS || rungs) for (const share of [RAIL / 4 / half, 1 - RAIL / 4 / half]) follow(stroke(1, color, RAIL / 100), between(share))
  }
  const stalls = stroke(3, INKS.white, 0.12)
  for (const [px, pz, dx, dz, sx, sz, lines] of file.stalls) {
    for (let k = 0; k < lines.length; k++) {
      if (lines[k] !== '1') continue
      const [ax, az] = [x0 + px / 100 + (sx * k) / 1000, z0 + pz / 100 + (sz * k) / 1000]
      stalls.moveTo(ax, az)
      stalls.lineTo(ax + dx / 100, az + dz / 100)
    }
  }
  const arrows = new Path2D()
  for (const [cell, px, pz, heading, width, length] of file.marks) {
    const shape = ARROWS[SYMBOLS[cell]]
    if (shape) polygon(arrows, x0 + px / 100, z0 + pz / 100, (heading * Math.PI) / 180, shape.map((v, k) => (k % 2 ? ((v - 128) * length) / 25600 : ((v - 64) * width) / 12800)))
  }
  const cars = CARS.map((color) => ({ color, path: new Path2D() }))
  const glass = new Path2D()
  const { long, wide } = CAR
  const body = [-0.5, -0.36, -0.34, -0.5, 0.34, -0.5, 0.5, -0.36, 0.5, 0.42, 0.38, 0.5, -0.38, 0.5, -0.5, 0.42].map((v, k) => v * (k % 2 ? long : wide))
  const cabin = [-0.4, -0.2, 0.4, -0.2, 0.36, 0.36, -0.36, 0.36].map((v, k) => v * (k % 2 ? long : wide))
  for (const [px, pz, heading] of file.cars) {
    const [cx, cz, turn] = [x0 + px / 100, z0 + pz / 100, (heading * Math.PI) / 180]
    polygon(cars[(px * 7 + pz * 13) % CARS.length].path, cx, cz, turn, body)
    polygon(glass, cx, cz, turn, cabin)
  }
  return { paint: [...strokes.values()].sort((a, b) => a.order - b.order), arrows, cars, glass }
}

/** Add a shape given as right and back in metres, turned to a heading. */
function polygon(path: Path2D, x: number, z: number, heading: number, shape: number[]): void {
  const [c, s] = [Math.cos(heading), Math.sin(heading)]
  for (let k = 0; k < shape.length; k += 2) {
    const [a, b] = [x + c * shape[k] - s * shape[k + 1], z + s * shape[k] + c * shape[k + 1]]
    if (k) path.lineTo(a, b)
    else path.moveTo(a, b)
  }
  path.closePath()
}
