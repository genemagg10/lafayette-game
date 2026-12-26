import { Color, Frustum, Group, Matrix4, Sphere, Vector3, type Camera } from 'three'
import { Cover } from '../ground.ts'
import { F_WATER } from '../height.ts'
import { hash01 } from '../math.ts'
import type { Draw } from '../sights.ts'
import type { Work } from '../slices.ts'
import type { Quality } from '../pipeline.ts'
import type { Voice } from '../voices.ts'
import type { World } from '../world.ts'
import { Deer } from './deer.ts'
import { Dog, Leashes, type Keeper } from './dog.ts'
import { CROWS, Flock, GEESE, PIGEONS, TURKEYS, type Manners } from './flock.ts'
import { Herd } from './herd.ts'
import { KINDS, type KindName } from './kinds.ts'
import { Animal, around, between, pick, type Band, type Country, type Now } from './life.ts'
import { Perched } from './perched.ts'
import { Raft } from './raft.ts'
import { Skein, Soarers } from './sky.ts'
import { Squirrel } from './squirrel.ts'

/** Where some animals live, and when they are about. Every square of `cell` metres either has them or not. */
interface Habitat {
  name: string
  cell: number
  /** Chance that a square has them, 0 to 1. */
  chance: (now: Now) => number
  /** Whether they like a spot. */
  fits: (x: number, z: number) => boolean
  make: (at: { x: number; z: number }, now: Now) => Band | null
  /** They are put there while you are at least this near and at most that far. */
  near: number
  far: number
  /** How many of these at once. */
  most: number
}

/** Metres from the edge of the map that animals keep to. */
const MARGIN = 90
/** Paved places where pigeons are always about: Plaza Park, the station and the theater. */
const PIGEON_SPOTS = [[584, -428], [42, -560], [652, -386], [446, -470], [800, -428]] as const
/** How many animals are drawn, and how far off they appear. */
const CROWD: Record<Quality, { most: number; reach: number }> = { low: { most: 18, reach: 0.7 }, medium: { most: 34, reach: 0.85 }, high: { most: 60, reach: 1 } }
/** Feathers of the small birds that sit on wires: blackbirds, starlings and finches. */
const SMALL = [0x2c2b31, 0x35343d, 0x8a7a6b, 0xa9806c].map((hex) => new Color(hex))
/** Most pigeons are blue-gray. Some are sooty, rusty or nearly white. */
const PIGEON = [[1, 1, 1], [1, 1, 1], [1.1, 1.08, 1.05], [0.5, 0.5, 0.52], [0.42, 0.42, 0.45], [1.25, 0.92, 0.74], [1.9, 1.85, 1.75]].map(([r, g, b]) => new Color(r, g, b))
const COATS: Partial<Record<KindName, readonly Color[]>> = { small: SMALL, pigeon: PIGEON }

export class Fauna implements Country {
  readonly root = new Group()
  /** People out with a dog. */
  keepers: (() => Iterable<Keeper>) | null = null
  /** Cars standing or rolling near a spot. */
  cars: ((x: number, z: number, reach: number) => Iterable<{ x: number; z: number }>) | null = null
  private readonly world: World
  private readonly camera: Camera
  private readonly speak: (voice: Voice, at: { x: number; y: number; z: number }, loud: number) => unknown
  private readonly herds = new Map<KindName, Herd>()
  private readonly bands: { band: Band; key: string; habitat: Habitat }[] = []
  private readonly habitats: Habitat[]
  private readonly leashes = new Leashes(6)
  private crowd = CROWD.high
  private look = 0
  private next = 0
  private evening = between(6, 25)
  private readonly at = { x: Infinity, z: Infinity }
  private readonly gaze = new Vector3()
  private readonly frustum = new Frustum()
  private readonly lens = new Matrix4()
  private readonly ball = new Sphere()

