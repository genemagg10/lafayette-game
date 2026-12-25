import { DWELL } from './bart.ts'
import { Cover } from './ground.ts'
import { clamp, hash01 } from './math.ts'
import type { Season, WaterFile } from './types.ts'
import { RATE, type Voice } from './voices.ts'

/*
 * What there is to hear around town, from where it really comes: Highway 24 and BART, cars going by,
 * the creeks and the reservoir, leaves, rain, and the birds, frogs and crickets of Lafayette.
 * The sounds themselves are written in voices.ts.
 */

export interface Spot {
  x: number
  y: number
  z: number
}

/** What shoes come down on. */
export type Underfoot = 'pave' | 'grass' | 'crunch' | 'plank'

/** Where the town's sounds go in. */
export interface Bed {
  ctx: AudioContext
  out: AudioNode
}

/** What the ear can ask about the town. */
export interface Town {
  water: WaterFile
  /** What the ground is like at a spot. See `Cover`. Null on water. */
  cover: (x: number, z: number) => number | null
  /** Height of the ground. */
  floor: (x: number, z: number) => number
  /** A tree about so far away. */
  perch: (x: number, z: number, near: number, far: number) => (Spot & { tall: number }) | null
  /** How many trees stand within so many metres. */
  trees: (x: number, z: number, reach: number) => number
  /** The nearest point of the freeway, and how busy it is. Null before it was built. */
  freeway: () => (Spot & { busy: number }) | null
  /** The nearest part of a moving train. */
  train: () => (Spot & { speed: number }) | null
  /** Everything on wheels under way near a spot. */
  rolling: (x: number, z: number, reach: number) => Iterable<Spot & { v: number; kind: string }>
  /** Steel towers of the high-voltage line, by their feet. */
  towers: () => readonly Spot[]
}

/** How things stand right now. */
export interface Moment {
  ear: Spot
  you: Spot & { speed: number }
  sunAlt: number
  hour: number
  season: Season
  rain: number
  wet: number
  wind: number
  /** In a car or on the bus, behind glass. */
  shut: boolean
  /** How much of it your own ride drowns out, from 0 to 1. */
  drowned: number
  /** Somewhere else altogether, in a memory. */
  away: boolean
}

type Four = readonly [town: number, garden: number, hills: number, water: number]
type Three = readonly [summer: number, winter: number, spring: number]
type Pair = readonly [number, number]

/** Somebody who sings, calls, drums or barks. */
interface Kind {
  voice: Voice
  /** How common among the shops, in gardens, on the hills and beside still water. */
  home: Four
  year: Three
  /** Loudness ten metres away. */
  loud: number
  /** How often it repeats itself from one spot, and the seconds in between. */
  songs: Pair
  rest: Pair
  from: 'tree' | 'ground' | 'sky' | 'afar'
}

const kind = (voice: Voice, home: Four, year: Three, loud: number, songs: Pair, rest: Pair, from: Kind['from'] = 'tree'): Kind => ({ voice, home, year, loud, songs, rest, from })

