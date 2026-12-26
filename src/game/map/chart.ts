import type { Forest } from '../forest.ts'
import { CROSSWALK, trace as unroll, type FreewayFile } from '../freeway.ts'
import { LADDER, STYLES, YELLOW } from '../paint.ts'
import type { StreetAtlas } from '../streets.ts'
import type { Road, WaterFile } from '../types.ts'
import type { AtlasFile } from './atlas.ts'
import { INKS } from './colors.ts'
import type { Box, Plan, Stroke } from './plan.ts'
import type { Plots } from './plots.ts'

/** What part of town a canvas shows, and how. */
export interface View {
  /** The middle, in game metres. */
  x: number
  z: number
  /** Canvas pixels to a metre. */
  scale: number
  /** Canvas pixels to a point of the screen. */
  ratio: number
  w: number
  h: number
  /** The heading that points up. 0 is north. */
  turn: number
}

/** Streets by weight, thin ones first. The numbers are used for sorting. */
export const Rank = { Walk: 0, Trail: 1, Lane: 2, Street: 3, Avenue: 4, Main: 5, Ramp: 6, Freeway: 7 } as const
export type Rank = (typeof Rank)[keyof typeof Rank]

const RANKS: Record<string, Rank> = {
  motorway: Rank.Freeway,
  motorway_link: Rank.Ramp,
  primary: Rank.Main,
  secondary: Rank.Main,
  tertiary: Rank.Avenue,
  residential: Rank.Street,
  unclassified: Rank.Street,
  living_street: Rank.Street,
  service: Rank.Lane,
}

export function rankOf(road: Road): Rank {
  // A paved walk through a park or beside a shop is no trail, unless it has a name.
  if (road.d) return !road.n && (road.t === 'footway' || road.t === 'steps') ? Rank.Walk : Rank.Trail
  return RANKS[road.t] ?? Rank.Lane
}

/** Fill, edge, the least width in points once the map is close enough to draw it in full, and from which scale it shows. */
const LOOK: Record<Rank, { fill: string; casing: string; least: number; from: number }> = {
  [Rank.Walk]: { fill: INKS.walk, casing: INKS.casing, least: 1.4, from: 0.85 },
  [Rank.Trail]: { fill: INKS.trail, casing: INKS.halo, least: 1.5, from: 0 },
  [Rank.Lane]: { fill: INKS.lane, casing: INKS.casing, least: 1.2, from: 0.62 },
  [Rank.Street]: { fill: INKS.street, casing: INKS.casing, least: 2.8, from: 0 },
  [Rank.Avenue]: { fill: INKS.street, casing: INKS.casing, least: 4, from: 0 },
  [Rank.Main]: { fill: INKS.main, casing: INKS.mainCasing, least: 5.5, from: 0 },
  [Rank.Ramp]: { fill: INKS.freeway, casing: INKS.freewayCasing, least: 3, from: 0 },
  [Rank.Freeway]: { fill: INKS.freeway, casing: INKS.freewayCasing, least: 6.5, from: 0 },
}

/** Points to a metre from which each kind of detail is drawn. */
const HOUSES = 0.42
const ROOFS = 1.5
const TREES = 0.95
const PLAN = 1.05
const PAINT = 2.1
const CARS = 2.6

/** Highway 24 was built past Lafayette in 1957, and trains have called since May 1973. */
const FREEWAY_YEAR = 1957
const BART_YEAR = 1973

export interface Way {
  road: Road
  rank: Rank
  line: Float32Array
  box: Box
}

export interface Look {
  year: number
  /** Leave out what only clutters a map the size of a coin. */
  small?: boolean
}

function boxOf(line: ArrayLike<number>, pad = 0): Box {
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (let k = 0; k < line.length; k += 2) {
    box.x0 = Math.min(box.x0, line[k] - pad)
    box.x1 = Math.max(box.x1, line[k] + pad)
    box.z0 = Math.min(box.z0, line[k + 1] - pad)
    box.z1 = Math.max(box.z1, line[k + 1] + pad)
  }
  return box
}

