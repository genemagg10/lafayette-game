import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { World } from './world.ts'
import { painted, singleCar, type CarKind, type CarModel } from './cars.ts'
import { clamp, damp, forwardFromHeading, headingFromForward, Spring } from './math.ts'
import { Pony } from './ponies.ts'

export interface VehicleInput {
  throttle: number
  steer: number
  /** Held: a car slides, a bike crouches and hops when it is let go. */
  handbrake: boolean
  ascend: number
  turbo: boolean
}

export const NO_HANDS: VehicleInput = { throttle: 0, steer: 0, handbrake: false, ascend: 0, turbo: false }

/** Lighter than the real thing, so a crest is worth a jump. */
const GRAVITY = 13
/** Physics runs in steps no longer than this, so a phone at 30 frames handles like a Mac at 120. */
const STEP = 1 / 60
/** How far ahead of a car's middle the first-person view sits. */
const HOOD = 1.05
/** Seconds of turbo until it is flat out. */
const BUILD = 2.6

export abstract class Vehicle {
  readonly group = new THREE.Group()
  readonly seat = new THREE.Object3D()
  /** Where you stand after getting out: metres to the right of its middle, and ahead. */
  readonly out = { side: 1.9, ahead: 0 }
  /** Where the first-person view sits, or null for the rider's own eyes. */
  eye: THREE.Vector3 | null = null
  /** What keeps the rain off: how wide and long the roof is, and how high. */
  readonly roof: { wide: number; long: number; high: number } | null = null
  x = 0
  y = 0
  z = 0
  heading = 0
  speed = 0
  agl = 0
  /** Relative weight, for who shoves whom. */
  mass = 1
  /** Off the ground, over a crest or in a hop. */
  airborne = false
  airTime = 0
  /** 0 to 1. Builds while turbo is held. */
  turbo = 0
  /** Set by the frame a jump ends: how long it was, and how hard the landing. */
  landed: { time: number; hit: number; spins: number } | null = null
  /** The hardest knock against something solid this frame, in metres per second. */
  knock = 0
  vx = 0
  vz = 0
  vy = 0
  /** Which way it is really going, which in a slide is not where it points. */
  course = 0
  /** Nose up is positive. */
  pitch = 0
  /** Right side up is positive. */
  tilt = 0
  protected wheel = 0
  /** The body on its springs: up and down, nose up, right side up. */
  protected readonly heave = new Spring(95, 0.34)
  protected readonly nod = new Spring(80, 0.36)
  protected readonly sway = new Spring(70, 0.38)
  protected spins = 0

  constructor() {
    this.group.add(this.seat)
  }

  /** Move it by hand. Whatever speed it had into the push is lost, less what `bounce` gives back. */
  ease(dx: number, dz: number, bounce = 0): void {
    this.x += dx
    this.z += dz
    const len = Math.hypot(dx, dz)
    if (len > 1e-6) this.deflect(dx / len, dz / len, bounce)
    this.sync()
  }

  /** Take away the speed that goes into a surface facing (nx, nz). Returns how much there was. */
  protected deflect(nx: number, nz: number, bounce: number): number {
    const into = -(this.vx * nx + this.vz * nz)
    if (into <= 0) return 0
    this.vx += nx * into * (1 + bounce)
    this.vz += nz * into * (1 + bounce)
    this.speed = this.vx * Math.sin(this.heading) - this.vz * Math.cos(this.heading)
    return into
  }

  /** A sudden change of speed, as from another car. */
  shove(dvx: number, dvz: number): void {
    this.vx += dvx
    this.vz += dvz
    const f = forwardFromHeading(this.heading)
    this.speed = this.vx * f.x + this.vz * f.z
    this.nod.v += (dvx * f.x + dvz * f.z) * 0.12
    this.sway.v += (dvx * f.z - dvz * f.x) * 0.12
  }

  /** Press down on the springs, as when somebody climbs aboard. */
  dip(amount: number): void {
    this.heave.v -= amount
    this.sway.v += amount * 0.35
  }

  place(x: number, z: number, heading: number, world: World): void {
    this.x = x
    this.z = z
    this.heading = heading
    this.course = heading
    this.y = world.surface(x, z, null)
    this.vx = this.vy = this.vz = 0
    this.speed = this.turbo = this.airTime = this.wheel = 0
    this.airborne = false
    this.landed = null
    for (const spring of [this.heave, this.nod, this.sway]) spring.stop()
    this.sync()
  }

  update(dt: number, input: VehicleInput, world: World): void {
    this.landed = null
    this.knock = 0
    const steps = Math.max(1, Math.ceil(dt / STEP - 0.01))
    for (let i = 0; i < steps; i++) this.move(dt / steps, input, world)
    const pace = Math.hypot(this.vx, this.vz)
    this.course = pace > 2 && this.speed > 0 ? headingFromForward(this.vx, this.vz) : this.heading
    this.show(dt, input)
    this.sync()
  }

  /** One step of physics. */
  protected abstract move(dt: number, input: VehicleInput, world: World): void
  /** Pose the model once a frame. */
  protected abstract show(dt: number, input: VehicleInput): void

  protected sync(): void {
    this.group.position.set(this.x, this.y, this.z)
    this.group.rotation.set(this.pitch, -this.heading, this.tilt, 'YXZ')
  }

  protected build(dt: number, input: VehicleInput): void {
    const on = input.turbo && input.throttle > 0.1
    this.turbo = clamp(this.turbo + (on ? dt / BUILD : -dt * 0.9), 0, 1)
  }

