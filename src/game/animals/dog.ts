import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector3 } from 'three'
import { clamp, damp, headingFromForward, wrapAngle } from '../math.ts'
import { threadMaterial } from '../wires.ts'
import { Paw } from './beasts.ts'
import { slope } from './deer.ts'
import { between, type Animal, type Band, type Country, type Now, type You } from './life.ts'
import { SIT, crouch, pace, sitting } from './poses.ts'

/** A dog somebody in town has. */
export interface Pet {
  name: string
  breed: 'golden' | 'lab' | 'shepherd'
  /** Its coat, against the usual one for its breed. */
  tint?: readonly [number, number, number]
}

/** Somebody out with a dog. */
export interface Keeper {
  readonly pet: Pet
  /** Whether they are out on the street. */
  readonly out: boolean
  readonly x: number
  readonly y: number
  readonly z: number
  readonly heading: number
  readonly v: number
  /** Seconds they stand and wait for it. */
  linger: number
  /** How tight the leash is, 0 to 1. */
  pull: number
  /** Where the leash is held. */
  hand(into: Vector3): Vector3
}

/** How far from its person a dog gets, in metres. */
const LEASH = 1.75
/** Metres of leash from hand to collar when it is all let out. Most of the time some of it is taken in. */
const LINE = 1.95

/** How near its middle comes to somebody it likes, and how far that moves toward its front feet in a sit. */
const ARM = 0.67
const SLIDE = 0.3

/** A dog on a walk. It trots along beside its person, stops to smell things, and is glad to meet you. */
export class Dog implements Band {
  readonly members: Animal[]
  readonly leave = 140
  readonly keeper: Keeper
  private readonly dog: Animal
  /** The side of its person it keeps to: 1 is right. */
  private readonly side = Math.random() < 0.5 ? 1 : -1
  private readonly spot = { x: 0, z: 0 }
  /** Seconds of petting still to come, until it finds something to smell, and before it barks again. */
  private petted = 0
  private smell = between(4, 12)
  private hush = 0
  /** Seconds its person has stood still. */
  private stood = 0
  /** How far it is sitting and how hard it is wagging, 0 to 1. */
  private sit = 0
  private wag = 0.3
  private beat = Math.random() * 9
  private lean = 0
  private readonly crown = new Vector3()

  constructor(dog: Animal, keeper: Keeper, land: Country) {
    this.dog = dog
    this.members = [dog]
    this.keeper = keeper
    this.join(land)
  }

  /** Nowhere, once its person has gone in. */
  get x(): number {
    return this.keeper.out ? this.dog.x : Infinity
  }

  get z(): number {
    return this.dog.z
  }

  /** The top of its head, where a hand goes. */
  get head(): Vector3 {
    return this.on(this.crown, 0.31 - this.sit * 0.46, 0.735 + this.sit * 0.045 - this.dog.down * 0.5)
  }

  /** Where the leash is clipped on: the side of the collar that faces its person. */
  clip(into: Vector3): Vector3 {
    const { dog, keeper } = this
    this.on(into, 0.27 - this.sit * 0.41 + dog.down * 0.1, 0.6 - dog.down * 0.24)
    const [dx, dz] = [keeper.x - into.x, keeper.z - into.z]
    const d = Math.hypot(dx, dz) || 1
    into.x += (dx / d) * 0.062
    into.z += (dz / d) * 0.062
    return into
  }

  /** Somebody has a hand on its head. */
  pat(): void {
    this.petted = 2.7
  }

  private on(into: Vector3, ahead: number, up: number): Vector3 {
    const { x, y, z, heading, size } = this.dog
    return into.set(x + Math.sin(heading) * ahead * size, y + up * size, z - Math.cos(heading) * ahead * size)
  }

  /** A spot beside its person, so many metres ahead. */
  private beside(ahead: number, out: number): { x: number; z: number } {
    const { x, z, heading } = this.keeper
    const [s, c] = [Math.sin(heading), Math.cos(heading)]
    return { x: x + s * ahead + c * out * this.side, z: z - c * ahead + s * out * this.side }
  }

