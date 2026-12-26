import { clamp, damp, wrapAngle } from '../math.ts'
import type { Voice } from '../voices.ts'
import { DUCK_LEGS, Wing } from './birds.ts'
import { Animal, around, between, pick, type Band, type Country, type Now } from './life.ts'
import { peck, settle, soar, strut } from './poses.ts'

/** How a kind of bird behaves on the ground. */
export interface Manners {
  /** Metres in one stride. */
  stride: number
  walk: number
  run: number
  /** How far the neck turns and the body tips to reach the ground. */
  reach: number
  tip: number
  /** Height of the hips. */
  hips: number
  /** A bird modeled afloat stands this much higher, in its own size. */
  legs?: number
  /** How much of the time it pecks, and how much it looks about. It walks the rest. */
  feed?: number
  watch?: number
  /** Metres between birds. */
  room: number
  /** They step aside for somebody this close who is walking. */
  shy: number
  /** And take off from somebody faster than `bolt` metres a second, this many seconds before they arrive. */
  bolt: number
  warn: number
  wing: { speed: number; up: number; far: number; bow: number; beat: number }
  /** How far they wander from home. */
  roam: number
  /** What they say to each other, when alarmed, and how loud. */
  say?: { idle: Voice; alarm?: Voice; loud: number; every: readonly [number, number] }
  /** The neck held out in front in the air. */
  stretch?: number
}

export const TURKEYS: Manners = {
  stride: 0.62, walk: 0.85, run: 4.6, reach: 1.75, tip: 0.42, hips: 0.4, room: 1.5, shy: 3, bolt: 6.5, warn: 0.75,
  wing: { speed: 11, up: 4.5, far: 34, bow: 4, beat: 4.6 }, roam: 65,
  say: { idle: 'yelp', loud: 0.3, every: [5, 16] }, stretch: 1,
}

export const GEESE: Manners = {
  stride: 0.42, walk: 0.6, run: 2.6, reach: 1.9, tip: 0.3, hips: 0.02, legs: DUCK_LEGS, room: 1.4, shy: 2.6, bolt: 6, warn: 0.8,
  wing: { speed: 14, up: 7, far: 60, bow: 10, beat: 3.4 }, roam: 45,
  say: { idle: 'honk', alarm: 'honk', loud: 0.32, every: [9, 26] }, stretch: 1.25,
}

export const PIGEONS: Manners = {
  stride: 0.15, walk: 0.42, run: 1.2, reach: 1.5, tip: 0.35, hips: 0.07, feed: 0.4, watch: 0.1, room: 0.42, shy: 1.5, bolt: 2.4, warn: 0.62,
  wing: { speed: 11, up: 9, far: 26, bow: 11, beat: 6.5 }, roam: 22,
}

export const CROWS: Manners = {
  stride: 0.24, walk: 0.6, run: 1.5, reach: 1.4, tip: 0.4, hips: 0.09, room: 1.6, shy: 5, bolt: 3, warn: 1.1,
  wing: { speed: 11, up: 8, far: 45, bow: 9, beat: 3.6 }, roam: 40,
  say: { idle: 'crow', alarm: 'crow', loud: 0.3, every: [8, 24] },
}

/** Birds that walk about together, pecking, and fly up when they have to. */
export class Flock implements Band {
  readonly members: Animal[]
  readonly leave = 175
  x: number
  z: number
  private readonly home: { x: number; z: number }
  private readonly manners: Manners
  private readonly fits: (x: number, z: number) => boolean
  private readonly slots: { a: number; r: number }[]
  /** Where they are headed. */
  private goal: { x: number; z: number }
  private moveOn = between(8, 25)
  private speak = between(1, 6)
  private display = between(4, 20)
  /** Toms that still have to answer a noise. */
  private answers: { who: Animal; t: number }[] = []