  /** A thumb or a key asks for a direction. The wheel takes a moment to get there and less to come back. */
  protected turnWheel(dt: number, wish: number, quick: number): void {
    const back = Math.abs(wish) < Math.abs(this.wheel) || wish * this.wheel < 0
    const most = quick * (back ? 1.9 : 1) * dt
    this.wheel += clamp(wish - this.wheel, -most, most)
  }

  /**
   * Follow the ground, or leave it where it falls away faster than gravity does.
   * `half` is half the distance between the wheels.
   */
  protected follow(dt: number, world: World, half: number): void {
    const fx = Math.sin(this.heading)
    const fz = -Math.cos(this.heading)
    const under = world.surface(this.x, this.z, this.y)
    const nose = world.surface(this.x + fx * half, this.z + fz * half, this.y)
    const tail = world.surface(this.x - fx * half, this.z - fz * half, this.y)
    const slope = (nose - tail) / (2 * half)
    const fall = this.vy - GRAVITY * dt
    const free = this.y + fall * dt
    if (!this.airborne && free > under + 0.03 && Math.abs(this.speed) > 6) {
      this.airborne = true
      this.airTime = 0
    }
    if (this.airborne) {
      this.vy = fall
      this.airTime += dt
      this.heave.x += (0.09 - this.heave.x) * Math.min(1, dt * 7)
      this.pitch = damp(this.pitch, clamp(Math.atan2(this.vy, Math.max(6, Math.abs(this.speed))) * 0.7, -0.5, 0.5), 3, dt)
      this.tilt = damp(this.tilt, 0, 3, dt)
      if (free > under) {
        this.y = free
        this.agl = this.y - under
        return
      }
      const hit = Math.max(0, slope * this.speed - this.vy)
      this.airborne = false
      this.heave.v -= Math.min(3.4, hit * 0.42)
      this.nod.v -= Math.min(1.2, hit * 0.1)
      if (this.airTime > 0.1) this.landed = { time: this.airTime, hit, spins: this.spins }
      this.spins = 0
    }
    // A curb lifts the wheels at once and the body a moment later.
    const step = under - this.y
    this.heave.x = clamp(this.heave.x - clamp(step - this.vy * dt, -0.12, 0.12), -0.2, 0.2)
    this.y = under
    this.vy = damp(this.vy, slope * this.speed, 16, dt)
    this.agl = 0
    this.pitch = damp(this.pitch, Math.atan(slope), 11, dt)
    const right = world.surface(this.x - fz * 0.8, this.z + fx * 0.8, this.y)
    const left = world.surface(this.x + fz * 0.8, this.z - fx * 0.8, this.y)
    this.tilt = damp(this.tilt, clamp(Math.atan((right - left) / 1.6), -0.4, 0.4), 9, dt)
  }

  /** Slide along walls and trunks, touching them with circles at `ends` along the body. */
  protected travel(dt: number, world: World, radius: number, ends: number[], bounce: number): void {
    const nx = this.x + this.vx * dt
    const nz = this.z + this.vz * dt
    if (world.isDeep(nx, nz) && this.y < world.waterLevel + 1) {
      this.knock = Math.max(this.knock, Math.hypot(this.vx, this.vz))
      this.vx *= -0.25
      this.vz *= -0.25
      this.speed *= -0.25
      return
    }
    this.x = nx
    this.z = nz
    const fx = Math.sin(this.heading)
    const fz = -Math.cos(this.heading)
    for (const end of ends) {
      const px = this.x + fx * end
      const pz = this.z + fz * end
      const out = world.blockers.resolve(px, pz, radius, this.y)
      if (!out.hit) continue
      const dx = out.x - px
      const dz = out.z - pz
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      this.x += dx
      this.z += dz
      const into = this.deflect(dx / len, dz / len, bounce)
      // Caught at one end, it swings round and carries on along the wall. Dead centre, it picks a side.
      let side = (-dx * fz + dz * fx) / len
      if (Math.abs(side) < 0.2) side = 0.2 * (Math.sign(side) || 1)
      this.heading += (Math.sign(end) || 1) * side * Math.min(0.16, 0.008 + into * 0.014)
      if (into < 0.4) continue
      this.knock = Math.max(this.knock, into)
      if (into > 4) this.turbo *= 0.4
      this.nod.v -= Math.sign(end || 1) * Math.min(2, into * 0.13)
      this.sway.v += side * Math.min(2, into * 0.14)
    }
  }
}

/** Where a rider's feet and hands go, seen from the hips: `y` up, `z` back. */
export interface Pedals {
  y: number
  z: number
  /** Length of the cranks, and how far they have turned. The right pedal is at the top at 0. */
  arm: number
  turn: number
  grip: { y: number; z: number }
}

/** Heights from the hips of somebody sitting still. */
const PEDALS = -0.52
const GRIP = 0.18

export class Bike extends Vehicle {
  readonly kind = 'bike' as const
  readonly pedals: Pedals = { y: PEDALS, z: -0.1, arm: 0.13, turn: 0.9, grip: { y: GRIP, z: -0.39 } }
  private spin = 0
  private readonly cranks = new THREE.Group()
  private wheels: THREE.Object3D[] = []
  private frame: THREE.Group
  private saddle = 0
  private lean = 0
  private rock = 0
  /** How long the hop has been held, and how far down the rider is. */
  private crouch = 0
  private held = false
  private twist = 0
  private twistRate = 0
  private twistLeft = 0
  /** Back wheel locked. */
  skid = false
  /** Set for the frame a hop leaves the ground. */
  hopped = false