  private join(land: Country): void {
    const { dog, keeper } = this
    const { x, z } = this.beside(0.7, 0.62)
    dog.put(x, land.floor(x, z, keeper.y), z, keeper.heading)
    dog.v = keeper.v
    dog.mood = 'go'
  }

  update(dt: number, now: Now, land: Country): void {
    const { dog, keeper } = this
    if (!keeper.out) return
    if (dog.far(keeper) > LEASH * 3) this.join(land)
    this.petted -= dt
    this.smell -= dt
    this.hush -= dt
    dog.t -= dt
    this.stood = keeper.v < 0.15 ? this.stood + dt : 0
    this.decide(now, land)
    this.go(dt, now, land)
    // Its person waits for it, up to a point.
    const far = dog.far(keeper)
    keeper.pull = damp(keeper.pull, clamp((far / LEASH - 0.62) / 0.38, 0, 1), 6, dt)
    if (this.petted > 0 || (dog.mood === 'greet' && dog.far(now.you) < 2.6) || (dog.mood === 'smell' && far > LEASH * 0.8)) keeper.linger = 0.4
    this.stand(dt, now, land)
  }

  private decide({ you }: Now, land: Country): void {
    const { dog, keeper } = this
    const near = dog.far(you)
    const level = Math.abs(you.y - dog.y) < 2
    if (level && you.speed > 5 && near < 11 && this.hush <= 0) {
      // Something fast went by. Somebody has to say something about it.
      this.hush = between(7, 14)
      land.call('dog', dog, 0.45)
    }
    if (this.petted > 0) dog.mood = 'glad'
    else if (level && near < 3.4 && you.speed < 2.6) {
      if (dog.mood === 'go' || dog.mood === 'smell' || dog.mood === 'glad') [dog.mood, dog.t] = ['greet', between(5, 9)]
      // It can't go on forever: there is a walk to finish.
      else if (dog.mood === 'greet' && dog.t < 0) dog.mood = 'done'
    } else if (dog.mood !== 'smell') dog.mood = 'go'
    if (dog.mood === 'go' && this.smell < 0 && keeper.v > 0.5) {
      const [s, c] = [Math.sin(dog.heading), Math.cos(dog.heading)]
      const out = between(0.3, 0.9) * this.side
      Object.assign(this.spot, land.ease(dog.x + c * out + s * 0.5, dog.z + s * out - c * 0.5, 0.3, dog.y))
      ;[dog.mood, dog.t] = ['smell', between(1.8, 3.8)]
    }
    if (dog.mood === 'smell' && dog.t < 0) [dog.mood, this.smell] = ['go', between(9, 26)]
  }

  /** Where it wants to be. */
  private goal({ you, time }: Now): { x: number; z: number } {
    const { dog, keeper } = this
    if (dog.mood === 'smell') return this.spot
    if (dog.mood !== 'greet' && dog.mood !== 'glad') return this.beside(0.75 + Math.sin(time * 0.45 + dog.seed * 20) * 0.45, 0.62 + Math.sin(time * 0.31 + dog.seed * 9) * 0.16)
    // As close to you as the leash lets it.
    const [dx, dz] = [you.x - keeper.x, you.z - keeper.z]
    const d = Math.hypot(dx, dz) || 1
    const r = clamp(d - ARM + this.sit * SLIDE, 0.45, LEASH * 0.85)
    return { x: keeper.x + (dx / d) * r, z: keeper.z + (dz / d) * r }
  }

