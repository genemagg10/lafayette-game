import * as THREE from 'three'
import type { MeshBuilder } from './geom.ts'

export type Ring = [number, number][]

type High = (x: number, z: number) => number

/** Triangles of a shape on the map, as numbers into its points followed by the points of its holes. */
export function faces(ring: Ring, holes: Ring[] = []): number[][] {
  const flat = (points: Ring) => points.map(([x, z]) => new THREE.Vector2(x, z))
  return THREE.ShapeUtils.triangulateShape(flat(ring), holes.map(flat))
}

/**
 * Halve the long sides of triangles until none is longer than `step`, each by its own length alone, so two that
 * share a side always split it in the same place. `put` gets them running the way that looks up.
 */
export function shred(points: Ring, tris: number[][], step: number, put: (a: number[], b: number[], c: number[]) => void): void {
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const long = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) > step
  const split = (a: number[], b: number[], c: number[]): void => {
    const [ab, bc, ca] = [long(a, b), long(b, c), long(c, a)]
    if (ab && bc && ca) {
      const [p, q, r] = [mid(a, b), mid(b, c), mid(c, a)]
      split(a, p, r)
      split(p, b, q)
      split(r, q, c)
      split(p, q, r)
    } else if (ab) {
      const p = mid(a, b)
      split(a, p, c)
      split(p, b, c)
    } else if (bc) split(b, c, a)
    else if (ca) split(c, a, b)
    else put(a, b, c)
  }
  for (const [i, j, k] of tris) {
    const [a, b, c] = [points[i], points[j], points[k]]
    // Seen from above, with z toward you, a face that looks up runs anticlockwise.
    const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (turn < 0) split(a, b, c)
    else split(a, c, b)
  }
}

/** Lay a sheet over uneven ground. */
export function drape(out: MeshBuilder, points: Ring, tris: number[][], high: High, color: THREE.Color, step = 1.7): void {
  const put = ([x, z]: number[]) => {
    const [sx, sz] = [high(x - 0.6, z) - high(x + 0.6, z), high(x, z - 0.6) - high(x, z + 0.6)]
    const len = Math.hypot(sx, 1.2, sz)
    out.vertex(x, high(x, z), z, sx / len, 1.2 / len, sz / len, x / 3.2, -z / 3.2, color)
  }
  shred(points, tris, step, (a, b, c) => {
    put(a)
    put(b)
    put(c)
  })
}

export function within(ring: Ring, x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i]
    const [bx, bz] = ring[j]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

/** Metres from a place to the nearest edge of a ring. */
export function toEdge(ring: Ring, x: number, z: number): number {
  let least = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j]
    const [dx, dz] = [ring[i][0] - ax, ring[i][1] - az]
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    least = Math.min(least, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return least
}

export function area(ring: Ring): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return sum / 2
}

export function around(ring: Ring): number {
  return ring.reduce((sum, [x, z], i) => sum + Math.hypot(x - ring[(i + 1) % ring.length][0], z - ring[(i + 1) % ring.length][1]), 0)
}

/** A place well inside a ring, whatever its shape. */
export function heart(ring: Ring): [number, number] {
  let most = 0
  let at = ring[0]
  for (const [i, j, k] of faces(ring)) {
    const [a, b, c] = [ring[i], ring[j], ring[k]]
    const size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
    if (size <= most) continue
    most = size
    at = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]
  }
  return at
}

/** How much of an island lies in some place, from 0 to 1. */
export function share(ring: Ring, there: (x: number, z: number) => boolean): number {
  let [all, hit] = [0, 0]
  for (const [i, j, k] of faces(ring)) {
    const [a, b, c] = [ring[i], ring[j], ring[k]]
    const size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
    all += size
    if (there((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3)) hit += size
  }
  return all ? hit / all : 0
}