  constructor() {
    super()
    this.mass = 0.35
    this.frame = new THREE.Group()
    const paint = new THREE.MeshStandardMaterial({ color: 0xe0a92e, roughness: 0.38, metalness: 0.25 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x24282d, roughness: 0.7 })
    const steel = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.35, metalness: 0.7 })
    type Point = [x: number, y: number, z: number]
    const rod = (from: Point, to: Point, r: number) => {
      const a = new THREE.Vector3(...from)
      const along = new THREE.Vector3(...to).sub(a)
      const geo = new THREE.CylinderGeometry(r, r, along.length(), 8)
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()))
      return geo.translate(a.x + along.x / 2, a.y + along.y / 2, a.z + along.z / 2)
    }
    const add = (on: THREE.Object3D, material: THREE.Material, parts: THREE.BufferGeometry[]) => {
      const mesh = new THREE.Mesh(mergeGeometries(parts), material)
      mesh.castShadow = true
      on.add(mesh)
    }
    // Forward is -z, the way everybody faces.
    const [front, rear]: Point[] = [[0, 0.34, -0.6], [0, 0.34, 0.52]]
    for (const [x, y, z] of [front, rear]) {
      const wheel = new THREE.Group()
      add(wheel, dark, [new THREE.TorusGeometry(0.32, 0.022, 8, 40).rotateY(Math.PI / 2)])
      add(wheel, steel, [
        new THREE.TorusGeometry(0.298, 0.009, 6, 40).rotateY(Math.PI / 2),
        rod([-0.045, 0, 0], [0.045, 0, 0], 0.02),
        ...Array.from({ length: 9 }, (_, i) => (i / 9) * Math.PI).map((t) => rod([0, Math.sin(t) * 0.3, Math.cos(t) * 0.3], [0, -Math.sin(t) * 0.3, -Math.cos(t) * 0.3], 0.0022)),
      ])
      wheel.position.set(x, y, z)
      this.frame.add(wheel)
      this.wheels.push(wheel)
    }
    const crank: Point = [0, 0.31, 0]
    const fork = (x: number): THREE.BufferGeometry => rod([x, 0.72, -0.43], [x, 0.34, -0.6], 0.012)
    const stay = (x: number): THREE.BufferGeometry[] => [rod([x, 0.31, 0.03], [x, 0.34, 0.52], 0.01), rod([x, 0.66, 0.08], [x, 0.34, 0.52], 0.009)]
    add(this.frame, paint, [
      rod([0, 0.86, -0.375], [0, 0.71, -0.435], 0.021),
      rod([0, 0.82, -0.39], [0, 0.64, 0.076], 0.016),
      rod([0, 0.75, -0.42], crank, 0.019),
      rod(crank, [0, 0.7, 0.09], 0.017),
      ...[-0.045, 0.045].flatMap((x) => [fork(x), ...stay(x)]),
    ])
    add(this.frame, steel, [
      rod([0, 0.86, -0.375], [0, 1, -0.32], 0.013),
      rod([-0.2, 1.01, -0.3], [0.2, 1.01, -0.3], 0.012),
      rod([0, 0.7, 0.09], [0, 0.78, 0.108], 0.012),
    ])
    add(this.frame, dark, [
      rod([-0.27, 1.01, -0.27], [-0.16, 1.01, -0.3], 0.017),
      rod([0.27, 1.01, -0.27], [0.16, 1.01, -0.3], 0.017),
      new THREE.SphereGeometry(1, 14, 8).scale(0.07, 0.028, 0.13).translate(0, 0.79, 0.1),
    ])
    const { arm } = this.pedals
    add(this.cranks, steel, [
      new THREE.TorusGeometry(0.07, 0.008, 6, 24).rotateY(Math.PI / 2).translate(0.045, 0, 0),
      rod([-0.06, 0, 0], [0.06, 0, 0], 0.012),
      rod([0.06, 0, 0], [0.06, arm, 0], 0.008),
      rod([-0.06, 0, 0], [-0.06, -arm, 0], 0.008),
    ])
    add(this.cranks, dark, [
      new THREE.BoxGeometry(0.085, 0.018, 0.07).translate(0.108, arm, 0),
      new THREE.BoxGeometry(0.085, 0.018, 0.07).translate(-0.108, -arm, 0),
    ])
    this.cranks.position.set(...crank)
    this.frame.add(this.cranks)
    this.saddle = crank[1] - this.pedals.y
    this.seat.position.set(0, this.saddle, crank[2] - this.pedals.z)
    // The rider leans and spins with it.
    this.frame.rotation.order = 'YXZ'
    this.frame.add(this.seat)
    this.group.add(this.frame)
  }

  update(dt: number, input: VehicleInput, world: World): void {
    this.hopped = false
    super.update(dt, input, world)
  }

  protected move(dt: number, input: VehicleInput, world: World): void {
    this.build(dt, input)
    this.turnWheel(dt, input.steer, 5)
    const paved = world.onPaved(this.x, this.z, this.y)
    let fwd = this.vx * Math.sin(this.heading) - this.vz * Math.cos(this.heading)
    const top = (11 + 9 * this.turbo) * (paved ? 1 : 0.86)
    const pace = Math.abs(fwd)
    this.skid = false
    if (!this.airborne) {
      if (input.throttle > 0) fwd += input.throttle * (6.5 + 4 * this.turbo) * Math.max(0, 1 - (Math.max(0, fwd) / top) ** 2) * dt
      else if (input.throttle < 0 && fwd > 0.4) {
        fwd = Math.max(0, fwd + input.throttle * 13 * dt)
        this.skid = fwd > 5 && input.throttle < -0.8
      } else if (input.throttle < 0) fwd = Math.max(-2.6, fwd + input.throttle * 5 * dt)
      // Hills count: hard work up, a free ride down.
      fwd -= Math.sin(this.pitch) * 7.5 * dt
      fwd -= fwd * (0.1 + (fwd > top ? 0.22 : 0) + (paved ? 0 : 0.1)) * dt
      if (Math.abs(input.throttle) < 0.05 && Math.abs(fwd) < 0.8) fwd *= Math.exp(-3 * dt)
      const most = Math.min(pace / 1.5, 12.5 / Math.max(pace, 0.1)) * (this.skid ? 1.5 : 1)
      const yaw = this.wheel * most * Math.sign(fwd || 1)
      this.heading += yaw * dt
      this.lean = damp(this.lean, clamp(Math.atan((yaw * fwd) / 11), -0.82, 0.82), 9, dt)
      this.vx = Math.sin(this.heading) * fwd
      this.vz = -Math.cos(this.heading) * fwd
    } else {
      this.heading += this.wheel * 0.5 * dt
      this.lean = damp(this.lean, this.wheel * 0.3, 4, dt)
    }
    this.speed = fwd

    if (input.handbrake && !this.airborne) this.crouch = Math.min(0.32, this.crouch + dt)
    if (this.held && !input.handbrake && !this.airborne) {
      // A tap clears a curb. Held down first, it clears a hedge.
      this.vy = Math.max(0, this.vy) + 4.3 + this.crouch * 8
      this.airborne = true
      this.airTime = 0
      this.hopped = true
      this.heave.v += 1.5
      if (Math.abs(this.wheel) > 0.4) {
        this.spins = 1
        this.twistLeft = Math.PI * 2
        // All the way round in time for the landing.
        this.twistRate = (Math.sign(this.wheel) * Math.PI * 2) / ((2 * this.vy) / GRAVITY - 0.06)
      }
    }
    if (!input.handbrake) this.crouch = 0
    this.held = input.handbrake && !this.airborne
    if (this.twistLeft > 0) {
      const turn = Math.min(this.twistLeft, Math.abs(this.twistRate) * (this.airborne ? 1 : 2) * dt)
      this.twist += turn * Math.sign(this.twistRate)
      this.twistLeft -= turn
      if (this.twistLeft <= 0) this.twist = 0
    }
    this.travel(dt, world, 0.5, [0], 0.3)
    this.follow(dt, world, 0.55)
    this.spin += (this.speed * dt) / 0.34
  }

  protected show(dt: number, input: VehicleInput): void {
    const push = !this.airborne && input.throttle > 0.05
    // Standing on the pedals throws the bike from side to side.
    const effort = push ? clamp(0.25 + this.turbo - this.speed * 0.012, 0, 1) : 0
    this.rock = damp(this.rock, effort, 5, dt)
    this.heave.step(dt, -this.crouch * 0.5)
    this.nod.step(dt, (push ? 0.03 + this.turbo * 0.05 : 0) - (input.throttle < -0.1 && this.speed > 2 ? 0.09 : 0) - this.crouch * 0.12)
    this.sway.step(dt, 0)
    this.frame.position.y = Math.max(0, this.heave.x * 0.4)
    this.frame.rotation.set(this.nod.x, -this.twist, -this.lean + this.sway.x * 0.4 + Math.sin(this.pedals.turn) * this.rock * 0.1)
    const rise = this.heave.x * 0.5 + this.rock * 0.03
    this.seat.position.y = this.saddle + rise
    // The pedals and the bars stay where they are while the rider moves.
    this.pedals.y = PEDALS - rise
    this.pedals.grip.y = GRIP - rise
    for (const w of this.wheels) w.rotation.x = -this.spin
    // Feet rest while the bike coasts.
    if (push) this.pedals.turn += (Math.max(1.5, this.speed) * dt * (0.42 - this.turbo * 0.1)) / 0.34
    this.cranks.rotation.x = -this.pedals.turn
  }
}

