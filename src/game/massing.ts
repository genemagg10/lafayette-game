import { plane, solid, type Plane, type Side, type Solid } from './solid.ts'

/**
 * The shape of a building, before it has a style. A mass is a few overlapping rectangles, each
 * with its own measured roof. This file sets the walls back under the eaves, runs each wing on
 * into the one it leans against, and hands out the solids (see solid.ts) and the stretches of
 * wall that are left to put windows in. Houses and downtown shops both start here.
 */

/** Which sides of a wing the roof climbs from. None is a flat roof, two opposite are a gable, all four a hip. */
export const FRONT = 1
export const RIGHT = 2
export const BACK = 4
export const LEFT = 8
const SIDES = [FRONT, RIGHT, BACK, LEFT]

export interface Rect {
  x0: number
  z0: number
  x1: number
  z1: number
}

export interface Wing extends Rect {
  /** Height of the roof surface along its lowest edge, above the floor. */
  eave: number
  slopes: number
  pitch: number
  /** The plan of the walls, set back under the eaves. Missing on an open porch. */
  body: Rect | null
  /** The outline before any of it was run on into a neighbour. */
  edge: Rect
}

/** An uncovered stretch of outside wall, in a frame of its own: u to the right, y up, facing `yaw`. */
export interface Face {
  x: number
  z: number
  yaw: number
  /** 0 front, 1 right, 2 back, 3 left. */
  side: number
  len: number
  wing: Wing
}

/** Where a building stands and what it is made of. */
export interface Mass {
  x: number
  z: number
  yaw: number
  wings: Wing[]
  /** Short stretches of wall under the eaves where two wings meet. */
  links: { box: Rect; a: Wing; b: Wing }[]
  /** Depth of the roof edge. */
  slab: number
  /** Height of the wall round a flat roof. 0 gives a flat roof eaves of its own instead. */
  rim: number
}

export function place(at: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(at.yaw)
  const s = Math.sin(at.yaw)
  return [at.x + c * lx + s * lz, at.z - s * lx + c * lz]
}

/** Height of a wing's roof above the floor. It carries on past the edges. */
export function roofAt(wing: Wing, x: number, z: number): number {
  const { edge, slopes } = wing
  let near = Infinity
  if (slopes & FRONT) near = Math.min(near, edge.z1 - z)
  if (slopes & RIGHT) near = Math.min(near, edge.x1 - x)
  if (slopes & BACK) near = Math.min(near, z - edge.z0)
  if (slopes & LEFT) near = Math.min(near, x - edge.x0)
  return near === Infinity ? wing.eave : wing.eave + wing.pitch * near
}

export const holds = (r: Rect, x: number, z: number, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad

/** The top of the whole building over a point, or -Infinity in the open air. */
export function topAt(home: Mass, x: number, z: number): number {
  let top = -Infinity
  for (const wing of home.wings) if (holds(wing, x, z)) top = Math.max(top, roofAt(wing, x, z))
  return top
}

const SPAN: ['x0' | 'x1' | 'z0' | 'z1', 1 | -1][] = [['z1', 1], ['x1', 1], ['z0', -1], ['x0', -1]]

/** Middle of a side, `out` metres beyond it. */
function beyond(r: Rect, side: number, out: number): [number, number] {
  const [key, sign] = SPAN[side]
  const at = r[key] + sign * out
  return side % 2 ? [at, (r.z0 + r.z1) / 2] : [(r.x0 + r.x1) / 2, at]
}

/** How much of a side other wings stand against. */
function covered(home: Mass, wing: Wing, side: number): number {
  const steps = 12
  let hit = 0
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    const [key, sign] = SPAN[side]
    const at = wing.edge[key] + sign * 0.15
    const [x, z] = side % 2 ? [at, wing.edge.z0 + (wing.edge.z1 - wing.edge.z0) * t] : [wing.edge.x0 + (wing.edge.x1 - wing.edge.x0) * t, at]
    if (home.wings.some((other) => other !== wing && holds(other.edge, x, z))) hit += 1
  }
  return hit / steps
}