  constructor(world: World, camera: Camera, speak: (voice: Voice, at: { x: number; y: number; z: number }, loud: number) => unknown) {
    this.world = world
    this.camera = camera
    this.speak = speak
    this.root.name = 'animals'
    this.root.add(this.leashes)
    this.habitats = this.places()
  }

  /** Model every kind, one at a time. */
  *build(): Work {
    for (const [name, kind] of Object.entries(KINDS) as [KindName, (typeof KINDS)[KindName]][]) {
      const herd = new Herd(name, kind.shape, 26, 'fine' in kind ? kind.fine : 1)
      this.herds.set(name, herd)
      this.root.add(...herd.parts)
      yield
    }
  }

  setQuality(quality: Quality): void {
    this.crowd = CROWD[quality]
  }

  // What the animals can ask about the town.

  get lake(): number {
    return this.world.waterline
  }

  floor(x: number, z: number, y: number | null): number {
    return this.world.surface(x, z, y)
  }

  cover(x: number, z: number): number | null {
    return this.world.height.flag(x, z) & F_WATER ? null : this.world.coverAt(x, z)
  }

  deep(x: number, z: number): boolean {
    return this.world.isDeep(x, z)
  }

  road(x: number, z: number, y: number): boolean {
    return this.world.onPaved(x, z, y)
  }

  trees(x: number, z: number, reach: number): number {
    return this.world.forest?.count(x, z, reach) ?? 0
  }

  trunks(x: number, z: number, reach: number): { x: number; y: number; z: number; r: number }[] {
    return this.world.forest?.trunks(x, z, reach) ?? []
  }

  open(x: number, z: number, y: number): boolean {
    const { world } = this
    if (!world.height.inBounds(x, z, MARGIN) || this.cover(x, z) === null || world.barred(x, z)) return false
    if (Math.abs(world.surface(x, z, y) - y) > 0.95 || world.blockers.resolve(x, z, 0.35, y).hit) return false
    for (const cars of [world.parked(x, z, 3), this.cars?.(x, z, 4) ?? []]) for (const car of cars) if (Math.hypot(car.x - x, car.z - z) < 2.1) return false
    return true
  }

  ease(x: number, z: number, r: number, y: number): { x: number; z: number } {
    const at = this.world.blockers.resolve(x, z, r, y)
    return { x: at.x, z: at.z }
  }

  unseen(x: number, z: number): boolean {
    const { position } = this.camera
    const [dx, dz] = [x - position.x, z - position.z]
    this.camera.getWorldDirection(this.gaze)
    return (dx * this.gaze.x + dz * this.gaze.z) / (Math.hypot(dx, dz) * (Math.hypot(this.gaze.x, this.gaze.z) || 1)) < 0.35
  }

  call(voice: Voice, at: { x: number; y: number; z: number }, loud: number): void {
    this.speak(voice, at, loud)
  }

  /** Open ground with room around it, off the pavement. */
  private meadow(x: number, z: number): boolean {
    const cover = this.cover(x, z)
    return cover !== null && cover !== Cover.paved && !this.world.paved(x, z) && this.roomy(x, z)
  }

  private roomy(x: number, z: number): boolean {
    const y = this.world.surface(x, z, null)
    return this.open(x, z, y) && this.open(x + 1.6, z, y) && this.open(x - 1.6, z, y) && this.open(x, z + 1.6, y) && this.open(x, z - 1.6, y)
  }