/** How each kind of car drives. Speeds are in metres per second. */
interface CarFeel {
  mass: number
  power: number
  top: number
  /** With the turbo all the way up. */
  flat: number
  grip: number
  /** How much the body leans, and how slowly it settles. */
  soft: number
}

const FEEL: Record<CarKind, CarFeel> = {
  hatch: { mass: 1.1, power: 15, top: 24, flat: 41, grip: 19, soft: 0.75 },
  sedan: { mass: 1.4, power: 13.5, top: 25, flat: 43, grip: 17.5, soft: 0.95 },
  suv: { mass: 1.8, power: 13, top: 24, flat: 42, grip: 16.5, soft: 1.15 },
  pickup: { mass: 2.1, power: 12.5, top: 24, flat: 40, grip: 15.5, soft: 1.3 },
  ev: { mass: 1.7, power: 18, top: 25, flat: 44, grip: 18.5, soft: 0.8 },
  offroad: { mass: 2, power: 12.5, top: 23, flat: 38, grip: 15.5, soft: 1.45 },
  minivan: { mass: 2, power: 12, top: 24, flat: 40, grip: 15.5, soft: 1.3 },
  van: { mass: 2.6, power: 10.5, top: 22, flat: 36, grip: 14, soft: 1.5 },
  bus: { mass: 6, power: 6, top: 19, flat: 28, grip: 10, soft: 1.6 },
  classic: { mass: 1.7, power: 10.5, top: 22, flat: 37, grip: 13.5, soft: 1.75 },
}

/** Share of top speed where the next gear comes in. */
const GEARS = [0, 0.17, 0.35, 0.56, 0.8, 1.15, 1.6]
/** Seconds of sliding for each colour of spark. */
const TIERS = [0.55, 1.25, 2.1]

