import type { FreewayFile } from '../freeway.ts'
import type { Forest } from '../forest.ts'
import type { HomeRow } from '../homeplan.ts'
import type { ShopRow } from '../shops.ts'
import type { StreetAtlas } from '../streets.ts'
import type { Road, WaterFile } from '../types.ts'
import type { Lead } from '../trip.ts'
import { loadAtlas } from './atlas.ts'
import { Chart } from './chart.ts'
import { Finder } from './find.ts'
import { TurnSign } from './guide.ts'
import { Mini, type Scene } from './mini.ts'
import { Names, type Doors } from './names.ts'
import { Plan, type Box } from './plan.ts'
import { Plots } from './plots.ts'
import { Sheet, type SheetHost } from './sheet.ts'
import { activities, landmarks, places, type Landmark, type Spot } from './spots.ts'

/** What the maps ask of the game. */
export interface MapHost extends Omit<SheetHost, 'scene' | 'streets' | 'walked' | 'trip'> {
  /** The player and what is around them. The maps add the places. */
  scene(): Omit<Scene, 'spots' | 'route' | 'goal'>
  /** What the player is being led to, if anything. */
  lead(): Lead | null
  /** A way to go that has no goal, such as a race course. */
  course(): number[] | null
  landmarks(): Landmark[]
  /** Metres to show from the middle of the small map to its rim. */
  reach(): number
  /** A corner is coming up. */
  onCorner(): void
}

/** What the town is made of, as the game has it already. */
export interface Town {
  base: string
  edge: Box
  roads: Road[]
  water: WaterFile
  homes: HomeRow[]
  shops: ShopRow[]
  paved: number[][]
  streets: StreetAtlas
  freeway: FreewayFile | null
  forest: Forest | null
}

/** Seconds between looks at whether a place was found or a star won. */
const LOOK = 0.7

/** The small map in the corner, the big one over the whole screen, and the sign that says where to turn. */
export class TownMap {
  readonly sheet: Sheet
  readonly sign = new TurnSign(document.getElementById('turn')!)
  private readonly host: MapHost
  private readonly town: Town
  private readonly chart: Chart
  private readonly names: Names
  private readonly finder = new Finder()
  private readonly mini: Mini
  /** Everything with a badge this year. */
  spots: Spot[] = []
  /** Everything that does not move, from the atlas. */
  private fixed: Spot[] = []
  private known = ''
  private walked = -1
  private sinceLook = Infinity

  constructor(town: Town, host: MapHost) {
    this.town = town
    this.host = host
    const plan = new Plan(town.base, town.edge.x0, town.edge.z0, town.paved)
    this.chart = new Chart(town.edge, town.roads, town.water, new Plots(town.homes, town.shops), plan)
    if (town.freeway) this.chart.open(town.freeway)
    this.chart.trees = town.forest
    this.chart.walked = town.streets
    this.names = new Names(this.chart.ways)
    this.mini = new Mini(document.getElementById('mini') as HTMLCanvasElement, this.chart)
    this.sheet = new Sheet({ ...host, scene: () => this.scene(), streets: () => town.streets.list(), walked: () => town.streets.share(), trip: () => this.trip() }, this.chart, this.names, this.finder)
    this.sign.onNear = () => host.onCorner()
    plan.onLeaf = () => this.redraw()
  }

  /** The painted hills, the places and the house numbers. None of it holds up the town. */
  async load(): Promise<void> {
    const { base } = this.town
    const land = fetch(`${base}assets/map/land.webp`)
      .then((res) => res.blob())
      .then((blob) => createImageBitmap(blob))
    const [atlas, doors] = await Promise.all([loadAtlas(base), loadDoors(base), land.then((picture) => {
      this.chart.land = picture
      this.redraw()
    })])
    this.chart.atlas = atlas
    this.fixed = places(atlas.places)
    this.names.doors = doors
    this.finder.number(doors)
    this.known = ''
    this.sinceLook = Infinity
    this.redraw()
  }

  /** After each frame of the game, or instead of one while the big map covers it. */
  update(dt: number): void {
    this.sinceLook += dt
    if (this.sinceLook > LOOK) this.look()
    if (this.sheet.open) this.sheet.tick(dt)
    else this.mini.draw(dt, this.scene(), this.host.reach())
  }

  toggle(on = !this.sheet.open): void {
    if (on) this.look()
    this.sheet.show(on)
    if (!on) this.mini.stale = true
  }

  /** Say what comes next on the way to wherever the player is headed. */
  guide(speed: number, facing: number): void {
    const lead = this.host.lead()
    if (!lead) this.sign.hide()
    else if (lead.progress) this.sign.follow(lead.progress, speed)
    else {
      const { x, z } = this.host.scene()
      this.sign.point(lead.left, lead.goal.name, Math.atan2(lead.goal.x - x, -(lead.goal.z - z)) - facing)
    }
  }

  private scene(): Scene {
    const lead = this.host.lead()
    return { ...this.host.scene(), spots: this.spots, route: lead?.line ?? this.host.course(), goal: lead?.goal ?? null }
  }

  private trip(): { goal: Spot; left: number; seconds: number } | null {
    const lead = this.host.lead()
    return lead && { goal: lead.goal, left: lead.left, seconds: lead.seconds }
  }

  private redraw(): void {
    this.mini.stale = this.sheet.stale = true
  }

  /** Whether anything on the map has changed since the last look. */
  private look(): void {
    this.sinceLook = 0
    const { streets } = this.town
    if (streets.version !== this.walked) {
      this.walked = streets.version
      this.redraw()
    }
    const { year } = this.host.scene()
    const [found, fun] = [this.host.landmarks(), this.host.activities()]
    const known = `${year} ${found.map((one) => (one.found ? 1 : 0)).join('')} ${fun.map((one) => one.stars).join('')}`
    if (known === this.known) return
    this.known = known
    // The shops of today were not there in 1955.
    const now = year > 2000
    this.spots = [...activities(fun), ...landmarks(found), ...(now ? this.fixed : [])]
    this.sheet.spots = this.spots
    this.finder.fill([...this.spots, ...this.names.streets])
    this.sheet.refresh()
    this.redraw()
  }
}

/** House numbers by street: each is the step from the one before, in metres. */
async function loadDoors(base: string): Promise<Doors[]> {
  const raw = (await (await fetch(`${base}data/addresses.json`)).json()) as Record<string, number[]>
  return Object.entries(raw).map(([street, steps]) => {
    const at: number[] = []
    let [n, x, z] = [0, 0, 0]
    for (let i = 0; i < steps.length; i += 3) at.push((n += steps[i]), (x += steps[i + 1]), (z += steps[i + 2]))
    return { street, at }
  })
}
