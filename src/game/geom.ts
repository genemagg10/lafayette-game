import * as THREE from 'three'
import { hash01 } from './math.ts'

export class MeshBuilder {
  pos: number[] = []
  nor: number[] = []
  uv: number[] = []
  col: number[] = []

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, color: THREE.Color): void {
    this.pos.push(x, y, z)
    this.nor.push(nx, ny, nz)
    this.uv.push(u, v)
    this.col.push(color.r, color.g, color.b)
  }

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: THREE.Color,
    uv: number[] = [0, 0, 1, 0, 0, 1],
  ): void {
    const ux = bx - ax
    const uy = by - ay
    const uz = bz - az
    const vx = cx - ax
    const vy = cy - ay
    const vz = cz - az
    const ny = uz * vx - ux * vz
    // Roads and roofs are authored flat. If the face points down, swap the
    // last two corners so the camera above the street actually sees them.
    if (ny < -0.2) {
      this.tri(ax, ay, az, cx, cy, cz, bx, by, bz, color, [uv[0], uv[1], uv[4], uv[5], uv[2], uv[3]])
      return
    }
    let nx = uy * vz - uz * vy
    let nny = ny
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, nny, nz) || 1
    nx /= len
    nny /= len
    nz /= len
    this.vertex(ax, ay, az, nx, nny, nz, uv[0], uv[1], color)
    this.vertex(bx, by, bz, nx, nny, nz, uv[2], uv[3], color)
    this.vertex(cx, cy, cz, nx, nny, nz, uv[4], uv[5], color)
  }

  /**
   * As small as it can be without looking any different, because a phone has to hold the whole town:
   * most faces come as two triangles, which share two corners.
   */
  geometry(): THREE.BufferGeometry | null {
    const { pos, nor, uv, col } = this
    const count = pos.length / 3
    if (count === 0) return null
    const same = (a: number, b: number) => {
      for (let k = 0; k < 3; k++) if (pos[a * 3 + k] !== pos[b * 3 + k] || nor[a * 3 + k] !== nor[b * 3 + k] || col[a * 3 + k] !== col[b * 3 + k]) return false
      return uv[a * 2] === uv[b * 2] && uv[a * 2 + 1] === uv[b * 2 + 1]
    }
    /** The corners that are kept, and which of those each corner of a triangle is. */
    const kept = new Uint32Array(count)
    const index = new Uint32Array(count)
    let n = 0
    for (let i = 0; i < count; i++) {
      const start = i - (i % 3)
      let twin = -1
      for (let j = Math.max(0, start - 3); j < start && twin < 0; j++) if (same(i, j)) twin = index[j]
      if (twin < 0) {
        kept[n] = i
        twin = n++
      }
      index[i] = twin
    }
    const at = new Float32Array(n * 3)
    const facing = new Int8Array(n * 4)
    const spot = new Float32Array(n * 2)
    // Bright tubes are painted brighter than white, which only fits in full numbers.
    const paint = col.some((v) => v > 1) ? null : new Uint16Array(n * 4).fill(65535)
    const bright = paint ? null : new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const v = kept[i]
      for (let k = 0; k < 3; k++) {
        at[i * 3 + k] = pos[v * 3 + k]
        if (paint) paint[i * 4 + k] = Math.round(col[v * 3 + k] * 65535)
        else bright![i * 3 + k] = col[v * 3 + k]
      }
      facing.set(shortNormal(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]), i * 4)
      spot[i * 2] = uv[v * 2]
      spot[i * 2 + 1] = uv[v * 2 + 1]
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(at, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(facing, 4, true))
    g.setAttribute('uv', new THREE.BufferAttribute(spot, 2))
    g.setAttribute('color', paint ? new THREE.BufferAttribute(paint, 4, true) : new THREE.BufferAttribute(bright!, 3))
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? index : new Uint16Array(index), 1))
    return g
  }
}

/** A normal in four bytes, the last of them spare. */
export const shortNormal = (x: number, y: number, z: number): [number, number, number, number] => [Math.round(x * 127), Math.round(y * 127), Math.round(z * 127), 0]