export class Car extends Vehicle {
  readonly kind = 'car' as const
  readonly name: string
  readonly eraRide: 'car' | 'vintage'
  /** 0 when the tires hold, 1 in a full slide. */
  slide = 0
  /** Sliding on purpose, and how good a slide it is so far: 0 to 3. */
  drifting = false
  tier = 0
  /** Seconds of push left from a drift that was let go. */
  boost = 0
  /** Set for the frame a drift pays out, to its tier. */
  payout = 0
  /** 0 to 1 within the current gear. */
  revs = 0.2
  gear = 1
  /** Tires spinning at the start. */
  scrabble = 0
  model: CarKind = 'suv'
  /** From bumper to bumper, and from door to door. */
  long = 4.6
  wide = 1.85
  override readonly roof = { wide: 1.6, long: 3, high: 1.55 }
  private feel = FEEL.suv
  private yaw = 0
  private charge = 0
  private accel = 0
  private spin = 0
  private steerVis = 0
  private wheels: THREE.Object3D[] = []
  private front: THREE.Object3D[] = []
  private body: THREE.Group
  private paint: THREE.BufferAttribute[] = []
  private brake = 0
  /** The driver's foot is on it. */
  get braking(): boolean {
    return this.brake > 0.5
  }

  private radius = 0.34

  constructor(look: { name: string; eraRide: 'car' | 'vintage' } | null = null) {
    super()
    this.name = look?.name ?? 'car'
    this.eraRide = look?.eraRide ?? 'car'
    this.body = new THREE.Group()
    this.group.add(this.body)
    this.body.rotation.order = 'YXZ'
    this.seat.position.set(-0.38, 0.78, -0.05)
    this.tune(this.eraRide === 'vintage' ? 'classic' : 'suv')
  }

  private tune(kind: CarKind): void {
    this.model = kind
    this.feel = FEEL[kind]
    this.mass = this.feel.mass
    const { soft } = this.feel
    this.heave.set(105 / soft, 0.36 / Math.sqrt(soft))
    this.nod.set(85 / soft, 0.38 / Math.sqrt(soft))
    this.sway.set(75 / soft, 0.4 / Math.sqrt(soft))
  }

  /** Put the modelled car on once it has loaded. */
  dress(kind: CarKind, model: CarModel, paint: THREE.Color): void {
    this.tune(kind)
    const parts = singleCar(model, paint)
    this.paint = parts.paint
    this.body.add(parts.body)
    this.radius = model.radius
    this.long = model.long
    this.wide = model.wide
    this.out.side = model.wide / 2 + 0.97
    this.seat.position.set(...model.seat)
    // Just ahead of the windshield, so the hood fills the foot of the view.
    const at = model.body.getAttribute('position')
    let top = 0
    for (let i = 0; i < at.count; i++) if (Math.abs(at.getX(i)) < 0.75 && Math.abs(at.getZ(i) + HOOD) < 0.2) top = Math.max(top, at.getY(i))
    this.eye = new THREE.Vector3(0, top + 0.18, -HOOD)
    for (const z of [model.front, model.rear]) {
      for (const side of [1, -1]) {
        const steer = new THREE.Group()
        const spin = new THREE.Group()
        const tyre = parts.wheel()
        if (side < 0) tyre.rotation.y = Math.PI
        spin.add(tyre)
        steer.add(spin)
        steer.position.set(side * model.track, model.radius, z)
        steer.userData.hub = model.radius
        this.group.add(steer)
        this.wheels.push(spin)
        if (z === model.front) this.front.push(steer)
      }
    }
  }

  repaint(paint: THREE.Color): void {
    for (const attr of this.paint) {
      for (let i = 0; i < attr.count; i++) attr.setXYZ(i, paint.r, paint.g, paint.b)
      attr.needsUpdate = true
    }
  }

  /** Brake lights, kept in the fourth paint value. */
  private setBrake(on: number): void {
    if (Math.abs(on - this.brake) < 0.02) return
    this.brake = on
    for (const attr of this.paint) {
      for (let i = 0; i < attr.count; i++) attr.setW(i, on)
      attr.needsUpdate = true
    }
  }

  place(x: number, z: number, heading: number, world: World): void {
    super.place(x, z, heading, world)
    this.drifting = false
    this.yaw = this.slide = this.charge = this.tier = this.boost = this.scrabble = 0
  }

  update(dt: number, input: VehicleInput, world: World): void {
    this.payout = 0
    super.update(dt, input, world)
  }

