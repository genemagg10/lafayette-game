import type { Road } from './types.ts'
import { unpack } from './unpack.ts'

const REACH = 16
const CELL = 48

/** Which streets have been walked, stretch by stretch. A street with a name is stamped once all of it has been. */
export class StreetAtlas {
  /** Goes up with every stretch, so that whoever draws them can tell. */
  version = 0
  private readonly count: number
  private readonly ax: Float32Array
  private readonly az: Float32Array
  private readonly bx: Float32Array
  private readonly bz: Float32Array
  /** 0 on the freeway, which nobody is asked to walk. */
  private readonly len: Float32Array
  /** Which of `names` each stretch belongs to. */
  private readonly street: Uint16Array
  private readonly walked: Uint8Array
  /** Every name once. The first is empty and stands for all the ways without one. */
  private readonly names = ['']
  /** Metres of each, and how many of them have been walked. */
  private readonly whole: Float32Array
  private readonly done: Float32Array
  private readonly bins: number[][]
  private readonly cols: number
  private readonly rows: number
  private readonly originX: number
  private readonly originZ: number
  private totalLen = 0
  private walkedLen = 0
  /** What was walked on an older list of streets. */
  private old: { count: number; bytes: Uint8Array } | null = null

  constructor(roads: Road[]) {
    let n = 0
    for (const road of roads) n += Math.max(0, road.p.length / 3 - 1)
    this.count = n
    this.ax = new Float32Array(n)
    this.az = new Float32Array(n)
    this.bx = new Float32Array(n)
    this.bz = new Float32Array(n)
    this.len = new Float32Array(n)
    this.street = new Uint16Array(n)
    this.walked = new Uint8Array(n)
    const known = new Map([['', 0]])
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    let cursor = 0
    for (const road of roads) {
      const name = road.n.trim()
      let street = known.get(name)
      if (street === undefined) known.set(name, (street = this.names.push(name) - 1))
      const open = !road.t.startsWith('motorway')
      const pts = road.p.length / 3
      for (let i = 0; i < pts - 1; i++) {
        const ax = road.p[i * 3]
        const az = road.p[i * 3 + 1]
        const bx = road.p[(i + 1) * 3]
        const bz = road.p[(i + 1) * 3 + 1]
        const len = Math.hypot(bx - ax, bz - az)
        if (len < 0.4) continue
        this.ax[cursor] = ax
        this.az[cursor] = az
        this.bx[cursor] = bx
        this.bz[cursor] = bz
        this.len[cursor] = open ? len : 0
        this.street[cursor] = street
        this.totalLen += this.len[cursor]
        if (ax < minX) minX = ax
        if (bx < minX) minX = bx
        if (ax > maxX) maxX = ax
        if (bx > maxX) maxX = bx
        if (az < minZ) minZ = az
        if (bz < minZ) minZ = bz
        if (az > maxZ) maxZ = az
        if (bz > maxZ) maxZ = bz
        cursor += 1
      }
    }
    this.count = cursor
    this.whole = new Float32Array(this.names.length)
    this.done = new Float32Array(this.names.length)
    for (let i = 0; i < cursor; i++) this.whole[this.street[i]] += this.len[i]
    this.originX = minX
    this.originZ = minZ
    this.cols = Math.max(1, Math.ceil((maxX - minX) / CELL))
    this.rows = Math.max(1, Math.ceil((maxZ - minZ) / CELL))
    this.bins = Array.from({ length: this.cols * this.rows }, () => [])
    for (let i = 0; i < this.count; i++) this.bin(i)
    this.restore()
  }

  share(): number {
    if (this.totalLen <= 0) return 0
    return this.walkedLen / this.totalLen
  }

  /** Every street with a name, and the share of it that has been walked. */
  list(): { name: string; share: number }[] {
    const out = []
    for (let s = 1; s < this.names.length; s++) if (this.whole[s] > 0) out.push({ name: this.names[s], share: this.full(s) ? 1 : this.done[s] / this.whole[s] })
    return out
  }

  /** Adding up thousands of small numbers never comes out even. */
  private full(street: number): boolean {
    return this.whole[street] - this.done[street] < 0.5
  }