const meets = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0

function follow(g: CanvasPath, line: ArrayLike<number>): void {
  g.moveTo(line[0], line[1])
  for (let k = 2; k < line.length; k += 2) g.lineTo(line[k], line[k + 1])
}

/** Between two `#rrggbb` colors. */
function blend(a: string, b: string, t: number): string {
  if (t <= 0 || t >= 1) return t <= 0 ? a : b
  const [p, q] = [parseInt(a.slice(1), 16), parseInt(b.slice(1), 16)]
  return `rgb(${[16, 8, 0].map((shift) => Math.round(((p >> shift) & 255) * (1 - t) + ((q >> shift) & 255) * t)).join(',')})`
}

const ramp = (v: number, from: number, to: number) => Math.max(0, Math.min(1, (v - from) / (to - from)))

/** The part of town a canvas can see, a little more when it is turned. */
export function boxAround({ x, z, scale, w, h, turn }: View): Box {
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))]
  const [a, b] = [(w * c + h * s) / 2 / scale, (w * s + h * c) / 2 / scale]
  return { x0: x - a, z0: z - b, x1: x + a, z1: z + b }
}

/** Set a canvas up so that drawing in game metres lands in the right place. */
export function aim(g: CanvasRenderingContext2D, { x, z, scale, w, h, turn }: View): void {
  const [c, s] = [Math.cos(turn) * scale, Math.sin(turn) * scale]
  g.setTransform(c, -s, s, c, w / 2 - c * x - s * z, h / 2 + s * x - c * z)
}

/** Where a place lands on the canvas, in pixels. */
export function project({ x, z, scale, w, h, turn }: View, px: number, pz: number): [number, number] {
  const [c, s] = [Math.cos(turn) * scale, Math.sin(turn) * scale]
  return [w / 2 + c * (px - x) + s * (pz - z), h / 2 - s * (px - x) + c * (pz - z)]
}

/** And back again. */
export function locate({ x, z, scale, w, h, turn }: View, sx: number, sy: number): [number, number] {
  const [c, s] = [Math.cos(turn) / scale, Math.sin(turn) / scale]
  const [a, b] = [sx - w / 2, sy - h / 2]
  return [x + c * a - s * b, z + s * a + c * b]
}

/** Draws the town from straight above, at any size from the whole of it to one front yard. */
export class Chart {
  /** The painted hills and woods, once they are here. */
  land: CanvasImageSource | null = null
  atlas: AtlasFile | null = null
  trees: Forest | null = null
  walked: StreetAtlas | null = null
  readonly edge: Box
  readonly plan: Plan
  readonly ways: Way[]
  private readonly plots: Plots
  private readonly water: WaterFile
  private readonly creeks: { p: number[]; box: Box }[]
  private ends: [number, number][] | null = null
  private freeway: FreewayFile | null = null
  private tracks: Float32Array[] = []
  private platform: number[] = []
  private decks: { box: Box; path: Path2D | null; parts: FreewayFile['tiles'][number] }[] = []
  private stripes: { box: Box; stroke: Stroke }[] = []

  constructor(edge: Box, roads: Road[], water: WaterFile, plots: Plots, plan: Plan) {
    this.edge = edge
    this.plots = plots
    this.plan = plan
    this.water = water
    this.creeks = (water.creeks ?? []).map(({ p }) => ({ p, box: boxOf(p.filter((_, k) => k % 4 < 2), 6) }))
    this.ways = roads
      .map((road) => {
        const line = new Float32Array((road.p.length / 3) * 2)
        for (let k = 0; k * 3 < road.p.length; k++) line.set([road.p[k * 3], road.p[k * 3 + 1]], k * 2)
        return { road, rank: rankOf(road), line, box: boxOf(line, road.w) }
      })
      .sort((a, b) => a.rank - b.rank)
  }

