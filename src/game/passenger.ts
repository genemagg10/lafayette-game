import * as THREE from 'three'
import { DOOR, SIDE, type Bus } from './buses.ts'
import { clamp } from './math.ts'
import { Vehicle, type VehicleInput } from './vehicles.ts'

/** Seconds until the driver has taken the hint. */
const HINT = 1.6

/** A window seat on the bus. Somebody else drives. */
export class BusSeat extends Vehicle {
  readonly kind = 'car' as const
  readonly long = 12.1
  override readonly roof = { wide: 2.6, long: 12.1, high: 3.1 }
  bus: Bus | null = null
  /** Whoever sits here has rung the bell. */
  rung = false
  private readonly drive: (bus: Bus, dt: number) => void

  /** `drive` takes the bus on for a moment, so that seat and bus never part. */
  constructor(drive: (bus: Bus, dt: number) => void) {
    super()
    this.drive = drive
    this.mass = 9
    this.seat.position.set(0.78, 1.12, -1.35)
    this.eye = new THREE.Vector3(0.7, 2.02, -1.5)
    this.out.side = SIDE + 0.72
    this.out.ahead = DOOR
    this.group.visible = false
  }

  board(bus: Bus): void {
    bus.ridden = true
    // Long enough to sit down.
    bus.open = Math.max(bus.open, 1.6)
    this.bus = bus
    this.rung = false
    this.turbo = 0
    this.group.visible = true
    this.sitOn(bus)
  }

  leave(): void {
    if (!this.bus) return
    this.bus.ridden = false
    this.bus.hurry = 0
    this.bus = null
    this.group.visible = false
    this.vx = this.vz = this.speed = this.turbo = 0
  }

  update(dt: number, input: VehicleInput): void {
    const { bus } = this
    if (!bus) return
    this.turbo = clamp(this.turbo + (input.turbo ? dt / HINT : -dt), 0, 1)
    bus.hurry = this.turbo
    this.drive(bus, dt)
    this.sitOn(bus)
  }

  private sitOn(bus: Bus): void {
    this.x = bus.x
    this.y = bus.y
    this.z = bus.z
    this.heading = this.course = bus.heading
    this.pitch = bus.pitch
    this.tilt = bus.roll
    this.speed = bus.v
    this.vx = Math.sin(bus.heading) * bus.v
    this.vz = -Math.cos(bus.heading) * bus.v
    this.sync()
  }

  protected move(): void {}
  protected show(): void {}
}