  protected move(dt: number, input: VehicleInput, world: World): void {
    const { feel } = this
    const paved = world.onPaved(this.x, this.z, this.y)
    this.build(dt, input)
    this.boost = Math.max(0, this.boost - dt)
    let fx = Math.sin(this.heading)
    let fz = -Math.cos(this.heading)
    let fwd = this.vx * fx + this.vz * fz
    let lat = -this.vx * fz + this.vz * fx
    const pace = Math.abs(fwd)
    this.turnWheel(dt, input.steer, 5.2 - Math.min(2.4, pace * 0.07))
    const before = fwd
    const held = !this.airborne || this.airTime < 0.12
    if (held) {
      this.drift(dt, input, fwd, lat, paved)
      const top = (feel.top + (feel.flat - feel.top) * this.turbo + (this.boost > 0 ? 9 : 0)) * (paved ? 1 : 0.62)
      if (input.throttle > 0 && fwd > -0.5) {
        const pull = feel.power * (1 + this.turbo * 0.25 + (this.boost > 0 ? 0.9 : 0)) * (paved ? 1 : 0.72)
        fwd += input.throttle * pull * Math.max(0, 1 - (Math.max(0, fwd) / top) ** 2.2) * dt
      } else if (input.throttle < 0 && fwd > 0.3) fwd = Math.max(0, fwd + input.throttle * 21 * dt)
      else if (input.throttle !== 0) fwd += input.throttle * 7 * (1 - Math.min(1, Math.abs(Math.min(0, fwd)) / 7.5)) * dt
      else fwd -= Math.sign(fwd) * Math.min(Math.abs(fwd), (1.3 + pace * 0.1) * dt)
      if (fwd > top) fwd -= Math.min(fwd - top, (paved ? 5 : 11) * dt)
      if (input.handbrake && !this.drifting && pace > 0.3) fwd -= Math.sign(fwd) * Math.min(pace, 11 * dt)
      fwd -= Math.sin(this.pitch) * 5 * dt
      this.scrabble = input.throttle > 0.7 && fwd > 0.2 && fwd < 6 ? damp(this.scrabble, 1, 9, dt) : damp(this.scrabble, 0, 6, dt)

      // Tight at a walking pace. Faster, the tires decide how much turn there is.
      const grip = feel.grip * (paved ? 1 : 0.7)
      let most = Math.min(pace / 5, grip / Math.max(pace, 0.1))
      const slip = Math.atan2(lat, Math.max(3, pace))
      // Steering further into a deep slide does less, so nobody spins out.
      if (this.drifting) most *= 2.3 * (1 - 0.8 * clamp(-slip * Math.sign(this.wheel), 0, 0.95))
      const wish = this.wheel * most * (fwd < -0.3 ? -1 : 1)
      this.yaw = damp(this.yaw, wish, this.drifting ? 5.5 : 9 / Math.sqrt(feel.mass), dt)
      const bite = this.drifting ? 1.45 : paved ? 7.5 : 3.6
      const kept = lat * Math.exp(-bite * dt)
      // What the tires scrub off sideways comes back as speed, so a drift is never the slow way round.
      fwd += (Math.abs(lat) - Math.abs(kept)) * (this.drifting ? 0.5 : 0.3) * Math.sign(fwd || 1)
      lat = kept
    } else {
      this.yaw = damp(this.yaw, this.wheel * 0.7, 1.5, dt)
      this.scrabble = 0
    }
    this.vx = fx * fwd - fz * lat
    this.vz = fz * fwd + fx * lat
    // The car turns first. Its weight comes round after it.
    this.heading += this.yaw * dt
    fx = Math.sin(this.heading)
    fz = -Math.cos(this.heading)
    this.speed = this.vx * fx + this.vz * fz
    this.slide = held ? clamp((Math.abs(-this.vx * fz + this.vz * fx) - 1.2) / 6, 0, 1) : 0
    this.accel = damp(this.accel, (fwd - before) / dt, 12, dt)
    this.travel(dt, world, 0.95, [1.35, -1.35], 0.22)
    this.follow(dt, world, 1.4)
    this.heave.step(dt, 0)
    this.nod.step(dt, clamp(this.accel * 0.0042 * feel.soft, -0.1, 0.085))
    this.sway.step(dt, clamp(this.yaw * this.speed * 0.0065 * feel.soft, -0.17, 0.17))
    this.spin -= (this.speed * (1 + this.scrabble * 1.5) * dt) / this.radius
  }

  /** Hold the brake in a bend to slide. Let go and the car springs out of it. */
  private drift(dt: number, input: VehicleInput, fwd: number, lat: number, paved: boolean): void {
    if (!this.drifting && input.handbrake && fwd > 7.5 && Math.abs(this.wheel) > 0.25) {
      this.drifting = true
      this.charge = 0
      this.heave.v += 0.9
    }
    if (!this.drifting) return
    if (Math.abs(lat) > 1.6) this.charge += dt * (paved ? 1 : 0.7)
    this.tier = TIERS.filter((t) => this.charge > t).length
    if (input.handbrake && fwd > 5) return
    if (!input.handbrake && this.tier > 0) {
      this.payout = this.tier
      this.boost = 0.35 + this.tier * 0.4
      const f = forwardFromHeading(this.heading)
      const kick = 2 + this.tier * 1.8
      this.vx += f.x * kick
      this.vz += f.z * kick
      this.nod.v += 0.5
    }
    this.drifting = false
    this.charge = 0
    this.tier = 0
  }

  protected show(dt: number, input: VehicleInput): void {
    const share = Math.max(0, this.speed) / this.feel.top
    // Change down later than up, or it hunts between two gears.
    if (share > GEARS[this.gear] && this.gear < GEARS.length - 1) {
      this.gear += 1
      this.nod.v -= 0.35
    } else if (this.gear > 1 && share < GEARS[this.gear - 1] - 0.05) this.gear -= 1
    const low = GEARS[this.gear - 1]
    const at = clamp((share - low) / (GEARS[this.gear] - low), 0, 1)
    const revs = this.airborne && input.throttle > 0 ? 1 : 0.18 + (this.gear > 1 ? 0.27 : 0) + at * (this.gear > 1 ? 0.5 : 0.75) + this.scrabble * 0.2
    this.revs = damp(this.revs, revs, 13, dt)
    this.body.position.y = clamp(this.heave.x, -0.13, 0.15)
    this.body.rotation.set(this.nod.x, 0, this.sway.x)
    // In a slide the front wheels point where the car is going.
    const point = this.drifting ? clamp(this.course - this.heading, -0.6, 0.6) : this.wheel * (0.52 - Math.min(0.3, Math.abs(this.speed) * 0.014))
    this.steerVis = damp(this.steerVis, point, 14, dt)
    this.setBrake((input.throttle < 0 && this.speed > 0.5) || (input.handbrake && !this.drifting) ? 1 : 0)
    for (const w of this.wheels) w.rotation.x = this.spin
    for (const w of this.front) w.rotation.y = -this.steerVis
    // Wheels hang when there is nothing under them.
    for (const w of this.group.children) if (w.userData.hub !== undefined) w.position.y = w.userData.hub - (this.airborne ? 0.07 : 0)
  }
}