  private go(dt: number, now: Now, land: Country): void {
    const { dog, keeper } = this
    const { you } = now
    const to = this.goal(now)
    const [ex, ez] = [to.x - dog.x, to.z - dog.z]
    const off = Math.hypot(ex, ez)
    const march = dog.mood === 'go' || dog.mood === 'done' ? keeper.v : 0
    const met = dog.mood === 'greet' || dog.mood === 'glad'
    let want = headingFromForward(ex + Math.sin(keeper.heading) * march * 0.9, ez - Math.cos(keeper.heading) * march * 0.9)
    let speed = clamp(march + (ex * Math.sin(dog.heading) - ez * Math.cos(dog.heading)) * 1.5, 0, Math.max(1.6, march + 2.4))
    if (march < 0.2 && off < (this.stood > 0.8 ? 0.35 : 0.14)) {
      speed = 0
      want = met ? dog.toward(you) : dog.mood === 'smell' ? dog.heading : keeper.heading
    }
    const turn = wrapAngle(want - dog.heading)
    dog.heading += clamp(turn, -1, 1) * Math.min(1, dt * 5)
    dog.v = damp(dog.v, speed * clamp(Math.cos(turn) + 0.25, 0.15, 1), 6, dt)
    if (dog.v < 0.02) dog.v = 0
    dog.x += Math.sin(dog.heading) * dog.v * dt
    dog.z -= Math.cos(dog.heading) * dog.v * dt

    // Never past the end of the leash.
    const [lx, lz] = [dog.x - keeper.x, dog.z - keeper.z]
    const long = Math.hypot(lx, lz)
    if (long > LEASH) {
      const k = 1 - Math.min(1, dt * 9) * (1 - LEASH / long)
      dog.x = keeper.x + lx * k
      dog.z = keeper.z + lz * k
    }
    if (Math.abs(you.y - dog.y) < 2) this.dodge(dt, you)
    Object.assign(dog, land.ease(dog.x, dog.z, 0.2, dog.y))
    dog.y = damp(dog.y, land.floor(dog.x, dog.z, dog.y), 14, dt)
  }

  /** Out from under whatever you are riding. Nobody is ever touched. */
  private dodge(dt: number, you: You): void {
    const { dog } = this
    const [dx, dz] = [dog.x - you.x, dog.z - you.z]
    if (you.speed > 5) {
      const [ux, uz] = [you.vx / you.speed, you.vz / you.speed]
      const ahead = dx * ux + dz * uz
      const aside = dz * ux - dx * uz
      if (ahead < -2.5 || ahead > 3 + you.speed * 0.5 || Math.abs(aside) > 1.7) return
      const step = Math.min(1.7 - Math.abs(aside), 12 * dt) * (Math.sign(aside) || 1)
      dog.x -= uz * step
      dog.z += ux * step
      return
    }
    const near = Math.hypot(dx, dz)
    const room = ARM - 0.05 - this.sit * SLIDE
    if (near > room) return
    const k = (room - near) / Math.max(near, 0.05)
    dog.x += dx * k
    dog.z += dz * k
  }

