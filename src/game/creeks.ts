import { BufferAttribute, BufferGeometry, Mesh } from 'three/webgpu'
import type { WaterFile } from './types.ts'
import { BESIDE, creekMaterial } from './water.ts'

/** Side of a square of `Creeks.cells`, in metres. No question reaches farther than one of them. */
const CELL = 12
/** The water is drawn this much wider than it is, and thins out toward its banks, with a strip of gravel on either side. */
const SPREAD = 1.3 * BESIDE
/** Metres over which a creek fades out where it goes into a pipe. */
const MOUTH = 1.4

/** Round the corners of a line once. Each point is x, z, height and width. */
function eased(p: number[]): number[] {
  const out = p.slice(0, 4)
  for (let i = 4; i < p.length; i += 4) {
    for (const t of [0.25, 0.75]) for (let k = 0; k < 4; k++) out.push(p[i - 4 + k] + (p[i + k] - p[i - 4 + k]) * t)
  }
  out.push(...p.slice(-4))
  return out
}

/** Las Trampas, Lafayette, Happy Valley and Reliez Creek and the rest, wherever they run in the open. */
export class Creeks {
  readonly mesh: Mesh
  /** Stretches of creek by squares of the map, seven numbers each: x and z of both ends, half the width there, and which creek. */
  private readonly cells = new Map<number, number[]>()
  private readonly names: string[]

  constructor(rows: WaterFile['creeks']) {
    this.names = rows.map((row) => row.n)
    const [position, flow, way, index]: number[][] = [[], [], [], []]
    for (const [which, row] of rows.entries()) {
      const p = eased(row.p)
      const n = p.length / 4
      const far = [0]
      for (let i = 1; i < n; i++) far.push(far[i - 1] + Math.hypot(p[i * 4] - p[i * 4 - 4], p[i * 4 + 1] - p[i * 4 - 3]))
      const long = far[n - 1]
      for (let i = 0; i < n; i++) {
        const [a, b] = [Math.max(0, i - 1) * 4, Math.min(n - 1, i + 1) * 4]
        const len = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1]) || 1
        const [dx, dz] = [(p[b] - p[a]) / len, (p[b + 1] - p[a + 1]) / len]
        const [x, z, y, wide] = p.slice(i * 4, i * 4 + 4)
        const half = (wide / 2) * SPREAD
        const open = Math.min(1, Math.min(far[i], long - far[i]) / MOUTH)
        const o = position.length / 3
        for (const side of [-1, 1]) {
          position.push(x - dz * half * side, y, z + dx * half * side)
          flow.push(side, far[i], half * side, open)
          way.push(dx, dz)
        }
        if (!i) continue
        index.push(o - 2, o - 1, o, o - 1, o + 1, o)
        this.note([p[i * 4 - 4], p[i * 4 - 3], x, z, p[i * 4 - 1] / 2, wide / 2, which])
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(position.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3))
    geo.setAttribute('flow', new BufferAttribute(new Float32Array(flow), 4))
    geo.setAttribute('way', new BufferAttribute(new Float32Array(way), 2))
    geo.setIndex(new BufferAttribute(position.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1))
    this.mesh = new Mesh(geo, creekMaterial())
    this.mesh.name = 'creeks'
    this.mesh.receiveShadow = true
  }

  private key(x: number, z: number): number {
    return (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048
  }

  private note(stretch: number[]): void {
    const [ax, az, bx, bz] = stretch
    const seen = new Set<number>()
    for (const [x, z] of [[ax, az], [bx, bz], [(ax + bx) / 2, (az + bz) / 2]]) for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) seen.add(this.key(x + i * CELL, z + j * CELL))
    for (const key of seen) {
      const list = this.cells.get(key)
      if (list) list.push(...stretch)
      else this.cells.set(key, [...stretch])
    }
  }

  /** The nearest spot in the middle of a creek, and how far the water's edge is, less than nothing for a spot in it. */
  private closest(x: number, z: number): { x: number; z: number; shore: number; half: number; which: number } | null {
    const list = this.cells.get(this.key(x, z))
    if (!list) return null
    let best: { x: number; z: number; shore: number; half: number; which: number } | null = null
    for (let k = 0; k < list.length; k += 7) {
      const [ax, az] = [list[k], list[k + 1]]
      const [dx, dz] = [list[k + 2] - ax, list[k + 3] - az]
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const [px, pz] = [ax + dx * t, az + dz * t]
      const half = list[k + 4] + (list[k + 5] - list[k + 4]) * t
      const shore = Math.hypot(x - px, z - pz) - half
      if (!best || shore < best.shore) best = { x: px, z: pz, shore, half, which: list[k + 6] }
    }
    return best
  }

  /** Metres from a spot to the water, less than nothing in it, and far off where no creek is near. */
  shore(x: number, z: number): number {
    return this.closest(x, z)?.shore ?? Infinity
  }

  /** The name of a creek for whoever stands in it or right beside it, or nothing. */
  name(x: number, z: number): string {
    const near = this.closest(x, z)
    return near && near.shore < 1 ? this.names[near.which] : ''
  }

  /** Where something that would stand in the water, or less than `clear` metres from it, finds the bank. */
  bank(x: number, z: number, clear: number): [number, number] {
    const near = this.closest(x, z)
    if (!near || near.shore >= clear) return [x, z]
    const [dx, dz] = [x - near.x, z - near.z]
    const len = Math.hypot(dx, dz)
    if (len < 0.01) return [x + near.half + clear, z]
    const out = near.half + clear
    return [near.x + (dx / len) * out, near.z + (dz / len) * out]
  }
}