/** Height of the skids above the model's own origin, and of the top of the rotor. */
const SKIDS = 0.24
const MAST = 2.9

export class Helicopter extends Vehicle {
  readonly kind = 'heli' as const
  override readonly roof = { wide: 1.5, long: 4.4, high: 2 }
  /** Rotor speed, 0 to 1. It has to spool up before it lifts. */
  power = 0
  private yaw = 0
  private lean = 0
  private roll = 0
  private clock = 0
  private rotor: THREE.Group
  private tailRotor: THREE.Group
  private body: THREE.Group
  /** What an eye makes of blades going round faster than it can follow. */
  private readonly blur = new THREE.MeshBasicMaterial({ color: 0x23262a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })

  constructor() {
    super()
    this.body = new THREE.Group()
    this.group.add(this.body)
    this.rotor = new THREE.Group()
    this.rotor.position.set(0, 2.66, 0.28)
    this.tailRotor = new THREE.Group()
    this.tailRotor.position.set(0.13, 1.92, 4.62)
    this.body.add(this.rotor, this.tailRotor)
    this.body.rotation.order = 'YXZ'
    this.body.add(this.seat)
    this.mass = 1.6
    this.seat.position.set(-0.31, 0.99, 0.04)
    this.eye = new THREE.Vector3(0, 1.25, -1.75)
  }

  /** Put the modelled one on once it has loaded. */
  dress(parts: Record<'body' | 'glass' | 'rotor' | 'tail', THREE.BufferGeometry>): void {
    const paint = new THREE.Color(0xd9581c)
    this.body.add(painted(parts.body, paint), painted(parts.glass, paint, true))
    this.rotor.add(painted(parts.rotor, paint))
    const tail = painted(parts.tail, paint)
    // It is modelled lying flat, as the big one is.
    tail.rotation.z = -Math.PI / 2
    this.tailRotor.add(tail)
    for (const [hub, reach, on] of [[this.rotor, 3.75, 'y'], [this.tailRotor, 0.58, 'x']] as const) {
      const disc = new THREE.Mesh(new THREE.RingGeometry(reach * 0.12, reach, 48, 1), this.blur)
      if (on === 'y') disc.rotation.x = -Math.PI / 2
      else disc.rotation.y = Math.PI / 2
      disc.renderOrder = 4
      hub.add(disc)
    }
  }

  protected move(dt: number, input: VehicleInput, world: World): void {
    this.build(dt, input)
    this.power = Math.min(1, this.power + dt / 1.3)
    const live = this.power > 0.75 ? 1 : 0
    this.turnWheel(dt, input.steer, 3.4)
    this.yaw = damp(this.yaw, this.wheel * (1.15 - this.turbo * 0.45) * live, 3.2, dt)
    this.heading += this.yaw * dt
    const fx = Math.sin(this.heading)
    const fz = -Math.cos(this.heading)
    let fwd = this.vx * fx + this.vz * fz
    let lat = -this.vx * fz + this.vz * fx
    const down = this.agl < 0.06
    const wish = down && input.ascend <= 0 ? 0 : input.throttle * (input.throttle > 0 ? 40 + 35 * this.turbo : 16) * live
    // It leans into every change of speed and hangs on to the speed it has.
    const push = clamp((wish - fwd) * (Math.abs(input.throttle) < 0.05 ? 0.75 : 0.9), -17, 15 + this.turbo * 9)
    fwd += push * dt
    lat *= Math.exp(-(down ? 6 : 0.95) * dt)
    if (down) fwd *= Math.exp(-3 * dt)
    this.lean = damp(this.lean, clamp(-push * 0.024 - fwd * 0.0022, -0.46, 0.42), 3.4, dt)
    this.roll = damp(this.roll, clamp(-this.yaw * fwd * 0.012 - this.yaw * 0.14 + lat * 0.012, -0.62, 0.62), 3, dt)
    this.vx = fx * fwd - fz * lat
    this.vz = fz * fwd + fx * lat
    this.speed = fwd
    this.vy = damp(this.vy, input.ascend * (input.ascend > 0 ? 13 + this.turbo * 6 : 13) * live, Math.abs(input.ascend) < 0.05 ? 1.7 : 1.5, dt)
    const roofed = world.blockers.roofAt(this.x + this.vx * dt, this.z + this.vz * dt)
    if (roofed == null || this.y < roofed - 0.4) this.travel(dt, world, 1.6, [0], 0.3)
    else {
      this.x += this.vx * dt
      this.z += this.vz * dt
    }
    this.y += this.vy * dt
    // Under a bridge it stays there, and pushed at one from the side it ducks under.
    const lid = world.soffit(this.x, this.z, this.y) - MAST
    if (this.y > lid) {
      this.y = Math.max(lid, this.y - (Math.abs(this.vy) + 7) * dt)
      this.vy = Math.min(0, this.vy)
    }
    const ground = Math.max(world.surface(this.x, this.z, this.y), world.isDeep(this.x, this.z) ? world.waterLevel + 0.9 : -Infinity)
    const roof = world.blockers.roofAt(this.x, this.z)
    const floor = (roof != null && this.y > roof - 1 ? Math.max(roof, ground) : ground) - SKIDS
    // The air it pushes down piles up near the ground and softens the landing.
    const cushion = this.y - floor
    if (cushion < 5 && this.vy < -2.2 - cushion) this.vy = damp(this.vy, -2.2 - cushion, 7, dt)
    if (this.y < floor) {
      if (this.vy < -0.6) {
        this.heave.v += this.vy * 0.6
        this.landed = { time: 0, hit: -this.vy, spins: 0 }
      }
      this.y = floor
      this.vy = Math.max(0, this.vy)
    }
    if (this.y > ground + 420) {
      this.y = ground + 420
      this.vy = Math.min(0, this.vy)
    }
    this.agl = this.y - floor
    this.heave.step(dt, 0)
    this.nod.step(dt, 0)
    this.sway.step(dt, 0)
    this.clock += dt
  }

