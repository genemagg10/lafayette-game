import type { HomeRow } from '../homeplan.ts'
import { BACK, FRONT, LEFT, RIGHT } from '../massing.ts'
import type { ShopRow } from '../shops.ts'
import type { Box } from './plan.ts'

/** Sides a roof can fall to, with the line that measures how far in from that side a point lies: a·x + b·z + c. */
const SIDES = [
  { flag: FRONT, a: 0, b: -1, edge: 3, out: [0, 1] },
  { flag: RIGHT, a: -1, b: 0, edge: 2, out: [1, 0] },
  { flag: BACK, a: 0, b: 1, edge: 1, out: [0, -1] },
  { flag: LEFT, a: 1, b: 0, edge: 0, out: [-1, 0] },
] as const

/** Roofs on the map are this much paler than from the air. */
const PALE = 0.52
const PAPER = [236, 231, 220]
/** The sun of a map: from the top left. */
const SUN = [-0.62, -0.78]

/** Every building in town as the rectangles it is made of, each with the lie and the color of its roof. */
export class Plots {
  private readonly count: number
  /** Middle and reach of each building. */
  private readonly at: Float32Array
  private readonly turn: Float32Array
  /** First wing of each building, and one more entry for the end. */
  private readonly first: Uint32Array
  /** x0, z0, x1, z1 of each wing, in the building's own frame. */
  private readonly wings: Float32Array
  private readonly slopes: Uint8Array
  private readonly tint: Uint32Array
  /** Where the shops start. */
  readonly shops: number

  constructor(homes: HomeRow[], shops: ShopRow[]) {
    const n = (this.count = homes.length + shops.length)
    const wings = homes.reduce((sum, row) => sum + Math.floor((row.length - 5) / 7), 0) + shops.reduce((sum, row) => sum + row.wings.length, 0)
    this.shops = homes.length
    this.at = new Float32Array(n * 3)
    this.turn = new Float32Array(n)
    this.first = new Uint32Array(n + 1)
    this.wings = new Float32Array(wings * 4)
    this.slopes = new Uint8Array(wings)
    this.tint = new Uint32Array(wings)
    let w = 0
    let reach = 0
    const wing = (x0: number, z0: number, x1: number, z1: number, slopes: number, tint: number) => {
      this.wings.set([x0, z0, x1, z1], w * 4)
      this.slopes[w] = slopes
      this.tint[w++] = tint
      reach = Math.max(reach, Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1)))
    }
    for (let i = 0; i < n; i++) {
      this.first[i] = w
      reach = 0
      if (i < homes.length) {
        const row = homes[i]
        for (let k = 5; k + 6 < row.length; k += 7) wing(row[k] / 10, row[k + 1] / 10, row[k + 2] / 10, row[k + 3] / 10, row[k + 5], row[4] || 0xa09a90)
        this.at.set([row[0], row[1], reach], i * 3)
        this.turn[i] = row[2]
      } else {
        const shop = shops[i - homes.length]
        for (const [x0, z0, x1, z1, , slopes, , rgb] of shop.wings) wing(x0, z0, x1, z1, slopes, rgb)
        this.at.set([shop.x, shop.z, reach], i * 3)
        this.turn[i] = shop.yaw
      }
    }
    this.first[n] = w
  }

  private *near({ x0, z0, x1, z1 }: Box, from: number, to: number): Iterable<number> {
    const { at } = this
    for (let i = from; i < to; i++) {
      const [x, z, r] = [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]
      if (x + r > x0 && x - r < x1 && z + r > z0 && z - r < z1) yield i
    }
  }

  /** Add the outlines of the houses, or of the shops, to the path being drawn. */
  trace(g: CanvasPath, box: Box, shops: boolean): void {
    for (const i of this.near(box, shops ? this.shops : 0, shops ? this.count : this.shops)) {
      const [x, z] = [this.at[i * 3], this.at[i * 3 + 1]]
      const [c, s] = [Math.cos(this.turn[i]), Math.sin(this.turn[i])]
      for (let w = this.first[i]; w < this.first[i + 1]; w++) {
        const [x0, z0, x1, z1] = this.wings.subarray(w * 4, w * 4 + 4)
        g.moveTo(x + c * x0 + s * z0, z - s * x0 + c * z0)
        g.lineTo(x + c * x1 + s * z0, z - s * x1 + c * z0)
        g.lineTo(x + c * x1 + s * z1, z - s * x1 + c * z1)
        g.lineTo(x + c * x0 + s * z1, z - s * x0 + c * z1)
        g.closePath()
      }
    }
  }

  /** Paint every roof face by face, lit from the top left. */
  roofs(g: CanvasRenderingContext2D, box: Box): void {
    for (const i of this.near(box, 0, this.count)) {
      const [x, z] = [this.at[i * 3], this.at[i * 3 + 1]]
      const [c, s] = [Math.cos(this.turn[i]), Math.sin(this.turn[i])]
      for (let w = this.first[i]; w < this.first[i + 1]; w++) {
        const [x0, z0, x1, z1] = this.wings.subarray(w * 4, w * 4 + 4)
        const rect = [x0, z0, x1, z0, x1, z1, x0, z1]
        const fill = (poly: number[], light: number) => {
          g.beginPath()
          for (let k = 0; k < poly.length; k += 2) g.lineTo(x + c * poly[k] + s * poly[k + 1], z - s * poly[k] + c * poly[k + 1])
          g.closePath()
          g.fillStyle = pastel(this.tint[w], light)
          g.fill()
        }
        fill(rect, 0)
        const falls = SIDES.filter((side) => this.slopes[w] & side.flag)
        for (const side of falls) {
          let face = rect
          for (const other of falls) if (other !== side) face = nearer(face, side, other, [x0, z0, x1, z1])
          const [ox, oz] = side.out
          if (face.length > 4) fill(face, (c * ox + s * oz) * SUN[0] + (-s * ox + c * oz) * SUN[1])
        }
      }
    }
  }
}