  private places(): Habitat[] {
    const { world } = this
    const meadow = (x: number, z: number) => this.meadow(x, z)
    /** A few of each kind, the first one first. */
    const some = (...parts: readonly (readonly [KindName, number, number?])[]) => parts.flatMap(([kind, n, scale]) => Array.from({ length: Math.round(n) }, () => this.animal(kind, scale)))
    const flock = (members: Animal[], at: { x: number; z: number }, manners: Manners, fits: (x: number, z: number) => boolean) => new Flock(members, at, manners, this, fits)
    const water = (x: number, z: number) => world.isDeep(x, z) && [[9, 0], [-9, 0], [0, 9], [0, -9]].every(([dx, dz]) => world.isDeep(x + dx, z + dz))
    /** Grass that runs down to the reservoir. */
    const shore = (x: number, z: number) => meadow(x, z) && Math.abs(world.height.sample(x, z) - world.waterLevel) < 9 && [[30, 0], [-30, 0], [0, 30], [0, -30], [21, 21], [-21, 21], [21, -21], [-21, -21]].some(([dx, dz]) => world.isDeep(x + dx, z + dz))
    const day = ({ sunAlt }: Now) => (sunAlt > 0 ? 1 : 0)
    return [
      {
        // Rio Grande turkeys were let go in these hills in the 1960s and 1970s, and moved into town.
        name: 'turkeys', cell: 215, near: 32, far: 150, most: 2, fits: meadow,
        chance: (now) => (now.year > 1980 ? 0.46 * day(now) * (1 - now.rain * 0.5) : 0),
        make: (at, { season }) => flock(some(['tom', season === 'spring' ? 2 : 1], ['hen', between(3, 6)], ['hen', season === 'summer' ? between(3, 6) : 0, 0.42]), at, TURKEYS, (x, z) => this.roomy(x, z)),
      },
      {
        name: 'deer', cell: 250, near: 42, far: 165, most: 2,
        fits: (x, z) => meadow(x, z) && world.coverAt(x, z) !== Cover.lawn && this.trees(x, z, 26) > 2,
        chance: ({ sunAlt }) => (sunAlt > 0.45 ? 0.28 : 0.55),
        make: (at, { season }) => new Deer(some(['doe', between(1, 3)], ['buck', season === 'spring' ? 0 : Math.random() < 0.45 ? 1 : 0], ['fawn', season === 'summer' ? between(0.6, 2) : 0]), at, this, (x, z) => this.roomy(x, z)),
      },
      {
        name: 'ducks', cell: 105, near: 18, far: 170, most: 3, fits: water,
        chance: () => 0.6,
        make: (at, { season }) => {
          const brood = season === 'spring' && Math.random() < 0.6
          return new Raft(brood ? some(['duck', 1], ['duckling', between(4, 8)]) : some(['drake', between(1, 4)], ['duck', between(1, 4)]), at, this)
        },
      },
      {
        name: 'geese afloat', cell: 170, near: 24, far: 190, most: 1, fits: water,
        chance: ({ year }) => (year > 1985 ? 0.4 : 0),
        make: (at) => new Raft(some(['goose', between(3, 7)]), at, this),
      },
      {
        name: 'geese', cell: 140, near: 26, far: 150, most: 1, fits: shore,
        chance: (now) => (now.year > 1985 ? 0.5 * day(now) : 0),
        make: (at) => flock(some(['goose', between(4, 8)]), at, GEESE, (x, z) => meadow(x, z)),
      },
      {
        name: 'crows', cell: 165, near: 26, far: 130, most: 1, fits: (x, z) => this.roomy(x, z),
        chance: (now) => 0.34 * day(now),
        make: (at) => flock(some(['crow', between(2, 5)]), at, CROWS, (x, z) => this.roomy(x, z)),
      },
      {
        name: 'pigeons', cell: 0, near: 16, far: 120, most: 2, fits: (x, z) => this.roomy(x, z),
        chance: (now) => day(now) * (1 - now.rain * 0.7),
        make: (at) => flock(some(['pigeon', between(8, 14)]), at, PIGEONS, (x, z) => this.roomy(x, z) && world.paved(x, z)),
      },
      {
        name: 'squirrels', cell: 62, near: 14, far: 62, most: 3, fits: (x, z) => this.cover(x, z) !== null && this.trunks(x, z, 9).length > 0,
        chance: (now) => 0.4 * day(now) * (1 - now.rain * 0.8),
        make: (at) => {
          const tree = pick(this.trunks(at.x, at.z, 9).filter(({ r }) => r > 0.13))
          return tree ? new Squirrel(this.animal('squirrel'), tree, this) : null
        },
      },
    ]
  }

