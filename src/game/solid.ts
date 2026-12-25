/**
 * Convex solids that know how to hide inside one another.
 *
 * A building is a handful of convex pieces: the body under each roof, and a thin slab for each
 * slope of that roof. `shell` gives back only the skin you could see from outside, so where a
 * porch roof runs into a wall, or two ridges cross, the pieces meet in a clean line however the
 * plan is arranged. Nothing has to be lined up by hand.
 */

/** a, b, c, d: a point is inside when ax + by + cz <= d. The first three have length one. */
export type Plane = [number, number, number, number]
/** x, y, z, x, y, z ... anticlockwise from outside, flat and convex. */
export type Poly = number[]

export interface Side {
  plane: number
  /** Whatever the caller wants to know about this face later. */
  tag: number
}

export interface Solid {
  planes: Plane[]
  /** The faces worth drawing. The others are known to be buried. */
  sides: Side[]
  box: [number, number, number, number, number, number]
}

/** Closer than this counts as touching. */
const NEAR = 0.004

export function plane(a: number, b: number, c: number, d: number): Plane {
  const n = Math.hypot(a, b, c)
  return [a / n, b / n, c / n, d / n]
}

export function solid(planes: Plane[], sides: Side[], box: Solid['box']): Solid {
  return { planes, sides, box }
}

/** The part of a polygon on one side of a plane: `keep` is 1 for inside, -1 for outside. */
export function cut(poly: Poly, [a, b, c, d]: Plane, keep: 1 | -1): Poly {
  const out: Poly = []
  const n = poly.length
  let px = poly[n - 3]
  let py = poly[n - 2]
  let pz = poly[n - 1]
  let pd = (a * px + b * py + c * pz - d) * keep
  for (let i = 0; i < n; i += 3) {
    const x = poly[i]
    const y = poly[i + 1]
    const z = poly[i + 2]
    const q = (a * x + b * y + c * z - d) * keep
    if ((pd < -1e-6 && q > 1e-6) || (pd > 1e-6 && q < -1e-6)) {
      const t = pd / (pd - q)
      out.push(px + (x - px) * t, py + (y - py) * t, pz + (z - pz) * t)
    }
    if (q <= 1e-6) out.push(x, y, z)
    px = x
    py = y
    pz = z
    pd = q
  }
  return out.length >= 9 ? out : []
}

/** A face of a solid, found by trimming a very large square with all the other planes. */
export function face(body: Solid, side: number): Poly {
  const [a, b, c, d] = body.planes[side]
  const [x0, y0, z0, x1, y1, z1] = body.box
  const mx = (x0 + x1) / 2
  const my = (y0 + y1) / 2
  const mz = (z0 + z1) / 2
  const off = d - (a * mx + b * my + c * mz)
  const ox = mx + a * off
  const oy = my + b * off
  const oz = mz + c * off
  const r = x1 - x0 + (y1 - y0) + (z1 - z0) + 5
  // Two directions in the plane, turning anticlockwise about its normal.
  const flat = Math.hypot(a, c)
  const [ux, uy, uz] = flat > 1e-6 ? [c / flat, 0, -a / flat] : [1, 0, 0]
  const vx = b * uz - c * uy
  const vy = c * ux - a * uz
  const vz = a * uy - b * ux
  let poly: Poly = []
  for (const [s, t] of [[-r, -r], [r, -r], [r, r], [-r, r]]) poly.push(ox + ux * s + vx * t, oy + uy * s + vy * t, oz + uz * s + vz * t)
  for (let i = 0; i < body.planes.length && poly.length; i++) if (i !== side) poly = cut(poly, body.planes[i], 1)
  return poly
}

function size(poly: Poly): number {
  let sx = 0
  let sy = 0
  let sz = 0
  for (let i = 3; i + 5 < poly.length; i += 3) {
    const ax = poly[i] - poly[0]
    const ay = poly[i + 1] - poly[1]
    const az = poly[i + 2] - poly[2]
    const bx = poly[i + 3] - poly[0]
    const by = poly[i + 4] - poly[1]
    const bz = poly[i + 5] - poly[2]
    sx += ay * bz - az * by
    sy += az * bx - ax * bz
    sz += ax * by - ay * bx
  }
  return Math.hypot(sx, sy, sz) / 2
}

/** What is left of a flat piece once everything inside `other` is taken away. `first` wins where two faces share a plane. */
function without(poly: Poly, on: Plane, other: Solid, first: boolean, out: Poly[]): void {
  const [x0, y0, z0, x1, y1, z1] = other.box
  let [ax, ay, az, bx, by, bz] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < poly.length; i += 3) {
    ax = Math.min(ax, poly[i])
    bx = Math.max(bx, poly[i])
    ay = Math.min(ay, poly[i + 1])
    by = Math.max(by, poly[i + 1])
    az = Math.min(az, poly[i + 2])
    bz = Math.max(bz, poly[i + 2])
  }
  if (ax > x1 + NEAR || bx < x0 - NEAR || ay > y1 + NEAR || by < y0 - NEAR || az > z1 + NEAR || bz < z0 - NEAR) {
    out.push(poly)
    return
  }
  let rest = poly
  const kept: Poly[] = []
  for (const p of other.planes) {
    const along = p[0] * on[0] + p[1] * on[1] + p[2] * on[2]
    if (Math.abs(along) > 0.99999) {
      const gap = p[0] * poly[0] + p[1] * poly[1] + p[2] * poly[2] - p[3]
      if (gap > NEAR || (gap > -NEAR && along > 0 && first)) {
        out.push(poly)
        return
      }
      continue
    }
    const outside = cut(rest, p, -1)
    const inside = cut(rest, p, 1)
    if (!inside.length || size(inside) < 1e-4) {
      out.push(poly)
      return
    }
    if (outside.length && size(outside) > 1e-4) {
      kept.push(outside)
      rest = inside
    }
  }
  for (const piece of kept) out.push(piece)
}

/** Every visible piece of the faces `wanted` picks out. */
export function shell(solids: Solid[], wanted: (tag: number) => boolean, use: (poly: Poly, on: Plane, tag: number, owner: number) => void): void {
  solids.forEach((body, i) => {
    for (const side of body.sides) {
      if (!wanted(side.tag)) continue
      const start = face(body, side.plane)
      if (!start.length) continue
      const on = body.planes[side.plane]
      let pieces: Poly[] = [start]
      for (let j = 0; j < solids.length && pieces.length; j++) {
        if (j === i) continue
        const next: Poly[] = []
        for (const piece of pieces) without(piece, on, solids[j], i < j, next)
        pieces = next
      }
      for (const piece of pieces) if (size(piece) > 0.004) use(piece, on, side.tag, i)
    }
  })
}
