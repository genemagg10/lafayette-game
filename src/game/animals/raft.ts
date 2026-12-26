import { clamp, damp, wrapAngle } from '../math.ts'
import { Wing } from './birds.ts'
import { Animal, around, between, pick, type Band, type Country, type Now } from './life.ts'
import { settle, soar } from './poses.ts'

/** Ducks or geese on the water. They paddle about, tip up to feed, and come over when somebody stands at the edge. */
export class Raft implements Band {
  readonly members: Animal[]
  readonly leave = 210
  x: number
  z: number
  private readonly home: { x: number; z: number }
  private goal: { x: number; z: number }
  private moveOn = between(6, 20)
  private speak = between(2, 8)
  private readonly slots: { a: number; r: number }[]
  /** Ducklings swim in a line behind their mother. */
  private readonly brood: boolean

  constructor(members: Animal[], at: { x: number; z: number }, land: Country) {
    this.members = members
    this.home = { ...at }
    this.goal = { ...at }
    this.x = at.x
    this.z = at.z
    this.brood = members.some(({ kind }) => kind === 'duckling')
    const room = members[0].kind === 'goose' ? 1.7 : 1.05
    this.slots = members.map((_, i) => ({ a: i * 2.4 + between(-0.4, 0.4), r: room * Math.sqrt(i + 0.3) }))
    members.forEach((bird, i) => {
      const { x, z } = this.slot(i)
      bird.put(x, land.lake, z, between(0, 6.28))
      bird.mood = 'drift'
      bird.t = between(0, 6)
    })
  }

  private slot(i: number): { x: number; z: number } {
    const { a, r } = this.slots[i]
    return { x: this.goal.x + Math.cos(a) * r, z: this.goal.z + Math.sin(a) * r }
  }

  update(dt: number, { you, time, rain }: Now, land: Country): void {
    const { members } = this
    const goose = members[0].kind === 'goose'
    const d = Math.hypot(this.x - you.x, this.z - you.z)
    const calm = you.speed < 2.2
    this.moveOn -= dt
    if (this.moveOn < 0) {
      this.moveOn = between(9, 26)
      const wet = (x: number, z: number) => land.deep(x, z) && land.deep(x + 2, z) && land.deep(x - 2, z) && land.deep(x, z + 2) && land.deep(x, z - 2)
      // Somebody standing still at the edge might have bread.
      const hopes = calm && d < 42 && d > 5
      const near = hopes ? around(you.x, you.z, 2.5, 9, wet) : null
      const strayed = Math.hypot(this.goal.x - this.home.x, this.goal.z - this.home.z) > 60
      this.goal = near ?? around(strayed ? this.home.x : this.goal.x, strayed ? this.home.z : this.goal.z, 4, 24, wet) ?? this.goal
      if (near) this.moveOn = between(14, 30)
    }
    if (!calm && d < 6 + you.speed * 0.9 && Math.abs(you.y - land.lake) < 7) this.scatter(you, land)
    let [sx, sz] = [0, 0]
    members.forEach((bird, i) => {
      if (bird.hop) this.aloft(bird, dt, land)
      else this.swim(bird, i, dt, time, you, land)
      sx += bird.x
      sz += bird.z
    })
    this.x = sx / members.length
    this.z = sz / members.length
    this.speak -= dt
    if (this.speak < 0 && d < 95) {
      this.speak = between(goose ? 8 : 5, goose ? 26 : 17) * (1 + rain)
      land.call(goose ? 'honk' : 'quack', pick(members), goose ? 0.32 : 0.22)
    }
  }

  private scatter(from: { x: number; z: number }, land: Country): void {
    if (this.members.some(({ hop }) => hop)) return
    const away = Math.atan2(this.z - from.z, this.x - from.x)
    for (let i = 0; i < 12; i++) {
      const turn = away + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.3
      const at = { x: this.x + Math.cos(turn) * 48, z: this.z + Math.sin(turn) * 48 }
      if (!land.deep(at.x, at.z)) continue
      this.goal = at
      this.moveOn = between(14, 30)
      const goose = this.members[0].kind === 'goose'
      this.members.forEach((bird, k) => {
        const { x, z } = this.slot(k)
        // Ducklings can't fly. They paddle for it.
        if (bird.kind === 'duckling' || !land.deep(x, z)) return
        bird.fly({ x, y: land.lake, z }, goose ? 13 : 12, goose ? 3 : 4, between(-6, 6), Math.random() * 0.3)
        bird.mood = 'fly'
      })
      land.call(goose ? 'honk' : 'quack', this.members[0], 0.42)
      return
    }
  }

