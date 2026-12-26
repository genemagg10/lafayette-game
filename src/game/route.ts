import type { Work } from './slices.ts'
import { shorten } from './streetname.ts'
import type { Road } from './types.ts'

export type Travel = 'foot' | 'bike' | 'car'

/** Which way to go at a corner. */
export type Turn = 'start' | 'ahead' | 'slight-left' | 'left' | 'sharp-left' | 'slight-right' | 'right' | 'sharp-right' | 'back' | 'park' | 'arrive'

/** Something to do along the way. */
export interface Step {
  turn: Turn
  /** What the big letters on the sign say: "Moraga Rd". */
  onto: string
  /** The whole sentence: "Turn left onto Moraga Rd". */
  say: string
  /** Metres from the start. */
  at: number
  x: number
  z: number
}

export interface Route {
  /** Flat x, z pairs from start to finish. */
  points: number[]
  /** Metres from the start to each pair. */
  at: number[]
  /** Metres to the right of the line where the going is good at each pair: the lane, not the paint in the middle. */
  side: number[]
  length: number
  /** At the pace of the game, not of the real town. */
  seconds: number
  by: Travel
  /** Where the car stops and the walk begins, in metres from the start. The whole length when there is no walk. */
  park: number
  steps: Step[]
  /** The two streets that make up most of it. */
  via: string
}

const Kind = { Freeway: 0, Ramp: 1, Main: 2, Avenue: 3, Street: 4, Lane: 5, Track: 6, Path: 7, Steps: 8 } as const
const KIND: Record<string, number> = {
  motorway: Kind.Freeway, motorway_link: Kind.Ramp, primary: Kind.Main, secondary: Kind.Main, tertiary: Kind.Avenue,
  residential: Kind.Street, unclassified: Kind.Street, living_street: Kind.Street, service: Kind.Lane,
  track: Kind.Track, cycleway: Kind.Track, path: Kind.Path, footway: Kind.Path, steps: Kind.Steps,
}

/** Metres a second on each kind of way, freeway first. 0 is not allowed. */
const PACE: Record<Travel, number[]> = {
  car: [26, 17, 17, 15, 12, 5.5, 0, 0, 0],
  bike: [0, 0, 11, 11, 10.5, 7, 10, 7, 0],
  foot: [0, 0, 5.4, 5.4, 5.4, 5.2, 5.4, 5.2, 3],
}
/** Going up a one-way street costs this many times as much. */
const WRONG_WAY: Record<Travel, number> = { car: 14, bike: 3, foot: 1 }
/** Seconds to leave the car or the bike and walk on, and how much worse than that it feels: people would rather drive to the door. */
const PARK = 25
const SHY: Record<Travel, number> = { car: 45, bike: 0, foot: 0 }
/** Seconds a sharp corner takes, and turning round in the street. */
const CORNER: Record<Travel, number> = { car: 3.5, bike: 1.5, foot: 0 }
const ROUND: Record<Travel, number> = { car: 24, bike: 8, foot: 2 }
/** What a way without a name is called. */
const NAMELESS = ['Highway 24', 'the ramp', 'the street', 'the street', 'the street', 'the driveway', 'the trail', 'the path', 'the steps']
/** How far a loose end of each kind may be from what it should meet. */
const REACH = [6, 6, 3, 3, 3, 4, 16, 16, 16]
/** Pace over open ground to the door. A lawn is nothing much, but beyond that each metre is one to avoid. */
const GRASS = 3
const LAWN = 50
const WILD = 1.2
/** Metres more than from the closest street that somebody would walk to a door, to be spared going round the block. */
const ROUND_BACK = 38