  /** The surveyed freeway with BART in the middle of it, for the view from close up. */
  open(file: FreewayFile): void {
    const { x0, z0 } = this.edge
    this.freeway = file
    const flat = (steps: number[]) => {
      const { x, z } = unroll(steps, x0, z0)
      return x.flatMap((v, k) => [v, z[k]])
    }
    // A point every few metres is enough from up here.
    this.tracks = file.tracks.map(({ p }) => new Float32Array(flat(p).filter((_, k, all) => (k >> 1) % 4 === 0 || k > all.length - 3)))
    const [south, north] = [flat(file.platform.s), flat(file.platform.n)]
    this.platform = [...south]
    for (let k = north.length - 2; k >= 0; k -= 2) this.platform.push(north[k], north[k + 1])
    this.decks = file.tiles.map((parts) => ({ parts, path: null, box: { x0: x0 + parts.i * 512, z0: z0 + parts.j * 512, x1: x0 + (parts.i + 1) * 512, z1: z0 + (parts.j + 1) * 512 } }))
    this.stripes = file.lines.map((line) => {
      const { outer, tint, period = 0, dash = 0, mode } = STYLES[line[0]]
      const ladder = line[0] === LADDER
      const path = new Path2D()
      const points: number[] = []
      let [x, z] = [0, 0]
      for (let k = 1; k < line.length; k += 2) points.push(x0 + (x += line[k]) / 100, z0 + (z += line[k + 1]) / 100)
      follow(path, points)
      return { box: boxOf(points, 1), stroke: { path, color: tint === YELLOW ? INKS.yellow : INKS.white, width: ladder ? CROSSWALK / 50 : Math.min(outer / 50, 0.34), dash: period && (ladder || !mode) ? [dash / 10, (period - dash) / 10] : undefined } }
    })
  }

  /** Everything but the names. */
  paint(g: CanvasRenderingContext2D, view: View, look: Look): void {
    const k = view.scale / view.ratio
    const box = boxAround(view)
    /** Points of the screen as metres. */
    const pt = 1 / k
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalAlpha = 1
    g.fillStyle = INKS.ground
    g.fillRect(0, 0, view.w, view.h)
    aim(g, view)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    const { x0, z0, x1, z1 } = this.edge
    if (this.land) {
      g.imageSmoothingQuality = 'high'
      g.drawImage(this.land, x0, z0, x1 - x0, z1 - z0)
    }
    this.grounds(g, box)
    this.waters(g, box, pt, k)
    if (k > TREES && !look.small) this.crowns(g, box, ramp(k, TREES, TREES + 0.4))
    const close = k > PLAN ? this.plan.within(box) : null
    const plan = close?.whole ? ramp(k, PLAN, PLAN + 0.3) : 0
    if (close && plan < 1) this.streets(g, box, pt, k, look)
    if (close) this.survey(g, close.leaves, box, pt, k, close.whole ? plan : 1)
    if (!close) this.streets(g, box, pt, k, look)
    this.trails(g, box, pt, k, look)
    this.ink(g, box, pt, k)
    if (k > HOUSES) this.buildings(g, box, pt, k)
    if (look.year >= FREEWAY_YEAR) this.highway(g, box, pt, k, look)
    if (look.year >= BART_YEAR) this.rails(g, box, pt, k)
    g.globalAlpha = 1
    g.setLineDash([])
    this.rim(g, box)
  }

  /** The town fades out at the edge of the map. */
  private rim(g: CanvasRenderingContext2D, box: Box): void {
    const { x0, z0, x1, z1 } = this.edge
    const wide = 90
    const side = (from: [number, number], to: [number, number], x: number, z: number, w: number, h: number) => {
      const fade = g.createLinearGradient(...from, ...to)
      fade.addColorStop(0, INKS.ground)
      fade.addColorStop(1, `${INKS.ground}00`)
      g.fillStyle = fade
      g.fillRect(x, z, w, h)
    }
    // Streets that run on past the edge are covered as well.
    const out = 400
    const [w, h] = [x1 - x0 + out * 2, z1 - z0 + out * 2]
    if (box.x0 < x0 + wide) side([x0, 0], [x0 + wide, 0], x0 - out, z0 - out, wide + out, h)
    if (box.x1 > x1 - wide) side([x1, 0], [x1 - wide, 0], x1 - wide, z0 - out, wide + out, h)
    if (box.z0 < z0 + wide) side([0, z0], [0, z0 + wide], x0 - out, z0 - out, w, wide + out)
    if (box.z1 > z1 - wide) side([0, z1], [0, z1 - wide], x0 - out, z1 - wide, w, wide + out)
  }

