import { Vector3 } from 'three/webgpu'
import { carLook, type CarState } from './cars.ts'
import type { Freeway } from './freeway.ts'
import { clamp, damp, hash01, headingFromForward, wrapAngle } from './math.ts'
import { Track } from './track.ts'

/**
 * Cars on Highway 24, four lanes each way between the lines as they are painted. They follow the car
 * ahead at a safe distance and pull out to pass. Only the stretch around you is filled: whoever
 * drives out of it at one end comes back in at the other.
 */

/** Metres across a lane, as measured. */
const LANE = 3.74
const LANES = 4
/** Metres a second, from the lane by the median outward. */
const PACE = [32.5, 30.5, 28.5, 26.5]
/** Nose to tail. */
const CAR = 4.7

/** How far off cars are drawn, and metres of road to each car at midday, all four lanes together. */
const TIERS = {
  high: { range: 900, gap: 27 },
  medium: { range: 640, gap: 34 },
  low: { range: 430, gap: 46 },
}

/** Westbound first. */
type Side = 0 | 1

export interface Cruiser extends CarState {
  on: boolean
  /** Metres along the road, and right of the yellow line. */
  s: number
  across: number
  lane: number
  /** Metres a second sideways. */
  drift: number
  v: number
  pace: number
  wait: number
  think: number
  /** Knocked out of its lane, and how far it is still turned from it. */
  loose: boolean
  askew: number
}

/** Anything else in the road, at height `y`. */
export interface Hurdle {
  x: number
  y: number
  z: number
  vx: number
  vz: number
}

interface Way {
  track: Track
  /** By how far along they are. */
  cars: Cruiser[]
  /** Where along the road you are. */
  at: number
  live: boolean
  hurdles: { s: number; across: number; v: number; you: boolean }[]
}

const p = new Vector3()
const q = new Vector3()

/** How busy the road is by the clock. West in the morning, back in the evening. */
function rush(hour: number, side: Side): number {
  const day = 0.2 + 0.8 * clamp(Math.cos(((hour - 13.5) * Math.PI) / 12) + 0.55, 0, 1)
  return day + 0.45 * Math.exp(-(((hour - (side ? 17.4 : 8)) / 1.4) ** 2))
}

export class Flow {
  /** Called when somebody has waited behind you long enough. */
  onHorn: ((distance: number) => void) | null = null
  /** The nearest point of the road, and how busy it is: 1 is a normal afternoon. Null while there is none. */
  beside: { x: number; y: number; z: number; busy: number } | null = null
  private readonly road: Freeway
  private readonly ways: Way[]
  private tier = TIERS.high
  private year = 2026
  private seed = 1
  private tick = 0

  constructor(road: Freeway) {
    this.road = road
    this.ways = road.ways.map((line) => ({ track: new Track(line), cars: [], at: 0, live: false, hurdles: [] }))
  }

  setQuality(tier: keyof typeof TIERS): void {
    this.tier = TIERS[tier]
  }

  setYear(year: number): void {
    this.year = year
    for (const way of this.ways) for (const car of way.cars) Object.assign(car, carLook(this.seed++ * 7, year))
  }

  *[Symbol.iterator](): Iterator<Cruiser> {
    for (const way of this.ways) for (const car of way.cars) if (car.on) yield car
  }

  /** Cars within reach of a spot, at any height. */
  *near(x: number, z: number, reach: number): Iterable<Cruiser> {
    for (const car of this) if (Math.abs(car.x - x) < reach && Math.abs(car.z - z) < reach) yield car
  }

  has(car: CarState): boolean {
    return this.ways.some((way) => way.cars.includes(car as Cruiser))
  }

  /** Somebody has taken this one. Another comes along in its place. */
  release(car: CarState): void {
    for (const way of this.ways) {
      const at = way.cars.indexOf(car as Cruiser)
      if (at >= 0) way.cars.splice(at, 1)
    }
  }

  clear(): void {
    for (const way of this.ways) {
      way.cars.length = 0
      way.live = false
    }
    this.beside = null
  }