/** Finds the way along the town's streets and trails, and says it in words. */
export class Router {
  private readonly xs: Float64Array
  private readonly zs: Float64Array
  /** Two nodes to each stretch of street. */
  private readonly ends: Uint32Array
  private readonly len: Float32Array
  private readonly road: Uint16Array
  private readonly kind: Uint8Array
  private readonly oneWay: Uint8Array
  /** Metres to the right of the line for the lane going each way. */
  private readonly lane: Float32Array
  /** Stretches leaving each node: `first[n]` to `first[n + 1]` in `leaving`. A stretch taken backwards has 1 added to twice its number. */
  private readonly first: Uint32Array
  private readonly leaving: Uint32Array
  private readonly names: string[]
  /** For each way of travel, whether a stretch belongs to the part of the network that hangs together. */
  private readonly joined = new Map<string, Uint8Array>()
  private readonly count: number

  /** Put one together a little at a time. */
  static *weave(roads: Road[]): Generator<void, Router, void> {
    const web = new Web()
    yield* web.lay(roads)
    yield* web.cross()
    yield* web.stitch()
    return new Router(roads, web)
  }

  private constructor(roads: Road[], web: Web) {
    this.names = roads.map((row) => row.n.trim())
    this.count = web.len.length
    this.xs = Float64Array.from(web.xs)
    this.zs = Float64Array.from(web.zs)
    this.ends = Uint32Array.from(web.ends)
    this.len = Float32Array.from(web.len)
    this.road = Uint16Array.from(web.road)
    this.kind = Uint8Array.from(web.kind)
    this.oneWay = Uint8Array.from(web.road, (r) => (roads[r].o ? 1 : 0))
    this.lane = Float32Array.from(web.lane)
    this.first = new Uint32Array(this.xs.length + 1)
    for (const id of this.ends) this.first[id + 1]++
    for (let i = 0; i < this.xs.length; i++) this.first[i + 1] += this.first[i]
    this.leaving = new Uint32Array(this.ends.length)
    const next = this.first.slice()
    for (let i = 0; i < this.ends.length; i++) this.leaving[next[this.ends[i]]++] = i
  }

