import * as THREE from 'three'
import { makeBeam, type ActivityNote } from './beams.ts'
import type { RoadGraph, Route } from './route.ts'
import type { World } from './world.ts'

export interface Stop {
  name: string
  x: number
  z: number
}

interface Place {
  n: string
  k: string
  x: number
  z: number
}

const KITCHEN = /^(restaurant|cafe|fast_food|bakery)$/
const DOOR = /^(station|school|townhall|community_centre|fire_station|post_office|books|toys|bicycle|library)$/
const LIBRARY = /library and learning/i
/** Longer names than this do not fit the line under the map. */
const NAME_MAX = 40
const NEAR = 380
const TRIP_MIN = 260
const TRIP_MAX = 1900
/** Skip addresses that are close by but a long way round. */
const DETOUR = 2.2
/** Metres per second the clock allows, plus a flat start. Easy in a car, brisk on a bike. */
const PACE = 7.5
const HEAD_START = 25
/** Seconds past the promised time before the order is given up. */
const COLD = 240
const REACH = 7.6
const REROUTE = 28

/**
 * Food runs between real Lafayette kitchens and real front doors. Pull up at a kitchen to take
 * the bag, follow the gold line, and an on-time bag tips more. A late one still pays.
 */
export class Deliveries {
  route: Route | null = null
  target: Stop | null = null
  private kitchen: Stop | null = null
  private carrying = false
  private left = 0
  private streak = 0
  private rest = 0
  private look = 0
  private spin = 0
  private routedX = 0
  private routedZ = 0
  private remaining = 0
  private readonly kitchens: Stop[]
  private readonly doors: Stop[]
  private readonly marker: THREE.Group
  private readonly bag: THREE.Group
  private readonly graph: RoadGraph

  constructor(scene: THREE.Scene, world: World, graph: RoadGraph, places: Place[]) {
    this.graph = graph
    const curb = (place: Place): Stop | null => {
      const at = curbside(world, place.x, place.z)
      return at && { name: place.k === 'station' && !/station/i.test(place.n) ? `${place.n} station` : place.n, ...at }
    }
    const stops = (wanted: (place: Place) => boolean) =>
      places.filter((place) => place.n.length <= NAME_MAX && wanted(place)).map(curb).filter((stop) => stop !== null)
    this.kitchens = stops((place) => KITCHEN.test(place.k))
    this.doors = stops((place) => DOOR.test(place.k) || LIBRARY.test(place.n))
    this.marker = makeBeam(0xf2b33d, 7)
    this.bag = paperBag()
    this.marker.add(this.bag)
    this.marker.visible = false
    scene.add(this.marker)
  }

  get active(): boolean {
    return this.carrying
  }

  label(): string {
    if (!this.carrying || !this.target) return ''
    const far = this.remaining >= 1000 ? `${(this.remaining / 1000).toFixed(1)} km` : `${Math.round(this.remaining / 10) * 10} m`
    return `${this.target.name} · ${far} · ${this.left > 0 ? `${Math.ceil(this.left)}s` : 'late'}`
  }

  /** The nearest place with food to carry. */
  kitchenNear(x: number, z: number): Stop | null {
    return nearest(this.kitchens, x, z, Infinity)
  }

  /** Put everything away, for the years before these kitchens opened. */
  clear(): void {
    this.carrying = false
    this.kitchen = null
    this.target = null
    this.route = null
    this.marker.visible = false
  }

  /** While `quiet`, no kitchen offers anything. An order already on board carries on. */
  update(dt: number, x: number, y: number, z: number, world: World, quiet = false): ActivityNote | null {
    if (quiet && !this.carrying) {
      this.clear()
      this.look = 0
      return null
    }
    this.spin += dt
    this.bag.rotation.y = this.spin * 0.9
    this.bag.position.y = 2.1 + Math.sin(this.spin * 2) * 0.12
    return this.carrying ? this.carry(dt, x, y, z, world) : this.wait(dt, x, y, z, world)
  }

