import * as THREE from 'three'
import type { Road } from './types.ts'
import type { World } from './world.ts'
import { BUSES_SINCE, Buses, type Bus, type BusFile, type Call } from './buses.ts'
import { carLook, Fleet, type CarState } from './cars.ts'
import { Flow, type Hurdle } from './flow.ts'
import { GroundPatches } from './shade.ts'
import { lightAt } from './posts.ts'
import { clamp, damp, hash01, headingFromForward, lerp, wrapAngle } from './math.ts'
import { loadPerson, Person, type Look } from './people.ts'
import { bends, type Bend } from './roads.ts'
import type { Draw } from './sights.ts'

/** `one` when traffic runs one way, which is onward. */
interface Route { pts: Bend[]; cum: number[]; len: number; name: string; width: number; speed: number; walk: boolean; one: boolean }
interface Stop { route: Route; d: number; x: number; z: number }

const CELL = 90
/** What a parked or driven car weighs beside the player's. */
const CAR_MASS = 1.6

/** The same line the other way round. */
function turned(pts: Bend[]): Bend[] {
  return pts.map(({ x, z, lanes }) => ({ x, z, lanes: lanes && [...lanes.slice(2), ...lanes.slice(0, 2)] })).reverse()
}

function measure(pts: Bend[], road: Road): Route | null {
  if (pts.length < 2) return null
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
  const len = cum[cum.length - 1]
  if (len < 12) return null
  const speed = /primary|secondary/.test(road.t) ? 12.5 : /tertiary/.test(road.t) ? 10.5 : 8
  return { pts, cum, len, name: road.n, width: road.w, speed, walk: road.d === 1, one: road.o === 1 }
}

/** Join pieces of the same street end to end, so a car does not reach the end of its road at every corner. */
function chain(roads: Road[]): Route[] {
  const groups = new Map<string, { road: Road; pts: Bend[] }[]>()
  const routes: Route[] = []
  for (const road of roads) {
    if (!road.n) {
      const solo = measure(bends(road), road)
      if (solo) routes.push(solo)
      continue
    }
    // The halves of a divided street stay apart from each other, and from where it runs both ways.
    const key = `${road.n}|${road.o ?? 0}`
    const list = groups.get(key) ?? []
    list.push({ road, pts: bends(road) })
    groups.set(key, list)
  }
  const touch = (a: Bend, b: Bend) => Math.hypot(a.x - b.x, a.z - b.z) < 1.5
  // Two carriageways meet at their ends. Only join pieces that carry straight on.
  const onward = (a: Bend, b: Bend, c: Bend, d: Bend) => {
    const ux = b.x - a.x
    const uz = b.z - a.z
    const vx = d.x - c.x
    const vz = d.z - c.z
    return ux * vx + uz * vz > 0.5 * Math.hypot(ux, uz) * Math.hypot(vx, vz)
  }
  for (const list of groups.values()) {
    const unused = [...list]
    while (unused.length) {
      const first = unused.pop()
      if (!first) break
      let line = first.pts
      for (let grew = true; grew; ) {
        grew = false
        for (let i = 0; i < unused.length; i++) {
          for (const p of first.road.o ? [unused[i].pts] : [unused[i].pts, turned(unused[i].pts)]) {
            const n = line.length
            if (touch(line[n - 1], p[0]) && onward(line[n - 2], line[n - 1], p[0], p[1])) line = line.concat(p.slice(1))
            else if (touch(line[0], p[p.length - 1]) && onward(p[p.length - 2], p[p.length - 1], line[0], line[1])) line = p.slice(0, -1).concat(line)
            else continue
            grew = true
            break
          }
          if (grew) {
            unused.splice(i, 1)
            break
          }
        }
      }
      const route = measure(line, first.road)
      if (route) routes.push(route)
    }
  }
  return routes
}

const spot = { x: 0, z: 0, dx: 0, dz: 1, i: 0, t: 0 }

/** Point and unit direction along a route, and how far it is past which of its points. Returns a shared object. */
function sample(route: Route, d: number): typeof spot {
  const at = clamp(d, 0, route.len)
  let lo = 0
  let hi = route.cum.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (route.cum[mid] <= at) lo = mid
    else hi = mid - 1
  }
  const a = route.pts[lo]
  const b = route.pts[lo + 1]
  const span = route.cum[lo + 1] - route.cum[lo] || 1
  const t = (at - route.cum[lo]) / span
  spot.x = a.x + (b.x - a.x) * t
  spot.z = a.z + (b.z - a.z) * t
  spot.dx = (b.x - a.x) / span
  spot.dz = (b.z - a.z) / span
  spot.i = lo
  spot.t = t
  return spot
}

/** Evenly spaced places along a set of routes, looked up by where you are. */
class Ring {
  private readonly cells = new Map<string, Stop[]>()