  /** Add every walked stretch in a box to the path being drawn. */
  trace(g: CanvasPath, { x0, z0, x1, z1 }: { x0: number; z0: number; x1: number; z1: number }): void {
    const { ax, az, bx, bz, walked } = this
    for (let i = 0; i < this.count; i++) {
      if (!walked[i] || Math.max(ax[i], bx[i]) < x0 || Math.min(ax[i], bx[i]) > x1 || Math.max(az[i], bz[i]) < z0 || Math.min(az[i], bz[i]) > z1) continue
      g.moveTo(ax[i], az[i])
      g.lineTo(bx[i], bz[i])
    }
  }

  /** Somebody is here. Says whether that was new, and which streets are now walked from end to end. */
  walk(x: number, z: number): { fresh: boolean; done: string[] } {
    const ix = Math.floor((x - this.originX) / CELL)
    const iz = Math.floor((z - this.originZ) / CELL)
    const done: string[] = []
    let fresh = false
    for (let jz = iz - 1; jz <= iz + 1; jz++) {
      for (let jx = ix - 1; jx <= ix + 1; jx++) {
        const bin = this.bins[this.key(jx, jz)]
        if (!bin) continue
        for (const i of bin) {
          if (this.walked[i]) continue
          if (distToSeg(x, z, this.ax[i], this.az[i], this.bx[i], this.bz[i]) > REACH) continue
          this.tick(i)
          fresh = true
          const street = this.street[i]
          if (street && this.full(street)) done.push(this.names[street])
        }
      }
    }
    if (fresh) this.persist()
    return { fresh, done }
  }

  private tick(i: number): void {
    this.walked[i] = 1
    this.walkedLen += this.len[i]
    this.done[this.street[i]] += this.len[i]
    this.version++
  }

  private bin(index: number): void {
    if (!this.len[index]) return
    const ax = this.ax[index]
    const az = this.az[index]
    const bx = this.bx[index]
    const bz = this.bz[index]
    const steps = Math.max(1, Math.ceil(this.len[index] / 24))
    const seen = new Set<number>()
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      const x = ax + (bx - ax) * t
      const z = az + (bz - az) * t
      const k = this.key(Math.floor((x - this.originX) / CELL), Math.floor((z - this.originZ) / CELL))
      if (seen.has(k) || !this.bins[k]) continue
      seen.add(k)
      this.bins[k].push(index)
    }
  }

  private key(ix: number, iz: number): number {
    if (ix < 0 || iz < 0 || ix >= this.cols || iz >= this.rows) return -1
    return iz * this.cols + ix
  }

  private persist(): void {
    try {
      const bytes = new Uint8Array(Math.ceil(this.count / 8))
      for (let i = 0; i < this.count; i++) if (this.walked[i]) bytes[i >> 3] |= 1 << (i & 7)
      let raw = ''
      for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i])
      localStorage.setItem('ld-streets', `${this.count}:${btoa(raw)}`)
    } catch {
      /* private mode */
    }
  }

  /** Count a stretch as walked if the save says so of stretch `was`. */
  private mark(i: number, bytes: Uint8Array, was: number): void {
    if (this.walked[i] || !this.len[i] || (bytes[was >> 3] & (1 << (was & 7))) === 0) return
    this.tick(i)
  }

  /** The streets were surveyed afresh since the last visit: carry over what had been walked. */
  async recall(base: string): Promise<void> {
    const { old } = this
    this.old = null
    if (!old) return
    const res = await fetch(`${base}data/walked-${old.count}.lft`)
    if (!res.ok) return
    const from = new Uint16Array(await unpack(res))
    for (let i = 0; i < this.count; i++) if (from[i] < old.count) this.mark(i, old.bytes, from[i])
    this.persist()
  }

  private restore(): void {
    try {
      const saved = localStorage.getItem('ld-streets')
      if (!saved) return
      const split = saved.indexOf(':')
      const count = Number(saved.slice(0, split))
      const bytes = Uint8Array.from(atob(saved.slice(split + 1)), (ch) => ch.charCodeAt(0))
      if (count === this.count) for (let i = 0; i < count; i++) this.mark(i, bytes, i)
      else this.old = { count, bytes }
    } catch {
      /* ignore a bad save */
    }
  }
}

function distToSeg(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const l2 = dx * dx + dz * dz
  if (l2 < 0.01) return Math.hypot(x - ax, z - az)
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t))
}