  private grounds(g: CanvasRenderingContext2D, box: Box): void {
    for (const { kind, ring, box: around } of this.atlas?.grounds ?? []) {
      if (!meets(around, box)) continue
      g.beginPath()
      follow(g, ring)
      g.closePath()
      g.fillStyle = INKS[kind]
      g.fill()
    }
  }

  private waters(g: CanvasRenderingContext2D, box: Box, pt: number, k: number): void {
    if (k > 0.3) {
      g.strokeStyle = INKS.creek
      for (const { p, box: around } of this.creeks) {
        if (!meets(around, box)) continue
        g.beginPath()
        for (let i = 0; i < p.length; i += 4) g.lineTo(p[i], p[i + 1])
        g.lineWidth = Math.max(p[3] || 2, (k > 0.8 ? 2 : 1.2) * pt)
        g.stroke()
      }
    }
    for (const { p } of this.water.bodies) {
      if (!meets(boxOf(p), box)) continue
      g.beginPath()
      follow(g, p)
      g.closePath()
      g.fillStyle = INKS.water
      g.fill()
      // Paler where it is shallow.
      g.save()
      g.clip()
      g.strokeStyle = INKS.shallows
      for (const [width, alpha] of [[70, 0.3], [36, 0.4], [14, 0.5]]) {
        g.globalAlpha = alpha
        g.lineWidth = width
        g.stroke()
      }
      g.restore()
      g.strokeStyle = INKS.shore
      g.lineWidth = pt
      g.stroke()
    }
  }

  private crowns(g: CanvasRenderingContext2D, box: Box, alpha: number): void {
    if (!this.trees) return
    const found: number[] = []
    this.trees.crowns(box, (x, z, r) => found.push(x, z, r))
    const pass = (color: string, dx: number, dz: number, size: number) => {
      g.beginPath()
      for (let i = 0; i < found.length; i += 3) {
        const [x, z, r] = [found[i] + dx * found[i + 2], found[i + 1] + dz * found[i + 2], found[i + 2] * size]
        g.moveTo(x + r, z)
        g.arc(x, z, r, 0, Math.PI * 2)
      }
      g.fillStyle = color
      g.fill()
    }
    g.globalAlpha = alpha
    pass(INKS.crownShade, 0.28, 0.36, 1)
    pass(INKS.crown, 0, 0, 1)
    pass(INKS.crownLight, -0.2, -0.24, 0.62)
    g.globalAlpha = 1
  }

  private streets(g: CanvasRenderingContext2D, box: Box, pt: number, k: number, look: Look): void {
    this.lines(g, box, pt, k, look, (rank) => rank === Rank.Walk || (rank >= Rank.Lane && rank <= Rank.Main))
  }