type Side = (typeof SIDES)[number]

/** The part of a convex shape that lies closer to one side of the wing than to another. */
function nearer(shape: number[], side: Side, other: Side, rect: number[]): number[] {
  // How far in from a side: from the far edges it is the edge less the place, from the near ones the place less the edge.
  const inset = ({ a, b, edge }: Side, x: number, z: number) => a * x + b * z + (edge > 1 ? rect[edge] : -rect[edge])
  const out: number[] = []
  const n = shape.length
  for (let k = 0; k < n; k += 2) {
    const [ax, az, bx, bz] = [shape[k], shape[k + 1], shape[(k + 2) % n], shape[(k + 3) % n]]
    const fa = inset(side, ax, az) - inset(other, ax, az)
    const fb = inset(side, bx, bz) - inset(other, bx, bz)
    if (fa <= 0) out.push(ax, az)
    if (fa < 0 !== fb < 0 && fa !== fb) {
      const t = fa / (fa - fb)
      if (t > 0 && t < 1) out.push(ax + (bx - ax) * t, az + (bz - az) * t)
    }
  }
  return out
}

const tints = new Map<number, string>()

/** A roof color made light enough to write on. `light` runs from -1 away from the sun to 1 facing it. */
function pastel(rgb: number, light: number): string {
  const step = Math.round(light * 8)
  // A little less exact, so that the same few hundred colors come back.
  const key = ((rgb >> 3) & 0x1f1f1f) * 32 + step + 8
  let color = tints.get(key)
  if (!color) {
    const lit = 1 + (step / 8) * 0.13
    const mix = [16, 8, 0].map((shift, k) => Math.min(255, Math.round((((rgb >> shift) & 255) * (1 - PALE) + PAPER[k] * PALE) * lit)))
    tints.set(key, (color = `rgb(${mix.join(',')})`))
  }
  return color
}
