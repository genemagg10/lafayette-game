import * as THREE from 'three'
import type { CarState } from './cars.ts'
import { clamp, damp, headingFromForward, wrapAngle } from './math.ts'
import { shorten } from './streetname.ts'
import type { World } from './world.ts'

/**
 * County Connection's route 6 as data/fixtures.json has it. `way` is the line a bus's front axle follows, once round:
 * x and z in centimetres, each less the one before. `calls` has the metres along it where a bus stands at each stop,
 * and which stop that is.
 */
export interface BusFile {
  way: number[]
  calls: number[]
}

/** The year County Connection began. */
export const BUSES_SINCE = 1980

/** A stop as the bus comes to it. */
export interface Call {
  /** Metres along the way of the front axle when the front door is at the sign. */
  at: number
  /** What the driver calls out. */
  name: string
  /** Where a bus that stops here is headed. */
  bound: string
  x: number
  z: number
  /** The way somebody at the sign faces to look at the road. */
  face: number
}

export interface Bus extends CarState {
  v: number
  /** Seconds it is held up by something that ran into it. */
  wait: number
  /** Metres along the way. */
  at: number
  /** The rear axle, which is towed. */
  tailX: number
  tailZ: number
  /** Which of the calls it makes next, or is making. */
  next: number
  /** Seconds the doors stay open, and how long that was to begin with. */
  open: number
  dwell: number
  /** 0 to 1 while a passenger asks the driver to hurry. */
  hurry: number
  board: 0 | 1
  /** Somebody else moves it: the seat the player sits in. */
  ridden: boolean
  look: number
  sign?: Halt | null
  halted?: Halt | null
}

type Halt = ReturnType<World['halts']>[number]

/** From the middle of the bus, in metres: its axles, its front door and its right side. scripts/fixtures/bus.py has the same. */
const FRONT = 3.35
const REAR = -3.05
export const DOOR = 4.9
export const SIDE = 1.28
const WHEEL = 0.48

/** Metres between the places where the speed is worked out ahead of time. */
const GRID = 4
/** Metres a second on an open road, and around the station. */
const TOP = 12.2
/** Metres between the spots a driver looks at down the road. */
const LOOK = 2.5
/** How hard a driver with people standing in the aisle brakes, pulls away and leans into a bend, in metres per second squared. */
const EASE = 1.25
const PULL = 1.15
const LEAN = 1.9
/** Seconds with the doors open. The station is where it waits for the train. */
const DWELL = 7
const LAYOVER = 16
const COUNT = 4
const GREEN = new THREE.Color(0xffffff)
/** This close to the edge of the map nobody can stand and wait. */
const EDGE = 70

/** The buses of route 6. Each goes up Moraga Road, round by the BART station and back, stopping where the real ones do. */
export class Buses {
  readonly calls: Call[] = []
  readonly all: Bus[] = []
  private readonly world: World
  private readonly xs: Float64Array
  private readonly zs: Float64Array
  /** Metres from the start to each point. */
  private readonly cum: Float64Array
  private readonly limit: Float32Array
  readonly length: number
  /** Called when the doors open. */
  onOpen: ((bus: Bus, call: Call) => void) | null = null
  /** Called as the doors close and it pulls out. */
  onLeave: ((bus: Bus, call: Call) => void) | null = null
  private readonly dot = { x: 0, z: 0 }
  private readonly track = new Float32Array(36)