  /**
   * The quickest way. `freeway` is false for the years before Highway 24 went past the town. With a
   * `heading`, setting off the other way costs the time it takes to turn round.
   */
  find(ax: number, az: number, bx: number, bz: number, by: Travel = 'car', freeway = true, heading?: number): Route | null {
    const pace = freeway ? PACE[by] : PACE[by].map((v, k) => (k <= Kind.Ramp ? 0 : v))
    const start = this.nearest(ax, az, by, freeway)
    if (!start) return null
    // The end can be reached on wheels, or on foot from wherever the wheels stop, and from more than one side.
    const goals = [this.around(bx, bz, by, freeway), by === 'foot' ? new Map<number, Snap>() : this.around(bx, bz, 'foot', freeway)]
    const n = this.count * 2
    // One state for each stretch, direction, and whether the rest is on foot.
    const cost = new Float64Array(n * 2).fill(Infinity)
    const from = new Int32Array(n * 2).fill(-1)
    const done = new Uint8Array(n * 2)
    const heap = new Heap()
    const top = Math.max(...pace)
    const ahead = (state: number) => {
      const to = this.ends[(state % n) ^ 1]
      return Math.hypot(this.xs[to] - bx, this.zs[to] - bz) / top
    }
    /** Seconds from the first to the second spot on one stretch. */
    const ride = (edge: number, share: number, foot: boolean) => {
      const i = edge >> 1
      const speed = foot ? PACE.foot[this.kind[i]] : pace[this.kind[i]]
      if (!speed) return Infinity
      return ((this.len[i] * share) / speed) * (this.oneWay[i] && edge & 1 ? WRONG_WAY[foot ? 'foot' : by] : 1)
    }
    const leave = PARK + SHY[by]
    const wild = ({ off }: Snap) => Math.max(0, off - LAWN) * WILD
    let best = Infinity
    let end: { state: number; before: number; goal: Snap } | null = null
    /** Is this the stretch the end lies on, and past where we join it? */
    const arrive = (state: number, before: number, spent: number, joined: number) => {
      const goal = goals[state >= n ? 1 : 0].get((state % n) >> 1)
      if (!goal) return
      const t = state & 1 ? 1 - goal.t : goal.t
      if (t < joined) return
      const total = spent + ride(state % n, t - joined, by === 'foot' || state >= n) + goal.off / GRASS + wild(goal)
      if (total >= best) return
      best = total
      end = { state, before, goal }
    }
    for (const way of [0, 1]) {
      const edge = start.i * 2 + way
      const t = way ? 1 - start.t : start.t
      const [a, b] = [this.ends[edge], this.ends[edge ^ 1]]
      const against = heading !== undefined && Math.sin(heading) * (this.xs[b] - this.xs[a]) - Math.cos(heading) * (this.zs[b] - this.zs[a]) < 0
      const spent = against ? ROUND[by] / 2 : 0
      arrive(edge, -1, spent, t)
      cost[edge] = spent + ride(edge, 1 - t, by === 'foot')
      heap.push(edge, cost[edge] + ahead(edge))
    }
    for (let state = heap.pop(); state >= 0; state = heap.pop()) {
      if (done[state]) continue
      done[state] = 1
      if (cost[state] + ahead(state) >= best) break
      const foot = by === 'foot' || state >= n
      const edge = state % n
      const at = this.ends[edge ^ 1]
      for (let k = this.first[at]; k < this.first[at + 1]; k++) {
        const out = this.leaving[k]
        const round = out === (edge ^ 1)
        const bend = round ? ROUND[foot ? 'foot' : by] : this.sharp(edge, out) ? CORNER[foot ? 'foot' : by] : 0
        const spent = cost[state] + bend
        const same = state >= n ? out + n : out
        const step = ride(out, 1, foot)
        if (Number.isFinite(step)) {
          arrive(same, state, spent, 0)
          if (spent + step < cost[same]) {
            cost[same] = spent + step
            from[same] = state
            heap.push(same, cost[same] + ahead(same))
          }
        }
        if (foot || round) continue
        // Leave the wheels here and walk.
        const walk = ride(out, 1, true)
        if (!Number.isFinite(walk)) continue
        arrive(out + n, state, cost[state] + leave, 0)
        if (cost[state] + leave + walk < cost[out + n]) {
          cost[out + n] = cost[state] + leave + walk
          from[out + n] = state
          heap.push(out + n, cost[out + n] + ahead(out + n))
        }
      }
    }
    if (!end) return null
    const { state, before, goal } = end as { state: number; before: number; goal: Snap }
    const path = [state]
    for (let back = before; back >= 0; back = from[back]) path.push(back)
    path.reverse()
    const seconds = best - wild(goal) - (state >= n ? SHY[by] : 0)
    return this.tell(path.map((id) => ({ edge: id % n, foot: by === 'foot' || id >= n })), start, goal, bx, bz, by, seconds)
  }

