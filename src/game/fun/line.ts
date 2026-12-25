import type { Road } from '../types.ts'

export interface Mark {
  x: number
  z: number
  /** Direction of travel, a unit vector. */
  dx: number
  dz: number
}

/** A way through town, measured from its start in metres. */
export class Line {
  readonly length: number
  private readonly at: number[] = [0]
  private readonly pts: number[]

  constructor(pts: number[]) {
    this.pts = pts
    for (let i = 2; i < pts.length; i += 2) this.at.push(this.at[this.at.length - 1] + Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]))
    this.length = this.at[this.at.length - 1]
  }

  mark(dist: number): Mark {
    const d = Math.max(0, Math.min(this.length, dist))
    let i = 1
    while (i < this.at.length - 1 && this.at[i] < d) i++
    const [ax, az, bx, bz] = this.pts.slice(i * 2 - 2, i * 2 + 2)
    const len = Math.hypot(bx - ax, bz - az) || 1
    const t = (d - this.at[i - 1]) / len
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / len, dz: (bz - az) / len }
  }

  /** How far along the closest point is, and how far off. */
  near(x: number, z: number): { along: number; off: number } {
    let off = Infinity
    let along = 0
    for (let i = 1; i < this.at.length; i++) {
      const [ax, az, bx, bz] = this.pts.slice(i * 2 - 2, i * 2 + 2)
      const dx = bx - ax
      const dz = bz - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z)
      if (d >= off) continue
      off = d
      along = this.at[i - 1] + Math.hypot(dx, dz) * t
    }
    return { along, off }
  }

  cut(from: number, to: number): Line {
    const pts: number[] = []
    const add = (d: number) => {
      const m = this.mark(d)
      pts.push(m.x, m.z)
    }
    add(from)
    this.at.forEach((d, i) => {
      if (d > from + 0.5 && d < to - 0.5) pts.push(this.pts[i * 2], this.pts[i * 2 + 1])
    })
    add(to)
    return new Line(pts)
  }
}

/**
 * Follow one named road from a point to another. The map stores a road as many rows, in any order
 * and direction, so take whichever row starts nearest to where the last one ended.
 */
export function follow(roads: Road[], name: string, from: [number, number], to: [number, number]): Line | null {
  const rows = roads.filter((road) => road.n === name && road.p.length >= 6).map((road) => {
    const flat: number[] = []
    for (let i = 0; i < road.p.length; i += 3) flat.push(road.p[i], road.p[i + 1])
    return flat
  })
  const off = (row: number[], [x, z]: [number, number]) => new Line(row).near(x, z)
  const turned = (row: number[]) => {
    const out: number[] = []
    for (let i = row.length - 2; i >= 0; i -= 2) out.push(row[i], row[i + 1])
    return out
  }
  const pts: number[] = []
  const take = (i: number, back: boolean): boolean => {
    const [row] = rows.splice(i, 1)
    pts.push(...(back ? turned(row) : row))
    return off(row, to).off < 25
  }
  if (!rows.length) return null
  const first = rows.reduce((best, row, i) => (off(row, from).off < off(rows[best], from).off ? i : best), 0)
  const row = rows[first]
  // Face it towards the far end.
  const head = Math.hypot(row[0] - to[0], row[1] - to[1])
  const tail = Math.hypot(row[row.length - 2] - to[0], row[row.length - 1] - to[1])
  const whole = off(row, to).off < 25
  let there = take(first, whole ? off(row, to).along < off(row, from).along : head < tail)
  while (!there && rows.length) {
    const x = pts[pts.length - 2]
    const z = pts[pts.length - 1]
    let best = -1
    let gap = 45
    let back = false
    rows.forEach((other, i) => {
      const a = Math.hypot(other[0] - x, other[1] - z)
      const b = Math.hypot(other[other.length - 2] - x, other[other.length - 1] - z)
      if (Math.min(a, b) >= gap) return
      gap = Math.min(a, b)
      best = i
      back = b < a
    })
    if (best < 0) break
    there = take(best, back)
  }
  if (pts.length < 4) return null
  const line = new Line(pts)
  const end = line.near(...to)
  const start = line.near(...from)
  if (end.off > 60 || end.along - start.along < 200) return null
  return line.cut(start.along, end.along)
}
