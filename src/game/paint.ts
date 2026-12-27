import { BufferAttribute, BufferGeometry, CanvasTexture, Mesh, type Group, type Material, type Object3D } from 'three/webgpu'
import { SIDE } from './pavement.ts'
import type { Work } from './slices.ts'

/**
 * The paint on the streets, traced from the laser survey: center lines, bike lanes, crosswalks, stop
 * bars, the words and arrows, and every stall in the parking lots. It comes with the tile's pavement.
 */

/** Metres are too coarse here, so everything is in centimetres from the corner of the tile. */
export interface PaintFile {
  /** Style, half width, start of the dashes, then the first point and the steps to the rest. */
  lines: number[][]
  /** Style, a rung every so many decimetres, then the left side from end to end and the right side, with as many points. See `sides`. */
  crossings?: number[][]
  /** Where a crosswalk meets the sidewalk and the curb is let down: x, z, the way up onto the sidewalk in degrees. */
  ramps?: number[][]
  /** Symbol, and 32 more for a yellow one, middle x and z, heading in degrees, width, length. */
  marks: number[][]
  /** First stall line from curb to aisle, the step from line to line in millimetres, which lines are there. */
  stalls: [x: number, z: number, dx: number, dz: number, sx: number, sz: number, lines: string][]
  /** Footpaths and fire roads. See `layTrails`. */
  trails?: number[][]
  /** Gaps in the middle of a sidewalk that are paved with it: a corner, then the steps to the others. */
  scraps?: number[][]
  /** The ground behind the sidewalk of an island, to be planted. As `scraps`. */
  beds?: number[][]
  /** Cars that stood here: x, z, heading in degrees. */
  cars: [x: number, z: number, heading: number][]
}

const WHITE = 0
export const YELLOW = 1
const PAVER = 2

/** Stripes either side of the middle, both dashed the same way. */
const PAIR = 0
/** The stripe on the right is solid, the one on the left is dashed. */
const TURN = 1
/** Rails with bars between them. */
const BARS = 2
const SYMBOL = 3
/** Filled, with rows of bumps to be felt underfoot. */
const DOMES = 4

interface Style {
  /** The stripe on either side of the middle, in centimetres from it. */
  inner: number
  outer: number
  tint: number
  mode?: number
  /** Dashes: one every `period` decimetres, `dash` decimetres long. */
  period?: number
  dash?: number
}

/** In the order of the file. California paints these: 4 and 6 inch lines, 7 foot dashes with 17 foot gaps, foot-wide crossings. */
export const STYLES: Style[] = [
  { inner: 4, outer: 15, tint: YELLOW },
  { inner: 0, outer: 6, tint: WHITE },
  { inner: 0, outer: 8, tint: WHITE },
  { inner: 0, outer: 6, tint: WHITE, period: 73, dash: 21 },
  { inner: 4, outer: 15, tint: YELLOW, mode: TURN, period: 73, dash: 21 },
  { inner: 0, outer: 17, tint: WHITE },
  { inner: 0, outer: 0, tint: WHITE },
  { inner: 0, outer: 0, tint: WHITE, mode: BARS, period: 14, dash: 6 },
  { inner: 0, outer: 0, tint: PAVER },
  { inner: 0, outer: 6, tint: WHITE, period: 146, dash: 37 },
  { inner: 0, outer: 8, tint: YELLOW },
]
export const CROSSING = 6
export const LADDER = 7
export const BRICKS = 8
/** Width of the lines along a crossing. */
export const RAIL = 30
/** A crossing that reaches `half` centimetres to either side of its middle. */
export const crossing = (kind: number, half: number): Style => ({ ...STYLES[kind], outer: half, inner: half - RAIL })
const STALL: Style = { inner: 0, outer: 5, tint: WHITE }
/** The yellow pad at the foot of a ramp tells people who can't see it that the street begins. From the curb, in metres. */
const PAD: Style = { inner: 0, outer: 61, tint: YELLOW, mode: DOMES }
const PAD_FROM = 0.2
const PAD_TO = 1.1