  protected show(dt: number): void {
    const hover = clamp(this.agl / 3, 0, 1)
    this.body.position.y = this.heave.x * 0.6 + Math.sin(this.clock * 1.3) * 0.07 * hover
    this.body.rotation.set((this.lean + Math.sin(this.clock * 0.9) * 0.012) * hover + this.nod.x * 0.4, 0, (this.roll + Math.sin(this.clock * 1.1 + 1) * 0.016) * hover + this.sway.x * 0.4)
    this.whirl(dt)
  }

  /** Nobody at the controls: let the rotor run down. */
  coast(dt: number): void {
    if (this.power <= 0) return
    this.power = Math.max(0, this.power - dt / 5)
    this.whirl(dt)
  }

  private whirl(dt: number): void {
    const power = this.power * this.power
    this.rotor.rotation.y += dt * power * (30 + Math.abs(this.vy) * 0.4 + Math.abs(this.speed) * 0.1)
    this.tailRotor.rotation.x += dt * power * 44
    this.blur.opacity = 0.13 * power
  }

  rpm(): number {
    return this.power * (0.7 + Math.max(0, this.vy) * 0.05 + Math.abs(this.speed) * 0.014 + Math.abs(this.lean) * 0.5)
  }
}

/** [Placeholder] A pair of ponies and a wagon. The model is not a sourced 1860s or 1950s vehicle. */
export class Wagon extends Vehicle {
  readonly kind = 'car' as const
  readonly name = 'wagon'
  readonly eraRide = 'wagon' as const
  private spin = 0
  private readonly bed = new THREE.Group()
  private readonly team = [new Pony(0x7a4a2c, 0x1d1613), new Pony(0xa87a4a, 0xe3d3b0)]
  private stride = 0
  /** Big wheels turn slower than small ones. */
  private readonly wheels: { spin: THREE.Object3D; pace: number }[] = []

  constructor() {
    super()
    this.mass = 1.5
    this.bed.rotation.order = 'YXZ'
    this.bed.add(this.seat)
    this.group.add(this.bed)
    this.team.forEach((pony, i) => {
      pony.group.position.set(i ? 0.37 : -0.37, 0, -1.02)
      this.group.add(pony.group)
    })
    this.seat.position.set(0, 1.17, -0.06)
  }

  /** Put the modelled one on once it has loaded. */
  dress(parts: Record<'body' | 'pole' | 'front' | 'rear', THREE.BufferGeometry>): void {
    const paint = new THREE.Color(0xffffff)
    this.bed.add(painted(parts.body, paint))
    this.group.add(painted(parts.pole, paint))
    for (const [part, z, radius] of [['front', -0.45, 0.42], ['rear', 1.15, 0.52]] as const) {
      const wheel = painted(parts[part], paint)
      for (const side of [1, -1]) {
        const spin = new THREE.Group()
        const one = wheel.clone()
        if (side < 0) one.rotation.y = Math.PI
        spin.add(one)
        spin.position.set(side * 0.8, radius, z)
        this.group.add(spin)
        this.wheels.push({ spin, pace: 0.42 / radius })
      }
    }
  }

  protected move(dt: number, input: VehicleInput, world: World): void {
    this.build(dt, input)
    this.turnWheel(dt, input.steer, 3)
    let fwd = this.vx * Math.sin(this.heading) - this.vz * Math.cos(this.heading)
    // A walk, a trot, and with turbo a gallop.
    const wish = input.throttle > 0 ? input.throttle * (6.5 + 7 * this.turbo) : input.throttle * 2
    const pull = wish > fwd ? 2.6 + this.turbo * 2 : input.throttle < 0 ? 6 : 1.8
    fwd += clamp(wish - fwd, -pull * dt, pull * dt)
    const pace = Math.abs(fwd)
    const yaw = this.wheel * Math.min(pace / 3.6, 7 / Math.max(pace, 0.1)) * (fwd >= -0.2 ? 1 : -1)
    this.heading += yaw * dt
    this.vx = Math.sin(this.heading) * fwd
    this.vz = -Math.cos(this.heading) * fwd
    this.speed = fwd
    this.travel(dt, world, 1.05, [2, 0.6, -0.8], 0.15)
    this.follow(dt, world, 1.1)
    this.spin -= (this.speed * dt) / 0.42
    // Longer strides rather than ever quicker ones.
    this.stride += (fwd * dt) / (1.3 + pace * 0.19)
    // Wooden wheels find every stone.
    this.heave.v += Math.sin(this.spin * 3.1) * pace * 0.05 * dt * 60 * 0.12
    this.heave.step(dt, 0)
    this.nod.step(dt, clamp((wish - fwd) * 0.006, -0.04, 0.05))
    this.sway.step(dt, yaw * fwd * 0.012 + Math.sin(this.spin * 1.7) * Math.min(0.03, pace * 0.004))
  }

  protected show(): void {
    for (const { spin, pace } of this.wheels) spin.rotation.x = this.spin * pace
    this.bed.position.y = clamp(this.heave.x, -0.12, 0.12)
    this.bed.rotation.set(this.nod.x, 0, this.sway.x)
    // Not quite in step with each other.
    this.team.forEach((pony, i) => pony.step(this.stride + i * 0.09, Math.abs(this.speed)))
  }
}
