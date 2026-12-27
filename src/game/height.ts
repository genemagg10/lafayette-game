import { clamp } from './math.ts'

export const F_WATER = 1
export const F_PARK = 2
export const F_WOOD = 4
export const F_URBAN = 8
export const F_PARKING = 16
export const F_ROAD = 32
export const F_BUILDING = 64

const HEADER = 40
/** Side of a square of `Heightfield.spans`, in metres. */
const SPAN_CELL = 32

/** Something that carries a street or a trail over lower ground. */
export interface Span {
  /** West, north, east and south of everything it holds up. */
  box: [x0: number, z0: number, x1: number, z1: number]
  /** Height of its floor at a place, or null beside it. */
  floor(x: number, z: number): number | null
  /** How far below its floor asphalt passes, hidden under the planks. */
  hides?: number
}

/**
 * The bare ground at three metres, from the laser survey: creeks, cut banks, house pads and the
 * freeway's embankment. Streets are level across and smooth along. scripts/streets/ground.py makes it.
 */
export class Heightfield {
  readonly cols: number
  readonly rows: number
  readonly originX: number
  readonly originZ: number
  readonly sizeX: number
  readonly sizeZ: number
  readonly minElev: number
  readonly waterLevel: number
  readonly heights: Float32Array
  /** What the map says each place is. Thirteen metres to a cell. */
  private readonly flags: Uint8Array
  private readonly flagCols: number
  private readonly flagRows: number

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer)
    const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
    if (magic !== 'LFH2') throw new Error('Ground file is not a Lafayette heightfield')
    this.cols = view.getUint16(4, true)
    this.rows = view.getUint16(6, true)
    this.flagCols = view.getUint16(8, true)
    this.flagRows = view.getUint16(10, true)
    this.originX = view.getFloat32(12, true)
    this.originZ = view.getFloat32(16, true)
    this.sizeX = view.getFloat32(20, true)
    this.sizeZ = view.getFloat32(24, true)
    const low = view.getFloat32(28, true)
    const step = view.getFloat32(32, true)
    this.waterLevel = view.getFloat32(36, true)
    const count = this.cols * this.rows
    const bytes = new Uint8Array(buffer, HEADER)
    this.heights = unfold(bytes, this.cols, this.rows, low, step)
    this.minElev = low
    this.flags = bytes.subarray(count * 2, count * 2 + this.flagCols * this.flagRows)
  }

  sample(x: number, z: number): number {
    const { cols, rows, heights } = this
    const ux = ((x - this.originX) / this.sizeX) * (cols - 1)
    const uz = ((z - this.originZ) / this.sizeZ) * (rows - 1)
    const fx = clamp(ux, 0, cols - 1)
    const fz = clamp(uz, 0, rows - 1)
    // Some streets end a little beyond the border.
    if (!(Math.abs(ux - fx) + Math.abs(uz - fz) < 1)) return this.minElev
    const i = Math.min(cols - 2, Math.floor(fx))
    const j = Math.min(rows - 2, Math.floor(fz))
    const tx = fx - i
    const tz = fz - j
    const k = j * cols + i
    const near = heights[k] + (heights[k + 1] - heights[k]) * tx
    const far = heights[k + cols] + (heights[k + cols + 1] - heights[k + cols]) * tx
    return near + (far - near) * tz
  }

  /** Heights as they were before something was dug out, by place in the grid. */
  private readonly dug = new Map<number, number>()
  /** The same where a creek was dug out under a bridge, which leaves it open to the sky. */
  private readonly opened = new Map<number, number>()
  /** Bridges, by squares of the map. */
  private readonly spans = new Map<number, Span[]>()

  /** Lower the ground inside a box of the map, west, north, east and south, where `floor` gives a height below it. */
  dig(box: number[], floor: (x: number, z: number) => number | null, was = this.dug): void {
    this.shape(box, floor, (k, to) => {
      if (to >= this.heights[k]) return
      if (!was.has(k)) was.set(k, this.heights[k])
      this.heights[k] = to
    })
  }

  /** Raise it where `floor` gives a height above it. */
  fill(box: number[], floor: (x: number, z: number) => number | null): void {
    this.shape(box, floor, (k, to) => (this.heights[k] = Math.max(this.heights[k], to)))
  }

  private shape([x0, z0, x1, z1]: number[], floor: (x: number, z: number) => number | null, put: (k: number, to: number) => void): void {
    const { cols, rows } = this
    const [wide, deep] = [this.sizeX / (cols - 1), this.sizeZ / (rows - 1)]
    for (let j = Math.floor((z0 - this.originZ) / deep); j <= (z1 - this.originZ) / deep; j++) {
      for (let i = Math.floor((x0 - this.originX) / wide); i <= (x1 - this.originX) / wide; i++) {
        const to = floor(this.originX + i * wide, this.originZ + j * deep)
        if (to !== null) put(j * cols + i, to)
      }
    }
  }

  /** Build a bridge, and dig out the creek under it. */
  carry(span: Span, bed: (x: number, z: number) => number | null): void {
    const [x0, z0, x1, z1] = span.box.map((v) => Math.floor(v / SPAN_CELL))
    for (let j = z0; j <= z1; j++) {
      for (let i = x0; i <= x1; i++) {
        const key = spanKey(i, j)
        const list = this.spans.get(key)
        if (list) list.push(span)
        else this.spans.set(key, [span])
      }
    }
    this.dig(span.box, bed, this.opened)
  }

  /** The floor of a bridge at a place, or null where there is none. */
  span(x: number, z: number): number | null {
    const here = this.spans.get(spanKey(Math.floor(x / SPAN_CELL), Math.floor(z / SPAN_CELL)))
    if (here) {
      for (const span of here) {
        const y = span.floor(x, z)
        if (y !== null) return y
      }
    }
    return null
  }

  /** Bridges that reach into a box of the map. */
  spansIn(x0: number, z0: number, x1: number, z1: number): Span[] {
    const all = new Set([...this.spans.values()].flat())
    return [...all].filter(({ box }) => box[0] < x1 && box[2] > x0 && box[1] < z1 && box[3] > z0)
  }

  /** What a street lies on, and whatever stands beside it: a bridge, or the ground as it was before a creek was dug out. */
  top(x: number, z: number, asphalt = false): number {
    const here = this.spans.get(spanKey(Math.floor(x / SPAN_CELL), Math.floor(z / SPAN_CELL)))
    if (!here) return this.sample(x, z)
    for (const span of here) {
      const y = span.floor(x, z)
      if (y !== null) return asphalt ? y - (span.hides ?? 0) : y
    }
    return this.filled(x, z)
  }

  /** The ground as it was before a creek was dug out. */
  filled(x: number, z: number): number {
    return this.before(x, z, this.opened) ?? this.sample(x, z)
  }

  /** How high the ground lay at a place before it was dug out, or null where it is as it was. */
  before(x: number, z: number, dug = this.dug): number | null {
    const { cols, heights } = this
    const fx = ((x - this.originX) / this.sizeX) * (cols - 1)
    const fz = ((z - this.originZ) / this.sizeZ) * (this.rows - 1)
    const [i, j] = [Math.floor(fx), Math.floor(fz)]
    const k = j * cols + i
    if (!dug.has(k) && !dug.has(k + 1) && !dug.has(k + cols) && !dug.has(k + cols + 1)) return null
    const at = (n: number) => dug.get(n) ?? heights[n]
    const near = at(k) + (at(k + 1) - at(k)) * (fx - i)
    const far = at(k + cols) + (at(k + cols + 1) - at(k + cols)) * (fx - i)
    return near + (far - near) * (fz - j)
  }

  flag(x: number, z: number): number {
    const k = this.flagCell(x, z)
    return k < 0 ? 0 : this.flags[k]
  }

  mark(x: number, z: number, flag: number): void {
    const k = this.flagCell(x, z)
    if (k >= 0) this.flags[k] |= flag
  }

  private flagCell(x: number, z: number): number {
    const i = Math.round(((x - this.originX) / this.sizeX) * (this.flagCols - 1))
    const j = Math.round(((z - this.originZ) / this.sizeZ) * (this.flagRows - 1))
    return i < 0 || j < 0 || i >= this.flagCols || j >= this.flagRows ? -1 : j * this.flagCols + i
  }

  inBounds(x: number, z: number, margin = 0): boolean {
    return (
      x >= this.originX + margin &&
      z >= this.originZ + margin &&
      x <= this.originX + this.sizeX - margin &&
      z <= this.originZ + this.sizeZ - margin
    )
  }
}