/** Paint is laid this far above the asphalt. */
const COAT = 0.014
/** Long lines follow the road with a point at least this often. */
const STEP = 1.8
/** A crosswalk is wide and lies where two roads with their own slopes meet. It has points this close, along and across. */
const CLOSE = 0.8

export const SYMBOLS = ['STOP', 'SLOW', 'SCHOOL', 'XING', 'PED', 'KEEP', 'CLEAR', 'SIGNAL', 'AHEAD', '25', '35', 'LEFT', 'RIGHT', 'AHEAD_ARROW', 'BIKE', 'ACCESS', 'MERGE', 'AHEAD_RIGHT', 'AHEAD_LEFT', 'BUS'] as const

export class Coat {
  readonly position: number[] = []
  readonly side: number[] = []
  readonly run: number[] = []
  readonly shape: number[] = []
  readonly tint: number[] = []
  readonly index: number[] = []
  private readonly floor: Floor

  constructor(floor: Floor) {
    this.floor = floor
  }

  /** A ribbon through `points` (x, z pairs in metres). */
  ribbon(points: number[], style: Style, along = 0, yellow = false): void {
    const { inner, outer, mode = PAIR, period = 10, dash = 10 } = style
    const half = outer / 100
    const n = points.length / 2
    let from = this.position.length / 3
    let s = along
    for (let k = 0; k < n; k++) {
      const [x, z] = [points[k * 2], points[k * 2 + 1]]
      const a = Math.max(0, k - 1)
      const b = Math.min(n - 1, k + 1)
      const dx = points[b * 2] - points[a * 2]
      const dz = points[b * 2 + 1] - points[a * 2 + 1]
      const len = Math.hypot(dx, dz) || 1
      // To the right of the way it runs.
      const [sx, sz] = [-dz / len, dx / len]
      if (k > 0) s += Math.hypot(x - points[k * 2 - 2], z - points[k * 2 - 1])
      const wide = half > 0.4
      const middle = wide ? 0 : this.floor(x, z)
      for (const way of [-1, 1]) {
        const [px, pz] = [x + sx * way * half, z + sz * way * half]
        this.position.push(px, (wide ? this.floor(px, pz) : middle) + COAT, pz)
        this.side.push(sx, sz)
        this.run.push(way, s)
        this.shape.push(inner, outer, period, dash)
        this.tint.push(yellow ? YELLOW : style.tint, mode, 0, 0)
      }
      if (k > 0) this.index.push(from, from + 1, from + 2, from + 1, from + 3, from + 2)
      if (k > 0) from += 2
    }
  }

  /** A crosswalk between its left side and its right one, corner by corner from end to end. Each side ends at its own curb. */
  crosswalk(left: number[], right: number[], { inner, outer, tint, mode = PAIR, period = 10, dash = 10 }: Style, yellow = false): void {
    const columns = Math.ceil(outer / 50 / CLOSE)
    let along = 0
    for (let k = 2; k < left.length; k += 2) {
      const [ax, az, bx, bz] = [left[k - 2], left[k - 1], left[k], left[k + 1]]
      const [cx, cz, dx, dz] = [right[k - 2], right[k - 1], right[k], right[k + 1]]
      const [mx, mz] = [(ax + cx) / 2, (az + cz) / 2]
      const [vx, vz] = [(bx + dx) / 2 - mx, (bz + dz) / 2 - mz]
      const long = Math.hypot(vx, vz) || 1
      const [ux, uz] = [vx / long, vz / long]
      const rows = Math.ceil(Math.max(Math.hypot(bx - ax, bz - az), Math.hypot(dx - cx, dz - cz)) / CLOSE)
      const o = this.position.length / 3
      for (let r = 0; r <= rows; r++) {
        const t = r / rows
        const [lx, lz] = [ax + (bx - ax) * t, az + (bz - az) * t]
        const [rx, rz] = [cx + (dx - cx) * t, cz + (dz - cz) * t]
        for (let q = 0; q <= columns; q++) {
          const [x, z] = [lx + ((rx - lx) * q) / columns, lz + ((rz - lz) * q) / columns]
          this.position.push(x, this.floor(x, z) + COAT, z)
          this.side.push(-uz, ux)
          // Rungs stand square to the way people walk, whatever the ends look like.
          this.run.push((q / columns) * 2 - 1, along + (x - mx) * ux + (z - mz) * uz)
          this.shape.push(inner, outer, period, dash)
          this.tint.push(yellow ? YELLOW : tint, mode, 0, 0)
          if (!r || !q) continue
          const at = o + r * (columns + 1) + q
          const before = at - columns - 1
          this.index.push(before - 1, before, at - 1, before, at, at - 1)
        }
      }
      along += long
    }
  }

