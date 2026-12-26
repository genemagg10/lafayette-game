import { Vector3, Vector4, type Node } from 'three/webgpu'
import { Fn, If, Loop, float, int, renderGroup, uniform, uniformArray, vec3 } from 'three/tsl'
import type { Shine } from './lamplight.ts'

type Float = Node<'float'>
type Vec3 = Node<'vec3'>

/** How many lights leave a streak at once. */
const MOST = 14
/** Metres beyond which a lamp is left out. */
const REACH = 170
const CELL = 64

const list = () => Array.from({ length: MOST }, () => new Vector4())
const [spots, tints] = [list(), list()]
const spotAt = uniformArray(spots, 'vec4').setGroup(renderGroup)
const tintAt = uniformArray(tints, 'vec4').setGroup(renderGroup)
const pick = (from: typeof spotAt, i: Node<'int'>) => (from.element(i) as unknown as Node<'vec4'>).xyz
const many = uniform(0, 'int').setGroup(renderGroup)

interface Spark {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
  score: number
}

/**
 * The lights that show as long streaks on a wet street: lamps, signals, headlights. Each frame the dozen
 * that matter most from where the camera stands are handed to the graphics card.
 */
export class Glints {
  private readonly lamps = new Map<string, Spark[]>()
  private readonly found: Spark[] = []
  private readonly eye = new Vector3()
  private readonly ahead = new Vector3()
  /** How many to draw. Phones draw fewer. */
  most = MOST
  /** 0 while there is no wet street or nothing is lit. */
  private power = 0

  /** Lamps that never move. `ground` is the height of the street below one. */
  stand(shines: Iterable<Shine>, ground: (x: number, z: number) => number): void {
    for (const { x, y, z, color, kind, since, winter } of shines) {
      if (kind === 'glass' || since || winter) continue
      const tall = Math.min(9, y - ground(x, z))
      const [r, g, b] = color.map((c) => c * tall ** 1.5 * 0.85)
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
      const spark = { x, y, z, r, g, b, score: 0 }
      const here = this.lamps.get(key)
      if (here) here.push(spark)
      else this.lamps.set(key, [spark])
    }
  }

  /** Start a frame. `lit` is how far the street lamps are on, and `show` how much of any light shows, which is little in the sun. */
  begin(eye: Vector3, ahead: Vector3, lit: number, show: number): void {
    this.found.length = 0
    this.eye.copy(eye)
    this.ahead.copy(ahead)
    this.power = show
    if (!show || lit < 0.02) return
    const [i0, j0] = [Math.floor((eye.x - REACH) / CELL), Math.floor((eye.z - REACH) / CELL)]
    const [i1, j1] = [Math.floor((eye.x + REACH) / CELL), Math.floor((eye.z + REACH) / CELL)]
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const { x, y, z, r, g, b } of this.lamps.get(`${i},${j}`) ?? []) this.offer(x, y, z, r * lit, g * lit, b * lit)
  }

  /** A light of so much strength: what it gives right below it, times its height squared. */
  offer(x: number, y: number, z: number, r: number, g: number, b: number): void {
    if (!this.power) return
    const { eye, ahead, power } = this
    const [dx, dy, dz] = [x - eye.x, y - eye.y, z - eye.z]
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 > REACH * REACH) return
    const facing = (dx * ahead.x + dy * ahead.y + dz * ahead.z) / Math.sqrt(d2 + 1)
    const score = ((Math.max(r, g, b) * power) / (d2 + 260)) * Math.max(0, facing + 0.1)
    if (score > 0.0004) this.found.push({ x, y, z, r: r * power, g: g * power, b: b * power, score })
  }

  send(): void {
    const { found, most } = this
    found.sort((a, b) => b.score - a.score)
    const n = Math.min(most, found.length)
    // The last ones fade in, so none pops up.
    const cut = found[most]?.score ?? 0
    for (let i = 0; i < n; i++) {
      const { x, y, z, r, g, b, score } = found[i]
      const k = Math.min(1, (score - cut) / (score * 0.35))
      spots[i].set(x, y, z, 0)
      tints[i].set(r * k, g * k, b * k, 0)
    }
    many.value = n
  }
}

/** What a film of water at `p` throws of all of them toward the eye. `alpha` is how rough it is. */
export const streaks = Fn(([p, n, eye, alpha]: [Vec3, Vec3, Vec3, Float]) => {
  const sum = vec3(0).toVar()
  If(many.greaterThan(int(0)), () => {
    const a2 = alpha.mul(alpha).toVar()
    const nv = n.dot(eye).max(0.02).toVar()
    // Smith's shadowing, the half of it that depends on the eye.
    const gv = nv.mul(nv).mul(a2.oneMinus()).add(a2).sqrt().toVar()
    Loop({ start: int(0), end: many, type: 'int' }, ({ i }: { i: Node<'int'> }) => {
      const to = pick(spotAt, i).sub(p).toVar()
      const d2 = to.dot(to).add(1).toVar()
      const way = to.div(d2.sqrt()).toVar()
      const nl = n.dot(way).toVar()
      If(nl.greaterThan(0), () => {
        const half = way.add(eye).normalize().toVar()
        const nh = n.dot(half).clamp()
        const f = nh.mul(nh).mul(a2.sub(1)).add(1)
        const spread = a2.div(f.mul(f).mul(Math.PI))
        const gl = nl.mul(nl).mul(a2.oneMinus()).add(a2).sqrt()
        const seen = float(0.5).div(nl.mul(gv).add(nv.mul(gl)))
        const fresnel = eye.dot(half).clamp().oneMinus().pow(5).mul(0.97).add(0.03)
        sum.addAssign(pick(tintAt, i).mul(spread.mul(seen).mul(fresnel).mul(nl).div(d2)))
      })
    })
  })
  return sum
})