  /** Put a path into points, words and seconds. */
  private tell(path: { edge: number; foot: boolean }[], start: Snap, goal: Snap, bx: number, bz: number, by: Travel, seconds: number): Route {
    const points = [start.x, start.z]
    const side = [this.right(path[0].edge, path[0].foot)]
    /** The stretch that leads up to each point, for the names. */
    const lead: number[] = [0]
    path.forEach(({ edge, foot }, k) => {
      const to = this.ends[edge ^ 1]
      const end = k === path.length - 1
      const [x, z] = end ? [goal.x, goal.z] : [this.xs[to], this.zs[to]]
      if (Math.hypot(x - points[points.length - 2], z - points[points.length - 1]) < 0.05) return
      points.push(x, z)
      side.push(this.right(edge, foot))
      lead.push(k)
    })
    if (points.length === 2) {
      points.push(goal.x, goal.z)
      side.push(side[0])
      lead.push(0)
    }
    const at = [0]
    for (let i = 2; i < points.length; i += 2) at.push(at[at.length - 1] + Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]))
    const length = at[at.length - 1]
    const walk = lead.findIndex((k) => path[k].foot)
    const park = by === 'foot' || walk < 0 ? length : at[Math.max(0, walk - 1)]
    const { steps, via } = this.steps(path, points, at, lead, park, bx, bz)
    return { points, at, side, length, seconds, by, park, steps, via }
  }

  private right(edge: number, foot: boolean): number {
    return foot ? 0 : this.lane[edge]
  }

  /** Name, how much it counts, and where along the way each street begins. */
  private steps(path: { edge: number; foot: boolean }[], points: number[], at: number[], lead: number[], park: number, bx: number, bz: number): { steps: Step[]; via: string } {
    interface Run {
      /** What it is called on a sign. */
      label: string
      named: boolean
      kind: number
      from: number
      to: number
    }
    const runs: Run[] = []
    for (let p = 1; p < lead.length; p++) {
      const i = path[lead[p]].edge >> 1
      const kind = this.kind[i]
      const name = this.names[this.road[i]]
      const label = kind === Kind.Freeway ? NAMELESS[0] : name ? shorten(name) : NAMELESS[kind]
      const last = runs[runs.length - 1]
      if (last && last.label === label) last.to = p
      else runs.push({ label, named: name !== '' || kind === Kind.Freeway, kind, from: p - 1, to: p })
    }
    // A few metres of nameless street in the middle of a junction are not worth a word.
    for (let k = runs.length - 2; k > 0; k--) {
      const run = runs[k]
      if (at[run.to] - at[run.from] > (run.named ? 9 : 24) || run.kind === Kind.Ramp) continue
      if (runs[k - 1].label === runs[k + 1].label) {
        runs[k - 1].to = runs[k + 1].to
        runs.splice(k, 2)
      } else {
        runs[k + 1].from = run.from
        runs.splice(k, 1)
      }
      k = Math.min(k, runs.length - 1)
    }
    for (const run of runs) if (run.kind === Kind.Freeway) run.label += points[run.to * 2] > points[run.from * 2] ? ' East' : ' West'
    const total = new Map<string, number>()
    for (const run of runs) if (run.named) total.set(run.label, (total.get(run.label) ?? 0) + at[run.to] - at[run.from])
    const via = [...total].filter(([, m]) => m > at[at.length - 1] * 0.12).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name).join(' and ')
    const spot = (p: number) => ({ at: at[p], x: points[p * 2], z: points[p * 2 + 1] })
    const steps: Step[] = []
    const compass = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
    const [hx, hz] = this.toward(points, at, 0, 25)
    const facing = compass[Math.round(((Math.atan2(hx, -hz) * 180) / Math.PI + 360) / 45) % 8]
    steps.push({ turn: 'start', onto: runs[0].label, say: `Head ${facing} on ${runs[0].label}`, ...spot(0) })
    runs.forEach((run, k) => {
      if (k) {
        const bend = this.bend(points, at, run.from)
        const parked = at[run.from] >= park - 0.5 && at[runs[k - 1].from] < park - 0.5
        if (parked) steps.push({ turn: 'park', onto: 'Park and walk', say: `Park here and walk ${run.named ? `along ${run.label}` : `up ${run.label}`}`, ...spot(run.from) })
        else {
          const said = word(bend, run, runs[k - 1].kind, runs[k + 1]?.label)
          // Straight on from one lot to the next needs no telling.
          if (run.named || said.turn !== 'ahead') steps.push({ ...said, ...spot(run.from) })
        }
      }
      // The street itself turns a corner where others go on.
      for (let p = run.from + 1; p < run.to; p++) {
        if (at[p] - at[run.from] < 20 || at[run.to] - at[p] < 12) continue
        const bend = this.bend(points, at, p, 9)
        if (Math.abs(bend) < 0.9 || !this.fork(path[lead[p]].edge)) continue
        const last = steps[steps.length - 1]
        if (at[p] - last.at < 32 && last.onto === run.label && p > run.from + 1) {
          // Two corners close together, across a gap in the median: a turn the other way.
          Object.assign(last, { turn: 'back', say: `Make a U-turn on ${run.label}` })
          continue
        }
        const { turn } = word(bend, run, run.kind)
        steps.push({ turn: turn === 'back' ? (bend < 0 ? 'left' : 'right') : turn, onto: run.label, say: `${bend < 0 ? 'Turn left' : 'Turn right'} to stay on ${run.label}`, ...spot(p) })
      }
    })
    // Which hand the door is on.
    const end = points.length / 2 - 1
    const [ex, ez] = this.toward(points, at, end, -20)
    const over = ex * (bz - points[end * 2 + 1]) - ez * (bx - points[end * 2])
    const off = Math.hypot(bx - points[end * 2], bz - points[end * 2 + 1])
    steps.push({ turn: 'arrive', onto: off > 6 ? (over > 0 ? 'On your right' : 'On your left') : 'You are here', say: off > 6 ? `It’s on your ${over > 0 ? 'right' : 'left'}` : 'You have arrived', ...spot(end) })
    return { steps, via }
  }

  /** The way the line goes over the next metres, or came from over the last ones. */
  private toward(points: number[], at: number[], p: number, reach: number): [number, number] {
    let q = p
    const step = Math.sign(reach)
    while (at[q + step] !== undefined && Math.abs(at[q] - at[p]) < Math.abs(reach)) q += step
    const [x, z] = [points[q * 2] - points[p * 2], points[q * 2 + 1] - points[p * 2 + 1]]
    const size = Math.hypot(x, z) * step || 1
    return [x / size, z / size]
  }

  /** How far the way turns at a point, to the right if above 0. */
  private bend(points: number[], at: number[], p: number, reach = 16): number {
    const [ax, az] = this.toward(points, at, p, -reach)
    const [bx, bz] = this.toward(points, at, p, reach)
    return Math.atan2(ax * bz - az * bx, ax * bx + az * bz)
  }

  /** Whether another street could have been taken at the end of a stretch. */
  private fork(edge: number): boolean {
    const node = this.ends[edge ^ 1]
    let ways = 0
    for (let k = this.first[node]; k < this.first[node + 1]; k++) if (this.kind[this.leaving[k] >> 1] <= Kind.Street) ways++
    return ways > 2
  }

  /** Whether going from one stretch to the next is a real corner. */
  private sharp(edge: number, out: number): boolean {
    const [a, b, c] = [this.ends[edge], this.ends[edge ^ 1], this.ends[out ^ 1]]
    const [px, pz, qx, qz] = [this.xs[b] - this.xs[a], this.zs[b] - this.zs[a], this.xs[c] - this.xs[b], this.zs[c] - this.zs[b]]
    return px * qx + pz * qz < 0.78 * Math.hypot(px, pz) * Math.hypot(qx, qz)
  }

  /** The closest spot on one stretch. */
  private snap(i: number, x: number, z: number): Snap {
    const [a, b] = [this.ends[i * 2], this.ends[i * 2 + 1]]
    const [ax, az] = [this.xs[a], this.zs[a]]
    const [dx, dz] = [this.xs[b] - ax, this.zs[b] - az]
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    return { i, t, x: ax + dx * t, z: az + dz * t, off: Math.hypot(ax + dx * t - x, az + dz * t - z) }
  }

  /** The closest spot on anything this way of travel may use. */
  private nearest(x: number, z: number, by: Travel, freeway: boolean): Snap | null {
    const ok = this.network(by, freeway)
    let best = Infinity
    let found: Snap | null = null
    for (let i = 0; i < this.count; i++) {
      if (!ok[i]) continue
      const spot = this.snap(i, x, z)
      // Rather the street in front than the freeway behind the fence.
      const count = spot.off + (this.kind[i] <= Kind.Ramp ? 12 : 0)
      if (count < best) [best, found] = [count, spot]
    }
    return found
  }

  /** Every stretch from which it is about as far to the door as from the closest one, by its number. */
  private around(x: number, z: number, by: Travel, freeway: boolean): Map<number, Snap> {
    const ok = this.network(by, freeway)
    const near: Snap[] = []
    let least = Infinity
    for (let i = 0; i < this.count; i++) {
      // Nobody stops on the freeway.
      if (!ok[i] || this.kind[i] <= Kind.Ramp) continue
      const spot = this.snap(i, x, z)
      if (spot.off > least + ROUND_BACK) continue
      least = Math.min(least, spot.off)
      near.push(spot)
    }
    // A spot on the street itself has one way to it, the middle of a building many.
    const reach = least + Math.min(ROUND_BACK, least * 1.6)
    return new Map(near.filter(({ off }) => off <= reach).map((spot) => [spot.i, spot]))
  }

  /** Stretches cut off from the rest of the town can never be part of the way. */
  private network(by: Travel, freeway: boolean): Uint8Array {
    const key = `${by}${freeway}`
    const known = this.joined.get(key)
    if (known) return known
    const open = (i: number) => PACE[by][this.kind[i]] > 0 && (freeway || this.kind[i] > Kind.Ramp)
    const group = new Int32Array(this.xs.length).fill(-1)
    let [best, most] = [-1, 0]
    for (let n = 0; n < group.length; n++) {
      if (group[n] >= 0) continue
      const stack = [n]
      group[n] = n
      let size = 0
      while (stack.length) {
        const at = stack.pop()!
        for (let k = this.first[at]; k < this.first[at + 1]; k++) {
          const out = this.leaving[k]
          if (!open(out >> 1)) continue
          size++
          const to = this.ends[out ^ 1]
          if (group[to] >= 0) continue
          group[to] = n
          stack.push(to)
        }
      }
      if (size > most) [best, most] = [n, size]
    }
    const ok = new Uint8Array(this.count)
    for (let i = 0; i < this.count; i++) ok[i] = open(i) && group[this.ends[i * 2]] === best ? 1 : 0
    this.joined.set(key, ok)
    return ok
  }
}