  /** `you` is the first of the hurdles. `sliding` says which cars something else is moving. */
  update(dt: number, hour: number, eye: { x: number; z: number }, hurdles: Hurdle[], sliding: (car: CarState) => boolean): void {
    const { range, gap } = this.tier
    const afresh = this.tick++ % 20 === 0
    let closest = Infinity
    this.ways.forEach((way, side) => {
      const { track, cars } = way
      const before = way.at
      way.at = track.nearest(eye.x, eye.z, afresh ? undefined : before)
      track.point(way.at, p)
      const off = Math.hypot(p.x - eye.x, p.z - eye.z)
      if (off < closest) {
        closest = off
        this.beside = { x: p.x, y: p.y, z: p.z, busy: (rush(hour, 0) + rush(hour, 1)) / 2 }
      }
      const half = off < range ? Math.sqrt(range * range - off * off) : 0
      if (half < 60) {
        cars.length = 0
        way.live = false
        return
      }
      const from = Math.max(0, way.at - half)
      const to = Math.min(track.length, way.at + half)
      if (Math.abs(way.at - before) > 150) way.live = false
      if (!way.live) cars.length = 0
      const want = Math.round(((to - from) / gap) * rush(hour, side as Side))
      while (cars.length < want) cars.push(this.car())
      for (const car of [...cars]) {
        if (car.on && car.s > from - 5 && car.s < to + 5) continue
        // More of them than the hour calls for: this one has gone home.
        if (cars.length > want) cars.splice(cars.indexOf(car), 1)
        else this.enter(way, car, from, to)
      }
      way.live = true
      // They hardly change places from one moment to the next.
      for (let i = 1; i < cars.length; i++) {
        const car = cars[i]
        let j = i
        for (; j > 0 && cars[j - 1].s > car.s; j--) cars[j] = cars[j - 1]
        cars[j] = car
      }
      way.hurdles.length = 0
      hurdles.forEach((it, n) => {
        const s = n ? track.nearest(it.x, it.z) : way.at
        this.lineAt(track, s)
        const across = (it.x - p.x) * -q.z + (it.z - p.z) * q.x
        if (across < -2 || across > LANE * LANES + 2 || Math.abs(it.y - p.y) > 3) return
        way.hurdles.push({ s: s + (it.x - p.x) * q.x + (it.z - p.z) * q.z, across, v: it.vx * q.x + it.vz * q.z, you: n === 0 })
      })
      for (let i = 0; i < cars.length; i++) if (cars[i].on) this.drive(way, i, dt, eye, sliding(cars[i]))
    })
  }

  private car(): Cruiser {
    const n = this.seed++
    return {
      ...carLook(n * 7 + 3, this.year), x: 0, y: -500, z: 0, heading: 0, pitch: 0, roll: 0, spin: 0, steer: 0, brake: 0, reach: this.tier.range + 60,
      on: false, s: 0, across: 0, lane: 0, drift: 0, v: 0, pace: 0.93 + hash01(n * 13) * 0.14, wait: 0, think: hash01(n * 5), loose: false, askew: 0,
    }
  }

  /** Put a car on the road: anywhere when the road was empty, and otherwise at the end it did not leave by. */
  private enter(way: Way, car: Cruiser, from: number, to: number): void {
    const roll = hash01(this.seed++ * 31)
    const back = car.on ? car.s > to : roll < 0.6
    const s = way.live ? (back ? from + roll * 14 : to - roll * 14) : from + roll * (to - from)
    car.on = false
    const first = Math.floor(hash01(this.seed++ * 17) * LANES)
    for (let k = 0; k < LANES; k++) {
      const lane = (first + k) % LANES
      if (way.cars.some((other) => other.on && other.lane === lane && Math.abs(other.s - s) < 16)) continue
      Object.assign(car, { on: true, s, lane, across: LANE * (lane + 0.5), drift: 0, v: PACE[lane] * car.pace, wait: 0, loose: false, askew: 0, reach: this.tier.range + 60 })
      return
    }
  }

  /** Whether there is room to move over. */
  private open(way: Way, i: number, lane: number): boolean {
    if (lane < 0 || lane >= LANES) return false
    const car = way.cars[i]
    const middle = LANE * (lane + 0.5)
    const room = (s: number, v: number) => {
      const ahead = s - car.s
      return ahead >= 0 ? ahead > CAR + 6 + Math.max(0, car.v - v) * 2.2 : -ahead > CAR + 5 + Math.max(0, v - car.v) * 2.6
    }
    for (const step of [-1, 1]) {
      for (let j = i + step; j >= 0 && j < way.cars.length && Math.abs(way.cars[j].s - car.s) < 70; j += step) {
        const other = way.cars[j]
        if (other.on && (other.lane === lane || Math.abs(other.across - middle) < 2) && !room(other.s, other.v)) return false
      }
    }
    return way.hurdles.every((it) => Math.abs(it.across - middle) > 2.2 || room(it.s, it.v))
  }

  private lineAt(track: Track, s: number): void {
    const from = Math.min(s, track.length - 2.5)
    track.point(from + 2, q)
    track.point(from, p)
    q.sub(p)
    const level = Math.hypot(q.x, q.z) || 1
    q.divideScalar(level)
    p.addScaledVector(q, s - from)
  }