const BY_DAY: readonly Kind[] = [
  kind('finch', [4, 4, 1, 1], [1, 0.4, 1.5], 0.15, [3, 7], [3, 8]),
  kind('crow', [3, 2, 1, 1], [1, 1, 1], 0.26, [2, 4], [3, 9]),
  kind('dove', [1.5, 3, 1.5, 1], [1, 0.2, 1.3], 0.15, [3, 6], [5, 10]),
  kind('towhee', [0.5, 3, 2, 1], [1, 0.7, 1.2], 0.12, [2, 5], [2, 7], 'ground'),
  kind('chickadee', [1, 3, 2, 1], [0.8, 1, 1], 0.12, [3, 7], [2, 6]),
  kind('titmouse', [0.5, 3, 5, 1.5], [0.7, 0.7, 1.6], 0.15, [4, 9], [2, 6]),
  kind('jay', [1, 3, 3, 1.5], [1, 1, 1], 0.2, [2, 5], [2, 7]),
  kind('wrentit', [0, 0.3, 3, 1], [1, 0.8, 1.3], 0.14, [3, 6], [6, 13], 'ground'),
  kind('acorn', [0.2, 1, 4, 1.5], [1, 1, 1], 0.19, [2, 5], [3, 8]),
  kind('quail', [0, 0.6, 2.5, 1], [0.8, 0.2, 1.5], 0.19, [2, 5], [3, 8], 'ground'),
  kind('hawk', [0.4, 0.6, 2, 1.2], [1, 0.8, 1], 0.5, [1, 3], [6, 14], 'sky'),
  kind('redwing', [0, 0, 0, 6], [0.5, 0.4, 1.8], 0.17, [4, 9], [3, 8]),
  kind('robin', [1, 2, 1, 1], [0.3, 1, 1.3], 0.14, [3, 6], [3, 8]),
  kind('whitecrown', [1, 2, 1.5, 1], [0, 1.4, 0.6], 0.14, [4, 8], [5, 11], 'ground'),
  kind('junco', [0.5, 1.6, 1.4, 0.6], [0.5, 1, 1.3], 0.12, [3, 7], [4, 9]),
  kind('phoebe', [0.8, 1, 0.5, 3], [1, 1, 1], 0.12, [4, 9], [1.5, 5], 'ground'),
  kind('drum', [0, 0.6, 1.6, 0.6], [0.3, 0.8, 1.4], 0.19, [2, 5], [6, 15]),
  kind('squirrel', [0.2, 1.4, 1, 0.4], [0.8, 1, 0.6], 0.13, [1, 3], [4, 10]),
  kind('dog', [0.1, 1.5, 0.2, 0], [1, 1, 1], 0.5, [1, 4], [1.5, 6], 'afar'),
]

const BY_NIGHT: readonly Kind[] = [
  kind('owl', [0.4, 1, 1.6, 1], [0.5, 1.6, 0.8], 0.24, [2, 5], [10, 22]),
  kind('screech', [0.2, 1, 1.6, 0.6], [1, 0.6, 1.3], 0.13, [2, 5], [7, 15]),
  kind('mockingbird', [1.4, 1.4, 0.2, 0.3], [0.8, 0, 1.7], 0.13, [3, 6], [0.6, 2.4]),
  kind('coyotes', [0, 0.05, 0.4, 0.15], [0.8, 1, 0.7], 2.6, [1, 1], [1, 2], 'afar'),
  kind('dog', [0.1, 0.8, 0.1, 0], [1, 1, 1], 0.45, [1, 3], [2, 7], 'afar'),
]

interface Singer {
  kind: Kind
  take: number
  at: Spot
  songs: number
  wait: number
}

const SEASONS: Record<Season, 0 | 1 | 2> = { summer: 0, winter: 1, spring: 2 }
const TAKES = 3
/** Different footsteps for each kind of ground. */
const STEPS = 5
/** All of it next to the footsteps and the engine. */
const VOLUME = 2.4
/** This share of a sound reaches both ears alike, off the ground and the walls. */
const ROUND = 0.3
const OPEN_AIR = 19000
const BEHIND_GLASS = 1300
/** Nobody hears anything quieter than this over the rest of the town. */
const FAINT = 0.0008

const between = ([low, high]: Pair) => low + (high - low) * Math.random()
const flat = (a: Spot, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)
const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
/** Air and leaves take the high notes out of a sound on its way. */
const dull = (d: number, sharp = 15000) => Math.max(420, sharp * Math.exp(-d / 210))

/** Sounds that are written. The first time one is asked for, the worker gets to it. */
class Library {
  private readonly shelf = new Map<string, AudioBuffer | null>()
  private readonly ctx: AudioContext
  private worker: Worker | null = null

  constructor(ctx: AudioContext) {
    this.ctx = ctx
    try {
      this.worker = new Worker(new URL('./voices.worker.ts', import.meta.url), { type: 'module' })
    } catch (err) {
      console.warn('no sounds from around town', err)
      return
    }
    this.worker.onmessage = ({ data: { voice, take, data } }: MessageEvent<{ voice: Voice; take: number; data: Float32Array<ArrayBuffer> }>) => {
      const buffer = this.ctx.createBuffer(1, data.length, RATE)
      buffer.copyToChannel(data, 0)
      this.shelf.set(voice + take, buffer)
    }
  }

  get(voice: Voice, take: number): AudioBuffer | null {
    const have = this.shelf.get(voice + take)
    if (have !== undefined) return have
    this.shelf.set(voice + take, null)
    this.worker?.postMessage({ voice, take })
    return null
  }
}

interface Parts {
  source: AudioBufferSourceNode
  cut: BiquadFilterNode
  gain: GainNode
  pan: PannerNode | null
}