export function appendRibbon(
  out: MeshBuilder,
  pts: { x: number; y: number; z: number }[],
  width: number,
  color: THREE.Color,
  lift = 0,
  sample?: (x: number, z: number) => number,
): void {
  if (pts.length < 2 || width <= 0) return
  const left: number[] = []
  const right: number[] = []
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(pts.length - 1, i + 1)]
    const cur = pts[i]
    let dx = next.x - prev.x
    let dz = next.z - prev.z
    const len = Math.hypot(dx, dz) || 1
    dx /= len
    dz /= len
    let px = -dz
    let pz = dx
    if (i > 0 && i < pts.length - 1) {
      const d1x = cur.x - prev.x
      const d1z = cur.z - prev.z
      const d2x = next.x - cur.x
      const d2z = next.z - cur.z
      const l1 = Math.hypot(d1x, d1z) || 1
      const l2 = Math.hypot(d2x, d2z) || 1
      const n1x = -d1z / l1
      const n1z = d1x / l1
      const n2x = -d2z / l2
      const n2z = d2x / l2
      px = n1x + n2x
      pz = n1z + n2z
      const pl = Math.hypot(px, pz) || 1
      px /= pl
      pz /= pl
      const miter = Math.min(1.35, 1 / Math.max(0.55, n1x * px + n1z * pz))
      px *= miter
      pz *= miter
    }
    const hw = width / 2
    const lx = cur.x + px * hw
    const lz = cur.z + pz * hw
    const rx = cur.x - px * hw
    const rz = cur.z - pz * hw
    const yL = (sample ? sample(lx, lz) : cur.y) + lift
    const yR = (sample ? sample(rx, rz) : cur.y) + lift
    left.push(lx, yL, lz)
    right.push(rx, yR, rz)
  }
  let u = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z)
    const u2 = u + seg * 0.15
    const a = i * 3
    out.tri(
      left[a], left[a + 1], left[a + 2],
      right[a], right[a + 1], right[a + 2],
      left[a + 3], left[a + 4], left[a + 5],
      color,
      [u, 0, u, 1, u2, 0],
    )
    out.tri(
      right[a], right[a + 1], right[a + 2],
      right[a + 3], right[a + 4], right[a + 5],
      left[a + 3], left[a + 4], left[a + 5],
      color,
      [u, 1, u2, 1, u2, 0],
    )
    u = u2
  }
}

/**
 * Follow the heightfield every few metres. Authored Y is ignored so a long
 * chord cannot bridge a dip and hang in the air. Ramps meet the freeway at grade.
 */
export function drapePath(
  pts: { x: number; y: number; z: number }[],
  sample: (x: number, z: number) => number,
  step = 8,
): { x: number; y: number; z: number }[] {
  if (pts.length < 2) return pts
  const out: { x: number; y: number; z: number }[] = []
  const push = (x: number, z: number) => {
    const y = sample(x, z)
    const last = out[out.length - 1]
    if (last && Math.hypot(last.x - x, last.z - z) < 0.35) {
      last.y = y
      return
    }
    out.push({ x, y, z })
  }
  push(pts[0].x, pts[0].z)
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    const n = Math.max(1, Math.ceil(len / step))
    for (let k = 1; k <= n; k++) {
      const t = k / n
      push(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
    }
  }
  return out.length >= 2 ? out : pts
}

export function pointInPoly(x: number, z: number, poly: number[]): boolean {
  let c = false
  const n = poly.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2]
    const zi = poly[i * 2 + 1]
    const xj = poly[j * 2]
    const zj = poly[j * 2 + 1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) c = !c
  }
  return c
}

/** Outlines on the ground, filed by square, so that asking whether a spot lies in one is quick. */
export class Outlines {
  private readonly squares = new Map<string, number[][]>()

  add(poly: number[]): void {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < poly.length; i += 2) {
      x0 = Math.min(x0, poly[i])
      x1 = Math.max(x1, poly[i])
      z0 = Math.min(z0, poly[i + 1])
      z1 = Math.max(z1, poly[i + 1])
    }
    for (let j = Math.floor(z0 / 24); j <= Math.floor(z1 / 24); j++) {
      for (let i = Math.floor(x0 / 24); i <= Math.floor(x1 / 24); i++) {
        const key = `${i},${j}`
        const list = this.squares.get(key)
        if (list) list.push(poly)
        else this.squares.set(key, [poly])
      }
    }
  }

  has(x: number, z: number): boolean {
    return this.squares.get(`${Math.floor(x / 24)},${Math.floor(z / 24)}`)?.some((poly) => pointInPoly(x, z, poly)) ?? false
  }
}

interface Block {
  key: string
  poly: number[]
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  cx: number
  cz: number
  /** World-space roof height. Infinity means the volume never ends. */
  roof: number
  /** Null means the wall exists in every year. */
  startYear: number | null
  /** Sheds and kiosks give way so a bike or a drift keeps its pace. */
  squish: boolean
}

