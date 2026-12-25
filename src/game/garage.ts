import * as THREE from 'three'
import { loadCar, type CarKind, type CarModel, type CarState } from './cars.ts'
import { rightFromHeading } from './math.ts'
import { loadPerson, Person, type Look } from './people.ts'
import type { Traffic } from './traffic.ts'
import { Car } from './vehicles.ts'
import type { World } from './world.ts'

const KEY = 'lafayette-days-key'

export const CAR_NAMES: Record<CarKind, string> = { hatch: 'hatchback', sedan: 'sedan', suv: 'SUV', pickup: 'pickup', ev: 'electric car', offroad: '4x4', minivan: 'minivan', van: 'delivery van', bus: 'bus', classic: 'classic' }

const NEIGHBORS: { name: string; model: string; look: Look }[] = [
  { name: 'Ana', model: 'ana', look: { hair: 0x1c1512, shirt: 0x3c6f8c, pants: 0x33445c } },
  { name: 'Ben', model: 'ben', look: { hair: 0x4a3524, shirt: 0xb0563a, pants: 0x3d4a5e } },
  { name: 'Cole', model: 'cole', look: { skin: 0x7d5138, hair: 0x100d0c, shirt: 0xd8c9a0, pants: 0x4b4436 } },
  { name: 'Dee', model: 'dee', look: { hair: 0xb8b0a6, shirt: 0x7a4f77, pants: 0xb4a98f } },
  { name: 'Eli', model: 'eli', look: { skin: 0x99684c, hair: 0x4e4843, shirt: 0x40704f, pants: 0x59606a } },
]

const LINES: Record<CarKind, string[]> = {
  hatch: ['She’s little, but she zips.', 'Take the corners. She loves corners.'],
  sedan: ['All yours. I was going to walk anyway.', 'It’s a nice day for a drive.'],
  suv: ['Plenty of room. Go see something good.', 'Watch her lean in the bends.'],
  pickup: ['Heavy as a hill. Nothing stops her.', 'If something falls out the back, wave at it.'],
  ev: ['Quiet as a cat. Mind the pedal.', 'All charged up. Take the long way.'],
  offroad: ['She likes dirt better than parking lots.', 'Bumpy, but she goes anywhere.'],
  minivan: ['Snacks are under the back seat. Probably.', 'She’s carried two soccer teams. Not at once.'],
  van: ['Deliveries are done for today.', 'Tall one. Lean into the bends early.'],
  bus: ['Next stop, wherever you like.', 'Wide turns. Very wide turns.'],
  classic: ['She floats like a boat. Enjoy it.', 'Older than I am, and better on hills.'],
}

/**
 * Borrowing cars. The town gave Milo and Juniper the Key to the City, and it turns out to start every
 * car in it. Neighbors are glad to lend, and a car that is left somewhere drives itself home.
 */
export class Garage {
  private readonly scene: THREE.Scene
  private readonly traffic: Traffic
  private readonly world: World
  private readonly base: string
  private readonly models = new Map<CarKind, CarModel>()
  /** One of each kind to sit in. Between loans the street draws the car instead. */
  private readonly loaners = new Map<CarKind, Car>()
  private loan: { car: Car; kind: CarKind; paint: THREE.Color; home: { x: number; z: number } | null } | null = null
  private readonly people = new Map<string, Person>()
  private waver: { person: Person; t: number; heading: number } | null = null
  private turn = Math.floor(Math.random() * NEIGHBORS.length)
  private told = false

  constructor(scene: THREE.Scene, traffic: Traffic, world: World, base: string) {
    this.scene = scene
    this.traffic = traffic
    this.world = world
    this.base = base
    try {
      this.told = localStorage.getItem(KEY) === '1'
    } catch {
      /* private mode */
    }
  }