const SQUARE = 32

/** The streets and trails as stretches between nodes, joined where the map means them to meet. */
class Web {
  readonly xs: number[] = []
  readonly zs: number[] = []
  readonly ends: number[] = []
  readonly len: number[] = []
  readonly road: number[] = []
  readonly kind: number[] = []
  readonly lane: number[] = []
  /** Stretches by square of ground. */
  private readonly squares = new Map<number, number[]>()

  private node(x: number, z: number): number {
    this.xs.push(x)
    this.zs.push(z)
    return this.xs.length - 1
  }

  *lay(roads: Road[]): Work {
    const ids = new Map<string, number>()
    const node = (x: number, z: number): number => {
      const key = `${x.toFixed(1)},${z.toFixed(1)}`
      let id = ids.get(key)
      if (id === undefined) ids.set(key, (id = this.node(x, z)))
      return id
    }
    for (const [r, row] of roads.entries()) {
      const { p } = row
      let along = 0
      for (let i = 0; i + 5 < p.length; i += 3) {
        const size = Math.hypot(p[i + 3] - p[i], p[i + 4] - p[i + 1])
        if (size < 0.05) continue
        this.add(node(p[i], p[i + 1]), node(p[i + 3], p[i + 4]), r, KIND[row.t] ?? Kind.Lane, lanes(row, along + size / 2))
        along += size
      }
      if (r % 64 === 63) yield
    }
  }