  constructor(routes: Route[], step: number) {
    for (const route of routes) {
      for (let d = step / 2; d < route.len; d += step) {
        const p = sample(route, d)
        const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`
        const list = this.cells.get(key) ?? []
        list.push({ route, d, x: p.x, z: p.z })
        this.cells.set(key, list)
      }
    }
  }

  /** Every place whose distance from (x, z) falls between two radii. */
  around(x: number, z: number, near: number, far: number): Stop[] {
    const out: Stop[] = []
    const r = Math.ceil(far / CELL)
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        for (const stop of this.cells.get(`${cx + i},${cz + j}`) ?? []) {
          const d = Math.hypot(stop.x - x, stop.z - z)
          if (d >= near && d <= far) out.push(stop)
        }
      }
    }
    return out
  }
}

/** Anything with a driver who looks where they are going. */
interface Rolling extends CarState {
  v: number
  wait: number
  /** Seconds until the driver looks for a stop sign again. */
  look: number
  /** The stop sign ahead, and the last one it stopped for. */
  sign?: Halt | null
  halted?: Halt | null
}

interface Driver extends Rolling {
  /** Seconds it has not moved. */
  still?: number
  /** Seconds until it looks for a new street to turn up on. */
  rest?: number
  route: Route | null
  d: number
  dir: 1 | -1
  lane: number
  offset: number
  pace: number
  /** A borrowed car on its way back. */
  homeward?: boolean
}

export type Halt = ReturnType<World['halts']>[number]

/** Something moving that may run into cars. */
export interface Mover {
  vx: number
  vz: number
  mass: number
}

export interface Bump {
  dx: number
  dz: number
  hit: boolean
  /** Change of speed for whoever ran into the car. */
  dvx: number
  dvz: number
  /** How fast the two met. */
  force: number
}

/** A car that has been knocked and is sliding to a stop, blinking about it. */
interface Slide {
  vx: number
  vy: number
  vz: number
  turn: number
  rock: number
  /** How the car leaned before it was hit. */
  lean: number
  ground: number
  blink: number
}

/** A borrowed car left somewhere, on its way back to where it was borrowed. */
interface Stray {
  car: CarState
  home: { x: number; z: number } | null
  /** Seconds since it was left. */
  t: number
  driver: Driver | null
}

interface Walker {
  /** Height and speed of a hop out of the way. */
  up: number
  hop: number
  person: Person
  route: Route | null
  /** The bus stop they are waiting at. */
  stop: Call | null
  /** Seconds they have been out of sight, on the bus. */
  gone: number
  d: number
  dir: 1 | -1
  side: number
  /** Metres right of the route line, now and where the sidewalk is. */
  offset: number
  keep: number
  /** Seconds until they look for the sidewalk again. */
  look: number
  /** Seconds something solid has been in their way. */
  held: number
  x: number
  y: number
  z: number
  heading: number
  v: number
  pace: number
  phase: number
}

const LOOKS: { model: string; look: Look }[] = [
  { model: 'ana', look: { hair: 0x1c1512, shirt: 0x7c2f3a, pants: 0x33445c } },
  { model: 'ben', look: { hair: 0x4a3524, shirt: 0x6b8290, pants: 0x3d4a5e } },
  { model: 'cole', look: { hair: 0x100d0c, shirt: 0xc3bcab, pants: 0x4b4436 } },
  { model: 'dee', look: { hair: 0xb8b0a6, shirt: 0x47645c, pants: 0xb4a98f } },
  { model: 'eli', look: { hair: 0xa8a39a, shirt: 0x34506b, pants: 0x9c8f73 } },
  { model: 'ana', look: { skin: 0xa06a4a, hair: 0x14100e, shirt: 0xc9a24b, pants: 0x2a2d34 } },
  { model: 'ben', look: { skin: 0xbd8765, hair: 0x18120e, shirt: 0xd8d4c8, pants: 0x26303f } },
  { model: 'cole', look: { skin: 0x7d5138, hair: 0x100d0c, shirt: 0x3f5a48, pants: 0x6e6450 } },
  { model: 'dee', look: { skin: 0xb27c5c, hair: 0x33261f, shirt: 0x8a4a5c, pants: 0x3a3f48 } },
  { model: 'eli', look: { skin: 0x99684c, hair: 0x4e4843, shirt: 0xa24c38, pants: 0x59606a } },
]

/** Cars and people on the streets around you. Whoever falls behind comes back somewhere ahead. */
export class Traffic {
  private readonly fleet: Fleet
  /** Add your own patches before `update`. It draws them with the rest. */
  readonly shade: GroundPatches
  readonly glow: GroundPatches
  private readonly world: World
  private readonly drivers: Driver[] = []
  private readonly walkers: Walker[] = []
  private readonly driving: Ring
  private readonly walking: Ring
  private readonly paths: Ring
  private year = 2026
  /** Time of day, for how busy the freeway is. */
  hour = 12
  private seed = 1
  private quota = { cars: 22, people: 12 }
  private camera: THREE.Camera
  private birds: { mesh: THREE.Group; ang: number; rad: number; y: number; cx: number; cz: number; rate: number }[] = []
  private ducks: { mesh: THREE.Group; ang: number; rad: number; scare: number }[] = []
  private duckCenter = new THREE.Vector3()
  /** Called when a driver leans on the horn. */
  onHorn: ((distance: number) => void) | null = null
  /** Called when a knocked car starts to blink and chirp. */
  onChirp: ((distance: number) => void) | null = null
  /** Called when a borrowed car sets off for home on its own. */
  onHome: (() => void) | null = null
  private readonly slides = new Map<CarState, Slide>()
  private readonly strays: Stray[] = []
  /** Spaces whose cars are out on loan. */
  private readonly empty: { x: number; z: number }[] = []
  private readonly flow: Flow | null
  /** Route 6, once its line is known. */
  private line: Buses | null = null
  /** Called when a bus near here opens its doors, or shuts them and pulls out. */
  onDoors: ((bus: Bus, open: boolean, distance: number) => void) | null = null
  private time = 0
  /** The player has only just turned up here. */
  private fresh = true
  /** Seconds somebody on foot has stood at a bus stop. */
  private stood = 0

  constructor(scene: THREE.Scene, roads: Road[], world: World, lake: { x: number; z: number }, camera: THREE.Camera, base: string) {
    this.world = world
    this.camera = camera
    this.shade = new GroundPatches(scene, 'shade')
    this.glow = new GroundPatches(scene, 'glow')
    this.fleet = new Fleet(scene, base, this.shade, this.glow)
    this.flow = world.freeway ? new Flow(world.freeway) : null
    if (this.flow) this.flow.onHorn = (distance) => this.onHorn?.(distance)
    const drive = chain(roads.filter((r) => r.d === 0 && r.b === 0 && r.w >= 6 && /primary|secondary|tertiary|residential|unclassified/.test(r.t)))
    this.driving = new Ring(drive.filter((route) => route.len > 60), 24)
    this.walking = new Ring(drive.filter((route) => /boulevard|plaza|moraga|oak hill|first|lafayette circle|dewing|brown|school|golden gate/i.test(route.name)), 14)
    this.paths = new Ring(chain(roads.filter((r) => r.d === 1 && r.p.length > 12)), 18)
    for (let i = 0; i < this.quota.cars; i++) {
      this.drivers.push({
        ...carLook(i + 1, this.year), x: 0, y: -500, z: 0, heading: 0, pitch: 0, roll: 0, spin: 0, steer: 0, brake: 0,
        route: null, d: 0, dir: 1, lane: 0, offset: 0, v: 0, pace: 0.86 + hash01(i * 7) * 0.24, wait: 0, look: 0,
      })
    }
    LOOKS.concat(LOOKS.slice(0, 2)).forEach(({ model, look }, i) => {
      void loadPerson(base, model)
        .then((template) => {
          const person = new Person(template, look)
          person.root.scale.setScalar(0.96 + hash01(i * 5) * 0.08)
          person.root.visible = false
          scene.add(person.root)
          this.walkers.push({ person, route: null, stop: null, gone: 0, d: 0, dir: 1, side: 1, offset: 0, keep: 0, look: 0, held: 0, up: 0, hop: 0, x: 0, y: 0, z: 0, heading: 0, v: 0, pace: 1.15 + hash01(i * 11) * 0.4, phase: i * 1.3 })
        })
        .catch((err) => console.warn('person unavailable', model, err))
    })
    this.addBirds(scene, world, lake)
  }

  /** Fewer neighbours on a small device. */
  setQuality(tier: 'low' | 'medium' | 'high'): void {
    this.quota = tier === 'high' ? { cars: 22, people: 12 } : tier === 'medium' ? { cars: 15, people: 8 } : { cars: 9, people: 5 }
    this.fleet.setQuality(tier)
    this.flow?.setQuality(tier)
  }

  /** The buses of today. None in years that had none. */
  get buses(): Buses | null {
    return this.year >= BUSES_SINCE ? this.line : null
  }

  runBuses(file: BusFile, stops: ConstructorParameters<typeof Buses>[1]): void {
    const line = new Buses(file, stops, this.world)
    const far = (bus: Bus) => Math.hypot(bus.x - this.eye.x, bus.z - this.eye.z)
    line.onOpen = (bus, call) => {
      this.onDoors?.(bus, true, far(bus))
      this.letOff(bus, call)
    }
    line.onLeave = (bus) => this.onDoors?.(bus, false, far(bus))
    this.line = line
  }

  setYear(year: number): void {
    this.year = year
    this.flow?.setYear(year)
    this.drivers.forEach((car, i) => Object.assign(car, carLook(i + 1, year)))
    for (const car of this.world.parked()) Object.assign(car, carLook(car.x * 0.37 + car.z, year))
  }

  /** People, moving cars and ducks near enough to turn a head. */
  sights(x: number, z: number, into: Draw[]): void {
    const near = (at: { x: number; z: number }, reach: number) => Math.hypot(at.x - x, at.z - z) < reach
    for (const walker of this.walkers) if (walker.person.root.visible && near(walker, 11)) into.push({ at: walker, lift: 1.5, pull: 1.4, reach: 11, mood: 'warm' })
    for (const car of this.drivers) if (car.v > 2 && near(car, 24)) into.push({ at: car, lift: 1, pull: Math.min(1.6, car.v / 8), reach: 24 })
    for (const { mesh } of this.ducks) if (mesh.visible && near(mesh.position, 16)) into.push({ at: mesh.position, lift: 0.1, pull: 1.3, reach: 16, mood: 'warm' })
  }

  honk(x: number, z: number): void {
    if (Math.hypot(x - this.duckCenter.x, z - this.duckCenter.z) < 80) for (const duck of this.ducks) duck.scare = 1
    // A driver stuck behind you hears it and holds a little longer.
    for (const car of this.drivers) if (Math.hypot(car.x - x, car.z - z) < 14) car.wait = Math.max(car.wait, 0.6)
  }

  /**
   * Push a circle out of any car it overlaps. With a `mover` the two trade speed, and the car
   * slides away as far as the blow was hard. Returns the push, and what the blow does to the mover.
   */
  collide(x: number, z: number, y: number, radius: number, mover: Mover | null = null): Bump {
    const out: Bump = { dx: 0, dz: 0, hit: false, dvx: 0, dvz: 0, force: 0 }
    const test = (car: CarState) => {
      const ox = x + out.dx - car.x
      const oz = z + out.dz - car.z
      if (Math.abs(y - car.y) > 1.35) return false
      const sin = Math.sin(car.heading)
      const cos = Math.cos(car.heading)
      const along = ox * sin - oz * cos
      const across = ox * cos + oz * sin
      const [long, wide] = this.fleet.half(car.kind)
      const halfL = long + radius
      const halfW = wide + radius
      if (Math.abs(along) > halfL || Math.abs(across) > halfW) return false
      const outL = halfL - Math.abs(along)
      const outW = halfW - Math.abs(across)
      let nx: number
      let nz: number
      const deep = Math.min(outL, outW)
      if (outW < outL) {
        const s = Math.sign(across) || 1
        nx = cos * s
        nz = sin * s
      } else {
        const s = Math.sign(along) || 1
        nx = sin * s
        nz = -cos * s
      }
      out.dx += nx * deep
      out.dz += nz * deep
      out.hit = true
      if (!mover) return true
      const slide = this.slides.get(car)
      const into = -((mover.vx + out.dvx - (slide?.vx ?? 0)) * nx + (mover.vz + out.dvz - (slide?.vz ?? 0)) * nz)
      if (into <= 0.3) return true
      const heavy = car.kind === 'bus'
      const share = mover.mass / (mover.mass + (heavy ? 9 : CAR_MASS))
      out.dvx += nx * into * 1.25 * (1 - share)
      out.dvz += nz * into * 1.25 * (1 - share)
      out.force = Math.max(out.force, into)
      // Too light a touch to shift a parked car. Nothing shifts a bus.
      if (heavy || into * share < 1.2) return true
      const push = into * 1.25 * share
      this.knock(car, -nx * push, -nz * push, clamp((oz * nx - ox * nz) * 0.6, -1, 1) * push * 0.2, Math.min(2.2, push * 0.13))
      return true
    }
    for (const car of this.standing(x, z, 6)) test(car)
    for (const car of this.moving(x, z, 6)) {
      if (!test(car)) continue
      car.v = 0
      car.wait = 1.4
    }
    return out
  }

  /** Set a car sliding. */
  private knock(car: CarState, vx: number, vz: number, turn: number, up: number): void {
    const slide = this.slides.get(car) ?? { vx: 0, vy: 0, vz: 0, turn: 0, rock: 0, lean: car.roll, ground: car.y, blink: 0 }
    slide.vx += vx
    slide.vz += vz
    slide.vy = Math.max(slide.vy, up)
    slide.turn = clamp(slide.turn + turn, -2.5, 2.5)
    slide.rock = Math.min(1, slide.rock + Math.hypot(vx, vz) * 0.12 + up * 0.15)
    if (slide.blink <= 0) {
      slide.blink = 2.6
      this.onChirp?.(Math.hypot(car.x - this.eye.x, car.z - this.eye.z))
    }
    this.slides.set(car, slide)
  }

  /** A thump on the ground makes every car nearby jump. */
  quake(x: number, z: number, reach: number, power: number): void {
    for (const car of [...this.standing(x, z, reach), ...this.moving(x, z, reach)]) {
      const d = Math.hypot(car.x - x, car.z - z)
      if (d > reach || car.kind === 'bus') continue
      const k = 1 - d / reach
      this.knock(car, ((car.x - x) / (d || 1)) * k * power * 0.3, ((car.z - z) / (d || 1)) * k * power * 0.3, 0, power * (0.35 + k * 0.65))
    }
  }

  private slideCars(dt: number): void {
    for (const [car, slide] of this.slides) {
      const v = Math.hypot(slide.vx, slide.vz)
      const keep = v > 0 ? Math.max(0, v - 8.5 * dt) / v : 0
      slide.vx *= keep
      slide.vz *= keep
      slide.turn *= Math.exp(-3.5 * dt)
      car.heading += slide.turn * dt
      if (v > 0.02) {
        const at = this.world.blockers.resolve(car.x + slide.vx * dt, car.z + slide.vz * dt, 1.05, car.y)
        if (at.hit) slide.vx = slide.vz = 0
        if (!this.world.isDeep(at.x, at.z)) {
          car.x = at.x
          car.z = at.z
        }
      }
      slide.ground = this.world.surface(car.x, car.z, slide.ground)
      slide.vy -= 13 * dt
      car.y += slide.vy * dt
      if (car.y < slide.ground) {
        car.y = slide.ground
        slide.rock = Math.min(1, slide.rock + Math.max(0, -slide.vy - 1) * 0.08)
        slide.vy = slide.vy < -1.6 ? -slide.vy * 0.28 : 0
      }
      slide.rock *= Math.exp(-1.7 * dt)
      slide.blink -= dt
      car.roll = slide.lean + Math.sin(slide.blink * 15) * slide.rock * 0.07
      if (slide.blink > 0) car.brake = Math.sin(slide.blink * 14) > 0 ? 1 : 0
      else if (v < 0.05 && slide.rock < 0.03 && slide.vy === 0) {
        car.brake = 0
        car.roll = slide.lean
        this.slides.delete(car)
      }
    }
  }

  /** The nearest car somebody on foot could borrow: parked, or stopped in the street. */
  reachable(x: number, z: number, y: number, reach: number): CarState | null {
    let best: CarState | null = null
    let near = reach
    const test = (car: CarState) => {
      if (Math.abs(car.x - x) > 9 || Math.abs(car.z - z) > 9 || Math.abs(car.y - y) > 2) return
      const sin = Math.sin(car.heading)
      const cos = Math.cos(car.heading)
      const along = Math.abs((x - car.x) * sin - (z - car.z) * cos)
      const across = Math.abs((x - car.x) * cos + (z - car.z) * sin)
      const [long, wide] = this.fleet.half(car.kind)
      const d = Math.hypot(Math.max(0, along - long), Math.max(0, across - wide))
      if (d >= near) return
      near = d
      best = car
    }
    for (const car of this.standing(x, z, 10)) test(car)
    for (const car of this.moving(x, z, 10)) if (!('homeward' in car && car.homeward) && car.v < 1.5) test(car)
    return best
  }

  /** Take a car off the street. Says where it lives, if it has a space of its own. */
  lend(car: CarState): { home: { x: number; z: number } | null; driven: boolean } {
    this.slides.delete(car)
    const stray = this.strays.findIndex((it) => it.car === car)
    if (stray >= 0) {
      const [{ home }] = this.strays.splice(stray, 1)
      return { home, driven: false }
    }
    if (this.flow?.has(car)) {
      this.flow.release(car)
      return { home: null, driven: true }
    }
    const bus = this.buses?.all.find((it) => it === car)
    if (bus && this.line) {
      // The next one along is a good way off.
      this.line.put(bus, (bus.at + this.line.length / 2) % this.line.length)
      return { home: null, driven: true }
    }
    const driver = this.drivers.find((it) => it === car)
    if (driver) {
      driver.route = null
      // It is somebody else's car from here on.
      Object.assign(driver, carLook(this.seed++ * 7, this.year), { x: 0, y: -500, z: 0 })
      return { home: null, driven: true }
    }
    const home = { x: car.x, z: car.z }
    this.empty.push(home)
    return { home, driven: false }
  }

  /** Leave a borrowed car here. After a while it drives itself home. */
  leave(car: CarState, home: { x: number; z: number } | null): void {
    this.strays.push({ car, home, t: 0, driver: null })
  }

  private sendHome(dt: number, px: number, pz: number): void {
    for (const stray of [...this.strays]) {
      const { car } = stray
      const far = Math.hypot(car.x - px, car.z - pz)
      stray.t += dt
      if (stray.driver) {
        if (stray.driver.route) continue
      } else if (stray.t < 12 || far < 12) continue
      else {
        // Not the street that runs under the bridge it was left on.
        const lane = this.driving.around(car.x, car.z, 0, 34).filter((at) => Math.abs(this.world.surface(at.x, at.z, null) - car.y) < 2.5).sort((a, b) => Math.hypot(a.x - car.x, a.z - car.z) - Math.hypot(b.x - car.x, b.z - car.z))[0]
        if (lane) {
          const p = sample(lane.route, lane.d)
          const along: 1 | -1 = Math.sin(car.heading) * p.dx - Math.cos(car.heading) * p.dz >= 0 ? 1 : -1
          const dir: 1 | -1 = lane.route.one ? 1 : along
          const offset = this.laneAt(lane.route, lane.d, dir, 1)
          stray.driver = Object.assign(car, { route: lane.route, d: lane.d, dir, lane: 1, offset, v: 0, pace: 0.95, wait: 1.1, look: 0, homeward: true })
          this.drivers.push(stray.driver)
          this.onHome?.()
          continue
        }
        if (far < 80) continue
      }
      this.strays.splice(this.strays.indexOf(stray), 1)
      this.slides.delete(car)
      if (stray.driver) this.drivers.splice(this.drivers.indexOf(stray.driver), 1)
      if (stray.home) this.back.push(stray.home)
    }
    // Its space fills again while nobody is looking.
    for (const home of [...this.back]) {
      if (Math.hypot(home.x - px, home.z - pz) < 90) continue
      this.back.splice(this.back.indexOf(home), 1)
      this.empty.splice(this.empty.indexOf(home), 1)
    }
  }

  private readonly back: { x: number; z: number }[] = []
  private readonly eye = { x: 0, z: 0 }

  /** Every car with somebody at the wheel, within about `reach` of a spot. */
  private *moving(x: number, z: number, reach: number): Iterable<CarState & { v: number; wait: number }> {
    for (const car of this.drivers) if (car.route && Math.abs(car.x - x) < reach && Math.abs(car.z - z) < reach) yield car
    // A bus reaches some way from its middle.
    for (const bus of this.buses?.all ?? []) if (!bus.ridden && Math.abs(bus.x - x) < reach + 5 && Math.abs(bus.z - z) < reach + 5) yield bus
    if (this.flow) yield* this.flow.near(x, z, reach)
  }

  /** Every car nobody is driving, within about `reach` of a spot. */
  private *standing(x: number, z: number, reach: number): Iterable<CarState> {
    for (const car of this.world.parked(x, z, reach)) if (!this.empty.length || !this.empty.some((at) => Math.abs(at.x - car.x) < 0.6 && Math.abs(at.z - car.z) < 0.6)) yield car
    for (const stray of this.strays) if (!stray.driver) yield stray.car
  }

  update(dt: number, time: number, px: number, pz: number, py: number, onFoot: boolean, player: Mover): void {
    // Set down somewhere new, there is no telling what was already on the street.
    this.fresh = Math.hypot(px - this.eye.x, pz - this.eye.z) > 60
    this.eye.x = px
    this.eye.z = pz
    this.time = time
    this.sendHome(dt, px, pz)
    this.updateCars(dt, time, px, pz, py, onFoot)
    this.updateBuses(dt, px, pz, py, onFoot, player)
    this.updateFlow(dt, px, pz, py, player)
    this.slideCars(dt)
    this.updatePeople(dt, px, pz, py, player)
    this.updateBirds(dt)
    this.hold()
  }

  private updateFlow(dt: number, px: number, pz: number, py: number, player: Mover): void {
    if (!this.flow) return
    if (!this.world.freewayOpen) {
      this.flow.clear()
      return
    }
    const hurdles: Hurdle[] = [{ x: px, y: py, z: pz, vx: player.vx, vz: player.vz }]
    for (const { car, driver } of this.strays) if (!driver) hurdles.push({ x: car.x, y: car.y, z: car.z, vx: 0, vz: 0 })
    this.flow.update(dt, this.hour, this.eye, hurdles, (car) => this.slides.has(car))
  }

  /** Keep the street dressed while nothing is moving, as on the title screen. */
  hold(): void {
    this.fleet.draw(this.everyCar(), this.camera)
    this.shade.flush()
    this.glow.flush()
  }

  private *everyCar(): Iterable<CarState> {
    for (const car of this.drivers) if (car.route) yield car
    if (this.buses) yield* this.buses.all
    if (this.flow) yield* this.flow
    const { x, z } = this.camera.position
    yield* this.standing(x, z, this.fleet.range)
  }

  /** Middle of a lane, right of the route line in the direction of travel. `lane` 0 is the left one and 1 the right one. */
  private laneAt(route: Route, d: number, dir: 1 | -1, lane: number): number {
    const { i, t } = sample(route, d)
    const [a, b] = [route.pts[i].lanes, route.pts[i + 1].lanes]
    const k = (dir > 0 ? 0 : 2) + lane
    if (a && b && k < a.length) return lerp(a[k], b[k], t)
    if (route.one) return route.width > 6.4 ? (lane - 0.5) * 3.2 : 0
    return Math.min(3.1, Math.max(1.55, route.width * 0.25))
  }

  private place(car: Driver, px: number, pz: number): boolean {
    const choices = this.driving.around(px, pz, this.fresh ? 25 : 70, 250)
    if (!choices.length) return false
    for (let tries = 0; tries < 10; tries++) {
      const pick = choices[Math.floor(hash01(this.seed++ * 31) * choices.length) % choices.length]
      // The boulevard carries most of the traffic.
      if (pick.route.speed < 12 && hash01(this.seed++ * 17) > 0.45) continue
      const dir = hash01(this.seed++ * 13) > 0.5 ? 1 : -1
      const lane = hash01(this.seed++ * 19) > 0.5 ? 1 : 0
      const way = pick.route.one ? 1 : dir
      const offset = this.laneAt(pick.route, pick.d, way, lane)
      const p = sample(pick.route, pick.d)
      const x = p.x - p.dz * way * offset
      const z = p.z + p.dx * way * offset
      if (this.drivers.some((other) => other !== car && other.route && Math.hypot(other.x - x, other.z - z) < 14)) continue
      if (!this.fresh && this.inSight(x, z)) continue
      Object.assign(car, { route: pick.route, d: pick.d, dir: way, lane, offset, x, z, heading: headingFromForward(p.dx * way, p.dz * way), v: pick.route.speed * 0.7, wait: 0, steer: 0, look: 0 })
      car.y = this.world.surface(x, z, null)
      return true
    }
    return false
  }

  /** Whether the way from a car into another street is clear of medians and islands. */
  private open(car: Driver, stop: Stop, dir: 1 | -1, lane: number): boolean {
    const d = clamp(stop.d + dir * 6, 0, stop.route.len)
    const offset = this.laneAt(stop.route, d, dir, lane)
    const p = sample(stop.route, d)
    const [dx, dz] = [p.x - p.dz * dir * offset - car.x, p.z + p.dx * dir * offset - car.z]
    const steps = Math.ceil(Math.hypot(dx, dz))
    for (let k = 1; k <= steps; k++) if (this.world.planted(car.x + (dx * k) / steps, car.z + (dz * k) / steps)) return false
    return true
  }

  /** Carry on to a street that starts where this one ends. */
  private turnOff(car: Driver): boolean {
    const fx = Math.sin(car.heading)
    const fz = -Math.cos(car.heading)
    const options: { stop: Stop; dir: 1 | -1; lane: number }[] = []
    for (const stop of this.driving.around(car.x + fx * 12, car.z + fz * 12, 0, 30)) {
      if (stop.route === car.route) continue
      const p = sample(stop.route, stop.d)
      for (const dir of [1, -1] as const) {
        const ahead = (stop.x - car.x) * fx + (stop.z - car.z) * fz
        if (ahead <= 4 || (p.dx * fx + p.dz * fz) * dir <= -0.2 || (dir < 0 && stop.route.one)) continue
        // A right turn ends in the right lane, and a left turn in the left one.
        const swing = (fx * p.dz - fz * p.dx) * dir
        const lane = Math.abs(swing) < 0.5 ? car.lane : swing > 0 ? 1 : 0
        if (this.open(car, stop, dir, lane)) options.push({ stop, dir, lane })
      }
    }
    if (!options.length) return false
    // The same street carries on where it splits in two, or the halves come together again.
    const on = options.filter(({ stop }) => car.route?.name && stop.route.name === car.route.name)
    if (on.length) options.splice(0, options.length, ...on)
    const { stop, dir, lane } = options[Math.floor(hash01(this.seed++ * 23) * options.length) % options.length]
    car.route = stop.route
    car.d = stop.d
    car.dir = dir
    car.lane = lane
    return true
  }

  private updateCars(dt: number, time: number, px: number, pz: number, py: number, onFoot: boolean): void {
    const rushed = this.buses?.all.find((bus) => bus.ridden && bus.hurry > 0.2)
    this.drivers.forEach((car, index) => {
      const extra = car.homeward === true
      if (index >= this.quota.cars && !extra) {
        car.route = null
        return
      }
      const range = Math.hypot(car.x - px, car.z - pz)
      if (extra && (!car.route || range > 190)) {
        car.route = null
        return
      }
      // A knot that won't come undone does so while nobody is looking.
      car.still = car.v < 0.1 ? (car.still ?? 0) + dt : 0
      if (car.still > 35 && !extra && this.unseen(car.x, car.z)) {
        car.route = null
        car.still = 0
      }
      if (!car.route || range > 290) {
        car.route = null
        car.rest = this.fresh ? 0 : (car.rest ?? 0) - dt
        // Try now and then, rather than with every frame.
        if (car.rest <= 0 && !this.place(car, px, pz)) car.rest = 0.3 + (index % 5) * 0.08
        return
      }
      const route = car.route
      if ((car.dir > 0 ? route.len - car.d : car.d) < 9 && !this.turnOff(car)) {
        if (route.one || !this.inSight(car.x, car.z)) {
          car.route = null
          return
        }
        car.dir = car.dir > 0 ? -1 : 1
      }
      const fx = Math.sin(car.heading)
      const fz = -Math.cos(car.heading)
      car.look -= dt
      if (car.look <= 0) {
        car.look = 0.4
        car.sign = this.signAhead(car, fx, fz)
      }
      let limit = route.speed * car.pace * (this.year < 1970 ? 0.8 : 1)
      // Nobody dawdles in front of a bus in a hurry.
      if (rushed && range < 70 && Math.sin(rushed.heading) * (car.x - rushed.x) - Math.cos(rushed.heading) * (car.z - rushed.z) > 0) limit *= 1 + rushed.hurry * 0.7
      // Slow for the bend ahead.
      const far = sample(route, car.d + car.dir * (10 + car.v))
      limit *= 1 - 0.68 * Math.min(1, Math.abs(wrapAngle(headingFromForward(far.dx * car.dir, far.dz * car.dir) - car.heading)) / 1.2)
      const clear = this.clearAhead(car, fx, fz, px, pz, py, onFoot)
      limit = Math.min(limit, Math.max(0, (clear - 6.5) * 0.75))
      const light = this.redAhead(car, fx, fz, time)
      limit = Math.min(limit, Math.max(0, (light - 7.5) * 0.7))
      if (limit < 0.25) limit = 0
      if (car.wait > 0) {
        car.wait -= dt
        limit = 0
      }
      const braking = limit < car.v - 0.4
      car.v = braking ? Math.max(limit, car.v - 7.5 * dt) : damp(car.v, limit, 1.1, dt)
      if (car.v < 0.05) car.v = 0
      car.brake = damp(car.brake, braking || car.v < 0.3 ? 1 : 0, 10, dt)

      // Steer for a point down the lane, so corners come out as curves.
      car.d += car.dir * car.v * dt
      const reach = 5.5 + car.v * 0.45
      car.offset = this.laneAt(route, car.d + car.dir * reach, car.dir, car.lane)
      const aim = sample(route, car.d + car.dir * reach)
      const tx = aim.x - aim.dz * car.dir * car.offset - car.x
      const tz = aim.z + aim.dx * car.dir * car.offset - car.z
      const turn = wrapAngle(headingFromForward(tx, tz) - car.heading)
      const rate = clamp(turn * 1.9, -1, 1) * Math.min(1, car.v / 3)
      car.heading += rate * dt
      car.steer = damp(car.steer, clamp(turn * 1.1, -0.5, 0.5), 8, dt)
      car.x += Math.sin(car.heading) * car.v * dt
      car.z -= Math.cos(car.heading) * car.v * dt
      // Do not let the car fall behind its own place on the route.
      const here = sample(route, car.d)
      const lag = (here.x - car.x) * here.dx * car.dir + (here.z - car.z) * here.dz * car.dir
      if (lag > 5) car.d -= car.dir * (lag - 5) * Math.min(1, dt * 3)
      if (range < 160) {
        const nose = this.world.surface(car.x + fx * 1.4, car.z + fz * 1.4, car.y)
        const tail = this.world.surface(car.x - fx * 1.4, car.z - fz * 1.4, car.y)
        car.y = damp(car.y, (nose + tail) / 2, 9, dt)
        car.pitch = damp(car.pitch, Math.atan2(nose - tail, 2.8) - (braking ? 0.014 : 0), 6, dt)
      } else car.y = this.world.height.sample(car.x, car.z) + 0.1
      car.roll = damp(car.roll, rate * car.v * 0.006, 5, dt)
      car.spin = (car.spin + (car.v * dt) / 0.34) % (Math.PI * 2)
    })
  }

  private updateBuses(dt: number, px: number, pz: number, py: number, onFoot: boolean, player: Mover): void {
    const { buses } = this
    if (!buses) return
    const stop = onFoot && Math.hypot(player.vx, player.vz) < 1 ? buses.stopAt(px, pz, 6) : null
    // It pulls up right beside somebody who waits at the curb.
    const room = stop ? 0.2 : onFoot ? 0.7 : 1
    for (const bus of buses.all) {
      if (bus.ridden) continue
      this.driveBus(bus, dt, { x: px, y: py, z: pz, r: room })
      if (buses.done(bus) && this.unseen(bus.x, bus.z)) buses.again(bus)
    }
    this.stood = stop ? this.stood + dt : 0
    if (stop && this.stood > 2) buses.hail(stop, (x, z) => this.unseen(x, z))
  }

  /** Take one bus a moment further. `player` is whoever might stand in its way. */
  driveBus(bus: Bus, dt: number, player: { x: number; y: number; z: number; r: number } | null): void {
    const { buses } = this
    if (!buses) return
    const near = Math.hypot(bus.x - this.eye.x, bus.z - this.eye.z) < 280
    let clear = 99
    if (near) {
      const fx = Math.sin(bus.heading)
      const fz = -Math.cos(bus.heading)
      bus.look -= dt
      if (bus.look <= 0) {
        bus.look = 0.4
        bus.sign = this.signAhead(bus, fx, fz)
      }
      const nose = this.fleet.half(bus.kind)[0] - 2.3
      clear = Math.min(buses.clear(bus, this.inTheWay(bus, fx, fz, player)), this.redAhead(bus, fx, fz, this.time, nose) - 7.3 - nose)
    }
    buses.step(bus, dt, clear, near)
  }

  /** Everything a bus must not run into, with the room each wants. */
  private *inTheWay(bus: Bus, fx: number, fz: number, player: { x: number; y: number; z: number; r: number } | null): Iterable<{ x: number; z: number; r: number }> {
    for (const car of this.moving(bus.x, bus.z, 46)) {
      if (car === bus || Math.abs(car.y - bus.y) > 3) continue
      const cx = Math.sin(car.heading)
      const cz = -Math.cos(car.heading)
      // Oncoming cars are in their own lane, and one alongside is not ahead.
      if (cx * fx + cz * fz < -0.5 || (car.x - bus.x) * fx + (car.z - bus.z) * fz < 1) continue
      const [long] = this.fleet.half(car.kind)
      const end = long - 0.9
      yield { x: car.x - cx * end, z: car.z - cz * end, r: 0.95 }
      yield { x: car.x + cx * end, z: car.z + cz * end, r: 0.95 }
    }
    for (const { car, driver } of this.strays) if (!driver && Math.abs(car.y - bus.y) < 3) yield { x: car.x, z: car.z, r: 1.2 }
    for (const walker of this.walkers) if (walker.route && Math.abs(walker.y - bus.y) < 3) yield { x: walker.x, z: walker.z, r: 0.6 }
    if (player && Math.abs(player.y - bus.y) < 3) yield player
  }

  /** Whether the player would miss something coming or going there. */
  private unseen(x: number, z: number): boolean {
    const { position } = this.camera
    const dx = x - position.x
    const dz = z - position.z
    const d = Math.hypot(dx, dz)
    if (d > 320 || d < 40) return d > 320
    this.camera.getWorldDirection(this.gaze)
    return (dx * this.gaze.x + dz * this.gaze.z) / (d * (Math.hypot(this.gaze.x, this.gaze.z) || 1)) < 0.25
  }

  private readonly gaze = new THREE.Vector3()

  /** Whether a car at a spot would show: near enough to be drawn, in front of the lens, and not behind a building or a hill. */
  private inSight(x: number, z: number): boolean {
    const { position } = this.camera
    const d = Math.hypot(x - position.x, z - position.z)
    if (d > this.fleet.range || this.unseen(x, z)) return false
    const { blockers, height } = this.world
    const top = height.sample(x, z) + 1.4
    for (let far = 9; far < d - 4; far += 6) {
      const k = far / d
      const [u, v, y] = [position.x + (x - position.x) * k, position.z + (z - position.z) * k, position.y + (top - position.y) * k]
      if (height.sample(u, v) > y || (blockers.roofAt(u, v) ?? -Infinity) > y) return false
    }
    return true
  }

  /** Metres to whatever is in the way: another car, or you. */
  private clearAhead(car: Driver, fx: number, fz: number, px: number, pz: number, py: number, onFoot: boolean): number {
    let clear = 60
    const check = (x: number, z: number, half: number, length: number) => {
      const ahead = (x - car.x) * fx + (z - car.z) * fz
      if (ahead < 0.5 || ahead > 34) return
      const across = Math.abs((x - car.x) * -fz + (z - car.z) * fx)
      if (across < half) clear = Math.min(clear, ahead - length)
    }
    for (const other of this.drivers) {
      if (other === car || !other.route) continue
      // Oncoming cars are in their own lane.
      const [ox, oz] = [Math.sin(other.heading), -Math.cos(other.heading)]
      if (ox * fx + oz * fz < -0.3) continue
      // Side by side in one lane, as where two streets merge: whichever is further back lets the other go.
      const [dx, dz] = [other.x - car.x, other.z - car.z]
      const ahead = dx * fx + dz * fz
      if (Math.abs(ahead) < 5 && Math.abs(dz * fx - dx * fz) < 2.4) {
        if (ahead > -dx * ox - dz * oz) clear = 0
      } else check(other.x, other.z, 1.75, 1.5)
    }
    for (const bus of this.buses?.all ?? []) {
      if (Math.sin(bus.heading) * fx - Math.cos(bus.heading) * fz < -0.3 || Math.abs(bus.y - car.y) > 3) continue
      check(bus.x, bus.z, 2.15, 5.3)
      // One that is turning across the road is in the way with its tail as well.
      check(bus.x - Math.sin(bus.heading) * 4, bus.z + Math.cos(bus.heading) * 4, 2.15, 1.6)
    }
    if (Math.abs(py - car.y) < 3) {
      const before = clear
      check(px, pz, onFoot ? 1.9 : 2, onFoot ? -0.5 : 1.5)
      if (clear < before && clear < 7 && car.v < 0.4 && hash01(this.seed++ * 3) > 0.998) this.onHorn?.(clear)
    }
    for (const walker of this.walkers) if (walker.route) check(walker.x, walker.z, 1.5, 0)
    return clear
  }

  /** Metres to a line this car has to stop at. `nose` is how much farther its bumper is from its middle than a car's. */
  private redAhead(car: Rolling, fx: number, fz: number, time: number, nose = 0): number {
    let clear = 80
    for (const light of this.world.signals()) {
      if (light.dx * fx + light.dz * fz < 0.7) continue
      const ahead = (light.x - car.x) * fx + (light.z - car.z) * fz
      // Once over the line, clear the junction.
      if (ahead < 1.2 + nose || ahead > 46 + nose || Math.abs((light.x - car.x) * -fz + (light.z - car.z) * fx) > 7) continue
      const now = lightAt(light, time)
      // Too close to pull up for a yellow.
      if (now === 'go' || (now === 'slow' && ahead < 4 + nose * 2 + car.v * (nose ? 2 : 1.2))) continue
      clear = Math.min(clear, ahead + 5)
    }
    // Stop signs stand to the right of the lane, level with the line.
    if (car.sign && car.sign !== car.halted) {
      const ahead = (car.sign.x - car.x) * fx + (car.sign.z - car.z) * fz
      if (ahead < -1 || ahead > 60) car.sign = null
      else {
        clear = Math.min(clear, ahead + 5)
        if (car.v < 0.4 && ahead < 5 + nose * 1.5) {
          car.halted = car.sign
          car.wait = 0.7 + hash01(this.seed++ * 7) * 0.9
        }
      }
    }
    return clear
  }

  /** The next stop sign this car will come to. */
  private signAhead(car: Rolling, fx: number, fz: number): Halt | null {
    let best: Halt | null = null
    let least = 45
    for (const sign of this.world.halts()) {
      if (Math.abs(sign.x - car.x) > 45 || Math.abs(sign.z - car.z) > 45 || sign.dx * fx + sign.dz * fz < 0.8) continue
      const ahead = (sign.x - car.x) * fx + (sign.z - car.z) * fz
      const right = (sign.x - car.x) * -fz + (sign.z - car.z) * fx
      if (ahead < 1.5 || ahead > least || right < 0.5 || right > 6.5) continue
      least = ahead
      best = sign
    }
    return best
  }

  private updatePeople(dt: number, px: number, pz: number, py: number, player: Mover): void {
    const speed = Math.hypot(player.vx, player.vz)
    this.walkers.forEach((walker, index) => {
      const { person } = walker
      if (index >= this.quota.people) {
        walker.route = walker.stop = null
        person.root.visible = false
        return
      }
      const range = Math.hypot(walker.x - px, walker.z - pz)
      if (walker.stop) {
        // Nobody waits for the bus while a car comes up the sidewalk.
        const rushed = speed > 5 && range < 16 && Math.abs(py - walker.y) < 2
        if (range < 135 && this.buses && !(rushed && this.stroll(walker, walker.x, walker.z))) {
          this.wait(walker, walker.stop!, dt)
          return
        }
        walker.stop = null
      }
      if (walker.gone > 0) {
        walker.gone -= dt
        return
      }
      if (!walker.route || range > 125) {
        if (this.queue(walker, px, pz)) return
        const town = this.walking.around(px, pz, walker.route ? 60 : 9, 110)
        const choices = town.length ? town : this.paths.around(px, pz, 30, 110)
        // Out on the trails you meet a couple of people, not a crowd.
        if (!choices.length || (!town.length && index > 2)) {
          walker.route = null
          person.root.visible = false
          return
        }
        const pick = choices[Math.floor(hash01(this.seed++ * 29) * choices.length) % choices.length]
        walker.route = pick.route
        walker.d = pick.d
        walker.dir = hash01(this.seed++ * 7) > 0.5 ? 1 : -1
        walker.side = hash01(this.seed++ * 11) > 0.5 ? 1 : -1
        walker.offset = walker.keep = this.curb(walker)
        walker.held = 0
        const p = sample(pick.route, pick.d)
        walker.x = p.x - p.dz * walker.offset
        walker.z = p.z + p.dx * walker.offset
        walker.y = this.world.surface(walker.x, walker.z, null)
        walker.heading = headingFromForward(p.dx * walker.dir, p.dz * walker.dir)
        walker.v = walker.pace
      }
      const route = walker.route
      if (walker.d < 2 || walker.d > route.len - 2) walker.dir = walker.d < 2 ? 1 : -1
      walker.look -= dt
      if (walker.look <= 0 && !route.walk) {
        walker.look = 0.35
        // Straight on over a side street, and back beside the curb after it.
        walker.keep = this.sidewalk(route, walker.d + walker.dir * 2.5, route.one ? 1 : walker.side) ?? walker.keep
      }
      walker.offset = damp(walker.offset, walker.keep, 1.6, dt)
      const ahead = sample(route, walker.d + walker.dir * 2.5)
      const tx = ahead.x - ahead.dz * walker.offset - walker.x
      const tz = ahead.z + ahead.dx * walker.offset - walker.z
      let want = headingFromForward(tx, tz)
      let pace = walker.pace
      const gap = Math.hypot(px - walker.x, pz - walker.z)
      const near = Math.abs(py - walker.y) < 2.5 && gap < 3.4
      if (near) {
        if (speed <= 5 && Math.abs(wrapAngle(headingFromForward(px - walker.x, pz - walker.z) - walker.heading)) < 1.1) {
          // Meeting on the pavement: stop and look, or step round.
          pace = gap < 1.7 ? 0 : 0.6
          want += 0.5 * walker.side
        }
      }
      if (speed > 5 && Math.abs(py - walker.y) < 2) {
        // Somebody is coming at them fast. Work out where they will pass, and jump clear of it.
        const ux = player.vx / speed
        const uz = player.vz / speed
        const ahead = (walker.x - px) * ux + (walker.z - pz) * uz
        const side = (walker.x - px) * -uz + (walker.z - pz) * ux
        const room = 1.25 + player.mass * 0.5
        if (ahead > -2.5 && ahead < 3 + speed * 0.75 && Math.abs(side) < room) {
          const s = Math.sign(side) || walker.side
          want = headingFromForward(-uz * s, ux * s)
          pace = 5.2
          if (walker.up === 0 && ahead < 2 + speed * 0.45) walker.hop = 3.4
          // Whatever happens, nobody is touched.
          if (ahead < 2.6) {
            const step = Math.min(room - Math.abs(side), 14 * dt)
            walker.x += -uz * s * step
            walker.z += ux * s * step
          }
        }
      }
      walker.up = Math.max(0, walker.up + walker.hop * dt)
      walker.hop = walker.up > 0 ? walker.hop - 13 * dt : 0
      walker.heading += clamp(wrapAngle(want - walker.heading), -1, 1) * Math.min(1, dt * 5)
      walker.v = damp(walker.v, pace, 5, dt)
      walker.x += Math.sin(walker.heading) * walker.v * dt
      walker.z -= Math.cos(walker.heading) * walker.v * dt
      walker.d += walker.dir * walker.v * dt * Math.max(0, Math.cos(wrapAngle(want - walker.heading)))
      if (range < 90) this.stepRound(walker, dt)
      const lift = this.world.surface(walker.x, walker.z, walker.y)
      walker.y = damp(walker.y, lift, 14, dt)
      const run = clamp((walker.v - 2) / 2, 0, 1)
      walker.phase += (dt * Math.PI * walker.v) / (0.76 + run * 0.6)
      this.show(walker)
      if (walker.v > 0.12) person.stride(walker.phase, clamp(walker.v / 1.1, 0, 1), run)
      else person.idle(walker.phase + walker.pace * 9)
      if (near && pace < 1) person.bone.head.rotation.y = clamp(-wrapAngle(headingFromForward(px - walker.x, pz - walker.z) - walker.heading), -1, 1) * 0.8
    })
  }

  /** Go round posts, benches and walls. Somebody who can't turns back. */
  private stepRound(walker: Walker, dt: number): void {
    const at = this.world.blockers.resolve(walker.x, walker.z, 0.27, walker.y)
    if (at.hit) {
      const [dx, dz] = [at.x - walker.x, at.z - walker.z]
      const [fx, fz] = [Math.sin(walker.heading), -Math.cos(walker.heading)]
      // Slip past on the side that is already the freer one.
      const slip = Math.sign(dx * -fz + dz * fx) || walker.side
      const past = walker.v * dt * 0.9 * slip
      walker.x = at.x - fz * past
      walker.z = at.z + fx * past
    }
    walker.held = clamp(walker.held + (at.hit ? dt : -dt * 0.7), 0, 3)
    if (walker.held < 2.6) return
    walker.held = 0
    walker.dir = walker.dir > 0 ? -1 : 1
  }

  /** Have somebody wait for the bus instead of strolling about. */
  private queue(walker: Walker, px: number, pz: number): boolean {
    const { buses } = this
    if (!buses || hash01(this.seed++ * 37) > 0.4) return false
    for (const call of buses.calls) {
      const d = Math.hypot(call.x - px, call.z - pz)
      if (d < 16 || d > 118) continue
      const others = this.walkers.filter((other) => other.stop === call).length
      if (others > 1) continue
      // In a row back from the sign, a step from the curb.
      const along = 0.75 + others * 1.15
      walker.x = call.x - Math.cos(call.face) * along - Math.sin(call.face) * 0.3
      walker.z = call.z - Math.sin(call.face) * along + Math.cos(call.face) * 0.3
      walker.y = this.world.surface(walker.x, walker.z, null)
      walker.heading = call.face - 0.35 + others * 0.3
      walker.stop = call
      walker.route = null
      walker.v = walker.up = walker.hop = 0
      return true
    }
    return false
  }

  /** Stand at a stop until the bus is there, then get on. */
  private wait(walker: Walker, call: Call, dt: number): void {
    const { person } = walker
    const { buses } = this
    const bus = buses?.all.find((it) => it.open > 0.7 && buses.calls[it.next] === call)
    let face = call.face - 0.35
    let pace = 0
    if (bus && buses) {
      const door = buses.door(bus, 0.25)
      const [dx, dz] = [door.x - walker.x, door.z - walker.z]
      if (Math.hypot(dx, dz) < 0.35) {
        walker.stop = null
        walker.gone = 6
        person.root.visible = false
        return
      }
      face = headingFromForward(dx, dz)
      pace = walker.pace
    }
    walker.heading += wrapAngle(face - walker.heading) * Math.min(1, dt * 6)
    walker.v = damp(walker.v, pace, 6, dt)
    walker.x += Math.sin(walker.heading) * walker.v * dt
    walker.z -= Math.cos(walker.heading) * walker.v * dt
    walker.y = damp(walker.y, this.world.surface(walker.x, walker.z, walker.y), 14, dt)
    walker.phase += dt * (walker.v > 0.12 ? (Math.PI * walker.v) / 0.76 : 1)
    this.show(walker)
    if (walker.v > 0.12) person.stride(walker.phase, clamp(walker.v / 1.1, 0, 1), 0)
    else {
      person.idle(walker.phase + walker.pace * 9)
      // A look up the street now and then.
      person.bone.head.rotation.y = Math.max(0, Math.sin(walker.phase * 0.4 + walker.pace * 5)) * 0.9
    }
  }

  /** Somebody steps off a bus and walks away. */
  private letOff(bus: Bus, call: Call): void {
    const { buses } = this
    if (!buses || hash01(this.seed++ * 41) > 0.6 || Math.hypot(call.x - this.eye.x, call.z - this.eye.z) > 110) return
    const walker = this.walkers.find((it, i) => i < this.quota.people && !it.stop && (!it.route || this.unseen(it.x, it.z)))
    if (!walker || !this.stroll(walker, call.x, call.z)) return
    const door = buses.door(bus, 0.2)
    walker.gone = 0
    walker.x = door.x
    walker.z = door.z
    walker.y = this.world.surface(door.x, door.z, bus.y)
    walker.heading = bus.heading + Math.PI / 2
    walker.v = 0.8
  }

  /** Send somebody along the sidewalk that runs past a spot. */
  private stroll(walker: Walker, x: number, z: number): boolean {
    const far = (at: Stop) => Math.hypot(at.x - x, at.z - z)
    const road = this.driving.around(x, z, 0, 34).sort((a, b) => far(a) - far(b))[0]
    if (!road) return false
    const p = sample(road.route, road.d)
    walker.stop = null
    walker.route = road.route
    walker.d = road.d
    walker.dir = hash01(this.seed++ * 7) > 0.5 ? 1 : -1
    walker.side = (x - p.x) * -p.dz + (z - p.z) * p.dx > 0 ? 1 : -1
    walker.offset = walker.keep = this.curb(walker)
    return true
  }

  /** Put somebody's model where they are, standing straight. */
  private show(walker: Walker): void {
    const { person } = walker
    person.root.visible = true
    person.root.position.set(walker.x, walker.y + walker.up, walker.z)
    person.root.rotation.y = -walker.heading
    this.shade.put(walker.x, walker.y, walker.z, walker.heading, 0.62, 0.62, 0.5)
    person.neutral()
  }

  /** Where to walk, measured right of the route line. */
  private curb(walker: Walker): number {
    const route = walker.route
    if (!route) return 0
    if (route.walk) return 0.6 * walker.side
    // On a divided street the sidewalk is on the outside.
    const side = route.one ? 1 : walker.side
    return this.sidewalk(route, walker.d, side) ?? side * (route.width * 0.5 + 1)
  }

  /**
   * A step in from the curb on one side of a street, measured right of the route line, or past the edge
   * of the asphalt where there is no sidewalk. Null in the middle of a junction.
   */
  private sidewalk(route: Route, d: number, side: number): number | null {
    const { pavement } = this.world
    const { x, z, dx, dz } = sample(route, d)
    const far = route.width * 0.5 + 9
    let edge: number | null = null
    for (let out = 1.5; out < far; out += 0.5) {
      const [u, v] = [x - dz * side * out, z + dx * side * out]
      if (pavement.asphalt(u, v) !== null) continue
      if (pavement.at(u, v) !== null) return side * (out + 0.8)
      // A median, or a verge that a sidewalk may still lie behind.
      if (edge === null && out > route.width * 0.35) edge = side * (out + 0.7)
    }
    return edge
  }

  private addBirds(scene: THREE.Scene, world: World, lake: { x: number; z: number }): void {
    const feather = new THREE.MeshStandardMaterial({ color: 0x2c3338, roughness: 0.9, side: THREE.DoubleSide })
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Group()
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.8, 3), feather)
      wing.scale.z = 0.12
      wing.rotation.set(Math.PI / 2, 0, -Math.PI / 2 + 0.25)
      wing.position.x = -0.36
      const wing2 = wing.clone()
      wing2.rotation.z = Math.PI / 2 - 0.25
      wing2.position.x = 0.36
      mesh.add(wing, wing2)
      scene.add(mesh)
      this.birds.push({ mesh, ang: (i / 8) * Math.PI * 2, rad: 40 + i * 12, y: 70 + (i % 3) * 18, cx: -200 + i * 80, cz: -200, rate: 0.25 + (i % 3) * 0.08 })
    }
    this.duckCenter.set(lake.x, world.waterLevel + 0.2, lake.z)
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Group()
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshStandardMaterial({ color: 0x8c7d68, roughness: 0.8 }))
      body.scale.set(0.8, 0.62, 1.3)
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), new THREE.MeshStandardMaterial({ color: 0x1f4a34, roughness: 0.45 }))
      head.position.set(0, 0.19, -0.25)
      const bill = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.09), new THREE.MeshStandardMaterial({ color: 0xc9a13a, roughness: 0.6 }))
      bill.position.set(0, 0.17, -0.36)
      mesh.add(body, head, bill)
      scene.add(mesh)
      this.ducks.push({ mesh, ang: (i / 5) * Math.PI * 2, rad: 6 + i * 1.4, scare: 0 })
    }
  }

  private updateBirds(dt: number): void {
    for (const bird of this.birds) {
      bird.ang += dt * bird.rate
      bird.cx += dt * 1.5
      bird.mesh.position.set(bird.cx + Math.cos(bird.ang) * bird.rad, this.world.height.sample(bird.cx, bird.cz) + bird.y, bird.cz + Math.sin(bird.ang) * bird.rad)
      bird.mesh.rotation.y = -bird.ang
    }
    for (const duck of this.ducks) {
      duck.scare = Math.max(0, duck.scare - dt * 0.3)
      duck.ang += dt * (0.35 + duck.scare) * 0.3
      const r = duck.rad + duck.scare * 8
      duck.mesh.position.set(this.duckCenter.x + Math.cos(duck.ang) * r, this.world.waterLevel + 0.15, this.duckCenter.z + Math.sin(duck.ang) * r)
      duck.mesh.rotation.y = -duck.ang + Math.PI
    }
  }
}