  private animal(kind: KindName, scale = 1): Animal {
    const animal = new Animal(kind, scale)
    const coats = COATS[kind]
    if (coats) animal.tint.copy(pick(coats))
    // No two quite alike.
    animal.tint.multiplyScalar(0.88 + animal.seed * 0.24)
    return animal
  }

  update(dt: number, now: Now): void {
    if (this.herds.size < Object.keys(KINDS).length) return
    const { you } = now
    const { bands } = this
    // A jump to another part of town. Nobody saw what was there before.
    const jumped = Math.hypot(you.x - this.at.x, you.z - this.at.z) > 60
    this.at.x = you.x
    this.at.z = you.z
    for (const it of [...bands]) {
      const { band } = it
      if (Math.hypot(band.x - you.x, band.z - you.z) > band.leave) bands.splice(bands.indexOf(it), 1)
      else band.update(dt, now, this)
    }
    this.look -= dt
    if (jumped || this.look < 0) {
      this.look = 0.35
      if (jumped) for (const habitat of this.habitats) this.settle(habitat, now, true)
      else this.settle(this.habitats[this.next++ % this.habitats.length], now, false)
      this.wires(now, jumped)
      this.sky(now)
      this.walkies(now)
    }
    this.draw()
  }

  private count(): number {
    return this.bands.reduce((n, { band }) => n + band.members.length, 0)
  }

  /** See whether anybody of a kind lives in the squares around you, and put them there while you look away. */
  private settle(habitat: Habitat, now: Now, jumped: boolean): void {
    const { you } = now
    const { name, cell, most, near, fits } = habitat
    const far = habitat.far * this.crowd.reach
    let here = this.bands.filter((it) => it.habitat === habitat).length
    const chance = habitat.chance(now)
    if (here >= most || !chance || this.count() > this.crowd.most) return
    const spots: { key: string; tries: () => { x: number; z: number } | null }[] = []
    if (cell) {
      for (let j = Math.floor((you.z - far) / cell); j <= Math.floor((you.z + far) / cell); j++) {
        for (let i = Math.floor((you.x - far) / cell); i <= Math.floor((you.x + far) / cell); i++) {
          const seed = i * 7919 + j * 104729 + name.length * 31 + name.charCodeAt(0)
          if (hash01(seed) > chance) continue
          spots.push({
            key: `${name} ${i},${j}`,
            // The same corner of the square every time, so they can be found again.
            tries: () => {
              for (let k = 0; k < 7; k++) {
                const at = { x: (i + 0.12 + hash01(seed + k * 11 + 1) * 0.76) * cell, z: (j + 0.12 + hash01(seed + k * 17 + 2) * 0.76) * cell }
                if (fits(at.x, at.z)) return at
              }
              return null
            },
          })
        }
      }
    } else for (const [x, z] of PIGEON_SPOTS) spots.push({ key: `${name} ${x},${z}`, tries: () => around(x, z, 0, 7, fits, 14) })
    for (const { key, tries } of spots) {
      if (here >= most) return
      if (this.bands.some((it) => it.key === key)) continue
      const at = tries()
      if (!at) continue
      const d = Math.hypot(at.x - you.x, at.z - you.z)
      if (d > far || d < near * (jumped ? 0.7 : 1)) continue
      if (!jumped && d < far * 0.72 && !this.unseen(at.x, at.z)) continue
      const band = habitat.make(at, now)
      if (!band) continue
      this.bands.push({ band, key, habitat })
      here++
    }
  }

  private readonly onWires: Habitat = { name: 'wires', cell: 0, near: 20, far: 95, most: 3, chance: () => 1, fits: () => true, make: () => null }
  private readonly inSky: Habitat = { name: 'sky', cell: 0, near: 0, far: 0, most: 2, chance: () => 1, fits: () => true, make: () => null }