  private add(a: number, b: number, road: number, kind: number, lane: [number, number]): number {
    const i = this.len.length
    this.ends.push(a, b)
    this.len.push(Math.hypot(this.xs[b] - this.xs[a], this.zs[b] - this.zs[a]))
    this.road.push(road)
    this.kind.push(kind)
    this.lane.push(...lane)
    this.over(a, b, 0, (key) => {
      const list = this.squares.get(key)
      if (list) list.push(i)
      else this.squares.set(key, [i])
    })
    return i
  }

  /** Every square under a stretch, with a margin. */
  private over(a: number, b: number, reach: number, visit: (key: number) => void): void {
    const cell = (v: number) => Math.floor(v / SQUARE)
    const [x0, x1] = [cell(Math.min(this.xs[a], this.xs[b]) - reach), cell(Math.max(this.xs[a], this.xs[b]) + reach)]
    const [z0, z1] = [cell(Math.min(this.zs[a], this.zs[b]) - reach), cell(Math.max(this.zs[a], this.zs[b]) + reach)]
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) visit(j * 4096 + i)
  }

  private near(a: number, b: number, reach: number): Set<number> {
    const found = new Set<number>()
    this.over(a, b, reach, (key) => this.squares.get(key)?.forEach((i) => found.add(i)))
    return found
  }

  /** Cut a stretch in two at a node. The far half is a new stretch, and its number is returned. */
  private cut(i: number, at: number): number {
    const b = this.ends[i * 2 + 1]
    this.ends[i * 2 + 1] = at
    this.len[i] = Math.hypot(this.xs[at] - this.xs[this.ends[i * 2]], this.zs[at] - this.zs[this.ends[i * 2]])
    return this.add(at, b, this.road[i], this.kind[i], [this.lane[i * 2], this.lane[i * 2 + 1]])
  }

  /** A trail that crosses a street can be left there, unless the street is the freeway. */
  *cross(): Work {
    const queue: number[] = []
    for (let i = 0; i < this.len.length; i++) if (this.kind[i] >= Kind.Track) queue.push(i)
    let turns = 0
    while (queue.length) {
      if (++turns % 256 === 0) yield
      const i = queue.pop()!
      const [a, b] = [this.ends[i * 2], this.ends[i * 2 + 1]]
      const [ax, az] = [this.xs[a], this.zs[a]]
      const [dx, dz] = [this.xs[b] - ax, this.zs[b] - az]
      for (const j of this.near(a, b, 0)) {
        if (this.kind[j] < Kind.Main || this.kind[j] > Kind.Lane) continue
        const [c, d] = [this.ends[j * 2], this.ends[j * 2 + 1]]
        if (c === a || c === b || d === a || d === b) continue
        const [ex, ez] = [this.xs[d] - this.xs[c], this.zs[d] - this.zs[c]]
        const cross = dx * ez - dz * ex
        if (Math.abs(cross) < 1e-6) continue
        const [qx, qz] = [this.xs[c] - ax, this.zs[c] - az]
        const [t, u] = [(qx * ez - qz * ex) / cross, (qx * dz - qz * dx) / cross]
        if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue
        const at = this.node(ax + dx * t, az + dz * t)
        this.cut(j, at)
        queue.push(this.cut(i, at), i)
        break
      }
    }
  }

  /** Carry on from a loose end to what it nearly touches. */
  *stitch(): Work {
    const uses = new Uint8Array(this.xs.length)
    for (const id of this.ends) uses[id] = Math.min(9, uses[id] + 1)
    const loose = this.ends.map((id, k) => (uses[id] === 1 ? k : -1)).filter((k) => k >= 0)
    for (const [turns, k] of loose.entries()) {
      if (turns % 64 === 63) yield
      const own = k >> 1
      const id = this.ends[k]
      const kind = this.kind[own]
      const reach = REACH[kind]
      const [x, z] = [this.xs[id], this.zs[id]]
      let best = reach
      let hit = -1
      let share = 0
      for (const i of this.near(id, id, reach)) {
        if (this.road[i] === this.road[own] || (this.kind[i] <= Kind.Ramp && kind > Kind.Ramp)) continue
        const [a, b] = [this.ends[i * 2], this.ends[i * 2 + 1]]
        const [dx, dz] = [this.xs[b] - this.xs[a], this.zs[b] - this.zs[a]]
        const t = Math.max(0, Math.min(1, ((x - this.xs[a]) * dx + (z - this.zs[a]) * dz) / (dx * dx + dz * dz || 1)))
        const off = Math.hypot(this.xs[a] + dx * t - x, this.zs[a] + dz * t - z)
        if (off >= best) continue
        best = off
        hit = i
        share = t
      }
      if (hit < 0) continue
      const [a, b] = [this.ends[hit * 2], this.ends[hit * 2 + 1]]
      const tail = this.len[hit] * share < 1.5 ? a : this.len[hit] * (1 - share) < 1.5 ? b : -1
      const at = tail >= 0 ? tail : this.node(this.xs[a] + (this.xs[b] - this.xs[a]) * share, this.zs[a] + (this.zs[b] - this.zs[a]) * share)
      if (tail < 0) this.cut(hit, at)
      // A ramp joins the way it runs.
      if (k & 1) this.add(id, at, this.road[own], kind, [this.lane[own * 2], this.lane[own * 2 + 1]])
      else this.add(at, id, this.road[own], kind, [this.lane[own * 2], this.lane[own * 2 + 1]])
    }
  }
}