  constructor(members: Animal[], at: { x: number; z: number }, manners: Manners, land: Country, fits: (x: number, z: number) => boolean) {
    this.members = members
    this.manners = manners
    this.fits = fits
    this.home = { ...at }
    this.goal = { ...at }
    this.x = at.x
    this.z = at.z
    this.slots = members.map((_, i) => ({ a: i * 2.4, r: manners.room * Math.sqrt(i + 0.4) }))
    members.forEach((bird, i) => {
      const spot = this.slot(i)
      const y = land.floor(spot.x, spot.z, null)
      bird.put(land.open(spot.x, spot.z, y) ? spot.x : at.x, y, spot.z, between(0, 6.28))
      bird.y = land.floor(bird.x, bird.z, null)
      bird.lift = (manners.legs ?? 0) * bird.size
      bird.mood = 'feed'
      bird.t = between(0, 5)
    })
  }

  private slot(i: number): { x: number; z: number } {
    const { a, r } = this.slots[i]
    return { x: this.goal.x + Math.cos(a) * r, z: this.goal.z + Math.sin(a) * r }
  }

  update(dt: number, now: Now, land: Country): void {
    const { members, manners } = this
    const { you } = now
    this.moveOn -= dt
    if (this.moveOn < 0) {
      this.moveOn = between(12, 38)
      const home = Math.hypot(this.goal.x - this.home.x, this.goal.z - this.home.z) > manners.roam * 0.6
      const from = home ? this.home : this.goal
      this.goal = around(from.x, from.z, home ? 0 : manners.room * 4, home ? manners.roam * 0.4 : manners.room * 14, (x, z) => this.fits(x, z) && Math.hypot(x - you.x, z - you.z) > manners.shy * 2) ?? this.goal
    }
    let [sx, sz] = [0, 0]
    members.forEach((bird, i) => {
      if (bird.hop) this.aloft(bird, dt)
      else {
        this.react(bird, now, land)
        if (!bird.hop) this.roam(bird, i, dt, now, land)
      }
      sx += bird.x
      sz += bird.z
    })
    this.x = sx / members.length
    this.z = sz / members.length
    this.talk(dt, now, land)
  }

  private react(bird: Animal, { you }: Now, land: Country): void {
    const { manners } = this
    const d = bird.far(you)
    if (d > 30 || Math.abs(you.y - bird.y) > 7) return
    // Is it coming this way?
    const closing = you.speed > 0.5 ? ((bird.x - you.x) * you.vx + (bird.z - you.z) * you.vz) / (you.speed * Math.max(d, 0.01)) : 0
    if (you.speed > manners.bolt && d < manners.shy * 0.6 + you.speed * manners.warn && closing > -0.2) {
      this.scatter(bird, you, land, 0)
      return
    }
    if (d < manners.shy + Math.max(0, you.speed - 1.5) * 0.7 && bird.mood !== 'flee') {
      bird.mood = 'flee'
      bird.t = between(0.6, 1.5)
      if (manners.say?.alarm && Math.random() < 0.3) land.call(manners.say.alarm, bird, manners.say.loud)
    }
    // Nobody is ever touched.
    if (d < 0.65) {
      const push = (0.65 - d) / Math.max(d, 0.05)
      bird.x += (bird.x - you.x) * push
      bird.z += (bird.z - you.z) * push
    }
  }

  /** Up it goes, and whoever is standing next to it. */
  private scatter(bird: Animal, from: { x: number; z: number }, land: Country, wait: number): void {
    const { wing, room } = this.manners
    const away = Math.atan2(bird.z - from.z, bird.x - from.x)
    let to: { x: number; z: number } | null = null
    for (let i = 0; i < 8 && !to; i++) {
      const turn = away + between(-0.5, 0.5) * (1 + i * 0.4)
      const r = wing.far * between(0.75, 1.2)
      const at = { x: bird.x + Math.cos(turn) * r, z: bird.z + Math.sin(turn) * r }
      if (this.fits(at.x, at.z)) to = at
    }
    to ??= around(this.home.x, this.home.z, 0, this.manners.roam, this.fits, 6)
    if (!to) return
    this.goal = to
    this.moveOn = between(14, 30)
    const side = Math.random() < 0.5 ? 1 : -1
    this.members.forEach((other, i) => {
      if (other.hop) return
      const d = Math.hypot(other.x - bird.x, other.z - bird.z)
      if (other !== bird && d > room * 7) return
      const spot = this.slot(i)
      const at = this.fits(spot.x, spot.z) ? spot : to
      other.mood = 'fly'
      other.fly({ x: at.x, y: land.floor(at.x, at.z, null), z: at.z }, wing.speed * between(0.92, 1.08), wing.up * between(0.75, 1.3), wing.bow * side * between(0.6, 1.3), wait + (other === bird ? 0 : d * 0.05 + Math.random() * 0.16))
    })
    const { say } = this.manners
    if (say?.alarm) land.call(say.alarm, bird, say.loud * 1.2)
  }

