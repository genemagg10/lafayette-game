import * as THREE from 'three'
import type { Road } from './types.ts'
import type { World } from './world.ts'
import { carLook, Fleet, type CarState } from './cars.ts'
import { GroundPatches } from './shade.ts'
import { clamp, damp, hash01, headingFromForward, wrapAngle } from './math.ts'
import { loadPerson, Person, type Look } from './people.ts'

interface Pt { x: number; z: number }
interface Route { pts: Pt[]; cum: number[]; len: number; name: string; width: number; speed: number; walk: boolean }
interface Stop { route: Route; d: number; x: number; z: number }

const CELL = 90

function makeRoute(road: Road): Route | null {
  const pts: Pt[] = []
  for (let i = 0; i < road.p.length; i += 3) pts.push({ x: road.p[i], z: road.p[i + 1] })
  return measure(pts, road)
}

function measure(pts: Pt[], road: Road): Route | null {
  if (pts.length < 2) return null
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
  const len = cum[cum.length - 1]
  if (len < 12) return null
  const speed = /primary|secondary/.test(road.t) ? 12.5 : /tertiary/.test(road.t) ? 10.5 : 8
  return { pts, cum, len, name: road.n, width: road.w, speed, walk: road.d === 1 }
}

/** Join pieces of the same street end to end, so a car does not reach the end of its road at every corner. */
function chain(roads: Road[]): Route[] {
  const groups = new Map<string, { road: Road; pts: Pt[] }[]>()
  const routes: Route[] = []
  for (const road of roads) {
    if (!road.n) {
      const solo = makeRoute(road)
      if (solo) routes.push(solo)
      continue
    }
    const pts: Pt[] = []
    for (let i = 0; i < road.p.length; i += 3) pts.push({ x: road.p[i], z: road.p[i + 1] })
    const list = groups.get(road.n) ?? []
    list.push({ road, pts })
    groups.set(road.n, list)
  }
  const touch = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z) < 1.5
  // Two carriageways meet at their ends. Only join pieces that carry straight on.
  const onward = (a: Pt, b: Pt, c: Pt, d: Pt) => {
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
          for (const p of [unused[i].pts, unused[i].pts.slice().reverse()]) {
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

const spot = { x: 0, z: 0, dx: 0, dz: 1 }

/** Point and unit direction along a route. Returns a shared object. */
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

interface Driver extends CarState {
  route: Route | null
  d: number
  dir: 1 | -1
  lane: number
  offset: number
  v: number
  pace: number
  wait: number
  look: number
}

interface Walker {
  person: Person
  route: Route | null
  d: number
  dir: 1 | -1
  side: number
  offset: number
  x: number
  y: number
  z: number
  heading: number
  v: number
  pace: number
  phase: number
}

const LOOKS: { model: string; look: Look }[] = [
  { model: 'ana', look: { skin: 0xdba784, hair: 0x15100d, shirt: 0x7c2f3a, pants: 0x2f3a4c, shoes: 0xe7e3da } },
  { model: 'ben', look: { skin: 0xd9a183, hair: 0x3b2a1c, shirt: 0x5f7482, pants: 0x3d4a5e, shoes: 0x3a332c } },
  { model: 'cole', look: { skin: 0x6b4430, hair: 0x100d0c, shirt: 0xb9b3a4, pants: 0x4b4436, shoes: 0xd9d6cf } },
  { model: 'dee', look: { skin: 0xdcab90, hair: 0xb4aea4, shirt: 0x47645c, pants: 0xb4a98f, shoes: 0x6a5a4c } },
  { model: 'eli', look: { skin: 0xd8a488, hair: 0xa8a39a, shirt: 0x34506b, pants: 0x9c8f73, shoes: 0xe1ddd3 } },
  { model: 'ana', look: { skin: 0x8d5b3e, hair: 0x14100e, shirt: 0xc9a24b, pants: 0x24272d, shoes: 0x24272d } },
  { model: 'ben', look: { skin: 0xb98362, hair: 0x18120e, shirt: 0xd8d4c8, pants: 0x26303f, shoes: 0xe1ddd3 } },
  { model: 'cole', look: { skin: 0xc98f6f, hair: 0x2a1d14, shirt: 0x3a4a38, pants: 0x6e6450, shoes: 0x3a332c } },
  { model: 'dee', look: { skin: 0xa87151, hair: 0x2b211c, shirt: 0x8a4a5c, pants: 0x3a3f48, shoes: 0xd9d4ca } },
  { model: 'eli', look: { skin: 0x7a4f38, hair: 0x6f6a64, shirt: 0xa8432f, pants: 0x59606a, shoes: 0x2f2b27 } },
]

/**
 * Lights for the two directions through a junction. Cross traffic gets the other half of the
 * cycle, with both red for a moment in between.
 */
export function signalGreen(x: number, z: number, time: number, dx: number, dz: number): boolean {
  const offset = hash01((Math.floor(x / 80) * 13 + Math.floor(z / 80) * 17) | 0)
  const t = (time / 26 + offset) % 1
  return Math.abs(dx) >= Math.abs(dz) ? t < 0.46 : t >= 0.5 && t < 0.96
}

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
  private seed = 1
  private quota = { cars: 22, people: 12 }
  private camera: THREE.Camera
  private birds: { mesh: THREE.Group; ang: number; rad: number; y: number; cx: number; cz: number; rate: number }[] = []
  private ducks: { mesh: THREE.Group; ang: number; rad: number; scare: number }[] = []
  private duckCenter = new THREE.Vector3()
  /** Called when a driver leans on the horn. */
  onHorn: ((distance: number) => void) | null = null

  constructor(scene: THREE.Scene, roads: Road[], world: World, lake: { x: number; z: number }, camera: THREE.Camera, base: string) {
    this.world = world
    this.camera = camera
    this.shade = new GroundPatches(scene, 'shade')
    this.glow = new GroundPatches(scene, 'glow')
    this.fleet = new Fleet(scene, base, this.shade, this.glow)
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
          this.walkers.push({ person, route: null, d: 0, dir: 1, side: 1, offset: 0, x: 0, y: 0, z: 0, heading: 0, v: 0, pace: 1.15 + hash01(i * 11) * 0.4, phase: i * 1.3 })
        })
        .catch((err) => console.warn('person unavailable', model, err))
    })
    this.addBirds(scene, world, lake)
  }

  /** Fewer neighbours on a small device. */
  setQuality(tier: 'low' | 'medium' | 'high'): void {
    this.quota = tier === 'high' ? { cars: 22, people: 12 } : tier === 'medium' ? { cars: 15, people: 8 } : { cars: 9, people: 5 }
    this.fleet.range = tier === 'high' ? 340 : tier === 'medium' ? 260 : 180
  }

  setYear(year: number): void {
    this.year = year
    this.drivers.forEach((car, i) => Object.assign(car, carLook(i + 1, year)))
    for (const car of this.world.parked()) Object.assign(car, carLook(car.x * 0.37 + car.z, year))
  }

  honk(x: number, z: number): void {
    if (Math.hypot(x - this.duckCenter.x, z - this.duckCenter.z) < 80) for (const duck of this.ducks) duck.scare = 1
    // A driver stuck behind you hears it and holds a little longer.
    for (const car of this.drivers) if (Math.hypot(car.x - x, car.z - z) < 14) car.wait = Math.max(car.wait, 0.6)
  }

  /**
   * Push a circle out of any car it overlaps. Returns the push, and how hard the cars met.
   * Moving cars stop when they are hit.
   */
  collide(x: number, z: number, y: number, radius: number): { dx: number; dz: number; hit: boolean } {
    let dx = 0
    let dz = 0
    const test = (car: CarState) => {
      const ox = x + dx - car.x
      const oz = z + dz - car.z
      if (ox * ox + oz * oz > 30 || Math.abs(y - car.y) > 1.7) return false
      const sin = Math.sin(car.heading)
      const cos = Math.cos(car.heading)
      const along = ox * sin - oz * cos
      const across = ox * cos + oz * sin
      const halfL = 2.3 + radius
      const halfW = 0.92 + radius
      if (Math.abs(along) > halfL || Math.abs(across) > halfW) return false
      const outL = halfL - Math.abs(along)
      const outW = halfW - Math.abs(across)
      if (outW < outL) {
        const s = Math.sign(across) || 1
        dx += cos * outW * s
        dz += sin * outW * s
      } else {
        const s = Math.sign(along) || 1
        dx += sin * outL * s
        dz -= cos * outL * s
      }
      return true
    }
    let hit = false
    for (const car of this.world.parked()) if (test(car)) hit = true
    for (const car of this.drivers) {
      if (!car.route || !test(car)) continue
      hit = true
      car.v = 0
      car.wait = 1.6
    }
    return { dx, dz, hit }
  }

  update(dt: number, time: number, px: number, pz: number, py: number, onFoot: boolean, playerSpeed: number): void {
    this.updateCars(dt, time, px, pz, py, onFoot)
    this.updatePeople(dt, px, pz, py, playerSpeed)
    this.updateBirds(dt)
    this.hold()
  }

  /** Keep the street dressed while nothing is moving, as on the title screen. */
  hold(): void {
    this.fleet.draw(this.everyCar(), this.camera)
    this.shade.flush()
    this.glow.flush()
  }

  private *everyCar(): Iterable<CarState> {
    for (const car of this.drivers) if (car.route) yield car
    yield* this.world.parked()
  }

  /** Lane centre to the right of the route line, and which way traffic runs here. 0 is either way. */
  private laneAt(route: Route, d: number, dir: 1 | -1, lane: number): { offset: number; legal: boolean } {
    const p = sample(route, d)
    const dx = p.dx * dir
    const dz = p.dz * dir
    const gap = this.world.sibling(p.x, p.z, dx, dz, route.name)
    // Drive on the right: the other carriageway must be on the left.
    if (gap) return { offset: lane ? 1.62 : -1.62, legal: gap < 0 }
    return { offset: Math.min(3.1, Math.max(1.55, route.width * 0.25)), legal: true }
  }

  private place(car: Driver, px: number, pz: number, near: number): boolean {
    const choices = this.driving.around(px, pz, near, 230)
    if (!choices.length) return false
    for (let tries = 0; tries < 8; tries++) {
      const pick = choices[Math.floor(hash01(this.seed++ * 31) * choices.length) % choices.length]
      // The boulevard carries most of the traffic.
      if (pick.route.speed < 12 && hash01(this.seed++ * 17) > 0.45) continue
      const dir = hash01(this.seed++ * 13) > 0.5 ? 1 : -1
      const lane = hash01(this.seed++ * 19) > 0.5 ? 1 : 0
      const way = ([dir, -dir] as (1 | -1)[]).find((d) => this.laneAt(pick.route, pick.d, d, lane).legal)
      if (!way) continue
      const { offset } = this.laneAt(pick.route, pick.d, way, lane)
      const p = sample(pick.route, pick.d)
      const x = p.x - p.dz * way * offset
      const z = p.z + p.dx * way * offset
      if (this.drivers.some((other) => other !== car && other.route && Math.hypot(other.x - x, other.z - z) < 14)) continue
      Object.assign(car, { route: pick.route, d: pick.d, dir: way, lane, offset, x, z, heading: headingFromForward(p.dx * way, p.dz * way), v: pick.route.speed * 0.7, wait: 0, steer: 0, look: 0 })
      car.y = this.world.surface(x, z, null)
      return true
    }
    return false
  }

  /** Carry on to a street that starts where this one ends. */
  private turnOff(car: Driver): boolean {
    const fx = Math.sin(car.heading)
    const fz = -Math.cos(car.heading)
    const options: { stop: Stop; dir: 1 | -1 }[] = []
    for (const stop of this.driving.around(car.x + fx * 12, car.z + fz * 12, 0, 30)) {
      if (stop.route === car.route) continue
      const p = sample(stop.route, stop.d)
      for (const dir of [1, -1] as const) {
        const ahead = (stop.x - car.x) * fx + (stop.z - car.z) * fz
        if (ahead > 4 && (p.dx * fx + p.dz * fz) * dir > -0.2 && this.laneAt(stop.route, stop.d, dir, car.lane).legal) options.push({ stop, dir })
      }
    }
    if (!options.length) return false
    const { stop, dir } = options[Math.floor(hash01(this.seed++ * 23) * options.length) % options.length]
    car.route = stop.route
    car.d = stop.d
    car.dir = dir
    return true
  }

  private updateCars(dt: number, time: number, px: number, pz: number, py: number, onFoot: boolean): void {
    this.drivers.forEach((car, index) => {
      if (index >= this.quota.cars) {
        car.route = null
        return
      }
      const range = Math.hypot(car.x - px, car.z - pz)
      if (!car.route || range > 270) {
        if (!this.place(car, px, pz, car.route ? 130 : 45)) car.route = null
        return
      }
      const route = car.route
      if ((car.dir > 0 ? route.len - car.d : car.d) < 9 && !this.turnOff(car)) {
        if (range > 90) {
          car.route = null
          return
        }
        car.dir = car.dir > 0 ? -1 : 1
      }
      car.look -= dt
      if (car.look <= 0) {
        car.look = 0.4
        car.offset = this.laneAt(route, car.d, car.dir, car.lane).offset
      }
      const fx = Math.sin(car.heading)
      const fz = -Math.cos(car.heading)
      let limit = route.speed * car.pace * (this.year < 1970 ? 0.8 : 1)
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
      if (Math.sin(other.heading) * fx - Math.cos(other.heading) * fz < -0.3) continue
      check(other.x, other.z, 1.75, 1.5)
    }
    if (Math.abs(py - car.y) < 3) {
      const before = clear
      check(px, pz, onFoot ? 1.9 : 2, onFoot ? -0.5 : 1.5)
      if (clear < before && clear < 7 && car.v < 0.4 && hash01(this.seed++ * 3) > 0.998) this.onHorn?.(clear)
    }
    for (const walker of this.walkers) if (walker.route) check(walker.x, walker.z, 1.5, 0)
    return clear
  }

  private redAhead(car: Driver, fx: number, fz: number, time: number): number {
    let clear = 80
    for (const light of this.world.signals()) {
      const ahead = (light.x - car.x) * fx + (light.z - car.z) * fz
      // Once over the line, clear the junction.
      if (ahead < 5.5 || ahead > 42) continue
      if (Math.abs((light.x - car.x) * -fz + (light.z - car.z) * fx) > 7) continue
      if (!signalGreen(light.x, light.z, time, fx, fz)) clear = Math.min(clear, ahead)
    }
    return clear
  }

  private updatePeople(dt: number, px: number, pz: number, py: number, playerSpeed: number): void {
    this.walkers.forEach((walker, index) => {
      const { person } = walker
      if (index >= this.quota.people) {
        walker.route = null
        person.root.visible = false
        return
      }
      const range = Math.hypot(walker.x - px, walker.z - pz)
      if (!walker.route || range > 125) {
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
        walker.offset = this.curb(walker)
        const p = sample(pick.route, pick.d)
        walker.x = p.x - p.dz * walker.offset
        walker.z = p.z + p.dx * walker.offset
        walker.y = this.world.surface(walker.x, walker.z, null)
        walker.heading = headingFromForward(p.dx * walker.dir, p.dz * walker.dir)
        walker.v = walker.pace
      }
      const route = walker.route
      if (walker.d < 2 || walker.d > route.len - 2) walker.dir = walker.d < 2 ? 1 : -1
      const ahead = sample(route, walker.d + walker.dir * 2.5)
      const tx = ahead.x - ahead.dz * walker.offset - walker.x
      const tz = ahead.z + ahead.dx * walker.offset - walker.z
      let want = headingFromForward(tx, tz)
      let pace = walker.pace
      const gap = Math.hypot(px - walker.x, pz - walker.z)
      const near = Math.abs(py - walker.y) < 2.5 && gap < 3.4
      if (near) {
        const away = headingFromForward(walker.x - px, walker.z - pz)
        if (playerSpeed > 5) {
          // Somebody is coming at them fast. Jump clear.
          want = away
          pace = 4.2
        } else if (Math.abs(wrapAngle(headingFromForward(px - walker.x, pz - walker.z) - walker.heading)) < 1.1) {
          // Meeting on the pavement: stop and look, or step round.
          pace = gap < 1.7 ? 0 : 0.6
          want += 0.5 * walker.side
        }
      }
      walker.heading += clamp(wrapAngle(want - walker.heading), -1, 1) * Math.min(1, dt * 5)
      walker.v = damp(walker.v, pace, 5, dt)
      walker.x += Math.sin(walker.heading) * walker.v * dt
      walker.z -= Math.cos(walker.heading) * walker.v * dt
      walker.d += walker.dir * walker.v * dt * Math.max(0, Math.cos(wrapAngle(want - walker.heading)))
      const lift = this.world.surface(walker.x, walker.z, walker.y)
      walker.y = damp(walker.y, lift, 14, dt)
      const run = clamp((walker.v - 2) / 2, 0, 1)
      walker.phase += (dt * Math.PI * walker.v) / (0.76 + run * 0.6)
      person.root.visible = true
      person.root.position.set(walker.x, walker.y, walker.z)
      person.root.rotation.y = -walker.heading
      this.shade.put(walker.x, walker.y, walker.z, walker.heading, 0.62, 0.62, 0.5)
      person.neutral()
      if (walker.v > 0.12) person.stride(walker.phase, clamp(walker.v / 1.1, 0, 1), run)
      else person.idle(walker.phase + walker.pace * 9)
      if (near && pace < 1) person.bone.head.rotation.y = clamp(-wrapAngle(headingFromForward(px - walker.x, pz - walker.z) - walker.heading), -1, 1) * 0.8
    })
  }

  /** Middle of the sidewalk, measured right of the route line. */
  private curb(walker: Walker): number {
    const route = walker.route
    if (!route) return 0
    if (route.walk) return 0.6 * walker.side
    const p = sample(route, walker.d)
    const gap = this.world.sibling(p.x, p.z, p.dx, p.dz, route.name)
    // On a divided street the sidewalk is on the outside.
    if (gap) return -Math.sign(gap) * 7.9
    return walker.side * (route.width * 0.5 + 1)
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
