/**
 * Barriers, parapets and guard rails. They hold back whoever is level with them, and nobody who jumps
 * over or passes underneath.
 */

/** Metres to a cell of the grid. */
const CELL = 12
/** Nobody is held from farther away than this. */
const REACH = 2.2

interface Rail {
  x: number
  z: number
  /** Unit direction, with the road on the right. */
  dx: number
  dz: number
  len: number
  y0: number
  y1: number
  /** The faces of the wall, measured out from the edge of the road, and its top above the road. */
  inner: number
  outer: number
  top: number
  /** There is a drop behind it. */
  high: boolean
}

export class Guard {
  private readonly cells = new Map<number, Rail[]>()

  add(line: { x: number[]; y: number[]; z: number[] }, wall: { inner: number; outer: number; top: number }, high: (x: number, y: number, z: number) => boolean): void {
    const { x, y, z } = line
    for (let k = 1; k < x.length; k++) {
      const len = Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1])
      if (len < 0.05) continue
      const [dx, dz] = [(x[k] - x[k - 1]) / len, (z[k] - z[k - 1]) / len]
      const [mx, my, mz] = [(x[k] + x[k - 1]) / 2, (y[k] + y[k - 1]) / 2, (z[k] + z[k - 1]) / 2]
      const rail: Rail = { x: x[k - 1], z: z[k - 1], dx, dz, len, y0: y[k - 1], y1: y[k], ...wall, high: high(mx + dz * 1.8, my, mz - dx * 1.8) }
      const seen = new Set<number>()
      // Every cell within reach of it, so that looking up one cell is enough.
      for (let s = 0; ; s += CELL / 3) {
        const at = Math.min(s, len)
        const [px, pz] = [rail.x + dx * at, rail.z + dz * at]
        for (const [ox, oz] of [[-REACH, -REACH], [REACH, -REACH], [-REACH, REACH], [REACH, REACH]]) seen.add(this.key(px + ox, pz + oz))
        if (at === len) break
      }
      for (const key of seen) {
        const list = this.cells.get(key)
        if (list) list.push(rail)
        else this.cells.set(key, [rail])
      }
    }
  }

  private key(x: number, z: number): number {
    return (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048
  }

  /** Where a circle that has run into a wall ends up, or null if it is clear of them all. */
  push(x: number, z: number, radius: number, y: number): { x: number; z: number } | null {
    const list = this.cells.get(this.key(x, z))
    if (!list) return null
    let hit = false
    for (const rail of list) {
      const { dx, dz, len, inner, outer } = rail
      const along = (x - rail.x) * dx + (z - rail.z) * dz
      if (along < -radius || along > len + radius) continue
      const t = Math.max(0, Math.min(len, along))
      const road = rail.y0 + ((rail.y1 - rail.y0) * t) / len
      if (y > road + rail.top - 0.08 || y < road - 1.6) continue
      // Metres out from the edge of the road.
      const out = (x - rail.x) * dz - (z - rail.z) * dx
      if (out < inner - radius || out > outer + radius + 1) continue
      if (along !== t) {
        // Round the end of it.
        const [cx, cz] = [rail.x + dx * t + dz * ((inner + outer) / 2), rail.z + dz * t - dx * ((inner + outer) / 2)]
        const far = Math.hypot(x - cx, z - cz)
        const need = radius + (outer - inner) / 2
        if (far >= need || far < 1e-4) continue
        x = cx + ((x - cx) / far) * need
        z = cz + ((z - cz) / far) * need
        hit = true
        continue
      }
      // Anything heavy may be a long way through before it is caught, and must not end up over the edge.
      const slack = radius > 0.6 ? (rail.high ? 0.95 : 0.2) : 0.1
      const inside = out < (inner + outer) / 2 + slack
      if (!inside && out > outer + radius) continue
      const move = (inside ? inner - radius : outer + radius) - out
      x += dz * move
      z -= dx * move
      hit = true
    }
    return hit ? { x, z } : null
  }
}