  private aloft(bird: Animal, dt: number): void {
    const { wing, stretch = 0, hips } = this.manners
    const s = bird.glide(dt)
    const { pose } = bird
    settle(pose)
    if (s === null) {
      bird.mood = 'watch'
      bird.t = between(0.5, 2)
      bird.pivot = 0
      return
    }
    if (s === 0) {
      // Head up: something is wrong.
      pose[Wing.neck] = 0.12
      return
    }
    bird.pivot = hips
    bird.step += dt * wing.beat * (s < 0.2 || s > 0.88 ? 1.25 : 1)
    const hard = s < 0.55 ? 1 : s > 0.86 ? 1.1 : 0.22 + 0.5 * Math.max(0, Math.sin(s * 40))
    soar(pose, bird.step, hard, s > 0.55 && s < 0.86 ? 0.2 : 0.08)
    const out = clamp(s * 8, 0, 1) * clamp((1 - s) * 8, 0, 1)
    pose[Wing.neck] = -stretch * out
    pose[Wing.head] = stretch * 0.75 * out
    pose[Wing.fan] = s > 0.82 ? 0.8 : 0.35
    pose[Wing.legs] = s > 0.85 || s < 0.08 ? 1 : 0.55
    pose[Wing.legL] = pose[Wing.legR] = s > 0.85 ? 0.7 : -1.1
  }

