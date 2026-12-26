import { headingFromForward } from '../math.ts'
import { Wing } from './birds.ts'
import { Animal, between, pick, type Band, type Country, type Now } from './life.ts'
import { settle, soar } from './poses.ts'

/** Vultures and hawks going round on warm air over a hill. */
export class Soarers implements Band {
  readonly members: Animal[]
  readonly leave = 460
  x: number
  z: number
  private readonly rings: { r: number; up: number; a: number; way: 1 | -1; v: number; flap: number }[]
  private readonly ground: number
  /** Seconds until one of them is heard. Vultures have nothing to say. */
  private cry: number

  constructor(members: Animal[], at: { x: number; z: number }, land: Country) {
    this.members = members
    this.x = at.x
    this.z = at.z
    this.ground = land.floor(at.x, at.z, null)
    this.cry = members[0].kind === 'hawk' ? between(3, 14) : Infinity
    const way = Math.random() < 0.5 ? 1 : -1
    this.rings = members.map((bird, i) => ({ r: between(17, 34), up: 38 + i * between(9, 16), a: between(0, 6.28), way, v: bird.kind === 'hawk' ? between(9, 11) : between(10, 12.5), flap: 0 }))
  }

  update(dt: number, { time }: Now, land: Country): void {
    this.cry -= dt
    if (this.cry < 0) {
      this.cry = between(11, 34)
      land.call('hawk', pick(this.members), 0.5)
    }
    // The bubble of warm air drifts with the breeze.
    this.x += dt * 0.7
    this.z += dt * 0.25
    this.members.forEach((bird, i) => {
      const ring = this.rings[i]
      ring.a += (dt * ring.v * ring.way) / ring.r
      const r = ring.r + Math.sin(time * 0.13 + i * 2) * 4
      bird.x = this.x + Math.cos(ring.a) * r
      bird.z = this.z + Math.sin(ring.a) * r
      bird.y = this.ground + ring.up + Math.sin(time * 0.09 + i) * 7
      bird.heading = headingFromForward(-Math.sin(ring.a) * ring.way, Math.cos(ring.a) * ring.way)
      const hawk = bird.kind === 'hawk'
      // A vulture rocks from side to side. A hawk sits steady.
      bird.roll = -ring.way * Math.atan((ring.v * ring.v) / (9.8 * r)) + Math.sin(time * 1.15 + i * 3) * (hawk ? 0.03 : 0.1)
      bird.pitch = Math.sin(time * 0.6 + i) * 0.05
      ring.flap -= dt
      if (ring.flap < -between(9, 30)) ring.flap = 1.1
      bird.step += dt * 2.7
      settle(bird.pose)
      soar(bird.pose, bird.step, ring.flap > 0 ? 0.5 : 0, hawk ? 0.09 : 0.26)
      bird.pose[Wing.fan] = hawk ? 0.9 : 0.35
      bird.pose[Wing.legs] = 0
      bird.pose[Wing.look] = -ring.way * 0.25
    })
  }
}

/** Birds on their way somewhere, high up: geese in a V at dusk, or crows going home to roost. */
export class Skein implements Band {
  readonly members: Animal[]
  readonly leave = 420
  x: number
  z: number
  private readonly height: number
  private readonly heading: number
  private readonly places: { back: number; side: number; up: number }[]
  private readonly speed: number
  private speak = between(1, 4)

  constructor(members: Animal[], from: { x: number; z: number }, heading: number, land: Country) {
    this.members = members
    this.x = from.x
    this.z = from.z
    this.heading = heading
    const geese = members[0].kind === 'goose'
    this.speed = geese ? 15.5 : 11
    this.height = land.floor(from.x, from.z, null) + (geese ? between(52, 74) : between(26, 44))
    this.places = members.map((_, i) => {
      const [rank, side] = [Math.ceil(i / 2), i === 0 ? 0 : i % 2 ? 1 : -1]
      // One arm of the V is always the longer one.
      return geese ? { back: rank * 2.5, side: side * rank * 2.1, up: -rank * 0.12 } : { back: i * between(2.5, 5), side: between(-9, 9), up: between(-4, 4) }
    })
  }

  update(dt: number, { time, you }: Now, land: Country): void {
    const [fx, fz] = [Math.sin(this.heading), -Math.cos(this.heading)]
    this.x += fx * this.speed * dt
    this.z += fz * this.speed * dt
    const geese = this.members[0].kind === 'goose'
    this.members.forEach((bird, i) => {
      const { back, side, up } = this.places[i]
      const sway = Math.sin(time * 0.5 + i * 1.7) * 0.45
      bird.x = this.x - fx * (back + sway) - fz * (side + sway * 0.6)
      bird.z = this.z - fz * (back + sway) + fx * (side + sway * 0.6)
      bird.y = this.height + up + Math.sin(time * 0.7 + i * 2.1) * 0.4
      bird.heading = this.heading
      bird.roll = Math.sin(time * 0.5 + i) * 0.05
      bird.step += dt * (geese ? 3.3 : 3.7) * (0.95 + bird.seed * 0.1)
      settle(bird.pose)
      soar(bird.pose, bird.step, geese ? 0.62 : 0.8, 0.1)
      if (geese) {
        bird.pose[Wing.neck] = -1.25
        bird.pose[Wing.head] = 1.1
      }
      bird.pose[Wing.legs] = 0
    })
    this.speak -= dt
    if (this.speak < 0 && Math.hypot(this.x - you.x, this.z - you.z) < 260) {
      this.speak = geese ? between(0.8, 3.2) : between(2, 7)
      land.call(geese ? 'honk' : 'crow', pick(this.members), geese ? 1.3 : 0.6)
    }
  }
}