  private aloft(bird: Animal, dt: number, land: Country): void {
    const s = bird.glide(dt)
    settle(bird.pose)
    if (s === null) {
      // It comes in on its feet and slides to a stop.
      bird.v = 1.6
      bird.mood = 'drift'
      bird.t = between(1, 4)
      bird.y = land.lake
      return
    }
    if (s === 0) return
    const goose = bird.kind === 'goose'
    bird.step += dt * (goose ? 3.4 : 7.5)
    soar(bird.pose, bird.step, s < 0.75 ? 1 : 0.7, 0.1)
    const out = clamp(s * 8, 0, 1) * clamp((1 - s) * 8, 0, 1)
    bird.pose[Wing.neck] = -1.2 * out
    bird.pose[Wing.head] = 0.95 * out
    bird.pose[Wing.legs] = s > 0.85 ? 1 : 0.3
    bird.pose[Wing.legL] = bird.pose[Wing.legR] = s > 0.85 ? 0.9 : -1.2
    bird.pose[Wing.fan] = 0.7
  }

  private swim(bird: Animal, i: number, dt: number, time: number, you: { x: number; z: number; speed: number }, land: Country): void {
    const { pose } = bird
    const leader = this.members[0]
    bird.t -= dt
    let to = this.slot(i)
    if (this.brood && i > 0) {
      // Each follows the one in front.
      const front = this.members[i - 1]
      to = { x: front.x - Math.sin(front.heading) * (i === 1 ? 0.55 : 0.3), z: front.z + Math.cos(front.heading) * (i === 1 ? 0.55 : 0.3) }
    }
    const off = bird.far(to)
    if (bird.t <= 0) {
      const roll = Math.random()
      const feeds = bird.kind !== 'duckling' && !this.brood && roll < 0.34
      ;[bird.mood, bird.t] = feeds ? ['tip', between(1.8, 3.6)] : roll < 0.45 ? ['preen', between(1.5, 3)] : ['drift', between(3, 8)]
    }
    const quick = bird.kind === 'duckling' ? 1.4 : 1
    let speed = off > 0.35 ? clamp(off * 0.55, 0.12, 0.62 + clamp(off - 4, 0, 1) * 0.5) * quick : 0
    if (bird.mood === 'tip' || bird.mood === 'preen') speed = off > 6 ? speed : 0
    const want = bird.toward(to)
    // Not up the bank.
    const [ax, az] = [bird.x + Math.sin(want) * 1.2, bird.z - Math.cos(want) * 1.2]
    if (!land.deep(ax, az) && bird !== leader) speed = 0
    if (speed > 0) bird.heading += clamp(wrapAngle(want - bird.heading), -1, 1) * Math.min(1, dt * 1.9)
    bird.v = damp(bird.v, speed * Math.max(0.15, Math.cos(clamp(wrapAngle(want - bird.heading), -1.5, 1.5))), 1.6, dt)
    bird.x += Math.sin(bird.heading) * bird.v * dt
    bird.z -= Math.cos(bird.heading) * bird.v * dt
    // Nobody is ever swum into.
    const d = bird.far(you)
    if (d < 1) {
      bird.x += ((bird.x - you.x) / Math.max(d, 0.1)) * dt * 2.5
      bird.z += ((bird.z - you.z) / Math.max(d, 0.1)) * dt * 2.5
    }
    bird.y = land.lake + Math.sin(time * 1.7 + bird.seed * 30) * 0.008 * bird.size
    bird.roll = Math.sin(time * 1.3 + bird.seed * 20) * 0.03
    settle(pose)
    bird.step = (bird.step + dt * (0.5 + bird.v * 2.4)) % 1000
    pose[Wing.legL] = Math.sin(bird.step * Math.PI * 2) * 0.5
    pose[Wing.legR] = -Math.sin(bird.step * Math.PI * 2) * 0.5
    bird.down = damp(bird.down, bird.mood === 'tip' && bird.v < 0.25 ? 1 : 0, 4.5, dt)
    if (bird.down > 0.01) {
      // Head under, tail in the air, feet going.
      bird.pitch = -1.25 * bird.down
      bird.y -= 0.03 * bird.down
      pose[Wing.neck] = -0.7 * bird.down
      pose[Wing.tail] = 0.35 * bird.down + Math.sin(time * 15 + bird.seed * 9) * 0.12 * bird.down
      pose[Wing.legL] += Math.sin(time * 11) * 0.4 * bird.down
      pose[Wing.legR] -= Math.sin(time * 11) * 0.4 * bird.down
    } else bird.pitch = damp(bird.pitch, 0, 5, dt)
    const eyeing = d < 14 ? clamp(wrapAngle(bird.toward(you) - bird.heading), -1.4, 1.4) : Math.sin(Math.floor(time * 0.8 + bird.seed * 9) * 2.4) * 0.6
    const preening = bird.mood === 'preen'
    bird.look = damp(bird.look, preening ? 2.3 : bird.down > 0.3 ? 0 : eyeing, 6, dt)
    pose[Wing.look] = -bird.look
    if (preening) {
      pose[Wing.neck] = 0.3
      pose[Wing.head] = -0.75 + Math.sin(time * 9 + bird.seed * 7) * 0.12
    }
    // The neck gives a little with each stroke.
    pose[Wing.neck] += Math.sin(bird.step * Math.PI * 4) * 0.05 * clamp(bird.v * 2, 0, 1)
  }
}