function wire({ ctx, out }: Bed, buffer: AudioBuffer, at: Spot | null): Parts {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const cut = ctx.createBiquadFilter()
  cut.type = 'lowpass'
  cut.Q.value = 0.3
  const gain = ctx.createGain()
  source.connect(cut)
  cut.connect(gain)
  source.onended = () => gain.disconnect()
  let pan: PannerNode | null = null
  if (at) {
    // It only gives the direction. How loud and how dull a sound is by the time it gets here is worked out above.
    pan = ctx.createPanner()
    pan.panningModel = 'equalpower'
    pan.rolloffFactor = 0
    pan.positionX.value = at.x
    pan.positionY.value = at.y
    pan.positionZ.value = at.z
    gain.connect(pan)
    pan.connect(out)
    const both = ctx.createGain()
    both.gain.value = ROUND
    gain.connect(both)
    both.connect(out)
  } else gain.connect(out)
  return { source, cut, gain, pan }
}

/** A sound that goes on and on. It costs nothing while it is out of earshot. */
class Loop {
  private readonly voice: Voice
  private readonly take: number
  private parts: Parts | null = null
  private last = { loud: 0, cut: 0, pace: 0 }

  constructor(voice: Voice, take = 0) {
    this.voice = voice
    this.take = take
  }

  /** `loud` is how loud it is at your ear. */
  set(bed: Bed, library: Library, loud: number, at: Spot | null = null, cut = 15000, pace = 1): void {
    const now = bed.ctx.currentTime
    if (loud < FAINT) {
      this.stop(now)
      return
    }
    if (!this.parts) {
      const buffer = library.get(this.voice, this.take)
      if (!buffer) return
      const parts = wire(bed, buffer, at)
      parts.source.loop = true
      parts.source.playbackRate.value = pace
      parts.cut.frequency.value = cut
      parts.gain.gain.value = 0
      parts.source.start(now, Math.random() * buffer.duration)
      this.parts = parts
      this.last = { loud: 0, cut, pace }
    }
    const { source, cut: filter, gain, pan } = this.parts
    const { last } = this
    if (Math.abs(loud - last.loud) > last.loud * 0.03) gain.gain.setTargetAtTime((last.loud = loud), now, 0.14)
    if (Math.abs(cut - last.cut) > last.cut * 0.04) filter.frequency.setTargetAtTime((last.cut = cut), now, 0.14)
    if (Math.abs(pace - last.pace) > 0.006) source.playbackRate.setTargetAtTime((last.pace = pace), now, 0.14)
    if (pan && at) {
      pan.positionX.setTargetAtTime(at.x, now, 0.08)
      pan.positionY.setTargetAtTime(at.y, now, 0.08)
      pan.positionZ.setTargetAtTime(at.z, now, 0.08)
    }
  }

  stop(now: number): void {
    if (!this.parts) return
    const { source, gain } = this.parts
    this.parts = null
    gain.gain.cancelScheduledValues(now)
    gain.gain.setTargetAtTime(0, now, 0.18)
    source.stop(now + 1.2)
  }
}

/** Animals too small to look for, each on its own patch of ground. They fall silent when you come close. */
class Chorus {
  private readonly loops: { loop: Loop; key: number; hush: number }[]
  private readonly voice: Voice
  private readonly cell: number

  constructor(voice: Voice, count: number, cell: number) {
    this.voice = voice
    this.cell = cell
    this.loops = Array.from({ length: count }, () => ({ loop: new Loop(voice), key: 0, hush: 0 }))
  }