interface Snap {
  i: number
  /** 0 to 1 along the stretch. */
  t: number
  x: number
  z: number
  /** Metres away from where it was asked. */
  off: number
}

/** How far right of the line the lane lies, going along it and going back. */
function lanes({ lanes, o, w, d }: Road, along: number): [number, number] {
  if (d) return [0, 0]
  if (!lanes?.length) return o ? [0, 0] : [Math.min(1.9, w / 4), Math.min(1.9, w / 4)]
  // A value every ten metres for the left lane, then for the right one, then the same for the way back.
  const count = lanes.length / (o ? 2 : 4)
  const at = Math.min(count - 1, Math.round(along / 10))
  const right = lanes[count + at]
  return [right, o ? -right : lanes[count * 3 + at]]
}

/** A turn of so many radians in words. */
function word(bend: number, { label, kind, named }: { label: string; kind: number; named: boolean }, before: number, next?: string): Pick<Step, 'turn' | 'onto' | 'say'> {
  const hand = bend < 0 ? 'left' : 'right'
  const size = Math.abs(bend)
  const fork = (size < 0.85 ? `slight-${hand}` : hand) as Turn
  if (kind === Kind.Freeway) return { turn: fork, onto: label, say: `Merge onto ${label}` }
  if (kind === Kind.Ramp) {
    const exit = before === Kind.Freeway
    return { turn: fork, onto: next ?? 'The exit', say: `Take the ${exit ? 'exit' : 'ramp'}${next ? ` to ${next}` : ''}` }
  }
  const onto = named || kind !== Kind.Lane ? `onto ${label}` : `into ${label}`
  const big = label.charAt(0).toUpperCase() + label.slice(1)
  if (size < 0.4) return { turn: 'ahead', onto: big, say: `Continue ${onto}` }
  if (size < 0.85) return { turn: `slight-${hand}`, onto: big, say: `Bear ${hand} ${onto}` }
  if (size < 2.2) return { turn: hand, onto: big, say: `Turn ${hand} ${onto}` }
  if (size < 2.75) return { turn: `sharp-${hand}`, onto: big, say: `Turn sharply ${hand} ${onto}` }
  return { turn: 'back', onto: big, say: `Make a U-turn ${onto}` }
}

class Heap {
  private readonly ids: number[] = []
  private readonly keys: number[] = []

  push(id: number, key: number): void {
    let i = this.ids.length
    this.ids.push(id)
    this.keys.push(key)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (this.keys[up] <= key) break
      this.ids[i] = this.ids[up]
      this.keys[i] = this.keys[up]
      i = up
    }
    this.ids[i] = id
    this.keys[i] = key
  }

  /** The id with the smallest key, or -1 when empty. */
  pop(): number {
    if (this.ids.length === 0) return -1
    const top = this.ids[0]
    const id = this.ids.pop()!
    const key = this.keys.pop()!
    const n = this.ids.length
    if (n === 0) return top
    let i = 0
    for (;;) {
      let kid = i * 2 + 1
      if (kid >= n) break
      if (kid + 1 < n && this.keys[kid + 1] < this.keys[kid]) kid++
      if (this.keys[kid] >= key) break
      this.ids[i] = this.ids[kid]
      this.keys[i] = this.keys[kid]
      i = kid
    }
    this.ids[i] = id
    this.keys[i] = key
    return top
  }
}