const spanKey = (i: number, j: number) => (i + 2048) * 4096 + j + 2048

/**
 * Each height is stored as its step from the plane through three neighbours already read, low
 * bytes first, so adding up along the row and then down the column brings it back. The steps are
 * four centimetres. The result is eased by less than one, to take the terraces out of level ground.
 */
function unfold(bytes: Uint8Array, cols: number, rows: number, low: number, step: number): Float32Array {
  const count = cols * rows
  const whole = new Int32Array(count)
  for (let j = 0, k = 0; j < rows; j++) {
    let run = 0
    for (let i = 0; i < cols; i++, k++) {
      const folded = bytes[k] | (bytes[count + k] << 8)
      run += (folded >>> 1) ^ -(folded & 1)
      whole[k] = run + (j ? whole[k - cols] : 0)
    }
  }
  const out = new Float32Array(count)
  for (let j = 0, k = 0; j < rows; j++) {
    const rim = j === 0 || j === rows - 1
    for (let i = 0; i < cols; i++, k++) {
      let at = whole[k]
      if (!rim && i > 0 && i < cols - 1) {
        const round = (whole[k - 1] + whole[k + 1] + whole[k - cols] + whole[k + cols]) / 4 - at
        at += Math.max(-0.5, Math.min(0.5, round))
      }
      out[k] = at * step + low
    }
  }
  return out
}
