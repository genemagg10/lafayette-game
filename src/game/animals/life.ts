import { Color } from 'three'
import type { Season } from '../types.ts'
import type { Voice } from '../voices.ts'
import { clamp, damp, headingFromForward, wrapAngle } from '../math.ts'
import { POSE, type Stance } from './herd.ts'
import { KINDS, type KindName } from './kinds.ts'

/** Somebody to be wary of. */
export interface You {
  x: number
  y: number
  z: number
  vx: number
  vz: number
  speed: number
}

/** What the animals know about the day. */
export interface Now {
  sunAlt: number
  season: Season
  rain: number
  year: number
  time: number
  you: You
}

/** What an animal can ask about the town. */
export interface Country {
  /** What holds up something at height `y`, or the ground when there is no height. */
  floor(x: number, z: number, y: number | null): number
  /** What grows there, or null over water. See `Cover`. */
  cover(x: number, z: number): number | null
  /** Whether an animal at height `y` can go there: no walls, no cars, no freeway, no cliff. */
  open(x: number, z: number, y: number): boolean
  /** Asphalt that cars use. */
  road(x: number, z: number, y: number): boolean
  /** The nearest spot to this one where something `r` metres round fits. */
  ease(x: number, z: number, r: number, y: number): { x: number; z: number }
  /** Whether the reservoir covers a spot, deep enough to swim. */
  deep(x: number, z: number): boolean
  /** Height of the reservoir. */
  lake: number
  trees(x: number, z: number, reach: number): number
  /** Trunks whose bark is within reach. */
  trunks(x: number, z: number, reach: number): { x: number; y: number; z: number; r: number }[]
  /** Whether the player would miss something coming or going there. */
  unseen(x: number, z: number): boolean
  /** Make a sound somewhere. */
  call(voice: Voice, at: { x: number; y: number; z: number }, loud: number): void
}

/** One animal, and what it is up to. */
export class Animal implements Stance {
  readonly kind: KindName
  readonly pose = new Float32Array(POSE)
  readonly tint = new Color(1, 1, 1)
  /** 0 to 1, its own for life. */
  readonly seed = Math.random()
  x = 0
  y = 0
  z = 0
  heading = 0
  pitch = 0
  pivot = 0
  roll = 0
  size: number
  /** Metres per second over the ground. */
  v = 0
  /** Strides taken. */
  step = Math.random()
  /** What it is doing, and for how many more seconds. */
  mood = ''
  t = 0
  /** How far its head is down, 0 to 1. */
  down = 0
  /** Where its head is turned, right of straight ahead. */
  look = 0
  /** How far it is showing off, 0 to 1. */
  show = 0
  /** Metres it is off the ground in a leap. */
  lift = 0
  hop: Hop | null = null
  private feel = 0
  private dodge = 0
  private stuck = false
  private side = Math.random() < 0.5 ? 1 : -1

  constructor(kind: KindName, scale = 1) {
    this.kind = kind
    this.size = KINDS[kind].size * scale * (0.94 + this.seed * 0.12)
  }

  put(x: number, y: number, z: number, heading: number): this {
    Object.assign(this, { x, y, z, heading })
    return this
  }

  far({ x, z }: { x: number; z: number }): number {
    return Math.hypot(this.x - x, this.z - z)
  }

  toward({ x, z }: { x: number; z: number }): number {
    return headingFromForward(x - this.x, z - this.z)
  }

  /** Go one frame along the ground at `speed`, heading for `want` but round whatever is in the way. */
  tread(land: Country, want: number, speed: number, dt: number, turn = 4): void {
    this.feel -= dt
    if (this.feel <= 0) {
      this.feel = 0.2 + this.seed * 0.12
      const reach = 0.6 + this.v * 0.45
      const off = DODGES.find((k) => {
        const h = want + k * this.side
        return land.open(this.x + Math.sin(h) * reach, this.z - Math.cos(h) * reach, this.y)
      })
      this.stuck = off === undefined
      this.dodge = (off ?? 0) * this.side
      // Going round the long way: keep to that side for the next one too.
      if (off !== undefined && off < 0) this.side = -this.side
    }
    this.heading += clamp(wrapAngle(want + this.dodge - this.heading), -1, 1) * Math.min(1, dt * turn)
    this.v = damp(this.v, this.stuck ? 0 : speed, 5, dt)
    if (this.v < 0.01) this.v = 0
    this.x += Math.sin(this.heading) * this.v * dt
    this.z -= Math.cos(this.heading) * this.v * dt
    this.y = damp(this.y, land.floor(this.x, this.z, this.y), 14, dt)
  }