  /** A word or an arrow, read by a driver going `heading`. */
  symbol(code: number, x: number, z: number, heading: number, width: number, length: number): void {
    const [dx, dz] = [Math.sin(heading), -Math.cos(heading)]
    const [sx, sz] = [-dz, dx]
    const rows = Math.max(1, Math.round(length / 1.2))
    const o = this.position.length / 3
    for (let r = 0; r <= rows; r++) {
      const t = r / rows
      const [cx, cz] = [x + dx * length * (t - 0.5), z + dz * length * (t - 0.5)]
      for (const way of [-1, 1]) {
        const [px, pz] = [cx + (sx * way * width) / 2, cz + (sz * way * width) / 2]
        this.position.push(px, this.floor(px, pz) + COAT, pz)
        this.side.push(sx, sz)
        this.run.push(way, t)
        this.shape.push(0, Math.round(width * 50), 10, 10)
        this.tint.push(code & 32 ? YELLOW : WHITE, SYMBOL, code & 31, 0)
      }
      if (r > 0) {
        const k = o + r * 2 - 2
        this.index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
      }
    }
  }

  private geometry(): BufferGeometry | null {
    if (!this.index.length) return null
    const count = this.position.length / 3
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3))
    geo.setAttribute('side', new BufferAttribute(new Float32Array(this.side), 2))
    geo.setAttribute('run', new BufferAttribute(new Float32Array(this.run), 2))
    geo.setAttribute('shape', new BufferAttribute(new Uint8Array(this.shape), 4, true))
    geo.setAttribute('tint', new BufferAttribute(new Uint8Array(this.tint), 4, true))
    geo.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index), 1))
    return geo
  }

  /** Put it all down as one mesh. */
  dry(group: Object3D, material: Material): void {
    const geo = this.geometry()
    if (!geo) return
    const mesh = new Mesh(geo, material)
    mesh.receiveShadow = true
    mesh.userData.unique = true
    mesh.renderOrder = 1
    group.add(mesh)
  }
}

/** Points along a line at most `STEP` apart. */
export function closer(points: number[]): number[] {
  const out = [points[0], points[1]]
  for (let k = 2; k < points.length; k += 2) {
    const [ax, az, bx, bz] = [points[k - 2], points[k - 1], points[k], points[k + 1]]
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / STEP)
    for (let s = 1; s <= n; s++) out.push(ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n)
  }
  return out
}

/** The places of a row of the file, in metres on the map. */
function places(row: number[], from: number, x0: number, z0: number): number[] {
  const out: number[] = []
  let [x, z] = [0, 0]
  for (let k = from; k < row.length; k += 2) {
    x += row[k]
    z += row[k + 1]
    out.push(x0 + x / 100, z0 + z / 100)
  }
  return out
}

/** A crosswalk of the file: its two sides, and how many centimetres they lie from its middle. */
export function sides(row: number[], x0: number, z0: number): { left: number[]; right: number[]; half: number } {
  const both = places(row, 2, x0, z0)
  const [left, right] = [both.slice(0, both.length / 2), both.slice(both.length / 2)]
  const [ux, uz] = [left[2] - left[0], left[3] - left[1]]
  const wide = Math.abs((right[0] - left[0]) * uz - (right[1] - left[1]) * ux) / Math.hypot(ux, uz)
  return { left, right, half: Math.round(wide * 50) }
}

type Floor = (x: number, z: number) => number