  constructor(file: BusFile, stops: readonly (readonly [number, number, number, number, string])[], world: World) {
    this.world = world
    const n = file.way.length / 2
    this.xs = new Float64Array(n)
    this.zs = new Float64Array(n)
    this.cum = new Float64Array(n)
    let [x, z] = [0, 0]
    for (let i = 0; i < n; i++) {
      this.xs[i] = (x += file.way[i * 2]) / 100
      this.zs[i] = (z += file.way[i * 2 + 1]) / 100
      if (i) this.cum[i] = this.cum[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.zs[i] - this.zs[i - 1])
    }
    this.length = this.cum[n - 1]
    const station = file.calls.findIndex((v, i) => i % 2 === 1 && stops[v][4].includes('BART')) >> 1
    for (let i = 0; i < file.calls.length; i += 2) {
      const [sx, sz, face, , name] = stops[file.calls[i + 1]]
      if (!world.height.inBounds(sx, sz, EDGE)) continue
      this.calls.push({ at: file.calls[i], name: name.split(' & ').map(shorten).join(' & '), bound: i / 2 < station ? 'Lafayette BART' : 'Moraga', x: sx, z: sz, face: (face * Math.PI) / 180 })
    }
    this.limit = this.pace(this.calls.find((call) => call.name.includes('BART'))!.at)
    // None of them starts out where the title screen would show it.
    for (let i = 0; i < COUNT; i++) {
      const bus: Bus = {
        kind: 'bus', paint: GREEN, x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, spin: 0, steer: 0, brake: 0, reach: 520,
        v: 0, wait: 0, at: 0, tailX: 0, tailZ: 0, next: 0, open: 0, dwell: 0, hurry: 0, board: 0, ridden: false, look: 0,
      }
      this.all.push(bus)
      this.put(bus, 300 + (i * this.length) / COUNT)
    }
  }