  /** `lives` says whether there is one at a spot. `shy` is how close you can get. */
  update(dt: number, bed: Bed, library: Library, { ear, you }: Moment, loud: number, reach: number, shy: number, lives: (x: number, z: number) => Spot | null): void {
    const { cell, loops } = this
    const near: { key: number; at: Spot; d: number }[] = []
    if (loud > 0) {
      const [i0, j0, n] = [Math.floor(ear.x / cell), Math.floor(ear.z / cell), Math.ceil(reach / cell)]
      for (let j = j0 - n; j <= j0 + n; j++) {
        for (let i = i0 - n; i <= i0 + n; i++) {
          const key = i * 40009 + j * 7
          if (hash01(key) > 0.5) continue
          const at = lives((i + hash01(key + 1)) * cell, (j + hash01(key + 2)) * cell)
          if (at && far(at, ear) < reach) near.push({ key, at, d: far(at, ear) })
        }
      }
      near.sort((a, b) => a.d - b.d)
      near.length = Math.min(near.length, loops.length)
    }
    for (const it of loops) {
      const same = near.find(({ key }) => key === it.key)
      if (!same) it.key = 0
    }
    for (const spot of near) {
      if (loops.some(({ key }) => key === spot.key)) continue
      const free = loops.find(({ key }) => !key)
      if (!free) break
      free.loop.stop(bed.ctx.currentTime)
      free.loop = new Loop(this.voice, Math.floor(hash01(spot.key + 3) * TAKES))
      free.key = spot.key
      free.hush = 0
    }
    for (const it of loops) {
      const spot = near.find(({ key }) => key === it.key)
      it.hush = Math.max(0, it.hush - dt)
      if (spot && flat(spot.at, you) < shy + Math.min(4, you.speed)) it.hush = 5 + hash01(it.key) * 6
      const pace = 0.96 + hash01(it.key + 4) * 0.08
      it.loop.set(bed, library, spot && !it.hush ? (loud * 5) / (5 + spot.d) : 0, spot?.at ?? null, dull(spot?.d ?? 0), pace)
    }
  }
}

export class Ambience {
  private readonly town: Town
  private bed: Bed | null = null
  private library: Library | null = null
  /** All of it together: how loud, and how muffled. */
  private whole: { gain: GainNode; cut: BiquadFilterNode } | null = null
  private readonly creeks: Float32Array
  private readonly freeway = [new Loop('tires', 0), new Loop('tires', 1)]
  private readonly streets = new Loop('tires', 2)
  private readonly passing = Array.from({ length: 4 }, (_, i) => ({ loop: new Loop('tires', i % 3), car: null as (Spot & { v: number; kind: string }) | null }))
  private readonly train = new Loop('rails')
  private readonly creek = new Loop('creek')
  private readonly shore = new Loop('shore')
  private readonly rain = new Loop('rain')
  private readonly leaves = new Loop('leaves')
  private readonly line = new Loop('line')
  private readonly night = new Loop('crickets')
  private readonly pond = new Loop('frogs')
  private readonly crickets = new Chorus('cricket', 3, 13)
  private readonly frogs = new Chorus('frog', 2, 9)
  private singers: Singer[] = []
  private clock = 0
  private look = 0
  private nextSinger = 1.5
  /** Seconds the nearest train has stood still. */
  private rest = 0
  /** Where your own footsteps go in. No glass muffles those. */
  private feet: Bed | null = null
  /** What the last look around found. */
  private readonly around = { creek: null as (Spot & { wide: number }) | null, shore: null as Spot | null, tower: null as Spot | null, trees: 0, home: [0, 1, 0, 0] as [number, number, number, number], soft: 0 }

  constructor(town: Town) {
    this.town = town
    this.creeks = Float32Array.from(town.water.creeks.flatMap(({ p }) => p))
  }

  /** Sound may start: a browser waits for the first tap. */
  open({ ctx, out }: Bed): void {
    if (this.bed) return
    const cut = ctx.createBiquadFilter()
    cut.type = 'lowpass'
    cut.Q.value = 0.3
    cut.frequency.value = OPEN_AIR
    const gain = ctx.createGain()
    gain.gain.value = 0
    cut.connect(gain)
    gain.connect(out)
    this.whole = { gain, cut }
    this.feet = { ctx, out }
    this.bed = { ctx, out: cut }
    this.library = new Library(ctx)
    // The very first step should be heard.
    for (const on of ['pave', 'grass', 'crunch', 'plank'] as const) for (let take = 0; take < STEPS; take++) this.library.get(on, take)
  }

  /** A footstep of yours. */
  step(on: Underfoot, loud: number): void {
    const { feet, library } = this
    const buffer = library?.get(on, Math.floor(Math.random() * STEPS))
    if (!feet || !buffer) return
    const { source, cut, gain } = wire(feet, buffer, null)
    source.playbackRate.value = 0.92 + Math.random() * 0.16
    cut.frequency.value = 9000
    gain.gain.value = loud * (0.75 + Math.random() * 0.25)
    source.start()
  }