/** How high the road lies on one tile. Past its border, where the next tile may not be there yet, it goes on as steep as it gets there. */
function onward(floor: Floor, x0: number, z0: number): Floor {
  const inside = (v: number, from: number) => Math.min(Math.max(v, from + 0.02), from + SIDE - 0.02)
  return (x, z) => {
    const [a, b] = [inside(x, x0), inside(z, z0)]
    const edge = floor(a, b)
    const out = Math.hypot(x - a, z - b)
    return out < 0.05 ? edge : edge + (edge - floor(a - (x - a) / out, b - (z - b) / out)) * out
  }
}

/** Paint one tile. `x0` and `z0` are its corner, and `floor` says how high the road lies. */
export function* layPaint(file: PaintFile, x0: number, z0: number, floor: Floor, group: Group, material: Material): Work {
  const coat = new Coat(onward(floor, x0, z0))
  let laid = 0
  for (const line of file.lines) {
    const [code, half, phase] = line
    const points = places(line, 3, x0, z0)
    const style = STYLES[code & 15]
    coat.ribbon(closer(points), half ? { ...style, outer: half } : style, phase / 100, code >= 16)
    laid += points.length
    if (laid > 160) {
      laid = 0
      yield
    }
  }
  yield
  for (const row of file.crossings ?? []) {
    const [code, rungs] = row
    const { left, right, half } = sides(row, x0, z0)
    const kind = code & 15
    if (kind === BRICKS) coat.crosswalk(left, right, { ...STYLES[BRICKS], outer: half })
    if (kind === LADDER) coat.crosswalk(left, right, { ...crossing(LADDER, half), period: rungs }, code >= 16)
    // Only some of the brick ones have white lines along their sides. By a school they are yellow.
    else if (kind === CROSSING || rungs) coat.crosswalk(left, right, crossing(CROSSING, half), code >= 16)
  }
  for (const [x, z, heading] of file.ramps ?? []) {
    const [ux, uz] = [Math.sin((heading * Math.PI) / 180), -Math.cos((heading * Math.PI) / 180)]
    coat.ribbon([PAD_FROM, PAD_TO].flatMap((d) => [x0 + x / 100 + ux * d, z0 + z / 100 + uz * d]), PAD)
  }
  yield
  for (const [code, x, z, heading, width, length] of file.marks) coat.symbol(code, x0 + x / 100, z0 + z / 100, (heading * Math.PI) / 180, width / 100, length / 100)
  yield
  for (const [x, z, dx, dz, sx, sz, lines] of file.stalls) {
    for (let k = 0; k < lines.length; k++) {
      if (lines[k] !== '1') continue
      const [ax, az] = [x0 + x / 100 + (sx * k) / 1000, z0 + z / 100 + (sz * k) / 1000]
      coat.ribbon(closer([ax, az, ax + dx / 100, az + dz / 100]), STALL)
      if (++laid % 60 === 0) yield
    }
  }
  coat.dry(group, material)
}

/** Every word and arrow on one sheet, eight by three cells. White on clear. */
export const SHEET = { columns: 8, rows: 3 }

export function symbolSheet(font: string): CanvasTexture {
  const [w, h] = [128, 256]
  const canvas = document.createElement('canvas')
  canvas.width = w * SHEET.columns
  canvas.height = h * SHEET.rows
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.strokeStyle = '#fff'
  g.textAlign = 'center'
  g.textBaseline = 'alphabetic'
  SYMBOLS.forEach((name, i) => {
    g.save()
    g.translate((i % SHEET.columns) * w, Math.floor(i / SHEET.columns) * h)
    g.beginPath()
    g.rect(2, 2, w - 4, h - 4)
    g.clip()
    const shape = SHAPES[name]
    if (shape) shape(g)
    else {
      // Letters as tall as the cell and only as wide as the lane allows, the way crews stretch them.
      g.font = `800 200px ${font}`
      const box = g.measureText(name)
      const tall = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent
      g.translate(w / 2, 8 + ((h - 16) * box.actualBoundingBoxAscent) / tall)
      g.scale((w - 10) / box.width, (h - 16) / tall)
      g.fillText(name, 0, 0)
    }
    g.restore()
  })
  const sheet = new CanvasTexture(canvas)
  // The paint counts rows from the top. Turned over, every arrow would come out as the word below it.
  sheet.flipY = false
  // Words lie flat and are read from far down the road.
  sheet.anisotropy = 8
  return sheet
}