  private drive(way: Way, i: number, dt: number, eye: { x: number; z: number }, sliding: boolean): void {
    const { track, cars, hurdles } = way
    const car = cars[i]
    if (sliding) {
      car.loose = true
      car.v = 0
      return
    }
    if (car.loose) {
      car.loose = false
      car.s = track.nearest(car.x, car.z, car.s)
      this.lineAt(track, car.s)
      car.s += (car.x - p.x) * q.x + (car.z - p.z) * q.z
      car.across = (car.x - p.x) * -q.z + (car.z - p.z) * q.x
      car.lane = clamp(Math.round(car.across / LANE - 0.5), 0, LANES - 1)
      car.askew = wrapAngle(car.heading - headingFromForward(q.x, q.z))
      car.drift = 0
    }
    // Whoever is ahead in the same lane.
    let gap = Infinity
    let lead = 0
    let you = false
    for (let j = i + 1; j < cars.length && cars[j].s < car.s + 140; j++) {
      const other = cars[j]
      if (!other.on || (other.lane !== car.lane && Math.abs(other.across - car.across) > 1.95)) continue
      gap = other.s - car.s - CAR
      lead = other.v
      break
    }
    for (const it of hurdles) {
      const clear = it.s - car.s - CAR
      if (it.s < car.s || clear > 140 || clear > gap || Math.abs(it.across - car.across) > 2.1) continue
      gap = clear
      lead = Math.max(0, it.v)
      you = it.you
    }
    const free = PACE[car.lane] * car.pace * (this.year < 1970 ? 0.82 : 1)
    car.think -= dt
    if (car.think <= 0) {
      car.think = 0.7 + hash01(this.seed++) * 0.9
      const held = gap < 24 + car.v * 1.7 && lead < free - 1.2
      const ways = hash01(this.seed++) < 0.5 ? [-1, 1] : [1, -1]
      if (held || hash01(this.seed++) < 0.06) for (const step of ways) if (car.v > 4 && this.open(way, i, car.lane + step)) {
        car.lane += step
        break
      }
    }
    // The intelligent driver model: https://en.wikipedia.org/wiki/Intelligent_driver_model
    const keep = 3 + Math.max(0, car.v + (car.v * (car.v - lead)) / 4)
    let push = 1.6 * (1 - (car.v / free) ** 4 - (gap < Infinity ? (keep / Math.max(0.4, gap)) ** 2 : 0))
    // It would rather stop dead than touch anybody.
    push = Math.max(push, -Math.max(7, (car.v * car.v * 0.65) / Math.max(1, gap)))
    if (car.wait > 0) {
      car.wait -= dt
      push = -20
    }
    car.v = Math.max(0, car.v + push * dt)
    car.brake = damp(car.brake, push < -0.7 || car.v < 0.3 ? 1 : 0, 10, dt)
    const middle = LANE * (car.lane + 0.5)
    car.drift = damp(car.drift, clamp((middle - car.across) * 0.8, -1.4, 1.4) * Math.min(1, car.v / 8), 3, dt)
    car.across += car.drift * dt
    car.s += car.v * dt
    car.spin = (car.spin + (car.v * dt) / 0.34) % (Math.PI * 2)
    car.askew *= Math.exp(-Math.min(2.2, car.v * 0.4) * dt)

    this.lineAt(track, car.s)
    const [dx, dz] = [q.x, q.z]
    car.x = p.x - dz * car.across
    car.z = p.z + dx * car.across
    car.heading = headingFromForward(dx, dz) + Math.atan2(car.drift, Math.max(6, car.v)) + car.askew
    car.steer = damp(car.steer, clamp((middle - car.across) * 0.05, -0.12, 0.12), 6, dt)
    const d = Math.hypot(car.x - eye.x, car.z - eye.z)
    const level = (along: number, right: number) => this.road.at(car.x + dx * along - dz * right, car.z + dz * along + dx * right) ?? p.y + q.y * along
    if (d < 150) {
      const [nose, tail] = [level(1.4, 0), level(-1.4, 0)]
      car.y = (nose + tail) / 2
      car.pitch = damp(car.pitch, Math.atan2(nose - tail, 2.8) - clamp(-push, 0, 8) * 0.0025, 8, dt)
      car.roll = damp(car.roll, Math.atan2(level(0, 0.8) - level(0, -0.8), 1.6) - car.drift * 0.012, 8, dt)
      if (you && gap < 9 && car.v < 0.4 && hash01(this.seed++ * 3) > 0.9985) this.onHorn?.(d)
    } else {
      car.y = level(0, 0)
      car.pitch = Math.atan(q.y)
    }
  }
}