  /** One call from somewhere. Sound takes its time to arrive. */
  call(voice: Voice, at: Spot, loud: number, take = Math.floor(Math.random() * TAKES)): number {
    const { bed, library, ear } = this
    if (!bed || !library) return 0
    const buffer = library.get(voice, take)
    const d = far(at, ear)
    const here = (loud * 20) / (10 + d)
    if (!buffer || here < FAINT * 2) return 0
    const { source, cut, gain } = wire(bed, buffer, at)
    source.playbackRate.value = 0.97 + Math.random() * 0.06
    cut.frequency.value = dull(d)
    gain.gain.value = here
    source.start(bed.ctx.currentTime + d / 343)
    return buffer.duration
  }

  private readonly ear: Spot = { x: 0, y: 0, z: 0 }

  update(dt: number, now: Moment): void {
    const { bed, library, whole } = this
    if (!bed || !library || !whole) return
    const at = bed.ctx.currentTime
    whole.gain.gain.setTargetAtTime(now.away ? 0 : VOLUME * (1 - 0.55 * now.drowned) * (now.shut ? 0.62 : 1), at, 0.25)
    whole.cut.frequency.setTargetAtTime(now.shut ? BEHIND_GLASS : OPEN_AIR, at, 0.12)
    this.clock += dt
    const { ear, you } = now
    Object.assign(this.ear, { x: ear.x, y: ear.y, z: ear.z })
    this.look -= dt
    if (this.look <= 0) {
      this.look = 0.35
      this.lookAround(ear)
    }
    const here = now.away ? 0 : 1
    this.roads(dt, bed, library, now, here)
    this.wild(dt, bed, library, now, here)
    this.sing(dt, now, here, you)
  }

  /** What is worth hearing near here. */
  private lookAround(ear: Spot): void {
    const { around, creeks, town } = this
    let best = 55
    around.creek = null
    for (let i = 0; i < creeks.length; i += 4) {
      const d = Math.hypot(creeks[i] - ear.x, creeks[i + 1] - ear.z)
      if (d >= best) continue
      best = d
      around.creek = { x: creeks[i], y: creeks[i + 2], z: creeks[i + 1], wide: creeks[i + 3] }
    }
    best = 170
    around.shore = null
    for (const { p, level } of town.water.bodies) {
      for (let i = 0; i < p.length; i += 2) {
        const k = (i + 2) % p.length
        const [ux, uz] = [p[k] - p[i], p[k + 1] - p[i + 1]]
        const t = clamp(((ear.x - p[i]) * ux + (ear.z - p[i + 1]) * uz) / (ux * ux + uz * uz || 1), 0, 1)
        const [x, z] = [p[i] + ux * t, p[i + 1] + uz * t]
        const d = Math.hypot(x - ear.x, z - ear.z)
        if (d < best) {
          best = d
          around.shore = { x, y: level, z }
        }
      }
    }
    around.tower = null
    best = 140
    for (const tower of town.towers()) {
      const d = flat(tower, ear)
      if (d < best) {
        best = d
        around.tower = tower
      }
    }
    around.trees = town.trees(ear.x, ear.z, 20)
    const share = [0, 0, 0, 0]
    for (let k = 0; k < 16; k++) {
      const [r, a] = [k % 2 ? 16 : 38, (k / 16) * Math.PI * 2]
      const cover = town.cover(ear.x + Math.cos(a) * r, ear.z + Math.sin(a) * r)
      if (cover !== null) share[cover] += 1 / 16
    }
    const paved = share[Cover.paved]
    around.soft = share[Cover.straw] + share[Cover.lawn] + share[Cover.litter]
    const still = around.shore ? 1 - flat(around.shore, ear) / 170 : 0
    around.home = [Math.max(0, paved - 0.35) * 1.5, share[Cover.lawn] + share[Cover.litter] * 0.5 + paved * 0.2, share[Cover.straw] + share[Cover.litter] * 0.6, still]
  }

