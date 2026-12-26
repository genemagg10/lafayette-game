import * as THREE from 'three'
import type { Walker } from './actor.ts'
import type { Feats } from './arcade.ts'
import type { AudioBus } from './audio.ts'
import type { ChaseCamera } from './camera.ts'
import type { CarState } from './cars.ts'
import { Fx, type Puff } from './fx.ts'
import type { Input } from './input.ts'
import { BusSeat } from './passenger.ts'
import { Bike, Car, Helicopter, Wagon } from './vehicles.ts'
import { wetness } from './wet.ts'
import type { World } from './world.ts'

/** How wet a street is when tires throw the water up. */
const SOAKED = 0.35
/** Spark colours for each stage of a drift. */
const SPARKS = [0xffffff, 0x6fc3ff, 0xffa13d, 0xff5fc8]

/** Turns what the rides and the runners do into smoke, sound, a nudge of the camera and a cheer. */
export class Feel {
  readonly fx: Fx
  private readonly audio: AudioBus
  private readonly cam: ChaseCamera
  private readonly feats: Feats
  private readonly world: World
  private readonly drift = document.getElementById('drift')
  private emit = 0
  private tier = 0
  private click = 0
  private lit = false
  private shown = ''
  private showFor = 0

  constructor(scene: THREE.Scene, world: World, audio: AudioBus, cam: ChaseCamera, feats: Feats) {
    this.fx = new Fx(scene)
    this.world = world
    this.audio = audio
    this.cam = cam
    this.feats = feats
  }

  update(dt: number, ride: Bike | Car | Wagon | Helicopter | BusSeat | null, walker: Walker, input: Input, cars: Iterable<CarState & { v: number }>): void {
    this.emit += dt
    const beat = this.emit > 1 / 32
    if (beat) this.emit = 0
    const turbo = ride ? ride.turbo : walker.turbo
    if (turbo > 0.12 && !this.lit) {
      this.lit = true
      this.audio.boost(0)
      this.cam.punch(9)
    } else if (turbo < 0.05) this.lit = false

    if (ride) {
      if (ride.landed && !(ride instanceof Helicopter || ride instanceof BusSeat)) this.touchdown(ride)
      if (ride.landed && ride instanceof Helicopter) {
        this.audio.land(ride.landed.hit * 1.5)
        this.cam.kick(ride.landed.hit)
      }
      if (ride.knock > 1.5) this.crash(ride.x, ride.y, ride.z, ride.knock)
    }
    if (ride instanceof Car) this.car(ride, input, beat)
    else if (ride instanceof Bike) this.bike(dt, ride, input, beat)
    else if (ride instanceof Helicopter) this.wash(ride, beat)
    else if (ride instanceof BusSeat) this.bus(ride)
    else if (ride && beat && Math.abs(ride.speed) > 4) this.dust(ride, 1, 0.8)
    if (!(ride instanceof Car)) for (const id of ['fl', 'fr', 'rl', 'rr']) this.fx.lift(id)
    if (!(ride instanceof Bike)) this.fx.lift('bike')
    if (!ride) this.runner(walker, beat)
    if (beat && wetness.value > SOAKED) this.mist(cars)

    this.showFor -= dt
    if (this.drift) {
      const text = this.showFor > 0 ? this.shown : ''
      if (this.drift.textContent !== text) this.drift.textContent = text
      this.drift.style.opacity = text ? '1' : '0'
    }
  }

  /** A few big words in the middle of the view. */
  shout(text: string, seconds = 1.1, color = '#fff'): void {
    this.shown = text
    this.showFor = seconds
    if (!this.drift) return
    this.drift.style.color = color
    this.drift.classList.remove('spring')
    void this.drift.offsetWidth
    this.drift.classList.add('spring')
  }

  crash(x: number, y: number, z: number, power: number): void {
    this.audio.crunch(power)
    this.cam.kick(power)
    if (power > 4) this.fx.puff('spark', x, y + 0.6, z, Math.min(16, Math.round(power)), power * 0.5)
    if (power > 6) navigator.vibrate?.(24)
  }

  private touchdown(ride: Bike | Car | Wagon): void {
    const { time, hit, spins } = ride.landed!
    if (time < 0.2 && hit < 2) return
    this.audio.land(hit)
    if (hit > 3) this.cam.kick(hit * 0.55)
    const kind = this.grit(ride)
    if (hit > 2) this.fx.ring(kind, ride.x, ride.y, ride.z, 10, 2 + hit * 0.4, ride instanceof Bike ? 0.5 : 0.9)
    if (spins > 0) {
      this.shout('360!', 1.2, '#ffd36b')
      this.feats.tell('spin', spins)
    } else if (time > 0.75) this.shout(`${time.toFixed(1)}s air`)
    if (time > 0.75) this.feats.tell('air', time)
  }