  /** The car within reach of somebody on foot. */
  offer(x: number, z: number, y: number): CarState | null {
    const car = this.traffic.reachable(x, z, y, 1.7)
    if (!car || this.models.has(car.kind)) return car
    // On the street already, so this is a moment at most.
    void loadCar(this.base, car.kind).then((model) => this.models.set(car.kind, model), () => undefined)
    return null
  }

  /** Swap a car on the street for one that can be driven. `first` is true once ever. */
  borrow(state: CarState): { car: Car; line: string; first: boolean } | null {
    const model = this.models.get(state.kind)
    if (!model) return null
    const { kind, x, y, z, heading } = state
    const paint = state.paint.clone()
    const { home, driven } = this.traffic.lend(state)
    let car = this.loaners.get(kind)
    if (!car) {
      car = new Car({ name: CAR_NAMES[kind], eraRide: 'car' })
      car.dress(kind, model, paint)
      this.scene.add(car.group)
      this.loaners.set(kind, car)
    } else car.repaint(paint)
    car.group.visible = true
    car.place(x, z, heading, this.world)
    car.y = y
    this.loan = { car, kind, paint, home }
    const neighbor = NEIGHBORS[this.turn++ % NEIGHBORS.length]
    void this.wave(neighbor, x, z, heading, driven ? -1.9 : 2.1)
    const lines = LINES[kind]
    const first = !this.told
    if (first) {
      this.told = true
      try {
        localStorage.setItem(KEY, '1')
      } catch {
        /* private mode */
      }
    }
    return { car, line: `${neighbor.name}: “${lines[this.turn % lines.length]}”`, first }
  }

  isLoan(ride: unknown): boolean {
    return this.loan !== null && this.loan.car === ride
  }

  /** Hand the car back to the street where it stands. */
  giveBack(): void {
    if (!this.loan) return
    const { car, kind, paint, home } = this.loan
    this.loan = null
    car.group.visible = false
    this.traffic.leave({ kind, paint, x: car.x, y: car.y, z: car.z, heading: car.heading, pitch: car.pitch, roll: 0, spin: 0, steer: 0, brake: 0, empty: true }, home)
  }

  private async wave(who: (typeof NEIGHBORS)[number], x: number, z: number, heading: number, side: number): Promise<void> {
    let person = this.people.get(who.name)
    if (!person) {
      try {
        person = new Person(await loadPerson(this.base, who.model), who.look)
      } catch {
        return
      }
      this.people.set(who.name, person)
      this.scene.add(person.root)
    }
    if (this.waver) this.waver.person.root.visible = false
    const right = rightFromHeading(heading)
    // On the curb side, a step back from the car.
const tx = x + right.x * side - right.z * 1.2
    const tz = z + right.z * side + right.x * 1.2
    // Clear of walls, trunks and lampposts.
    const at = this.world.escapeRig(tx, this.world.surface(tx, tz, null) + 0.8, tz)
    person.root.position.set(at.x, this.world.surface(at.x, at.z, null), at.z)
    person.root.visible = true
    this.waver = { person, t: 0, heading }
  }

  update(dt: number, x: number, z: number): void {
    const { waver } = this
    if (!waver) return
    waver.t += dt
    const { person } = waver
    const { position } = person.root
    const far = Math.hypot(position.x - x, position.z - z)
    if (far > 85 || (waver.t > 25 && far > 40)) {
      person.root.visible = false
      this.waver = null
      return
    }
    // Watch the car go.
    person.root.rotation.y = -Math.atan2(x - position.x, -(z - position.z))
    person.neutral()
    person.idle(waver.t * 1.4)
    person.wave(Math.min(1, waver.t / 0.4, Math.max(0, (6 - waver.t) / 0.5)), waver.t)
    this.traffic.shade.put(position.x, position.y, position.z, 0, 0.62, 0.62, 0.5)
  }

  /** Put every loan away, when the year changes. */
  clear(): void {
    if (this.waver) this.waver.person.root.visible = false
    this.waver = null
  }
}