  private roads(dt: number, bed: Bed, library: Library, { ear, you, hour, shut }: Moment, here: number): void {
    const { town, passing } = this
    const way = here ? town.freeway() : null
    const off = way ? far(way, ear) : 0
    // A road is long: hear it from two places, one a little way up and one a little way down.
    const [ux, uz] = way && off > 1 ? [(way.z - ear.z) / off, -(way.x - ear.x) / off] : [1, 0]
    this.freeway.forEach((loop, i) => {
      const side = i ? 1 : -1
      const spread = 12 + off * 0.35
      const swell = 1 + 0.22 * Math.sin(this.clock * (0.21 + i * 0.09) + i * 2) + 0.12 * Math.sin(this.clock * 0.53 + i)
      const loud = way ? 0.13 * way.busy * (24 / (24 + off)) ** 0.85 * swell : 0
      loop.set(bed, library, loud, way && { x: way.x + ux * spread * side, y: way.y + 1, z: way.z + uz * spread * side }, 420 + 4200 * Math.exp(-off / 130), 0.96 + i * 0.07)
    })
    const day = clamp(Math.cos(((hour - 14) * Math.PI) / 12) + 0.7, 0.15, 1)
    this.streets.set(bed, library, here * 0.03 * Math.min(1, this.around.home[0]) * day, null, 700)
    // Cars going by, each with a voice of its own for as long as it is near.
    const near = here ? [...town.rolling(ear.x, ear.z, 46)].filter((car) => Math.abs(car.v) > 1.3 && far(car, you) > 0.4) : []
    near.sort((a, b) => far(a, ear) - far(b, ear))
    near.length = Math.min(near.length, passing.length)
    for (const it of passing) if (it.car && !near.includes(it.car)) it.car = null
    for (const car of near) {
      if (passing.some((it) => it.car === car)) continue
      const free = passing.find((it) => !it.car)
      if (free) free.car = car
    }
    for (const { loop, car } of passing) {
      if (!car) {
        loop.set(bed, library, 0)
        continue
      }
      const d = far(car, ear)
      const v = Math.abs(car.v)
      const big = car.kind === 'bus'
      loop.set(bed, library, Math.min(0.3, (0.3 * (big ? 1.7 : 1) * (v / 13) ** 1.4 * 5) / (4 + d)), car, dull(d, 5200) * (big ? 0.5 : 1), (big ? 0.6 : 0.78) + v * 0.012)
    }
    const train = here ? town.train() : null
    const gone = train ? far(train, ear) : 0
    const quick = train ? train.speed / 24 : 0
    this.train.set(bed, library, train ? (0.75 * quick ** 1.3 * 16) / (16 + gone) * Math.exp(-gone / 900) : 0, train, dull(gone, 5200), 0.52 + quick * 0.5)
    // Doors chime when a train has come to rest, and again before it goes.
    const stood = this.rest
    this.rest = train && train.speed < 0.1 ? stood + dt : 0
    if (train && gone < 160) for (const when of [1, DWELL - 4]) if (stood < when && this.rest >= when) this.call('chime', train, 0.3, 0)
    const { tower } = this.around
    const under = tower ? flat(tower, ear) : 0
    this.line.set(bed, library, tower && here && !shut ? (0.035 * 9) / (9 + under) * Math.max(0, 1 - under / 140) : 0, tower && { x: tower.x, y: tower.y + 20, z: tower.z }, 9000)
  }

  private wild(dt: number, bed: Bed, library: Library, now: Moment, here: number): void {
    const { around, town } = this
    const { ear, season, sunAlt, rain, wind } = now
    const { creek, shore, soft } = around
    const time = SEASONS[season]
    // The small creeks are dry by summer. Rain brings all of them up.
    const flow = creek ? clamp((creek.wide / 3) * [creek.wide > 2.4 ? 0.55 : 0.1, 1, 1.15][time] + rain * 0.8, 0, 1.6) : 0
    const down = creek ? far(creek, ear) : 0
    this.creek.set(bed, library, creek ? (here * 0.22 * flow * 5) / (4 + down) * Math.max(0, 1 - down / 55) : 0, creek, dull(down, 9000))
    const out = shore ? far(shore, ear) : 0
    this.shore.set(bed, library, shore ? (here * (0.1 + 0.24 * wind) * 6) / (5 + out) * Math.max(0, 1 - out / 120) : 0, shore, dull(out, 7000))
    this.rain.set(bed, library, here * rain * 0.17, null, 9000)
    const gust = 0.45 + 0.35 * Math.sin(this.clock * 0.31) + 0.2 * Math.sin(this.clock * 0.83 + 1)
    this.leaves.set(bed, library, here * Math.max(0, gust) * wind * Math.min(1, around.trees / 9) * 0.24 * [1, 0.7, 1][time], null, 9000)
    // Crickets own the warm nights, and tree frogs the wet ones.
    const dark = clamp((0.02 - sunAlt) * 9, 0, 1) * (1 - rain)
    const warm = dark * [1, 0.08, 0.5][time] * here
    this.night.set(bed, library, warm * soft * 0.075, null, 9000)
    this.crickets.update(dt, bed, library, now, warm * 0.12, 26, 2.2, (x, z) => (town.cover(x, z) ? { x, y: town.floor(x, z) + 0.05, z } : null))
    const damp = clamp((0.1 - sunAlt) * 9, 0, 1) * [0.06, 0.8, 1][time] * here
    const wet = Math.max(shore ? 1 - out / 170 : 0, creek ? 1 - down / 55 : 0)
    const from = !shore || (creek && down < out) ? creek : shore
    this.pond.set(bed, library, damp * wet * 0.13, from, dull(wet ? Math.min(out || 1e3, down || 1e3) : 0))
    this.frogs.update(dt, bed, library, now, damp * 0.16 * Math.min(1, wet * 2), 38, 4, (x, z) => {
      const near = [creek, shore].find((at) => at && flat(at, { x, z }) < 9)
      return near ? { x, y: near.y + 0.1, z } : null
    })
  }