  private car(car: Car, input: Input, beat: boolean): void {
    const { fx } = this
    const kind = this.grit(car)
    const paved = kind === 'smoke'
    const pace = Math.abs(car.speed)
    const down = !car.airborne
    const wet = wetness.value > SOAKED
    this.audio.engine(car.model === 'classic' ? 0.8 : 1, car.revs, Math.max(0, input.throttle))
    this.audio.tires(down ? Math.max(car.drifting ? 0.35 + car.slide * 0.65 : car.slide * 0.8, car.scrabble * 0.4) : 0, paved, down ? pace : 0)
    const f = { x: Math.sin(car.heading), z: -Math.cos(car.heading) }
    const braking = input.throttle < -0.8 && car.speed > 9
    const marking = down && paved && (car.slide > 0.3 || car.scrabble > 0.6 || braking || (input.handbrake && !car.drifting && car.speed > 4))
    for (const [id, along, side] of [['rl', -1.38, -0.74], ['rr', -1.38, 0.74], ['fl', 1.35, -0.74], ['fr', 1.35, 0.74]] as const) {
      const x = car.x + f.x * along - f.z * side
      const z = car.z + f.z * along + f.x * side
      const rear = along < 0
      if (marking && (rear || car.slide > 0.6 || braking)) fx.skid(id, x, this.world.surface(x, z, car.y), z, 0.42 + car.slide * 0.3)
      else fx.lift(id)
      if (!beat || !rear || !down) continue
      if (paved && (car.slide > 0.25 || car.scrabble > 0.5)) fx.puff(wet ? 'spray' : 'smoke', x, car.y + 0.15, z, 1, 0.7, car.vx * 0.25, car.vz * 0.25, 0.6 + car.slide * 0.6)
      else if (!paved && pace > 4) fx.puff(kind, x, car.y + 0.15, z, 1, 0.9, car.vx * 0.2, car.vz * 0.2, 0.5 + pace * 0.03 + car.slide * 0.5)
      else if (wet && pace > 7) fx.puff('spray', x - car.vx * Math.random() * 0.06, car.y + 0.12, z - car.vz * Math.random() * 0.06, 1, 0.5, car.vx * 0.45, car.vz * 0.45, 0.5 + pace * 0.03)
      if (car.tier > 0) fx.puff('spark', x, car.y + 0.08, z, 1 + car.tier, 2.4 + car.tier, car.vx * 0.75, car.vz * 0.75, 1, SPARKS[car.tier])
      if (car.boost > 0 || car.turbo > 0.6) fx.puff('spark', car.x - f.x * 2.3 - f.z * side * 0.6, car.y + 0.32, car.z - f.z * 2.3 + f.x * side * 0.6, 1, 0.6, car.vx * 0.7, car.vz * 0.7, 1.2, car.boost > 0 ? SPARKS[2] : SPARKS[1])
    }
    if (car.tier > this.tier) {
      this.audio.sparkUp(car.tier)
      this.shout(['', 'Drift', 'Nice drift', 'Super drift'][car.tier], 0.9, `#${new THREE.Color(SPARKS[car.tier]).getHexString()}`)
    }
    this.tier = car.tier
    if (car.payout > 0) {
      this.audio.boost(car.payout)
      this.cam.punch(6 + car.payout * 5)
      this.feats.tell('drift', car.payout)
    }
  }

  /** The hum of the floor, and the engine at the back. */
  private bus(seat: BusSeat): void {
    const pace = seat.speed
    this.audio.engine(0.55, 0.05 + ((pace % 5.5) / 5.5) * 0.3 * Math.min(1, pace / 2), pace > 0.2 && (seat.bus?.brake ?? 1) < 0.5 ? 0.45 : 0)
    this.audio.tires(0, true, pace * 0.8)
  }

