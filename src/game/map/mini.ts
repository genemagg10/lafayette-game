import { UI_FONT } from '../pieces.ts'
import { aim, project, type Chart, type View } from './chart.ts'
import { INKS } from './colors.ts'
import { arrow, board, dot, line, mark, pin } from './marks.ts'
import type { Spot } from './spots.ts'

/** What both maps draw on top of the town. */
export interface Scene {
  /** The player, the way they face, and the way the camera looks. Headings run clockwise from north. */
  x: number
  z: number
  heading: number
  look: number
  /** Flat x, z pairs. */
  route: number[] | null
  /** Where the route ends up. */
  goal: Spot | null
  spots: Spot[]
  /** The player's own bike, car and helicopter, wherever they were left. */
  rides: { icon: string; x: number; z: number }[]
  /** The buses out on their route, without the one the player is on. */
  buses: { x: number; z: number }[]
  /** Whether the player is on foot, or on the bus, and may want to know about stops. */
  afoot: boolean
  year: number
}

/** The town drawn ahead of time is this much wider than the circle. */
const SPARE = 1.55

/** The round map in the corner of the screen, with the way ahead at the top. */
export class Mini {
  /** The town has changed: draw it again. */
  stale = true
  private readonly canvas: HTMLCanvasElement
  private readonly g: CanvasRenderingContext2D
  private readonly chart: Chart
  private readonly patch = document.createElement('canvas')
  private seen: View | null = null
  /** Points across. */
  private size = 0
  private reach = 0
  private turn = 0
  /** How far below the middle the player stands, in radii: with a way to follow, more of it shows. */
  private low = 0
  private year = 0
  private n: HTMLCanvasElement | null = null

  constructor(canvas: HTMLCanvasElement, chart: Chart) {
    this.canvas = canvas
    this.g = canvas.getContext('2d')!
    this.chart = chart
    new ResizeObserver(([entry]) => (this.size = Math.round(entry.contentRect.width))).observe(canvas)
  }

  /** `reach` is how many metres it should show from the middle to the rim. */
  draw(dt: number, scene: Scene, reach: number): void {
    if (!this.size) return
    const ratio = Math.min(3, window.devicePixelRatio || 1)
    const wide = Math.round(this.size * ratio)
    if (this.canvas.width !== wide) {
      this.canvas.width = this.canvas.height = wide
      this.stale = true
    }
    if (!this.reach) [this.reach, this.turn] = [reach, scene.look]
    this.reach += (reach - this.reach) * Math.min(1, dt * 1.6)
    const swing = Math.atan2(Math.sin(scene.look - this.turn), Math.cos(scene.look - this.turn))
    this.turn += swing * Math.min(1, dt * 9)
    this.low += ((scene.route ? 0.36 : 0) - this.low) * Math.min(1, dt * 2)
    const { g } = this
    const r = wide / 2
    const ahead = this.low * this.reach
    const view: View = { x: scene.x + Math.sin(this.turn) * ahead, z: scene.z - Math.cos(this.turn) * ahead, scale: r / this.reach, ratio, w: wide, h: wide, turn: this.turn }
    this.keep(view, scene.year)
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, wide, wide)
    g.save()
    g.beginPath()
    g.arc(r, r, r, 0, Math.PI * 2)
    g.clip()
    const seen = this.seen!
    aim(g, view)
    const half = seen.w / 2 / seen.scale
    g.drawImage(this.patch, seen.x - half, seen.z - half, half * 2, half * 2)
    if (scene.route) line(g, scene.route, ratio / view.scale, 4.5)
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    const c = this.size / 2
    this.north(c)
    this.marks(view, scene, r)
    g.restore()
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    arrow(g, c, c * (1 + this.low), scene.heading - this.turn, 22)
  }

  /** Draw the town again when the player has left the middle of it. */
  private keep(view: View, year: number): void {
    const { seen } = this
    const wide = Math.round(view.w * SPARE)
    const room = seen ? (seen.w / 2 - (view.w / 2) * (seen.scale / view.scale)) / seen.scale : 0
    const close = seen ? view.scale / seen.scale : 0
    if (seen && !this.stale && year === this.year && close > 0.8 && close < 1.3 && Math.max(Math.abs(seen.x - view.x), Math.abs(seen.z - view.z)) < room) return
    if (this.patch.width !== wide) this.patch.width = this.patch.height = wide
    this.seen = { ...view, w: wide, h: wide, turn: 0 }
    this.stale = false
    this.year = year
    this.chart.paint(this.patch.getContext('2d')!, this.seen, { year, small: true })
  }

  private marks(view: View, { spots, rides, buses, afoot, goal }: Scene, r: number): void {
    const { g } = this
    const { ratio } = view
    const c = r / ratio
    const at = (x: number, z: number): [number, number, number] => {
      const [px, py] = project(view, x, z)
      return [px / ratio, py / ratio, Math.hypot(px - r, py - r) / ratio]
    }
    for (const spot of spots) {
      const stop = afoot && spot.icon === 'bus-front'
      if (spot.kind !== 'do' && spot.kind !== 'find' && !stop) continue
      const [x, y, far] = at(spot.x, spot.z)
      if (spot.key === goal?.key || far > c + 10) continue
      if (spot.kind === 'do') mark(g, spot, x, y, 18)
      else if (stop) mark(g, spot, x, y, 14)
      else dot(g, spot, x, y)
    }
    for (const { icon, x, z } of rides) {
      const [px, py, far] = at(x, z)
      if (far < c + 8 && Math.hypot(px - c, py - c * (1 + this.low)) > 13) mark(g, { kind: 'go', icon }, px, py, 15)
    }
    for (const { x, z } of buses) {
      const [px, py, far] = at(x, z)
      if (far < c + 8) board(g, px, py, 14)
    }
    if (!goal) return
    // Where you are headed never leaves the map: past the rim, its badge waits there.
    const [x, y] = at(goal.x, goal.z)
    const to = { kind: goal.kind, icon: goal.icon, to: true }
    const over = Math.hypot(x - c, y - 19 - c) / (c - 14)
    if (over <= 1) pin(g, to, x, y, 22)
    else mark(g, to, c + (x - c) / over, c + (y - 19 - c) / over, 20)
  }

  /** An N, drawn once: setting a font takes longer than all the rest of the map. */
  private letter(): HTMLCanvasElement {
    if (this.n) return this.n
    const n = document.createElement('canvas')
    n.width = n.height = 48
    const g = n.getContext('2d')!
    g.scale(3, 3)
    g.font = `800 13px ${UI_FONT}`
    g.textAlign = 'center'
    g.fillStyle = INKS.mainName
    g.fillText('N', 8, 12.6)
    // Until the font is there it would stay in another one.
    if (document.fonts.check(g.font)) this.n = n
    return n
  }

  private north(c: number): void {
    const { g } = this
    const [x, y] = [c - Math.sin(this.turn) * (c - 10), c - Math.cos(this.turn) * (c - 10)]
    g.beginPath()
    g.arc(x, y, 8.5, 0, Math.PI * 2)
    g.fillStyle = '#ffffff'
    g.fill()
    g.drawImage(this.letter(), x - 8, y - 8, 16, 16)
  }
}
