import { clamp, damp, wrapAngle } from '../math.ts'
import { Paw } from './beasts.ts'
import { Animal, around, between, type Band, type Country, type Now } from './life.ts'
import { crouch, graze, pace, type Gait } from './poses.ts'

/** Metres in one stride of each gait. */
const STRIDE: Record<Gait, number> = { walk: 0.95, trot: 1.7, bound: 4.4 }

/** Deer grazing together. They freeze and stare when you come near, then bound off, and stop to look back. */
export class Deer implements Band {
  readonly members: Animal[]
  readonly leave = 190
  x: number
  z: number
  private goal: { x: number; z: number }
  private readonly home: { x: number; z: number }
  private readonly fits: (x: number, z: number) => boolean
  private moveOn = between(15, 40)
  private readonly slots: { a: number; r: number }[]

  constructor(members: Animal[], at: { x: number; z: number }, land: Country, fits: (x: number, z: number) => boolean) {
    this.members = members
    this.home = { ...at }
    this.goal = { ...at }
    this.x = at.x
    this.z = at.z
    this.fits = fits
    this.slots = members.map((_, i) => ({ a: i * 2.2 + between(0, 0.8), r: i ? 2.6 + i * 1.1 : 0 }))
    members.forEach((deer, i) => {
      // A fawn stays by the first doe.
      const spot = this.slot(deer.kind === 'fawn' ? 0 : i)
      const [x, z] = deer.kind === 'fawn' ? [spot.x + 0.9 + i * 0.4, spot.z + 0.8] : [spot.x, spot.z]
      const ok = land.open(x, z, land.floor(x, z, null))
      deer.put(ok ? x : at.x, 0, ok ? z : at.z, between(0, 6.28))
      deer.y = land.floor(deer.x, deer.z, null)
      deer.mood = 'graze'
      deer.t = between(0, 6)
    })
  }

  private slot(i: number): { x: number; z: number } {
    const { a, r } = this.slots[i]
    return { x: this.goal.x + Math.cos(a) * r, z: this.goal.z + Math.sin(a) * r }
  }

  update(dt: number, now: Now, land: Country): void {
    const { members } = this
    const { you } = now
    this.moveOn -= dt
    if (this.moveOn < 0) {
      this.moveOn = between(18, 50)
      const strayed = Math.hypot(this.goal.x - this.home.x, this.goal.z - this.home.z) > 55
      this.goal = around(strayed ? this.home.x : this.goal.x, strayed ? this.home.z : this.goal.z, strayed ? 0 : 7, 22, this.fits) ?? this.goal
    }
    const near = members.reduce((least, deer) => Math.min(least, deer.far(you)), Infinity)
    const reach = 5.5 + Math.max(0, you.speed - 1.6) * 1.9
    if (near < reach && Math.abs(you.y - members[0].y) < 9) this.flee(you)
    let [sx, sz] = [0, 0]
    members.forEach((deer, i) => {
      this.live(deer, i, dt, now, land, near)
      sx += deer.x
      sz += deer.z
    })
    this.x = sx / members.length
    this.z = sz / members.length
  }

  private flee(from: { x: number; z: number }): void {
    if (this.members[0].mood === 'bound') return
    const away = Math.atan2(this.z - from.z, this.x - from.x)
    let to = { x: this.x + Math.cos(away) * 45, z: this.z + Math.sin(away) * 45 }
    for (let i = 0; i < 9; i++) {
      const turn = away + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.35
      const at = { x: this.x + Math.cos(turn) * 45, z: this.z + Math.sin(turn) * 45 }
      if (this.fits(at.x, at.z)) {
        to = at
        break
      }
    }
    this.goal = to
    this.moveOn = between(25, 45)
    this.members.forEach((deer) => {
      deer.mood = 'bound'
      deer.t = between(2.6, 3.6)
      deer.step = Math.random() * 0.2
    })
  }