  /** Small birds, and now and then a few crows, on some of the wires along the street. */
  private wires({ you, sunAlt, rain }: Now, jumped: boolean): void {
    const { wires } = this.world
    if (!wires?.root.visible || sunAlt < 0 || this.count() > this.crowd.most) return
    let here = this.bands.filter((it) => it.habitat === this.onWires).length
    const rests = (x: number, z: number, reach: number) => wires.rests(x, z, reach)
    for (const rest of rests(you.x, you.z, this.onWires.far)) {
      if (here >= this.onWires.most) return
      const [x, z] = [(rest.a.x + rest.b.x) / 2, (rest.a.z + rest.b.z) / 2]
      const luck = hash01(Math.round(x * 13 + z * 7))
      const key = `wires ${Math.round(x)},${Math.round(z)}`
      if (luck > 0.17 * (1 - rain * 0.5) || this.bands.some((it) => it.key === key)) continue
      if (!jumped && !this.unseen(x, z) && Math.hypot(x - you.x, z - you.z) < 62) continue
      const crows = luck < 0.035
      const coat = pick(SMALL)
      const members = Array.from({ length: Math.round(crows ? between(1, 4) : between(4, 13)) }, () => this.animal(crows ? 'crow' : 'small', crows ? 1 : 1.12))
      if (!crows) for (const bird of members) bird.tint.copy(coat).multiplyScalar(0.85 + bird.seed * 0.3)
      this.bands.push({ band: new Perched(members, rest, rests), key, habitat: this.onWires })
      here++
    }
  }

  /** Vultures and hawks over the hills by day. Geese in a V, and crows going to roost, when the sun is low. */
  private sky({ you, sunAlt, rain, year }: Now): void {
    const up = this.bands.filter((it) => it.habitat === this.inSky)
    if (sunAlt > 0.14 && rain < 0.2 && !up.some(({ band }) => band instanceof Soarers)) {
      const at = around(you.x, you.z, 90, 230, (x, z) => this.world.height.inBounds(x, z, 10))
      const hawk = Math.random() < 0.45
      if (at) this.bands.push({ band: new Soarers(Array.from({ length: hawk ? Math.round(between(1, 2)) : Math.round(between(2, 4)) }, () => this.animal(hawk ? 'hawk' : 'vulture')), at, this), key: 'soaring', habitat: this.inSky })
    }
    if (sunAlt > 0.24 || sunAlt < -0.12 || up.some(({ band }) => band instanceof Skein)) return
    this.evening -= 0.35
    if (this.evening > 0) return
    this.evening = between(35, 80)
    const geese = year > 1985 && Math.random() < 0.62
    const heading = Math.random() * Math.PI * 2
    const [fx, fz] = [Math.sin(heading), -Math.cos(heading)]
    const aside = between(-50, 50)
    const from = { x: you.x - fx * 250 - fz * aside, z: you.z - fz * 250 + fx * aside }
    this.bands.push({ band: new Skein(Array.from({ length: Math.round(geese ? between(8, 13) : between(9, 18)) }, () => this.animal(geese ? 'goose' : 'crow')), from, heading, this), key: 'passing', habitat: this.inSky })
  }

  private readonly onLeash: Habitat = { name: 'dogs', cell: 0, near: 0, far: 0, most: 6, chance: () => 1, fits: () => true, make: () => null }

  /** Dogs go where their people go. */
  private walkies({ you }: Now): void {
    for (const keeper of this.keepers?.() ?? []) {
      const { name, breed, tint } = keeper.pet
      if (!keeper.out || Math.hypot(keeper.x - you.x, keeper.z - you.z) > 115 || this.bands.some((it) => it.key === name)) continue
      const dog = this.animal(breed)
      if (tint) dog.tint.setRGB(...tint)
      this.bands.push({ band: new Dog(dog, keeper, this), key: name, habitat: this.onLeash })
    }
  }