  private bike(dt: number, bike: Bike, input: Input, beat: boolean): void {
    const kind = this.grit(bike)
    const paved = kind === 'smoke'
    const pace = Math.abs(bike.speed)
    this.audio.engine(0, 0, 0)
    this.audio.tires(bike.skid ? 0.5 : 0, paved, bike.airborne ? 0 : pace * 0.8)
    const x = bike.x - Math.sin(bike.heading) * 0.52
    const z = bike.z + Math.cos(bike.heading) * 0.52
    if (bike.skid && paved) this.fx.skid('bike', x, bike.y, z, 0.5, 0.06)
    else this.fx.lift('bike')
    if (bike.hopped) {
      this.audio.whoosh(0.4)
      this.fx.ring(kind, bike.x, bike.y, bike.z, 6, 1.4, 0.35)
    }
    if (beat && !bike.airborne && ((!paved && pace > 3) || bike.skid)) this.fx.puff(paved ? 'dust' : kind, x, bike.y + 0.1, z, 1, 0.5, bike.vx * 0.2, bike.vz * 0.2, 0.3 + pace * 0.025)
    if (input.throttle < 0.05 && pace > 1.5) {
      this.click -= dt * pace
      if (this.click <= 0) {
        this.click = 0.55
        this.audio.freewheel()
      }
    }
  }

  private wash(heli: Helicopter, beat: boolean): void {
    this.audio.tires(0, true, 0)
    if (!beat || heli.agl > 11 || heli.power < 0.5) return
    const ground = heli.y - heli.agl
    const near = 1 - heli.agl / 11
    const wet = this.world.isDeep(heli.x, heli.z)
    const kind = wet ? 'drop' : this.world.onPaved(heli.x, heli.z, ground) ? 'smoke' : 'dust'
    for (let i = 0; i < 2; i++) {
      const way = Math.random() * Math.PI * 2
      const r = 1.6 + Math.random() * 1.6
      this.fx.puff(kind, heli.x + Math.cos(way) * r, ground + 0.3, heli.z + Math.sin(way) * r, 1, 0.6, Math.cos(way) * 8 * near, Math.sin(way) * 8 * near, 0.5 + near * 0.6)
    }
  }

  private runner(walker: Walker, beat: boolean): void {
    this.audio.engine(0, 0, 0)
    this.audio.tires(0, true, 0)
    const { fx } = this
    const { x, y, z } = walker
    const kind = this.grit(walker)
    if (walker.landFx === 'pound') {
      this.cam.kick(13)
      fx.ring(kind, x, y, z, 26, 9, 1.1)
      fx.ring('grass', x, y, z, 10, 5)
      this.feats.tell('pound')
    } else if (walker.landFx === 'soft') fx.ring(kind, x, y, z, 8, 2.4, 0.5)
    else if (walker.touchdown > 5) {
      this.audio.land(walker.touchdown * 0.35)
      fx.ring(kind, x, y, z, 5, 1.5, 0.3)
    }
    if (!beat) return
    if (walker.swimming && walker.speed > 0.6) fx.puff('drop', x, this.world.waterLevel, z, 1, 1)
    else if (walker.flying && walker.speed > 9 && walker.agl < 7) {
      const wet = this.world.isDeep(x, z)
      const ground = wet ? this.world.waterLevel : y - walker.agl
      if (Math.random() < 1 - walker.agl / 7) fx.puff(wet ? 'drop' : kind, x, ground + 0.1, z, wet ? 3 : 1, wet ? 2.4 : 1, walker.vx * 0.3, walker.vz * 0.3, 0.8)
    } else if (walker.onGround && walker.turbo > 0.35 && walker.speed > 6) fx.puff(kind, x, y + 0.08, z, 1, 0.5, 0, 0, 0.28 + walker.turbo * 0.25)
  }

  /** Mist behind the town's cars on a wet street, for the first few in sight. */
  private mist(cars: Iterable<CarState & { v: number }>): void {
    let left = 6
    for (const { x, y, z, heading, v } of cars) {
      if (v < 7) continue
      const [fx, fz] = [Math.sin(heading), -Math.cos(heading)]
      const back = 1.9 + Math.random() * v * 0.06
      this.fx.puff('spray', x - fx * back, y + 0.12, z - fz * back, 1, 0.7, fx * v * 0.4, fz * v * 0.4, 0.6 + v * 0.03)
      if (--left === 0) return
    }
  }

  /** What flies up from under a foot or a wheel: water in a creek, pale dust on a street, or dirt. */
  private grit({ x, y, z }: { x: number; y: number; z: number }): Puff {
    return this.world.wading(x, z, y) ? 'drop' : this.world.onPaved(x, z, y) ? 'smoke' : 'dust'
  }

  /** Dirt behind the wheels. */
  private dust(ride: { x: number; y: number; z: number; vx: number; vz: number }, count: number, size: number): void {
    const kind = this.grit(ride)
    if (kind !== 'smoke') this.fx.puff(kind, ride.x, ride.y + 0.15, ride.z, count, 0.9, ride.vx * 0.15, ride.vz * 0.15, size)
  }
}