/**
 * Sets the walls back under the eaves, and runs each wing on into the one it leans against: a
 * porch until it meets the wall, a cross gable until its ridge dies into the slope behind.
 * `eaves` is how far the roof reaches past the wall on one side of a wing, `deep` the most it
 * ever does, and `open` picks out the wings that are roof without walls.
 */
export function knit(home: Mass, deep: number, eaves: (wing: Wing, side: number) => number, open: (wing: Wing, against: (side: number) => boolean) => boolean): void {
  const { wings } = home
  const flush = new Map<Wing, boolean[]>()
  for (const wing of wings) {
    const sides = [false, false, false, false]
    flush.set(wing, sides)
    for (let side = 0; side < 4; side++) {
      if (wing.slopes & SIDES[side] || covered(home, wing, side) < 0.8) continue
      const [key, sign] = SPAN[side]
      const mine = (s: number) => roofAt(wing, ...beyond(wing.edge, side, s))
      const theirs = (s: number) => {
        const [x, z] = beyond(wing.edge, side, s)
        let top = -Infinity
        for (const other of wings) if (other !== wing && holds(other.edge, x, z, 0.02)) top = Math.max(top, roofAt(other, x, z))
        return top
      }
      let run = 0
      for (let s = 0.1; s < 16; s += 0.15) {
        const top = theirs(s)
        if (top === -Infinity) break
        if (top >= mine(s) - 0.01) {
          run = s
          break
        }
      }
      // Two roofs that share a ridge only touch.
      const level = Math.abs(theirs(0.05) - mine(0)) < 0.3
      if (!run && !level) continue
      sides[side] = true
      if (!run) continue
      let reach = Math.max(run + 0.05, deep + 0.14)
      while (reach > run + 0.05 && theirs(reach) < mine(reach) - 0.02) reach -= 0.1
      wing[key] += sign * Math.max(0, reach)
    }
  }
  for (const wing of wings) {
    const [w, d] = [wing.edge.x1 - wing.edge.x0, wing.edge.z1 - wing.edge.z0]
    const tight = flush.get(wing)!
    if (open(wing, (side) => tight[side] || covered(home, wing, side) > 0.8)) continue
    const inset = (side: number) => (tight[side] ? 0.01 : Math.min(eaves(wing, side), Math.max(0.08, ((side % 2 ? w : d) - 1.9) / 2)))
    wing.body = { z1: wing.z1 - inset(0), x1: wing.x1 - inset(1), z0: wing.z0 + inset(2), x0: wing.x0 + inset(3) }
  }
  if (!wings.some((wing) => wing.body)) wings[0].body = { ...wings[0].edge }
  for (let i = 0; i < wings.length; i++) {
    for (let j = i + 1; j < wings.length; j++) {
      const [a, b] = [wings[i].body, wings[j].body]
      if (!a || !b) continue
      const over = (lo: 'x0' | 'z0', hi: 'x1' | 'z1') => [Math.max(a[lo], b[lo]), Math.min(a[hi], b[hi])]
      const [xa, xb] = over('x0', 'x1')
      const [za, zb] = over('z0', 'z1')
      const reach = deep * 2 + 0.35
      if (xb - xa > 0.6 && zb < za && za - zb < reach) home.links.push({ box: { x0: xa, x1: xb, z0: zb - 0.1, z1: za + 0.1 }, a: wings[i], b: wings[j] })
      else if (zb - za > 0.6 && xb < xa && xa - xb < reach) home.links.push({ box: { x0: xb - 0.1, x1: xa + 0.1, z0: za, z1: zb }, a: wings[i], b: wings[j] })
    }
  }
}

/** What a face of a solid is for. */
export const Tag = {
  Wall: 0,
  Top: 1,
  Soffit: 2,
  Edge: 3,
  /** The top of the wall round a flat roof. */
  Cap: 4,
} as const
export type Tag = (typeof Tag)[keyof typeof Tag]

/** The sloping (or flat) planes over a wing, lowered by `drop`. */
function lids(wing: Wing, drop: number): Plane[] {
  const { edge, slopes, pitch: p, eave } = wing
  const e = eave - drop
  const out: Plane[] = []
  if (slopes & FRONT) out.push(plane(0, 1, p, e + p * edge.z1))
  if (slopes & RIGHT) out.push(plane(p, 1, 0, e + p * edge.x1))
  if (slopes & BACK) out.push(plane(0, 1, -p, e - p * edge.z0))
  if (slopes & LEFT) out.push(plane(-p, 1, 0, e - p * edge.x0))
  if (!out.length) out.push([0, 1, 0, e])
  return out
}