  private get dogs(): Dog[] {
    return this.bands.flatMap(({ band }) => (band instanceof Dog && band.keeper.out ? [band] : []))
  }

  /** A dog close enough to pet. */
  dogAt(x: number, y: number, z: number): Dog | null {
    let best: Dog | null = null
    for (const dog of this.dogs) {
      const { x: u, y: v, z: w } = dog.members[0]
      if (Math.hypot(u - x, w - z) < 1.75 && Math.abs(v - y) < 1 && (!best || Math.hypot(u - x, w - z) < Math.hypot(best.x - x, best.z - z))) best = dog
    }
    return best
  }

  /** Somebody new that you can see well from where you are. */
  meeting({ x, z }: { x: number; z: number }, knows: (kind: KindName) => boolean): KindName | null {
    for (const { band } of this.bands) {
      const kind = band.members[0].kind
      const high = band instanceof Soarers
      if (knows(kind) || Math.hypot(band.x - x, band.z - z) > (high ? 90 : 26)) continue
      if (band.members.some((it) => Math.hypot(it.x - x, it.z - z) < (high ? 90 : 15) && this.framed(it))) return kind
    }
    return null
  }

  /** Whether an animal is in the picture, away from its edges and not behind a wall. */
  private framed({ x, y, z, size }: Animal): boolean {
    const at = this.gaze.set(x, y + 0.3 * size, z).project(this.camera)
    if (at.z > 1 || Math.abs(at.x) > 0.72 || Math.abs(at.y) > 0.72) return false
    const { position } = this.camera
    for (let k = 0.15; k < 0.95; k += 0.1) if ((this.world.blockers.roofAt(position.x + (x - position.x) * k, position.z + (z - position.z) * k) ?? -Infinity) > position.y + (y - position.y) * k) return false
    return true
  }

  private draw(): void {
    const { camera, frustum, ball } = this
    const { position } = camera
    for (const herd of this.herds.values()) herd.begin()
    frustum.setFromProjectionMatrix(this.lens.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth)
    for (const { band } of this.bands) {
      if (Math.hypot(band.x - position.x, band.z - position.z) > band.leave + 40) continue
      for (const animal of band.members) {
        const { x, y, z, kind } = animal
        const d = Math.hypot(x - position.x, y - position.y, z - position.z)
        // The shadow of one just out of the picture can still fall into it.
        if (d > 12 && !frustum.intersectsSphere(ball.set(this.gaze.set(x, y + 0.5, z), 1.6))) continue
        this.herds.get(kind)?.put(animal, animal.tint, d > KINDS[kind].full)
      }
    }
    for (const herd of this.herds.values()) herd.send()
    this.leashes.update(this.dogs)
  }

  /** Nobody about, as in a memory. */
  clear(): void {
    this.bands.length = 0
    this.at.x = this.at.z = Infinity
    this.draw()
  }

  /** A horn or a loud bang. */
  startle(x: number, z: number): void {
    for (const { band } of this.bands) band.startle?.(x, z, this)
  }

  /** Animals on their feet in the street, for cars to wait for. */
  *underfoot(x: number, z: number, reach: number): Iterable<{ x: number; y: number; z: number }> {
    for (const { band } of this.bands) {
      if (!(band instanceof Flock || band instanceof Deer) || Math.abs(band.x - x) > reach + 30 || Math.abs(band.z - z) > reach + 30) continue
      for (const animal of band.members) if (!animal.hop && Math.abs(animal.x - x) < reach && Math.abs(animal.z - z) < reach) yield animal
    }
  }

  /** Animals near enough to turn a head. */
  sights(x: number, z: number, into: Draw[]): void {
    for (const { band } of this.bands) {
      if (Math.hypot(band.x - x, band.z - z) > 45) continue
      const best = band.members.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a))
      into.push({ at: best, lift: (band instanceof Dog ? 0.66 : 0.3) * best.size, pull: 1.7, reach: 26, mood: 'warm' })
    }
  }
}