  /** Birds and their neighbors take turns, each from a real tree. */
  private sing(dt: number, { ear, sunAlt, hour, season, rain, shut }: Moment, here: number, you: Spot & { speed: number }): void {
    const { singers, around, town } = this
    for (const singer of [...singers]) {
      const { kind, at } = singer
      const d = flat(at, you)
      // Come too close and it slips away.
      if (!here || (d < 6 && kind.from !== 'sky') || (d > 150 && kind.from !== 'afar') || singer.songs <= 0) {
        singers.splice(singers.indexOf(singer), 1)
        continue
      }
      singer.wait -= dt
      if (singer.wait > 0) continue
      const lasts = this.call(kind.voice, at, kind.loud, singer.take)
      // Not written yet: ask again in a moment.
      if (lasts) singer.songs--
      singer.wait = lasts ? lasts + between(kind.rest) : 0.6
    }
    this.nextSinger -= dt
    if (!here || shut || this.nextSinger > 0) return
    const night = sunAlt < -0.06
    // Everybody has something to say just after sunrise.
    const chorus = !night && hour < 12 ? clamp(1 - (sunAlt - 0.05) * 2.4, 0, 1) : 0
    const most = night ? 1.6 : (2.6 + chorus * 2.6) * (season === 'spring' ? 1.25 : 1) * (1 - rain * 0.75)
    this.nextSinger = night ? 5 + Math.random() * 9 : 1.2 + Math.random() * (4 - chorus * 2.4)
    if (singers.length >= most) return
    const list = night ? BY_NIGHT : BY_DAY
    const weight = ({ home, year }: Kind) => home.reduce((sum, much, i) => sum + much * around.home[i], 0) * year[SEASONS[season]]
    const taken = new Set(singers.map(({ kind }) => kind))
    const open = list.filter((it) => !taken.has(it))
    let roll = Math.random() * open.reduce((sum, it) => sum + weight(it), 0)
    const chosen = open.find((it) => (roll -= weight(it)) < 0)
    if (!chosen) return
    const at = this.seat(chosen, ear)
    if (!at) return
    // Nobody sings from the middle of a road.
    if (chosen.from === 'ground' && !town.cover(at.x, at.z)) return
    singers.push({ kind: chosen, take: Math.floor(Math.random() * TAKES), at, songs: Math.round(between(chosen.songs)), wait: 0.1 })
  }

  private seat({ from, voice }: Kind, ear: Spot): Spot | null {
    const { town } = this
    const turn = Math.random() * Math.PI * 2
    const off = (r: number, up: number) => {
      const [x, z] = [ear.x + Math.cos(turn) * r, ear.z + Math.sin(turn) * r]
      return { x, y: town.floor(x, z) + up, z }
    }
    if (from === 'sky') return off(40 + Math.random() * 70, 45 + Math.random() * 40)
    if (from === 'afar') return voice === 'coyotes' ? off(280 + Math.random() * 200, 4) : off(60 + Math.random() * 110, 0.5)
    if (from === 'ground') return off(12 + Math.random() * 34, 0.4)
    const tree = town.perch(ear.x, ear.z, 10, 62)
    return tree && { x: tree.x, y: tree.y + tree.tall * (0.6 + Math.random() * 0.3), z: tree.z }
  }
}