  private live(deer: Animal, i: number, dt: number, { you, time }: Now, land: Country, near: number): void {
    const { pose } = deer
    const fawn = deer.kind === 'fawn'
    const mother = this.members[0]
    const to = fawn ? { x: mother.x + Math.cos(i) * 1.1, z: mother.z + Math.sin(i) * 1.1 } : this.slot(i)
    const off = deer.far(to)
    deer.t -= dt
    // Everybody looks up when somebody comes into sight.
    const wary = near < 17
    if (deer.mood === 'bound' && deer.t <= 0) [deer.mood, deer.t] = ['stare', between(3, 6)]
    else if (wary && deer.mood !== 'bound') [deer.mood, deer.t] = ['stare', between(1.5, 3.5)]
    else if (deer.t <= 0) {
      if (off > (fawn ? 1.6 : 3)) [deer.mood, deer.t] = ['walk', between(2, 5)]
      else [deer.mood, deer.t] = Math.random() < 0.72 ? ['graze', between(5, 13)] : ['stare', between(1.5, 4)]
    }

    const bounding = deer.mood === 'bound'
    const gait: Gait = bounding ? 'bound' : deer.v > 1.9 ? 'trot' : 'walk'
    if (bounding) deer.tread(land, deer.toward(to) + (deer.seed - 0.5) * 0.3, off > 3 ? 9.5 : 2, dt, 5)
    else if (deer.mood === 'walk' && off > 0.8) deer.tread(land, deer.toward(to), off > 9 ? 2.6 : 0.85, dt, 2.6)
    else deer.rest(dt)
    const size = deer.size
    deer.step = (deer.step + (deer.v * dt) / (STRIDE[gait] * size)) % 1000

    crouch(pose)
    const go = gait === 'walk' ? clamp(deer.v / 0.7, 0, 1) : 1
    if (deer.v > 0.05) pace(pose, gait, deer.step, go)
    deer.down = damp(deer.down, deer.mood === 'graze' && deer.v < 0.2 ? 1 : 0, deer.mood === 'graze' ? 2.6 : 9, dt)
    if (deer.down > 0.01) graze(pose, time * 0.5 + deer.seed * 5, deer.down)
    // High over the grass, all four feet together: a black-tail's bounce.
    const ground = land.floor(deer.x, deer.z, deer.y)
    const t = deer.step % 1
    const leap = bounding && deer.v > 3 ? Math.max(0, Math.sin((t + 0.18) * Math.PI * 2)) : 0
    const lift = leap * 0.62 * size
    if (lift) deer.y = ground
    pose[Paw.tail] = bounding ? 1.9 : Math.max(0, Math.sin(time * 1.3 + deer.seed * 40) - 0.93) * 8
    pose[Paw.wag] = Math.max(0, Math.sin(time * 0.9 + deer.seed * 30) - 0.8) * Math.sin(time * 16) * 2.2
    deer.pitch = damp(deer.pitch, slope(deer, land) + (bounding ? Math.cos((t + 0.18) * Math.PI * 2) * 0.16 : 0), 9, dt)
    deer.pivot = 0.55
    const eyeing = deer.mood === 'stare' && near < 60 ? clamp(wrapAngle(deer.toward(you) - deer.heading), -1.5, 1.5) : 0
    deer.look = damp(deer.look, eyeing, 6, dt)
    pose[Paw.look] = -deer.look * 0.75
    if (deer.mood === 'stare') {
      pose[Paw.neck] += 0.14
      pose[Paw.head] -= 0.1
    }
    // Ears never stop.
    pose[Paw.ears] = Math.sin(time * 0.7 + deer.seed * 20) * 0.35 + Math.max(0, Math.sin(time * 1.9 + deer.seed * 50) - 0.9) * 5
    deer.lift = lift
  }
}

/** How steep the ground is under a four-legged animal, nose to tail. */
export function slope(beast: Animal, land: Country, half = 0.45): number {
  const [dx, dz] = [Math.sin(beast.heading) * half, -Math.cos(beast.heading) * half]
  const [a, b] = [land.floor(beast.x + dx, beast.z + dz, beast.y), land.floor(beast.x - dx, beast.z - dz, beast.y)]
  return clamp(Math.atan2(a - b, half * 2), -0.6, 0.6)
}