  /** How fast a bus can be at every few metres of the way: slow in the bends, and slowing down before it gets there. */
  private pace(station: number): Float32Array {
    const n = Math.ceil(this.length / GRID) + 1
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const d = i * GRID
      const bend = Math.abs(wrapAngle(this.course(d + 9, 5) - this.course(d - 9, 5)))
      const top = d > station - 70 && d < station + 110 ? 6.5 : TOP
      out[i] = Math.min(top, Math.sqrt((LEAN * 18) / Math.max(bend, 1e-3)))
    }
    for (let i = n - 2; i >= 0; i--) out[i] = Math.min(out[i], Math.sqrt(out[i + 1] ** 2 + 2 * EASE * GRID))
    return out
  }

  /** The point so many metres along. Returns a shared object. */
  private point(d: number): { x: number; z: number } {
    const { cum, xs, zs, dot } = this
    const at = clamp(d, 0, this.length)
    let lo = 0
    let hi = cum.length - 2
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (cum[mid] <= at) lo = mid
      else hi = mid - 1
    }
    const t = (at - cum[lo]) / (cum[lo + 1] - cum[lo] || 1)
    dot.x = xs[lo] + (xs[lo + 1] - xs[lo]) * t
    dot.z = zs[lo] + (zs[lo + 1] - zs[lo]) * t
    return dot
  }

  /** The way it goes there, over `reach` metres either side. */
  private course(d: number, reach: number): number {
    const { x, z } = this.point(d - reach)
    const to = this.point(d + reach)
    return headingFromForward(to.x - x, to.z - z)
  }

  /** Set a bus down somewhere along the way. */
  put(bus: Bus, at: number): void {
    bus.at = at
    const { x, z } = this.point(at - FRONT + REAR)
    bus.tailX = x
    bus.tailZ = z
    if (at < FRONT - REAR) {
      // The line starts here. Behind it is only the way it points.
      const h = this.course(4, 4)
      const nose = this.point(at)
      bus.tailX = nose.x - Math.sin(h) * (FRONT - REAR)
      bus.tailZ = nose.z + Math.cos(h) * (FRONT - REAR)
    }
    const next = this.calls.findIndex((call) => call.at > at + 1)
    this.head(bus, next < 0 ? 0 : next)
    bus.open = bus.wait = bus.v = bus.steer = bus.brake = 0
    this.pose(bus)
    bus.y = this.world.surface(bus.x, bus.z, null)
  }

  /** Send it on to a stop. The sign over the windshield changes at the station, and stays as it is past the last stop. */
  private head(bus: Bus, next: number): void {
    bus.next = next
    bus.board = bus.at < this.calls[0].at || this.calls[next].bound !== 'Moraga' ? 0 : 1
    if (bus.at > this.calls[this.calls.length - 1].at) bus.board = 1
  }

  /** The front axle is on the way and the rear one comes after it. */
  private pose(bus: Bus): number {
    const { x, z } = this.point(bus.at)
    let dx = x - bus.tailX
    let dz = z - bus.tailZ
    const far = Math.hypot(dx, dz) || 1
    dx /= far
    dz /= far
    bus.tailX = x - dx * (FRONT - REAR)
    bus.tailZ = z - dz * (FRONT - REAR)
    bus.x = x - dx * FRONT
    bus.z = z - dz * FRONT
    const heading = headingFromForward(dx, dz)
    const turned = wrapAngle(heading - bus.heading)
    bus.heading = heading
    return turned
  }

  /**
   * Drive one bus on for a moment. `clear` is how many metres its bumper has in front of it. Far away from the
   * camera nobody sees how it sits on the road.
   */
  step(bus: Bus, dt: number, clear: number, near: boolean): void {
    if (this.done(bus)) clear = 0
    const call = this.calls[bus.next]
    const slot = Math.min(this.limit.length - 1, Math.max(0, Math.floor(bus.at / GRID)))
    let want = this.limit[slot] * (1 + bus.hurry * 0.75)
    const left = call.at - bus.at
    if (left >= 0) want = Math.min(want, left < 0.12 ? 0 : Math.max(0.45, Math.sqrt(2 * EASE * (1 + bus.hurry) * left)))
    want = Math.min(want, Math.sqrt(2 * 2.4 * Math.max(0, clear - 1.8)))
    if (bus.wait > 0) {
      bus.wait -= dt
      want = 0
    }
    if (bus.open > 0) {
      want = 0
      bus.open -= dt
      // The station is also where they space themselves out again.
      if (bus.open <= 0 && call.name.includes('BART') && !bus.ridden && this.gap(bus) < this.length / COUNT / 2) bus.open = 3
      if (bus.open <= 0) {
        bus.open = 0
        this.head(bus, (bus.next + 1) % this.calls.length)
        this.onLeave?.(bus, call)
      }
    } else if (left >= 0 && left < 0.12 && bus.v < 0.5) {
      bus.v = 0
      // With somebody aboard who wants to see the town, it doesn't hang about.
      bus.open = (call.name.includes('BART') ? LAYOVER : DWELL) * (bus.ridden ? 0.65 : 1)
      bus.dwell = bus.open
      this.onOpen?.(bus, call)
    }
    const braking = want < bus.v - 0.15
    if (braking) bus.v = Math.max(want, bus.v - (clear < 14 ? 6 : 3) * dt)
    else bus.v = Math.min(want, bus.v + PULL * (1 + bus.hurry * 1.6) * (1 - (bus.v / (TOP * 2)) ** 2) * dt)
    if (bus.v < 0.02) bus.v = 0
    bus.brake = damp(bus.brake, braking || bus.v < 0.3 ? 1 : 0, 10, dt)
    bus.at = Math.min(this.length, bus.at + bus.v * dt)
    const turned = this.pose(bus)
    bus.spin = (bus.spin + (bus.v * dt) / WHEEL) % (Math.PI * 2)
    bus.steer = damp(bus.steer, clamp(wrapAngle(this.course(bus.at + 1, 1) - bus.heading), -0.7, 0.7), 9, dt)
    if (!near) {
      bus.y = this.world.height.sample(bus.x, bus.z) + 0.1
      return
    }
    const sin = Math.sin(bus.heading)
    const cos = -Math.cos(bus.heading)
    const nose = this.world.surface(bus.x + sin * FRONT, bus.z + cos * FRONT, bus.y)
    const tail = this.world.surface(bus.x + sin * REAR, bus.z + cos * REAR, bus.y)
    bus.y = damp(bus.y, tail + ((nose - tail) * -REAR) / (FRONT - REAR), 9, dt)
    bus.pitch = damp(bus.pitch, Math.atan2(nose - tail, FRONT - REAR) - (braking ? 0.008 : 0), 5, dt)
    // It leans out of a bend, and kneels to the curb while the doors are open.
    bus.roll = damp(bus.roll, bus.open > 0.8 ? -0.028 : (dt > 0 ? turned / dt : 0) * bus.v * 0.006, bus.open > 0 ? 2.2 : 4, dt)
  }

  /**
   * Metres of free road ahead of the bumper, given what else is about: x, z, and how wide a berth it wants from its
   * middle. Looks along the way it will really go, round the bend and in to the curb.
   */
  clear(bus: Bus, others: Iterable<{ x: number; z: number; r: number }>): number {
    const { track } = this
    const n = track.length / 2
    for (let i = 0; i < n; i++) {
      const { x, z } = this.point(bus.at + i * LOOK)
      track[i * 2] = x
      track[i * 2 + 1] = z
    }
    let least = n
    for (const { x, z, r } of others) {
      if (Math.abs(x - bus.x) > 50 || Math.abs(z - bus.z) > 50) continue
      // What is beside the bus is not ahead of it.
      if ((x - bus.x) * Math.sin(bus.heading) - (z - bus.z) * Math.cos(bus.heading) < FRONT) continue
      const reach = (SIDE + r) ** 2
      for (let i = 0; i < least; i++) if ((track[i * 2] - x) ** 2 + (track[i * 2 + 1] - z) ** 2 < reach) least = i
    }
    return least === n ? 99 : least * LOOK - (DOOR + 1.15 - FRONT)
  }

  /** Where it goes, once round, for the map. Flat x, z pairs. */
  way(): number[] {
    const out: number[] = []
    for (let i = 0; i < this.xs.length; i++) out.push(this.xs[i], this.zs[i])
    return out
  }

  /** Metres to the next bus down the line. */
  private gap(bus: Bus): number {
    let least = this.length
    for (const { at } of this.all) if (at > bus.at) least = Math.min(least, at - bus.at)
    return least
  }

  /** Whether it has come to the last stop in town. From there it drives on to Moraga by itself. */
  last(bus: Bus): boolean {
    return bus.next === this.calls.length - 1
  }

  /** At the edge of the map. */
  done(bus: Bus): boolean {
    return bus.at > this.length - 1
  }

  /** Start over at the edge of town, unless another has only just done so. */
  again(bus: Bus): void {
    if (this.all.every((other) => other === bus || other.at > this.length / COUNT / 2)) this.put(bus, 8)
  }

  /** Seconds the doors have been open. */
  standing(bus: Bus): number {
    return bus.open > 0 ? bus.dwell - bus.open : 0
  }

  /** Where the front door is. */
  door(bus: Bus, out = 0): { x: number; z: number } {
    const sin = Math.sin(bus.heading)
    const cos = Math.cos(bus.heading)
    const side = SIDE + out
    return { x: bus.x + sin * DOOR + cos * side, z: bus.z - cos * DOOR + sin * side }
  }

  /** The bus with its doors open right here. */
  boarding(x: number, z: number, y: number, reach: number): Bus | null {
    for (const bus of this.all) {
      if (bus.open < 0.6 || Math.abs(bus.y - y) > 2) continue
      const door = this.door(bus)
      if (Math.hypot(door.x - x, door.z - z) < reach) return bus
    }
    return null
  }

  /** The stop whose sign is this close. */
  stopAt(x: number, z: number, reach: number): Call | null {
    let best: Call | null = null
    let least = reach
    for (const call of this.calls) {
      const d = Math.hypot(call.x - x, call.z - z)
      if (d >= least) continue
      least = d
      best = call
    }
    return best
  }

  /** The next bus to come to a stop, and about how many seconds that will take. */
  due(call: Call): { bus: Bus; seconds: number; left: number } {
    let best: { bus: Bus; seconds: number; left: number } | null = null
    for (const bus of this.all) {
      if (bus.ridden) continue
      const here = bus.open > 0 && this.calls[bus.next] === call
      const left = here ? 0 : (call.at - bus.at + this.length + 1) % (this.length + 1)
      if (best && left >= best.left) continue
      const stops = this.calls.filter(({ at }) => (at - bus.at + this.length + 1) % (this.length + 1) < left - 1).length
      best = { bus, left, seconds: left / 9 + stops * DWELL }
    }
    return best!
  }

  /** Bring the next bus on, so that nobody stands at a stop for long. `hidden` says whether a place is out of sight. */
  hail(call: Call, hidden: (x: number, z: number) => boolean): void {
    const { bus, left } = this.due(call)
    const short = 230
    if (left < short + 60 || call.at < short || bus.open > 0) return
    const { x, z } = this.point(call.at - short)
    if (hidden(bus.x, bus.z) && hidden(x, z)) {
      this.put(bus, call.at - short)
      bus.v = this.limit[Math.floor(bus.at / GRID)]
    }
  }
}