  /** The streets in a box, those that look the same as one path. */
  private sorted(box: Box, pt: number, k: number, small: boolean, wanted: (rank: Rank) => boolean): { rank: Rank; width: number; path: Path2D }[] {
    const grown = Math.max(small ? 0.8 : 0.42, Math.min(1, 0.22 + k * 1.5))
    const groups = new Map<number, { rank: Rank; width: number; path: Path2D }>()
    for (const { rank, line, road, box: around } of this.ways) {
      const { least, from } = LOOK[rank]
      if (!wanted(rank) || k < from || !meets(around, box)) continue
      const width = Math.max(Math.round(road.w * 2) / 2, least * grown * pt)
      const key = rank * 1000 + Math.round(width * 4)
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { rank, width, path: new Path2D() }))
      follow(group.path, line)
    }
    return [...groups.values()].sort((a, b) => a.rank - b.rank)
  }

  /** All the edges first, then all the middles, so that corners open into each other. */
  private lines(g: CanvasRenderingContext2D, box: Box, pt: number, k: number, look: Look, wanted: (rank: Rank) => boolean): void {
    const drawn = this.sorted(box, pt, k, look.small === true, wanted)
    const rim = (k > 0.5 ? 1 : 0.7) * pt
    for (const { rank, width, path } of drawn) {
      g.strokeStyle = LOOK[rank].casing
      g.lineWidth = width + rim * 2
      g.stroke(path)
    }
    for (const { rank, width, path } of drawn) {
      g.strokeStyle = LOOK[rank].fill
      g.lineWidth = width
      g.stroke(path)
    }
  }

  /** The streets as surveyed: their true edges, sidewalks, and from close up the paint and the parked cars. */
  private survey(g: CanvasRenderingContext2D, leaves: ReturnType<Plan['within']>['leaves'], box: Box, pt: number, k: number, alpha: number): void {
    // As one shape, or a hairline would show wherever two tiles meet.
    const [asphalt, walks, curb] = [new Path2D(), new Path2D(), new Path2D()]
    for (const leaf of leaves) {
      asphalt.addPath(leaf.asphalt)
      walks.addPath(leaf.walks)
      curb.addPath(leaf.curb)
    }
    g.globalAlpha = alpha
    g.strokeStyle = INKS.casing
    g.lineWidth = 0.7 * pt
    g.stroke(walks)
    g.fillStyle = INKS.walk
    g.fill(walks)
    g.fillStyle = INKS.lot
    g.fill(asphalt, 'evenodd')
    // The streets stand out from the lots beside them: white on a map, darker asphalt once the white lines show.
    g.save()
    g.clip(asphalt, 'evenodd')
    const near = ramp(k, PLAN + 0.4, PAINT + 0.1)
    for (const { rank, width, path } of this.sorted(box, pt, k, false, (rank) => rank >= Rank.Street && rank <= Rank.Main)) {
      g.strokeStyle = rank === Rank.Main ? blend(INKS.main, INKS.mainAsphalt, near) : blend(INKS.street, INKS.asphalt, near)
      g.lineWidth = width + 2.5
      g.stroke(path)
    }
    g.restore()
    g.strokeStyle = INKS.curb
    g.lineWidth = Math.max(0.17, pt)
    g.stroke(curb)
    if (k > PAINT - 0.5) {
      g.globalAlpha = ramp(k, PAINT - 0.5, PAINT + 0.2)
      g.lineCap = 'butt'
      for (const { paint } of leaves) this.brush(g, paint, pt)
      g.setLineDash([])
      g.fillStyle = INKS.white
      for (const { arrows } of leaves) g.fill(arrows)
      g.lineCap = 'round'
    }
    if (k > CARS - 0.5) {
      g.globalAlpha = ramp(k, CARS - 0.5, CARS)
      for (const { cars, glass } of leaves) {
        g.strokeStyle = 'rgba(52, 60, 64, 0.5)'
        g.lineWidth = 0.7 * pt
        for (const { path, color } of cars) {
          g.fillStyle = color
          g.fill(path)
          g.stroke(path)
        }
        g.fillStyle = 'rgba(52, 66, 76, 0.42)'
        g.fill(glass)
      }
    }
    g.globalAlpha = 1
  }

  private brush(g: CanvasRenderingContext2D, strokes: Stroke[], pt: number): void {
    for (const { path, color, width, dash } of strokes) {
      g.setLineDash(dash ?? [])
      g.strokeStyle = color
      g.lineWidth = Math.max(width, 0.9 * pt)
      g.stroke(path)
    }
  }

  private trails(g: CanvasRenderingContext2D, box: Box, pt: number, k: number, look: Look): void {
    const path = new Path2D()
    for (const { rank, line, road, box: around } of this.ways) {
      if (rank > Rank.Trail) break
      if (rank !== Rank.Trail) continue
      // From far off only the trails that have a name.
      if (meets(around, box) && (k > 0.75 || (road.n && !look.small))) follow(path, line)
    }
    const width = k > 0.5 ? 1.7 : 1.3
    g.globalAlpha = 0.85
    g.strokeStyle = INKS.halo
    g.lineWidth = (width + 2) * pt
    g.stroke(path)
    g.globalAlpha = 1
    g.strokeStyle = INKS.trail
    g.lineWidth = width * pt
    g.lineCap = 'butt'
    g.setLineDash([4.5 * pt, 2.5 * pt])
    g.stroke(path)
    g.setLineDash([])
    g.lineCap = 'round'
  }

  /** Streets you have walked. */
  private ink(g: CanvasRenderingContext2D, box: Box, pt: number, k: number): void {
    if (!this.walked) return
    g.beginPath()
    this.walked.trace(g, box)
    g.globalAlpha = 0.85
    g.strokeStyle = INKS.walked
    g.lineWidth = Math.max(1.8 * pt, Math.min(2.4, 1 + k) * pt)
    g.stroke()
    g.globalAlpha = 1
  }

  private buildings(g: CanvasRenderingContext2D, box: Box, pt: number, k: number): void {
    const show = ramp(k, HOUSES, HOUSES + 0.15)
    const extras = (this.atlas?.extras ?? []).filter((extra) => meets(extra.box, box))
    const outline = (shops: boolean) => {
      g.beginPath()
      this.plots.trace(g, box, shops)
      if (!shops) return
      for (const { ring } of extras) {
        follow(g, ring)
        g.closePath()
      }
    }
    g.globalAlpha = show
    if (k > 0.8) {
      g.translate(1.5, 1.9)
      g.fillStyle = INKS.shade
      for (const shops of [false, true]) {
        outline(shops)
        g.fill()
      }
      g.translate(-1.5, -1.9)
    }
    for (const shops of [false, true]) {
      outline(shops)
      g.strokeStyle = INKS.edge
      g.lineWidth = 1.5 * pt
      g.stroke()
      g.fillStyle = shops ? INKS.shop : INKS.house
      g.fill()
    }
    if (k > ROOFS - 0.4) {
      g.globalAlpha = ramp(k, ROOFS - 0.4, ROOFS)
      this.plots.roofs(g, box)
    }
    g.globalAlpha = 1
  }

  /** Where a ramp comes out on a street. */
  private mouths(): [number, number][] {
    if (this.ends) return this.ends
    const streets = this.ways.filter(({ rank }) => rank >= Rank.Street && rank <= Rank.Main)
    const meet = (x: number, z: number): boolean =>
      streets.some(({ line, box }) => {
        if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) return false
        for (let k = 2; k < line.length; k += 2) {
          const [dx, dz] = [line[k] - line[k - 2], line[k + 1] - line[k - 1]]
          const t = Math.max(0, Math.min(1, ((x - line[k - 2]) * dx + (z - line[k - 1]) * dz) / (dx * dx + dz * dz || 1)))
          if (Math.hypot(line[k - 2] + dx * t - x, line[k - 1] + dz * t - z) < 3) return true
        }
        return false
      })
    this.ends = []
    for (const { rank, line } of this.ways) {
      if (rank !== Rank.Ramp) continue
      for (const k of [0, line.length - 2]) if (meet(line[k], line[k + 1])) this.ends.push([line[k], line[k + 1]])
    }
    return this.ends
  }

  private highway(g: CanvasRenderingContext2D, box: Box, pt: number, k: number, look: Look): void {
    if (k < PLAN + 0.1 || !this.freeway) {
      this.lines(g, box, pt, k, { year: 0 }, (rank) => rank >= Rank.Ramp)
      // Ramps end under the street they come out on.
      const r = Math.max(9, 8 * pt)
      const mouths = this.mouths().filter(([x, z]) => x > box.x0 - r && x < box.x1 + r && z > box.z0 - r && z < box.z1 + r)
      if (!mouths.length) return
      g.save()
      g.beginPath()
      for (const [x, z] of mouths) {
        g.moveTo(x + r, z)
        g.arc(x, z, r, 0, Math.PI * 2)
      }
      g.clip()
      const flat = mouths.flat()
      this.lines(g, boxOf(flat, r), pt, k, look, (rank) => rank >= Rank.Street && rank <= Rank.Main)
      g.restore()
      return
    }
    const { x0, z0 } = this.edge
    const decks = new Path2D()
    for (const deck of this.decks) if (meets(deck.box, box)) decks.addPath((deck.path ??= slab(deck.parts, x0, z0)))
    const near = ramp(k, PLAN + 0.4, PAINT + 0.1)
    g.lineWidth = 2 * pt
    g.strokeStyle = blend(INKS.freewayCasing, INKS.freewayRim, near)
    g.stroke(decks)
    // A little over its own edge, so that no seam shows between the pieces.
    g.fillStyle = g.strokeStyle = blend(INKS.freeway, INKS.freewayDeck, near)
    g.lineWidth = 0.5 * pt
    g.stroke(decks)
    g.fill(decks)
    if (k > PAINT - 0.5) {
      g.globalAlpha = ramp(k, PAINT - 0.5, PAINT)
      g.lineCap = 'butt'
      this.brush(g, this.stripes.filter((stripe) => meets(stripe.box, box)).map((stripe) => stripe.stroke), pt)
      g.setLineDash([])
      g.lineCap = 'round'
    }
    g.globalAlpha = 1
  }

  private rails(g: CanvasRenderingContext2D, box: Box, pt: number, k: number): void {
    if (!this.tracks.length) return
    // Far off one line for both tracks, close up each on its own bed.
    const lines = k > 1.2 ? this.tracks : this.tracks.slice(0, 1)
    const path = new Path2D()
    for (const line of lines) if (meets(boxOf(line), box)) follow(path, line)
    if (k > 1.2) {
      g.strokeStyle = INKS.bed
      g.lineWidth = 4.4
      g.stroke(path)
    }
    const width = Math.max(k > 1.2 ? 1.7 : 0, 3 * pt)
    g.lineCap = 'butt'
    g.strokeStyle = INKS.rail
    g.lineWidth = width
    g.stroke(path)
    g.strokeStyle = '#ffffff'
    g.lineWidth = width * 0.5
    const step = Math.max(2.4, 7 * pt)
    g.setLineDash([step, step])
    g.stroke(path)
    g.setLineDash([])
    g.lineCap = 'round'
    if (k < 0.5) return
    g.beginPath()
    follow(g, this.platform)
    g.closePath()
    g.strokeStyle = INKS.rail
    g.lineWidth = 1.4 * pt
    g.stroke()
    g.fillStyle = INKS.platform
    g.fill()
  }
}

/** One tile of freeway as a single shape. */
function slab({ parts }: FreewayFile['tiles'][number], x0: number, z0: number): Path2D {
  const path = new Path2D()
  for (const { v, t } of parts) {
    const { x, z } = unroll(v, x0, z0)
    const at: number[] = []
    let sum = 0
    for (const step of t) at.push((sum += step))
    for (let k = 0; k < at.length; k += 3) {
      const [a, p, q] = [at[k], at[k + 1], at[k + 2]]
      // All the same way round, so that they run together.
      const up = (z[p] - z[a]) * (x[q] - x[a]) - (x[p] - x[a]) * (z[q] - z[a]) > 0
      const [b, c] = up ? [p, q] : [q, p]
      path.moveTo(x[a], z[a])
      path.lineTo(x[b], z[b])
      path.lineTo(x[c], z[c])
      path.closePath()
    }
  }
  return path
}
