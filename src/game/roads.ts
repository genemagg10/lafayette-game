import type { Heightfield } from './height.ts'
import { clamp, lerp } from './math.ts'
import type { Road } from './types.ts'

/** A stretch of street as data/roads.json lists it. scripts/streets writes the file. */
export interface RoadRow {
  /** Name, or empty. */
  n: string
  /** OpenStreetMap's class. */
  t: string
  /** Metres of pavement, as measured. */
  w: number
  /** 1 with a sidewalk. */
  s?: 1
  /** 1 when traffic runs one way. */
  o?: 1
  /** 1 for a path. */
  d?: 1
  /** x and z in decimetres, each less the one before. */
  p: number[]
  /** Heights in centimetres, each less the one before, where the road leaves the ground. */
  y?: number[]
  /** Where the lanes run, as `Road.lanes`, in decimetres. */
  l?: number[]
}

/** Unpack the list, and lay every road that has no height of its own on the ground. */
export function layRoads(rows: RoadRow[], height: Heightfield): Road[] {
  return rows.map((row) => {
    const p: number[] = []
    let [x, z, y] = [0, 0, 0]
    for (let i = 0; i < row.p.length; i += 2) {
      x += row.p[i]
      z += row.p[i + 1]
      if (row.y) y += row.y[i / 2]
      p.push(x / 10, z / 10, row.y ? y / 100 : height.sample(x / 10, z / 10))
    }
    return { n: row.n, t: row.t, w: row.w, s: row.s ?? 0, d: row.d ?? 0, b: 0, o: row.o ?? 0, lanes: row.l?.map((v) => v / 10), p }
  })
}

/** A point on a road. `lanes` has the middle of the left and the right lane onward, then back, in metres right of the way each goes. */
export interface Bend {
  x: number
  z: number
  lanes?: number[]
}

/** The line of a road: its bends, and where its lanes are known, a point every 10 m. */
export function bends(road: Road): Bend[] {
  const line: Bend[] = []
  for (let i = 0; i < road.p.length; i += 3) line.push({ x: road.p[i], z: road.p[i + 1] })
  const { lanes } = road
  if (!lanes) return line
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z))
  const len = cum[cum.length - 1]
  const kinds = road.o ? 2 : 4
  const n = lanes.length / kinds
  const at = cum.slice()
  for (let d = 10; d < len; d += 10) at.push(d)
  at.sort((a, b) => a - b)
  let k = 1
  return at.filter((d, i) => i === 0 || d - at[i - 1] > 0.05).map((d) => {
    while (k < cum.length - 1 && cum[k] < d) k++
    const t = (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1)
    const i = Math.max(0, Math.min(n - 2, Math.floor(d / 10)))
    const from = i * 10
    const u = clamp((d - from) / ((i === n - 2 ? len : from + 10) - from || 1), 0, 1)
    const here = Array.from({ length: kinds }, (_, kind) => lerp(lanes[kind * n + i], lanes[kind * n + i + 1], u))
    return { x: lerp(line[k - 1].x, line[k].x, t), z: lerp(line[k - 1].z, line[k].z, t), lanes: here }
  })
}

/** The line that parts the two directions, as x and z in turn: the yellow one, or the middle of the pavement where none is painted. */
export function middle(road: Road): number[] {
  const line = bends(road)
  return line.flatMap(({ x, z, lanes }, i) => {
    if (!lanes || lanes.length < 4) return [x, z]
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]]
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
    const off = (lanes[0] - lanes[2]) / 2
    return [x - ((b.z - a.z) / len) * off, z + ((b.x - a.x) / len) * off]
  })
}