  /** Stand still. */
  rest(dt: number): void {
    this.v = damp(this.v, 0, 8, dt)
  }

  /** Take off for a place. `up` is how much higher than both ends it goes and `bow` how far it swings out. */
  fly(to: { x: number; y: number; z: number }, speed: number, up: number, bow: number, wait = 0): void {
    const way = Math.hypot(to.x - this.x, to.z - this.z) + Math.abs(bow) * 1.4 + up * 0.7
    this.hop = { x0: this.x, y0: this.y, z0: this.z, x1: to.x, y1: to.y, z1: to.z, up, bow, long: Math.max(0.7, way / speed), t: -wait }
    this.v = 0
  }

  /** One frame of flight. Gives back how far it has come, 0 to 1, or null when it is on its feet. */
  glide(dt: number): number | null {
    const { hop } = this
    if (!hop) return null
    hop.t += dt
    if (hop.t < 0) return 0
    if (hop.t >= hop.long) {
      Object.assign(this, { x: hop.x1, y: hop.y1, z: hop.z1, hop: null, roll: 0, pitch: 0 })
      return null
    }
    const s = hop.t / hop.long
    const [ax, ay, az] = along(hop, s)
    const [bx, by, bz] = along(hop, Math.min(1, s + 0.02))
    const heading = headingFromForward(bx - ax, bz - az)
    const turned = wrapAngle(heading - this.heading)
    this.heading += turned * Math.min(1, dt * 9)
    this.roll = damp(this.roll, clamp(-turned * 2.6, -0.9, 0.9), 5, dt)
    this.pitch = damp(this.pitch, s > 0.9 ? 0.45 : clamp(Math.atan2(by - ay, Math.hypot(bx - ax, bz - az)) * 0.7, -0.5, 0.7), 6, dt)
    this.x = ax
    this.y = ay
    this.z = az
    return s
  }
}

/** Ways to try, nearest first. */
const DODGES = [0, 0.55, -0.55, 1.1, -1.1, 1.7, -1.7, 2.4, -2.4, Math.PI]

/** A flight from one place to another. */
interface Hop {
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
  up: number
  bow: number
  long: number
  t: number
}

function along({ x0, y0, z0, x1, y1, z1, up, bow }: Hop, t: number): [number, number, number] {
  // Slow off the ground and slow to land.
  const u = t * t * (3 - 2 * t) * 0.55 + t * 0.45
  const [dx, dz] = [x1 - x0, z1 - z0]
  const l = Math.hypot(dx, dz) || 1
  const out = Math.sin(u * Math.PI) * bow
  return [x0 + dx * u - (dz / l) * out, y0 + (y1 - y0) * u + up * Math.sin(Math.PI * u ** 0.75), z0 + dz * u + (dx / l) * out]
}

/** Animals that keep together. */
export interface Band {
  readonly members: Animal[]
  /** Its middle, and how far from there the player has to be before it can go. */
  readonly x: number
  readonly z: number
  readonly leave: number
  update(dt: number, now: Now, land: Country): void
  /** A loud noise, such as a horn. */
  startle?(x: number, z: number, land: Country): void
}

export const between = (a: number, b: number) => a + Math.random() * (b - a)
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

/** A spot near another that passes `fits`, or null when there is none to be found. */
export function around(x: number, z: number, near: number, far: number, fits: (x: number, z: number) => boolean, tries = 10): { x: number; z: number } | null {
  for (let i = 0; i < tries; i++) {
    const turn = Math.random() * Math.PI * 2
    const r = Math.sqrt(between(near * near, far * far))
    const at = { x: x + Math.cos(turn) * r, z: z + Math.sin(turn) * r }
    if (fits(at.x, at.z)) return at
  }
  return null
}
