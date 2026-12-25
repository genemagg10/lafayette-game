/** Metres to a cell of the grid that finds triangles. */
const CELL = 8

/** Says how high a set of triangles lies at a point. The grid starts at `x0`, `z0`. */
export class Floor {
  private readonly first: Uint32Array
  private readonly list: Uint32Array
  private readonly wide: number
  private readonly deep: number
  private readonly x0: number
  private readonly z0: number
  private readonly x: Float32Array
  private readonly y: Float32Array
  private readonly z: Float32Array
  private readonly index: Uint16Array | Uint32Array

  constructor(x0: number, z0: number, width: number, depth: number, x: Float32Array, y: Float32Array, z: Float32Array, index: Uint16Array | Uint32Array) {
    this.x0 = x0
    this.z0 = z0
    this.x = x
    this.y = y
    this.z = z
    this.index = index
    const wide = (this.wide = Math.ceil(width / CELL))
    const deep = (this.deep = Math.ceil(depth / CELL))
    const first = (this.first = new Uint32Array(wide * deep + 1))
    const cell = (v: number, most: number) => Math.max(0, Math.min(most - 1, Math.floor(v / CELL)))
    const each = (visit: (cell: number, k: number) => void) => {
      for (let k = 0; k < index.length; k += 3) {
        const [a, b, c] = [index[k], index[k + 1], index[k + 2]]
        const i0 = cell(Math.min(x[a], x[b], x[c]) - x0, wide)
        const i1 = cell(Math.max(x[a], x[b], x[c]) - x0, wide)
        const j0 = cell(Math.min(z[a], z[b], z[c]) - z0, deep)
        const j1 = cell(Math.max(z[a], z[b], z[c]) - z0, deep)
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) visit(j * wide + i, k)
      }
    }
    each((c) => first[c + 1]++)
    for (let c = 0; c < wide * deep; c++) first[c + 1] += first[c]
    this.list = new Uint32Array(first[wide * deep])
    const next = first.slice()
    each((c, k) => {
      this.list[next[c]++] = k
    })
  }

  /** The first triangle over a point, as its place in the index, or -1. */
  find(px: number, pz: number): number {
    const { x, z, index, first, list, wide, deep } = this
    const i = Math.floor((px - this.x0) / CELL)
    const j = Math.floor((pz - this.z0) / CELL)
    if (i < 0 || j < 0 || i >= wide || j >= deep) return -1
    const c = j * wide + i
    for (let n = first[c]; n < first[c + 1]; n++) {
      const k = list[n]
      const a = index[k]
      const b = index[k + 1]
      const d = index[k + 2]
      const ux = x[b] - x[a]
      const uz = z[b] - z[a]
      const vx = x[d] - x[a]
      const vz = z[d] - z[a]
      const area = ux * vz - uz * vx
      if (area > -1e-5 && area < 1e-5) continue
      const qx = px - x[a]
      const qz = pz - z[a]
      const s = (qx * vz - qz * vx) / area
      if (s < -1e-4) continue
      const t = (ux * qz - uz * qx) / area
      if (t < -1e-4 || s + t > 1.0001) continue
      this.s = s
      this.t = t
      return k
    }
    return -1
  }

  /** Where in its triangle the last point found lies. */
  private s = 0
  private t = 0

  at(px: number, pz: number): number | null {
    const k = this.find(px, pz)
    if (k < 0) return null
    const { y, index } = this
    const base = y[index[k]]
    return base + (y[index[k + 1]] - base) * this.s + (y[index[k + 2]] - base) * this.t
  }
}