  private wait(dt: number, x: number, y: number, z: number, world: World): ActivityNote | null {
    this.rest -= dt
    this.look -= dt
    if (this.rest > 0) return null
    if (this.look <= 0) {
      this.look = 1
      this.kitchen = nearest(this.kitchens, x, z, NEAR)
      this.marker.visible = this.kitchen !== null
      if (this.kitchen) this.stand(world, this.kitchen)
    }
    const kitchen = this.kitchen
    if (!kitchen || !reached(world, x, y, z, kitchen)) return null
    const trip = this.pickDoor(kitchen)
    if (!trip) {
      this.rest = 8
      return null
    }
    this.carrying = true
    this.target = trip.door
    this.route = trip.route
    this.remaining = trip.route.length
    this.routedX = x
    this.routedZ = z
    this.left = trip.route.length / PACE + HEAD_START
    this.stand(world, trip.door)
    return { text: `${kitchen.name} has an order for ${trip.door.name}. Follow the gold line on the map.`, gems: 0 }
  }

  private carry(dt: number, x: number, y: number, z: number, world: World): ActivityNote | null {
    const target = this.target!
    this.left -= dt
    if (reached(world, x, y, z, target)) {
      const early = Math.ceil(this.left)
      this.streak = early > 0 ? this.streak + 1 : 0
      const gems = early > 0 ? 5 + Math.min(5, this.streak - 1) : 2
      const text = early > 0 ? `Delivered with ${early}s to spare. +${gems} gems` : `Delivered, a little cold. +${gems} gems`
      this.finish()
      return { text, gems }
    }
    if (this.left < -COLD) {
      this.streak = 0
      this.finish()
      return { text: 'That order went cold. Any kitchen will have another.', gems: 0 }
    }
    const moved = Math.hypot(x - this.routedX, z - this.routedZ)
    if (moved > REROUTE) {
      this.route = this.graph.find(x, z, target.x, target.z) ?? this.route
      this.remaining = this.route?.length ?? Math.hypot(x - target.x, z - target.z)
      this.routedX = x
      this.routedZ = z
    }
    return null
  }

  private finish(): void {
    this.carrying = false
    this.kitchen = null
    this.target = null
    this.route = null
    this.marker.visible = false
    this.rest = 6
    this.look = 0
  }

  private pickDoor(kitchen: Stop): { door: Stop; route: Route } | null {
    const inReach = this.doors.filter((door) => {
      const d = Math.hypot(door.x - kitchen.x, door.z - kitchen.z)
      return d > TRIP_MIN && d < TRIP_MAX
    })
    while (inReach.length) {
      const [door] = inReach.splice(Math.floor(Math.random() * inReach.length), 1)
      const route = this.graph.find(kitchen.x, kitchen.z, door.x, door.z)
      const crow = Math.hypot(door.x - kitchen.x, door.z - kitchen.z)
      if (route && route.length < TRIP_MAX && route.length < crow * DETOUR) return { door, route }
    }
    return null
  }

  private stand(world: World, stop: Stop): void {
    this.marker.position.set(stop.x, world.surface(stop.x, stop.z, null), stop.z)
  }
}

/** The edge of the street outside an address, where a car can pull up. */
function curbside(world: World, x: number, z: number): { x: number; z: number } | null {
  const road = world.nearestRoad(x, z, 70)
  if (!road) return null
  const away = Math.hypot(x - road.x, z - road.z) || 1
  const out = Math.max(0, road.w * 0.5 - 1.6)
  const spot = { x: road.x + ((x - road.x) / away) * out, z: road.z + ((z - road.z) / away) * out }
  return world.isDeep(spot.x, spot.z) ? null : spot
}

function nearest(stops: Stop[], x: number, z: number, max: number): Stop | null {
  let best = max
  let found: Stop | null = null
  for (const stop of stops) {
    const d = Math.hypot(stop.x - x, stop.z - z)
    if (d >= best) continue
    best = d
    found = stop
  }
  return found
}

function reached(world: World, x: number, y: number, z: number, stop: Stop): boolean {
  return Math.hypot(x - stop.x, z - stop.z) < REACH && Math.abs(y - world.surface(stop.x, stop.z, null)) < 5
}

function paperBag(): THREE.Group {
  const group = new THREE.Group()
  const paper = new THREE.MeshStandardMaterial({ color: 0xb98d5a, roughness: 0.92, emissive: 0x6b4a22, emissiveIntensity: 0.35 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.8, 0.4), paper)
  group.add(body)
  for (const side of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.02, 6, 14, Math.PI), paper)
    handle.position.set(0, 0.4, side * 0.17)
    group.add(handle)
  }
  return group
}