type Draw = (g: CanvasRenderingContext2D) => void

const poly = (points: number[]): Draw => (g) => {
  g.beginPath()
  for (let k = 0; k < points.length; k += 2) g.lineTo(points[k], points[k + 1])
  g.closePath()
  g.fill()
}

/** Outlines in a cell 128 wide and 256 tall, pointing up. */
export const ARROWS: Partial<Record<(typeof SYMBOLS)[number], number[]>> = {
  LEFT: [92, 250, 92, 118, 88, 96, 74, 82, 58, 80, 58, 116, 6, 66, 58, 14, 58, 52, 84, 54, 104, 66, 116, 88, 118, 118, 118, 250],
  RIGHT: [36, 250, 36, 118, 40, 96, 54, 82, 70, 80, 70, 116, 122, 66, 70, 14, 70, 52, 44, 54, 24, 66, 12, 88, 10, 118, 10, 250],
  AHEAD_ARROW: [50, 250, 50, 104, 18, 104, 64, 6, 110, 104, 78, 104, 78, 250],
  // This lane ends: move over to the right.
  MERGE: [4, 251, 63, 106, 29, 78, 124, 5, 104, 142, 76, 117, 21, 251],
  AHEAD_RIGHT: [32, 252, 32, 62, 14, 62, 41, 4, 68, 62, 50, 62, 50, 146, 58, 132, 72, 124, 88, 124, 88, 100, 122, 133, 88, 166, 88, 142, 74, 144, 62, 156, 50, 186, 50, 252],
  AHEAD_LEFT: [96, 252, 96, 62, 114, 62, 87, 4, 60, 62, 78, 62, 78, 146, 70, 132, 56, 124, 40, 124, 40, 100, 6, 133, 40, 166, 40, 142, 54, 144, 66, 156, 78, 186, 78, 252],
}

/** Arrows and signs in the same cell. */
const SHAPES: Partial<Record<(typeof SYMBOLS)[number], Draw>> = {
  LEFT: poly(ARROWS.LEFT!),
  RIGHT: poly(ARROWS.RIGHT!),
  AHEAD_ARROW: poly(ARROWS.AHEAD_ARROW!),
  MERGE: poly(ARROWS.MERGE!),
  AHEAD_RIGHT: poly(ARROWS.AHEAD_RIGHT!),
  AHEAD_LEFT: poly(ARROWS.AHEAD_LEFT!),
  BIKE: (g) => {
    g.lineWidth = 7
    for (const x of [30, 98]) {
      g.beginPath()
      g.ellipse(x, 200, 23, 40, 0, 0, Math.PI * 2)
      g.stroke()
    }
    g.lineWidth = 8
    g.beginPath()
    g.moveTo(30, 200)
    g.lineTo(52, 130)
    g.lineTo(84, 130)
    g.lineTo(98, 200)
    g.moveTo(52, 130)
    g.lineTo(62, 200)
    g.lineTo(84, 130)
    g.moveTo(62, 200)
    g.lineTo(30, 200)
    g.moveTo(80, 110)
    g.lineTo(96, 104)
    g.stroke()
    g.beginPath()
    g.ellipse(74, 30, 11, 19, 0, 0, Math.PI * 2)
    g.fill()
    g.lineWidth = 13
    g.beginPath()
    g.moveTo(68, 60)
    g.lineTo(54, 108)
    g.lineTo(72, 140)
    g.moveTo(66, 66)
    g.lineTo(92, 100)
    g.stroke()
  },
  ACCESS: (g) => {
    g.lineWidth = 11
    g.beginPath()
    g.ellipse(56, 178, 34, 56, 0, -0.9, Math.PI * 1.05)
    g.stroke()
    g.beginPath()
    g.ellipse(50, 36, 11, 18, 0, 0, Math.PI * 2)
    g.fill()
    g.beginPath()
    g.moveTo(52, 64)
    g.lineTo(56, 138)
    g.lineTo(92, 138)
    g.lineTo(108, 206)
    g.moveTo(53, 94)
    g.lineTo(86, 94)
    g.stroke()
  },
}
