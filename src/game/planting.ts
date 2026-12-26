import { hash01 } from './math.ts'
import { area, around, faces, toEdge, within, type Ring } from './paving.ts'
import { hex, type Site } from './site.ts'

/** Bark and dry leaves between the shrubs. */
const BARK = 0x5f4c3c
const CONCRETE = 0xbdb6aa
/** Back of the curb. */
const CURB = 0.17
/** Too narrow to plant: these parts of a median are capped with concrete. */
const NARROW = 1.25
/** Bigger than this it is a lot or a lawn that happens to have a curb round it. */
const LARGEST = 420

/** What grows together in one bed. Leaves are green unless a tint says otherwise. */
const BEDS: (number | undefined)[][] = [
  [undefined, undefined, 0x8f7fc0, undefined, 0x6f8f4a],
  [undefined, 0x8d9a63, undefined, 0xb9a95a, 0x8d9a63],
  [undefined, undefined, 0x9aa67a, 0xf1ece0, undefined],
  [0x6f8f4a, undefined, 0xc9574c, undefined, undefined],
]

/** The same ring with its sides moved in, or out if `by` is negative. */
export function inset(ring: Ring, by: number): Ring {
  const side = area(ring) < 0 ? -1 : 1
  const n = ring.length
  return ring.map(([x, z], i) => {
    const [a, b] = [ring[(i + n - 1) % n], ring[(i + 1) % n]]
    const [lp, lq] = [Math.hypot(x - a[0], z - a[1]) || 1, Math.hypot(b[0] - x, b[1] - z) || 1]
    const [px, pz] = [-(z - a[1]) / lp, (x - a[0]) / lp]
    const [qx, qz] = [-(b[1] - z) / lq, (b[0] - x) / lq]
    const stretch = Math.max(0.5, 1 + px * qx + pz * qz)
    return [x + ((px + qx) / stretch) * by * side, z + ((pz + qz) / stretch) * by * side]
  })
}

/** Low shrubs over a bed, `gap` metres apart, clear of its edge. */
export function shrubs(site: Site, ring: Ring, { gap = 0.85, tall = 0.48, edge = 0.34, kinds = BEDS[0], up = 0 }: { gap?: number; tall?: number; edge?: number; kinds?: (number | undefined)[]; up?: number } = {}): void {
  const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
  const [i0, i1] = [Math.floor(Math.min(...xs) / gap), Math.ceil(Math.max(...xs) / gap)]
  const [j0, j1] = [Math.floor(Math.min(...zs) / gap), Math.ceil(Math.max(...zs) / gap)]
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const seed = i * 131 + j * 57
      const [n, m] = [hash01(seed), hash01(seed + 3)]
      const x = (i + 0.2 + n * 0.6) * gap
      const z = (j + 0.2 + m * 0.6) * gap
      if (!within(ring, x, z)) continue
      const room = toEdge(ring, x, z)
      if (room < edge) continue
      // Neighbours are mostly the same plant.
      const drift = hash01(Math.floor(x / 2.6) * 41 + Math.floor(z / 2.6) * 23)
      const kind = kinds[Math.floor(drift * 97) % kinds.length]
      const wide = Math.min(gap * 1.35, room * 2 + 0.45) * (0.85 + n * 0.35)
      site.clump(x, site.ground(x, z) + up, z, wide, tall * (0.75 + m * 0.6), kind)
    }
  }
}

/** Bark, and shrubs over it. */
export function bed(site: Site, ring: Ring, options: Parameters<typeof shrubs>[2] = {}): void {
  site.lay('sod', ring, hex(BARK), { lift: 0.07 + (options.up ?? 0) })
  shrubs(site, ring, options)
}

/** Plant one median or parking lot island, from the rim of its curb. */
export function plantIsland(site: Site, rim: Ring): void {
  const size = Math.abs(area(rim))
  const wide = (size * 2) / around(rim)
  if (size > LARGEST && wide > 6) return
  const ring = inset(rim, CURB)
  if (Math.abs(area(ring)) < 0.4 || area(ring) > 0 !== area(rim) > 0) return
  if (wide > 2.6) site.lay('sod', ring, hex(BARK), { lift: 0.04 })
  else {
    // A strip falls into triangles that each reach from one curb to the other, so their height is its width.
    const [narrow, broad]: number[][][] = [[], []]
    for (const tri of faces(ring)) {
      const [a, b, c] = tri.map((k) => ring[k])
      const double = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
      let across = Infinity
      for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
        const apart = Math.abs(tri[p] - tri[q])
        if (apart !== 1 && apart !== ring.length - 1) continue
        across = Math.min(across, double / Math.hypot(ring[tri[p]][0] - ring[tri[q]][0], ring[tri[p]][1] - ring[tri[q]][1]))
      }
      ;(across + CURB * 2 < NARROW ? narrow : broad).push(tri)
    }
    if (broad.length) site.lay('sod', ring, hex(BARK), { lift: 0.04, tris: broad })
    if (narrow.length) site.lay('slab', ring, hex(CONCRETE), { lift: 0.012, tris: narrow })
  }
  const kinds = BEDS[Math.floor(hash01(Math.round(rim[0][0]) * 7 + Math.round(rim[0][1])) * BEDS.length)]
  shrubs(site, ring, { kinds, edge: wide > 2.6 ? 0.45 : 0.42 })
}