  private roam(bird: Animal, i: number, dt: number, { you, season, sunAlt }: Now, land: Country): void {
    const { manners, members } = this
    const { pose } = bird
    bird.t -= dt
    const to = this.slot(i)
    const off = bird.far(to)
    if (bird.t <= 0) {
      if (off > manners.room * 1.6) [bird.mood, bird.t] = ['walk', between(2, 6)]
      else {
        const roll = Math.random()
        const { feed = 0.62, watch = 0.2 } = manners
        ;[bird.mood, bird.t] = roll < feed ? ['feed', between(2, 6)] : roll < feed + watch ? ['watch', between(1, 3)] : ['walk', between(0.8, 2)]
      }
    }
    // Room for everybody.
    let [px, pz] = [0, 0]
    for (const other of members) {
      if (other === bird || other.hop) continue
      const d = bird.far(other)
      if (d < manners.room * 0.6) {
        px += (bird.x - other.x) / Math.max(d, 0.05)
        pz += (bird.z - other.z) / Math.max(d, 0.05)
      }
    }
    const crowded = Math.hypot(px, pz) > 0.2
    let want = bird.heading
    let speed = 0
    if (bird.mood === 'flee') {
      want = bird.toward(you) + Math.PI + (bird.seed - 0.5) * 0.9
      speed = clamp(manners.walk * 1.6 + you.speed * 0.8, manners.walk * 1.5, manners.run)
    } else if (bird.mood === 'walk') {
      want = off > manners.room * 0.7 ? bird.toward(to) : bird.heading + (bird.seed - 0.5) * dt * 8
      speed = manners.walk * (0.8 + bird.seed * 0.4) * (off > manners.room * 5 ? 1.7 : 1)
    } else if (crowded && bird.mood !== 'strut') {
      want = Math.atan2(px, -pz)
      speed = manners.walk * 0.5
    }
    const showing = bird.kind === 'tom' && season === 'spring' && sunAlt > 0.05 && bird.mood !== 'flee' && off < 9
    if (showing) speed *= 0.4
    if (speed > 0) bird.tread(land, want, speed, dt, 5)
    else bird.rest(dt)
    bird.step = (bird.step + (bird.v * dt) / (manners.stride * (1 + bird.v * 0.12))) % 1000

    settle(pose)
    const go = clamp(bird.v / manners.walk, 0, 1)
    if (go > 0.04) strut(pose, bird.step, go * (1 + clamp((bird.v - manners.walk) / manners.run, 0, 1) * 0.35))
    bird.down = damp(bird.down, bird.mood === 'feed' && bird.v < 0.12 && !showing ? 1 : 0, bird.mood === 'feed' ? 4 : 9, dt)
    if (bird.down > 0.02) peck(pose, bird.seed * 7 + Math.max(0, bird.t) * (0.55 + bird.seed * 0.3), bird.down, manners.reach)
    bird.pitch = -manners.tip * bird.down
    bird.pivot = manners.hips
    pose[Wing.legL] += manners.tip * bird.down
    pose[Wing.legR] += manners.tip * bird.down
    if (bird.v > manners.walk * 2) {
      // Running with the neck out.
      pose[Wing.neck] -= 0.45
      pose[Wing.head] += 0.35
    }
    // Looks about in jerks, the way birds do, and keeps an eye on you.
    const eyeing = bird.far(you) < manners.shy * 2.4 && bird.mood !== 'flee' ? clamp(wrapAngle(bird.toward(you) - bird.heading), -1.3, 1.3) : Math.sin(Math.floor(bird.t * 1.7 + bird.seed * 9) * 2.4) * 0.7
    bird.look = damp(bird.look, bird.down > 0.5 ? 0 : eyeing, 11, dt)
    pose[Wing.look] = -bird.look
    bird.roll = damp(bird.roll, 0, 5, dt)
    const much = (bird.show = damp(bird.show, showing ? 1 : 0, 2.4, dt))
    if (much > 0.01) {
      // Tail up and spread, feathers puffed, wings dragging.
      pose[Wing.tail] += 1.15 * much
      pose[Wing.fan] = much
      pose[Wing.puff] = 1 + 0.17 * much
      pose[Wing.neck] += 0.42 * much
      pose[Wing.head] -= 0.42 * much
      pose[Wing.droop] = -0.34 * much
    }
  }

  private talk(dt: number, { you, season }: Now, land: Country): void {
    const { say } = this.manners
    const near = Math.hypot(this.x - you.x, this.z - you.z) < 90
    if (say && near) {
      this.speak -= dt
      if (this.speak < 0) {
        this.speak = between(...say.every)
        land.call(say.idle, pick(this.members), say.loud)
      }
    }
    const toms = this.members.filter(({ kind }) => kind === 'tom')
    if (!toms.length || !near) return
    this.display -= dt
    if (this.display < 0) {
      this.display = season === 'spring' ? between(9, 26) : between(30, 80)
      this.answers.push({ who: pick(toms), t: 0 })
    }
    for (const answer of [...this.answers]) {
      answer.t -= dt
      if (answer.t > 0) continue
      this.answers.splice(this.answers.indexOf(answer), 1)
      land.call('gobble', answer.who, 0.75)
    }
  }

  /** A turkey tom gobbles back at any loud noise. Smaller birds leave. */
  startle(x: number, z: number, land: Country): void {
    const d = Math.hypot(this.x - x, this.z - z)
    if (d > 70) return
    this.members.forEach((bird) => {
      if (bird.kind === 'tom' && this.answers.length < 3) this.answers.push({ who: bird, t: 0.25 + Math.random() * 0.5 })
      else if (!bird.hop) [bird.mood, bird.t] = ['watch', between(1, 2.5)]
    })
    if (this.manners.bolt < 3.5 && d < 30) this.scatter(this.members[0], { x, z }, land, 0.05)
  }
}