export class Blockers {
  private cell = 42
  private grid = new Map<string, Block[]>()
  /** Roofs with nothing under them to walk into. */
  private readonly lids: { key: string; poly: number[]; top: number; since: number; box: [number, number, number, number] }[] = []
  private year = 2026
  /** Round things to walk around: tree trunks, lamps and signals. */
  posts: ((x: number, z: number, reach: number) => Iterable<{ x: number; z: number; y: number; r: number }>) | null = null
  /** Barriers that only hold back whoever is level with them. */
  rails: ((x: number, z: number, radius: number, feetY: number) => { x: number; z: number } | null) | null = null

  setYear(year: number): void {
    this.year = year
  }

  private live(block: Block): boolean {
    return block.startYear == null || this.year >= block.startYear
  }

  add(key: string, poly: number[], roof = Infinity, startYear: number | null = null): void {
    if (poly.length < 6) return
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    let cx = 0
    let cz = 0
    const n = poly.length / 2
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2]
      const z = poly[i * 2 + 1]
      cx += x
      cz += z
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
    const span = Math.max(maxX - minX, maxZ - minZ)
    const squish = span < 3.6 && roof < 3.2
    const block: Block = { key, poly, minX, maxX, minZ, maxZ, cx: cx / n, cz: cz / n, roof, startYear, squish }
    const i0 = Math.floor(minX / this.cell)
    const i1 = Math.floor(maxX / this.cell)
    const j0 = Math.floor(minZ / this.cell)
    const j1 = Math.floor(maxZ / this.cell)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const id = `${i},${j}`
        let list = this.grid.get(id)
        if (!list) {
          list = []
          this.grid.set(id, list)
        }
        list.push(block)
      }
    }
  }

  /** A canopy or a porch: you walk under it, and the rain stops on it. */
  cover(key: string, poly: number[], top: number, since = 0): void {
    const [xs, zs] = [0, 1].map((k) => poly.filter((_, i) => i % 2 === k))
    this.lids.push({ key, poly, top, since, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] })
  }

  clear(key: string): void {
    for (let i = this.lids.length - 1; i >= 0; i--) if (this.lids[i].key === key) this.lids.splice(i, 1)
    for (const [id, list] of this.grid) {
      const next = list.filter((b) => b.key !== key)
      if (next.length === 0) this.grid.delete(id)
      else if (next.length !== list.length) this.grid.set(id, next)
    }
  }

  /** Whatever stands in the squares within `reach` of a place. */
  private nearby(x: number, z: number, reach: number): Iterable<Block> {
    const { cell } = this
    const [i0, i1] = [Math.floor((x - reach) / cell), Math.floor((x + reach) / cell)]
    const [j0, j1] = [Math.floor((z - reach) / cell), Math.floor((z + reach) / cell)]
    if (i0 === i1 && j0 === j1) return this.grid.get(`${i0},${j0}`) ?? []
    const out = new Set<Block>()
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const block of this.grid.get(`${i},${j}`) ?? []) out.add(block)
    return out
  }

  /** Heights of the roofs over a square of `size` metres, one to a metre, west to east and then north to south. */
  roofs(west: number, north: number, size: number): Float32Array {
    const out = new Float32Array(size * size).fill(-Infinity)
    const cross: number[] = []
    for (const { poly, roof, squish, minX, maxX, minZ, maxZ, startYear } of this.nearby(west + size / 2, north + size / 2, size / 2)) {
      if (squish || !Number.isFinite(roof) || (startYear != null && this.year < startYear)) continue
      if (maxX < west || minX > west + size || maxZ < north || minZ > north + size) continue
      for (let j = Math.max(0, Math.ceil(minZ - north - 0.5)); j < size && north + j + 0.5 <= maxZ; j++) {
        const z = north + j + 0.5
        cross.length = 0
        for (let i = 0, k = poly.length - 2; i < poly.length; k = i, i += 2) {
          const [az, bz] = [poly[k + 1], poly[i + 1]]
          if (az > z !== bz > z) cross.push(poly[k] + ((z - az) / (bz - az)) * (poly[i] - poly[k]))
        }
        cross.sort((a, b) => a - b)
        for (let c = 0; c + 1 < cross.length; c += 2) {
          for (let i = Math.max(0, Math.ceil(cross[c] - west - 0.5)); i < size && west + i + 0.5 <= cross[c + 1]; i++) if (roof > out[j * size + i]) out[j * size + i] = roof
        }
      }
    }
    return out
  }

  /** Highest roof whose footprint contains this point, or null when clear. */
  roofAt(x: number, z: number): number | null {
    let best: number | null = null
    for (const b of this.nearby(x, z, 0)) {
      if (!this.live(b)) continue
      if (!Number.isFinite(b.roof)) continue
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
      if (!pointInPoly(x, z, b.poly)) continue
      if (best == null || b.roof > best) best = b.roof
    }
    return best
  }

  /** The highest roof over this point, with those you can walk under. */
  lidAt(x: number, z: number): number {
    let top = this.roofAt(x, z) ?? -Infinity
    for (const { poly, top: y, since, box } of this.lids) if (y > top && this.year >= since && x > box[0] && x < box[2] && z > box[1] && z < box[3] && pointInPoly(x, z, poly)) top = y
    return top
  }

  resolve(x: number, z: number, radius: number, feetY?: number): { x: number; z: number; hit: boolean } {
    let hit = false
    let px = x
    let pz = z
    for (let iter = 0; iter < 2; iter++) {
      for (const b of this.nearby(px, pz, radius)) {
        if (!this.live(b)) continue
        if (b.squish) continue
        if (feetY != null && feetY >= b.roof - 0.05) continue
        if (px < b.minX - radius || px > b.maxX + radius || pz < b.minZ - radius || pz > b.maxZ + radius) continue
        const inside = pointInPoly(px, pz, b.poly)
        let best = inside ? Infinity : radius
        let qx = px
        let qz = pz
        const n = b.poly.length / 2
        for (let i = 0; i < n; i++) {
          const ax = b.poly[i * 2]
          const az = b.poly[i * 2 + 1]
          const bx = b.poly[((i + 1) % n) * 2]
          const bz = b.poly[((i + 1) % n) * 2 + 1]
          const abx = bx - ax
          const abz = bz - az
          const ab2 = abx * abx + abz * abz || 1
          let t = ((px - ax) * abx + (pz - az) * abz) / ab2
          t = Math.max(0, Math.min(1, t))
          const sx = ax + abx * t
          const sz = az + abz * t
          const d = Math.hypot(px - sx, pz - sz)
          if (d < best) {
            best = d
            qx = sx
            qz = sz
          }
        }
        if (inside || best < radius) {
          let nx = px - b.cx
          let nz = pz - b.cz
          if (!inside) {
            nx = px - qx
            nz = pz - qz
          }
          const len = Math.hypot(nx, nz) || 1
          const push = inside ? best + radius + 0.05 : radius - best + 0.02
          px += (nx / len) * push
          pz += (nz / len) * push
          hit = true
        }
      }
    }
    for (const post of this.posts?.(px, pz, radius) ?? []) {
      if (feetY != null && feetY > post.y + 7) continue
      const dx = px - post.x
      const dz = pz - post.z
      const d = Math.hypot(dx, dz)
      const need = post.r + radius
      if (d >= need) continue
      px = post.x + (d > 0.001 ? dx / d : 1) * (need + 0.02)
      pz = post.z + (d > 0.001 ? dz / d : 0) * (need + 0.02)
      hit = true
    }
    const held = feetY != null ? this.rails?.(px, pz, radius, feetY) : null
    if (held) return { ...held, hit: true }
    return { x: px, z: pz, hit }
  }

  clipCamera(fromX: number, fromZ: number, toX: number, toZ: number, fromY = -Infinity, toY = -Infinity): number {
    let best = 1
    const dx = toX - fromX
    const dz = toZ - fromZ
    for (const b of this.nearby((fromX + toX) / 2, (fromZ + toZ) / 2, this.cell)) {
      if (b.squish) continue
      if (fromY > b.roof + 0.6 && toY > b.roof + 0.6) continue
      const n = b.poly.length / 2
      for (let i = 0; i < n; i++) {
        const ax = b.poly[i * 2]
        const az = b.poly[i * 2 + 1]
        const bx = b.poly[((i + 1) % n) * 2]
        const bz = b.poly[((i + 1) % n) * 2 + 1]
        const ex = bx - ax
        const ez = bz - az
        const den = dx * ez - dz * ex
        if (Math.abs(den) < 1e-6) continue
        const t = ((ax - fromX) * ez - (az - fromZ) * ex) / den
        const u = ((ax - fromX) * dz - (az - fromZ) * dx) / den
        if (t > 0.02 && t < best && u >= 0 && u <= 1) best = t
      }
    }
    return best
  }
}

export function tint(hex: number, salt: number): THREE.Color {
  const c = new THREE.Color(hex)
  const k = 0.94 + hash01(salt) * 0.1
  c.multiplyScalar(k)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl)
  if (hsl.s > 0.45) c.setHSL(hsl.h, 0.45, hsl.l)
  return c
}