/** Four upright planes in the order of the sides: front, right, back, left. */
const fences = (r: Rect): Plane[] => [[0, 0, 1, r.z1], [1, 0, 0, r.x1], [0, 0, -1, -r.z0], [-1, 0, 0, -r.x0]]

const WALLS: Side[] = [0, 1, 2, 3].map((plane) => ({ plane, tag: Tag.Wall }))

function peakOf(wing: Wing): number {
  const { edge } = wing
  if (!wing.slopes) return wing.eave
  const mx = (edge.x0 + edge.x1) / 2
  const mz = (edge.z0 + edge.z1) / 2
  let top = wing.eave
  for (const x of [wing.x0, mx, wing.x1]) for (const z of [wing.z0, mz, wing.z1]) top = Math.max(top, roofAt(wing, x, z))
  return top
}

const RIM = 0.26

/** The low walls round a flat roof, wherever it does not lean against something as high. */
function rims(home: Mass, wing: Wing, r: Rect): Rect[] {
  const out: Rect[] = []
  for (let side = 0; side < 4; side++) {
    const alongX = side % 2 === 0
    const [key, sign] = SPAN[side]
    const probe = r[key] + sign * 0.3
    let open: [number, number][] = [alongX ? [r.x0, r.x1] : [r.z0, r.z1]]
    for (const other of home.wings) {
      if (other === wing) continue
      const [p0, p1, q0, q1] = alongX ? [other.z0, other.z1, other.x0, other.x1] : [other.x0, other.x1, other.z0, other.z1]
      if (probe < p0 || probe > p1) continue
      const mid = (Math.max(q0, open[0]?.[0] ?? q0) + Math.min(q1, open[open.length - 1]?.[1] ?? q1)) / 2
      if (roofAt(other, ...(alongX ? [mid, probe] : [probe, mid]) as [number, number]) < wing.eave - 0.3) continue
      open = open.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, q0)], [Math.max(a, q1), b]]).filter(([a, b]) => b - a > 0.4)
    }
    const [lo, hi] = sign > 0 ? [r[key] - RIM, r[key]] : [r[key], r[key] + RIM]
    for (const [a, b] of open) out.push(alongX ? { x0: a, x1: b, z0: lo, z1: hi } : { z0: a, z1: b, x0: lo, x1: hi })
  }
  return out
}

/** Every solid piece of a building, standing `foot` metres into the ground. */
export function solidsOf(home: Mass, foot: number): { solids: Solid[]; wings: Wing[] } {
  const solids: Solid[] = []
  const wings: Wing[] = []
  const add = (wing: Wing, body: Solid) => {
    solids.push(body)
    wings.push(wing)
  }
  for (const wing of home.wings) {
    const top = peakOf(wing)
    if (wing.body) {
      const r = wing.body
      const flat = home.rim > 0 && !wing.slopes
      const sides = flat ? [...WALLS, { plane: 5, tag: Tag.Top }] : WALLS
      add(wing, solid([...fences(r), [0, -1, 0, foot], ...lids(wing, flat ? 0 : 0.03)], sides, [r.x0, -foot, r.z0, r.x1, top, r.z1]))
      if (flat) {
        for (const box of rims(home, wing, r)) add(wing, solid([...fences(box), [0, -1, 0, -top + 0.3], [0, 1, 0, top + home.rim]], [...WALLS, { plane: 5, tag: Tag.Cap }], [box.x0, top - 0.3, box.z0, box.x1, top + home.rim, box.z1]))
        continue
      }
    }
    if (home.rim > 0 && !wing.slopes && !wing.body) continue
    const sides = SIDES.map((bit, i) => (wing.slopes & bit ? i : -1)).filter((i) => i >= 0)
    const up = lids(wing, 0)
    const { edge } = wing
    up.forEach((lid, k) => {
      const planes: Plane[] = [...fences(wing), lid, [-lid[0], -lid[1], -lid[2], -lid[3] + home.slab * lid[1]]]
      // Where this slope is the lowest of them all.
      const far = (side: number): [number, number, number] => (side === 0 ? [0, -1, edge.z1] : side === 1 ? [-1, 0, edge.x1] : side === 2 ? [0, 1, -edge.z0] : [1, 0, -edge.x0])
      const own = sides.length ? far(sides[k]) : null
      if (own) {
        for (const other of sides) {
          if (other === sides[k]) continue
          const o = far(other)
          planes.push(plane(own[0] - o[0], 0, own[1] - o[1], o[2] - own[2]))
        }
      }
      const faces: Side[] = [{ plane: 4, tag: Tag.Top }, { plane: 5, tag: Tag.Soffit }]
      for (let side = 0; side < 4; side++) faces.push({ plane: side, tag: Tag.Edge })
      add(wing, solid(planes, faces, [wing.x0, wing.eave - home.slab - 3, wing.z0, wing.x1, top + 0.01, wing.z1]))
    })
  }
  for (const { box: r, a, b } of home.links) {
    const top = Math.min(peakOf(a), peakOf(b))
    add(a, solid([...fences(r), [0, -1, 0, foot], ...lids(a, 0.03), ...lids(b, 0.03)], WALLS, [r.x0, -foot, r.z0, r.x1, top, r.z1]))
  }
  return { solids, wings }
}

