import type { Road } from './types.ts'

const DRIVABLE = /^(primary|secondary|tertiary|residential|unclassified|living_street)/
/** Going up the wrong half of a divided road costs this many times its length. */
const WRONG_WAY = 3

export interface Route {
  /** Flat x, z pairs from start to finish. */
  points: number[]
  length: number
}

/** Shortest way along the town's streets, for the line on the map. */
export class RoadGraph {
  private readonly xs: number[] = []
  private readonly zs: number[] = []
  private readonly edges: { to: number; length: number; cost: number }[][] = []

  /** `oncoming` is true where travel along (dx, dz) would be on the wrong half of a divided road. */
  constructor(roads: Road[], oncoming: (x: number, z: number, dx: number, dz: number, name: string) => boolean) {
    const ids = new Map<string, number>()
    const node = (x: number, z: number): number => {
      const key = `${x.toFixed(1)},${z.toFixed(1)}`
      let id = ids.get(key)
      if (id === undefined) {
        id = this.xs.length
        ids.set(key, id)
        this.xs.push(x)
        this.zs.push(z)
        this.edges.push([])
      }
      return id
    }
    for (const road of roads) {
      if (road.d === 1 || !DRIVABLE.test(road.t)) continue
      for (let i = 0; i + 5 < road.p.length; i += 3) {
        const ax = road.p[i]
        const az = road.p[i + 1]
        const bx = road.p[i + 3]
        const bz = road.p[i + 4]
        const length = Math.hypot(bx - ax, bz - az)
        if (length < 0.05) continue
        const dx = (bx - ax) / length
        const dz = (bz - az) / length
        const mx = (ax + bx) / 2
        const mz = (az + bz) / 2
        const a = node(ax, az)
        const b = node(bx, bz)
        this.edges[a].push({ to: b, length, cost: length * (oncoming(mx, mz, dx, dz, road.n) ? WRONG_WAY : 1) })
        this.edges[b].push({ to: a, length, cost: length * (oncoming(mx, mz, -dx, -dz, road.n) ? WRONG_WAY : 1) })
      }
    }
    this.keepLargest()
  }

  find(ax: number, az: number, bx: number, bz: number): Route | null {
    const start = this.nearest(ax, az)
    const goal = this.nearest(bx, bz)
    if (start < 0 || goal < 0) return null
    const n = this.xs.length
    const cost = new Float64Array(n).fill(Infinity)
    const from = new Int32Array(n).fill(-1)
    const done = new Uint8Array(n)
    const heap = new MinHeap()
    const ahead = (i: number) => Math.hypot(this.xs[i] - this.xs[goal], this.zs[i] - this.zs[goal])
    cost[start] = 0
    heap.push(start, ahead(start))
    for (let at = heap.pop(); at >= 0 && at !== goal; at = heap.pop()) {
      if (done[at]) continue
      done[at] = 1
      for (const edge of this.edges[at]) {
        const next = cost[at] + edge.cost
        if (next >= cost[edge.to]) continue
        cost[edge.to] = next
        from[edge.to] = at
        heap.push(edge.to, next + ahead(edge.to))
      }
    }
    if (start !== goal && from[goal] < 0) return null
    const stops: number[] = []
    for (let at = goal; at >= 0; at = from[at]) stops.push(at)
    stops.reverse()
    const points: number[] = []
    for (const at of stops) points.push(this.xs[at], this.zs[at])
    points.push(bx, bz)
    let length = Math.hypot(points[0] - ax, points[1] - az)
    for (let i = 2; i < points.length; i += 2) length += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1])
    return { points, length }
  }

  private nearest(x: number, z: number): number {
    let best = Infinity
    let id = -1
    for (let i = 0; i < this.xs.length; i++) {
      if (this.edges[i].length === 0) continue
      const d = (this.xs[i] - x) ** 2 + (this.zs[i] - z) ** 2
      if (d < best) {
        best = d
        id = i
      }
    }
    return id
  }

  /** Streets cut off from the rest of the map can never be part of a route. */
  private keepLargest(): void {
    const group = new Int32Array(this.xs.length).fill(-1)
    let best = -1
    let most = 0
    for (let i = 0; i < group.length; i++) {
      if (group[i] >= 0) continue
      const stack = [i]
      group[i] = i
      let size = 0
      while (stack.length) {
        const at = stack.pop()!
        size++
        for (const edge of this.edges[at]) {
          if (group[edge.to] >= 0) continue
          group[edge.to] = i
          stack.push(edge.to)
        }
      }
      if (size > most) {
        most = size
        best = i
      }
    }
    for (let i = 0; i < group.length; i++) if (group[i] !== best) this.edges[i].length = 0
  }
}

class MinHeap {
  private readonly ids: number[] = []
  private readonly keys: number[] = []

  push(id: number, key: number): void {
    let i = this.ids.length
    this.ids.push(id)
    this.keys.push(key)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (this.keys[up] <= key) break
      this.ids[i] = this.ids[up]
      this.keys[i] = this.keys[up]
      i = up
    }
    this.ids[i] = id
    this.keys[i] = key
  }

  /** The id with the smallest key, or -1 when empty. */
  pop(): number {
    if (this.ids.length === 0) return -1
    const top = this.ids[0]
    const id = this.ids.pop()!
    const key = this.keys.pop()!
    const n = this.ids.length
    if (n === 0) return top
    let i = 0
    for (;;) {
      let kid = i * 2 + 1
      if (kid >= n) break
      if (kid + 1 < n && this.keys[kid + 1] < this.keys[kid]) kid++
      if (this.keys[kid] >= key) break
      this.ids[i] = this.ids[kid]
      this.keys[i] = this.keys[kid]
      i = kid
    }
    this.ids[i] = id
    this.keys[i] = key
    return top
  }
}