  private stand(dt: number, { you, time }: Now, land: Country): void {
    const { dog } = this
    const { pose } = dog
    const near = dog.far(you)
    const met = dog.mood === 'greet' || dog.mood === 'glad'
    const was = this.sit
    this.sit = damp(was, dog.v < 0.15 && (dog.mood === 'glad' || (!met && dog.mood !== 'smell' && this.stood > 1)) ? 1 : 0, 5, dt)
    // The front feet stay where they are and the rest comes up to them.
    const slide = (this.sit - was) * SLIDE * dog.size
    dog.x += Math.sin(dog.heading) * slide
    dog.z -= Math.cos(dog.heading) * slide
    dog.down = damp(dog.down, dog.mood === 'smell' && dog.v < 0.6 ? 1 : 0, 6, dt)
    const trots = dog.v > 1.7
    dog.step = (dog.step + (dog.v * dt) / (trots ? 1.15 : 0.82)) % 1000
    crouch(pose)
    const go = clamp(dog.v / 0.7, 0, 1) * (1 - this.sit)
    if (go > 0.03) pace(pose, trots ? 'trot' : 'walk', dog.step, go * 0.82)
    if (dog.down > 0.02) {
      pose[Paw.neck] -= (1.25 + Math.sin(time * 1.3 + dog.seed * 9) * 0.12) * dog.down
      pose[Paw.head] += (0.42 + Math.sin(time * 17) * 0.05) * dog.down
    }
    sitting(pose, this.sit)
    this.lean = damp(this.lean, slope(dog, land, 0.3), 9, dt)
    dog.pitch = this.lean + SIT.pitch * this.sit
    dog.lift = SIT.lift * this.sit * dog.size

    this.wag = damp(this.wag, met ? 1 : dog.down > 0.5 ? 0.25 : 0.42, 4, dt)
    this.beat += dt * (6 + this.wag * 12)
    pose[Paw.wag] = Math.sin(this.beat) * (0.18 + this.wag * 0.5)
    pose[Paw.tail] = (0.3 + this.wag * 0.45) * (1 - this.sit)
    // Mouth open: it is having a good time.
    pose[Paw.jaw] = -(0.2 + Math.sin(time * 21 + dog.seed * 9) * 0.07) * (1 - dog.down)
    const eyes = near < 7 && dog.down < 0.5 ? clamp(wrapAngle(dog.toward(you) - dog.heading), -1.2, 1.2) : Math.sin(Math.floor(time * 0.6 + dog.seed * 9) * 2.4) * 0.45
    dog.look = damp(dog.look, eyes, 6, dt)
    pose[Paw.look] = -dog.look * 0.8
    if (met && near < 2.6) pose[Paw.head] += 0.3
    pose[Paw.ears] = met ? 0.25 : 0
  }
}

const PARTS = 8

/** The leashes, all in one piece. Each hangs loose or runs straight, depending on how far the dog is. */
export class Leashes extends Mesh {
  private readonly at: BufferAttribute
  private readonly way: BufferAttribute
  private readonly most: number
  private readonly a = new Vector3()
  private readonly b = new Vector3()
  private readonly d = new Vector3()

  constructor(most: number) {
    const n = most * (PARTS + 1) * 2
    const at = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage)
    const way = new BufferAttribute(new Int8Array(n * 4), 4, true).setUsage(DynamicDrawUsage)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', at)
    geometry.setAttribute('aWay', way)
    geometry.setAttribute('aThick', new BufferAttribute(new Float32Array(n).fill(0.007), 1))
    geometry.setAttribute('aTone', new BufferAttribute(new Float32Array(n).fill(0.05), 1))
    const index: number[] = []
    for (let i = 0; i < most; i++) for (let k = 0; k < PARTS; k++) {
      const o = (i * (PARTS + 1) + k) * 2
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
    }
    geometry.setIndex(index)
    geometry.setDrawRange(0, 0)
    super(geometry, threadMaterial(0, 26, 40))
    this.name = 'leashes'
    this.at = at
    this.way = way
    this.most = most
    this.frustumCulled = false
    this.visible = false
  }

  update(dogs: readonly Dog[]): void {
    const { a, b, d, at, way } = this
    const n = Math.min(this.most, dogs.length)
    this.visible = n > 0
    this.geometry.setDrawRange(0, n * PARTS * 6)
    if (!n) return
    for (let i = 0, o = 0; i < n; i++) {
      dogs[i].keeper.hand(a)
      dogs[i].clip(b)
      const far = a.distanceTo(b)
      const loose = Math.min(LINE - far, 0.12 + far * 0.08)
      const sag = Math.sqrt((3 * far * Math.max(0, loose)) / 8)
      for (let k = 0; k <= PARTS; k++) {
        const t = k / PARTS
        d.subVectors(b, a)
        d.y -= 4 * sag * (1 - 2 * t)
        d.normalize()
        for (const side of [-1, 1]) {
          at.setXYZ(o, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t), a.z + (b.z - a.z) * t)
          way.setXYZW(o++, d.x, d.y, d.z, side)
        }
      }
    }
    at.needsUpdate = way.needsUpdate = true
  }
}