/** Whether a point is inside any wall or roof. */
export function buried(home: Mass, x: number, y: number, z: number): boolean {
  for (const wing of home.wings) {
    if (wing.body && holds(wing.body, x, z) && y < roofAt(wing, x, z)) return true
    if (holds(wing, x, z)) {
      const top = roofAt(wing, x, z)
      if (y < top && y > top - home.slab) return true
    }
  }
  for (const link of home.links) if (holds(link.box, x, z) && y < Math.min(roofAt(link.a, x, z), roofAt(link.b, x, z))) return true
  return false
}

/** The parts of each wing's outside wall that no other wing covers at the ground. */
export function facesOf(home: Mass): Face[] {
  const out: Face[] = []
  const rects = home.wings.flatMap((wing) => (wing.body ? [wing.body] : [])).concat(home.links.map((link) => link.box))
  for (const wing of home.wings) {
    const r = wing.body
    if (!r) continue
    for (let side = 0; side < 4; side++) {
      const alongX = side % 2 === 0
      const [key, sign] = SPAN[side]
      const at = r[key]
      const probe = at + sign * 0.06
      let open: [number, number][] = [alongX ? [r.x0, r.x1] : [r.z0, r.z1]]
      for (const other of rects) {
        if (other === r) continue
        const [p0, p1, q0, q1] = alongX ? [other.z0, other.z1, other.x0, other.x1] : [other.x0, other.x1, other.z0, other.z1]
        if (probe < p0 || probe > p1) continue
        open = open.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, q0)], [Math.max(a, q1), b]]).filter(([a, b]) => b - a > 0.7)
      }
      for (const [a, b] of open) {
        const mid = (a + b) / 2
        out.push({ x: alongX ? mid : at, z: alongX ? at : mid, yaw: (side * Math.PI) / 2, side, len: b - a, wing })
      }
    }
  }
  return out
}

/** Local x and z of a point `away` metres in front of a wall. */
export function off(face: Face, u: number, away: number): [number, number] {
  const c = Math.cos(face.yaw)
  const s = Math.sin(face.yaw)
  return [face.x + c * u + s * away, face.z - s * u + c * away]
}

/** True where a rectangle of wall has a wall behind it and open air in front. */
export function clear(home: Mass, face: Face, u: number, y: number, w: number, h: number): boolean {
  for (const s of [-0.5, 0, 0.5]) {
    const [bx, bz] = off(face, u + w * s, -0.1)
    if (roofAt(face.wing, bx, bz) - home.slab < y + h + 0.05) return false
    const [ax, az] = off(face, u + w * s, 0.07)
    for (const t of [0.02, 0.5, 1]) if (buried(home, ax, y + h * t, az)) return false
  }
  return true
}
