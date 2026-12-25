import type { Heightfield } from './height.ts'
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
