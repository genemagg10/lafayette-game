import './map.css'
import type { HallCredit } from '../discover.ts'
import type { FunMark } from '../fun/fun.ts'
import { stars } from '../fun/panel.ts'
import { icon } from '../pieces.ts'
import type { Route, Travel } from '../route.ts'
import type { Going } from '../trip.ts'
import { isPlaceholderText } from '../stories.ts'
import { shorten } from '../streetname.ts'
import { far } from '../units.ts'
import { aim, locate, project, type Chart, type View, type Way } from './chart.ts'
import { INKS, KINDS, badge } from './colors.ts'
import type { Finder } from './find.ts'
import { minutes, turnArrow } from './guide.ts'
import { PIN, arrow, board, line, mark, pin } from './marks.ts'
import type { Scene } from './mini.ts'
import type { Hit, Names } from './names.ts'
import type { Spot } from './spots.ts'

/** What the big map asks of the game. */
export interface SheetHost {
  scene(): Scene
  /** The way from the player to a spot. */
  way(spot: Spot, by: Travel): Route | null
  /** Lead the way there: a line on the ground, the green sign, gems. */
  go(spot: Spot, by: Going): void
  /** Be there at once. */
  jump(spot: Spot): void
  /** Stop leading. */
  stop(): void
  /** What is left of the trip under way. */
  trip(): { goal: Spot; left: number; seconds: number } | null
  /** When the next bus gets to a stop. */
  due(stop: Spot): string
  /** The way the bus goes, flat x, z pairs. */
  busWay(): number[]
  /** How the player gets about now. */
  riding(): Going
  activities(): FunMark[]
  /** Streets by name, with the share that has been walked. */
  streets(): { name: string; share: number }[]
  /** The share of the whole town that has been walked. */
  walked(): number
  hall(): HallCredit[]
}

type Tab = 'do' | 'places' | 'streets' | 'hall'

/** A drawing of the town, larger than the screen, that is moved about until it has to be drawn again. */
interface Print {
  canvas: HTMLCanvasElement
  view: View | null
  hits: Hit[]
}

const MOST = 7
/** How much larger a print is than the screen, on each side. */
const SPARE = 0.14
/** Pixels in the canvas on screen, at most. */
const PIXELS = 7e6
const TABS: [Tab, string][] = [
  ['do', 'To do'],
  ['places', 'Places'],
  ['streets', 'Streets'],
  ['hall', 'Builders'],
]
const MODES: [Going, string, string][] = [
  ['foot', 'footprints', 'Walk'],
  ['bike', 'bike', 'Bike'],
  ['car', 'car', 'Drive'],
  ['fly', 'bird', 'Fly'],
]

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...inside)
  return node
}

function button(className: string, onClick: () => void, ...inside: (Node | string)[]): HTMLButtonElement {
  const node = make('button', className, ...inside)
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

const smooth = (t: number) => t * t * (3 - 2 * t)

/** The whole town on the whole screen: move it, search it, ask the way. */
export class Sheet {
  open = false
  /** The town has changed: draw it again. */
  stale = true
  spots: Spot[] = []
  private readonly host: SheetHost
  private readonly chart: Chart
  private readonly names: Names
  private readonly finder: Finder
  private readonly root = document.getElementById('map')!
  private readonly canvas = document.getElementById('mapc') as HTMLCanvasElement
  private readonly g = this.canvas.getContext('2d', { alpha: false })!
  private readonly lead = this.root.querySelector<HTMLElement>('.map-lead')!
  private readonly search = document.getElementById('map-search') as HTMLInputElement
  private readonly tabs = document.getElementById('map-tabs')!
  private readonly list = document.getElementById('map-list')!
  private readonly card = document.getElementById('map-card')!
  /** The middle of the screen, and points to a metre. */
  private readonly at = { x: 0, z: 0, k: 0 }
  private w = 0
  private h = 0
  private ratio = 1
  private prints: [Print, Print] = [blank(), blank()]
  /** The whole town, small, for the moments when nothing better is ready. */
  private overview: Print | null = null
  private overYear = 0
  private fade = 1
  private cost = 0
  private printedAt = 0
  private movedAt = 0
  private dirty = true
  private seen = ''
  private readonly fingers = new Map<number, { x: number; y: number }>()
  private pressed = { x: 0, y: 0, at: 0, moved: 0, tapped: 0 }
  private fling: { x: number; y: number } | null = null
  private zoom: { k: number; x: number; y: number } | null = null
  private flight: { from: [number, number, number]; to: [number, number, number]; t: number; dur: number; dip: number } | null = null
  private tab: Tab | null = null
  private chosen: Spot | null = null
  private waiting = 0
  /** Every piece of a chosen street. */
  private strip: Way[] = []
  /** The way being looked at, before setting off. */
  private plan: { spot: Spot; by: Going; ways: Partial<Record<Travel, Route>> } | null = null

  constructor(host: SheetHost, chart: Chart, names: Names, finder: Finder) {
    this.host = host
    this.chart = chart
    this.names = names
    this.finder = finder
    new ResizeObserver(() => this.size()).observe(this.canvas)
    for (const [id, label] of TABS) {
      const tab = button('btn', () => this.turnTo(this.tab === id && !this.wide ? null : id), label)
      tab.dataset.tab = id
      this.tabs.append(tab)
    }
    this.search.addEventListener('input', () => {
      if (this.chosen) this.close()
      this.fill()
    })
    this.search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.list.querySelector<HTMLButtonElement>('.map-row')?.click()
      if (event.key !== 'Escape') return
      event.stopPropagation()
      this.search.value = ''
      this.search.blur()
      this.fill()
    })
    const on = (id: string, act: () => void) => document.getElementById(id)?.addEventListener('click', act)
    on('map-in', () => this.zoomBy(1.8))
    on('map-out', () => this.zoomBy(1 / 1.8))
    on('map-here', () => this.home(Math.max(this.at.k, 0.9)))
    window.addEventListener('keydown', (event) => this.key(event))
    this.bind()
  }

  /** Wide enough for the search to stand beside the map. */
  private get wide(): boolean {
    return this.w >= 700 || this.h <= 520
  }

  show(on: boolean): void {
    if (on === this.open) return
    this.open = on
    this.root.hidden = !on
    if (!on) {
      this.search.blur()
      this.fingers.clear()
      this.fling = this.zoom = this.flight = null
      return
    }
    if (!this.at.k) this.at.k = 0.62
    this.size()
    this.stale = true
    const scene = this.host.scene()
    const trip = this.host.trip()
    this.plan = null
    this.choose(trip ? trip.goal : null, false)
    ;[this.at.x, this.at.z] = this.middle(scene.x, scene.z, this.at.k)
    this.hold()
    this.turnTo(this.wide ? (this.tab ?? 'do') : null)
    if (trip && scene.route) this.fit(scene.route, true)
  }

  /** All of the town, coarse, to show for the moment before a print of the right part is ready. */
  private preview(year: number): void {
    const { x0, z0, x1, z1 } = this.chart.edge
    const scale = 1700 / (x1 - x0)
    const canvas = document.createElement('canvas')
    canvas.width = 1700
    canvas.height = Math.round((z1 - z0) * scale)
    const view: View = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, scale, ratio: 1, w: canvas.width, h: canvas.height, turn: 0 }
    this.chart.paint(canvas.getContext('2d', { alpha: false })!, view, { year })
    this.overview = { canvas, view, hits: [] }
    this.overYear = year
  }

  /** Every frame while the map is open. */
  tick(dt: number): void {
    if (!this.open || !this.w) return
    const now = performance.now()
    if (this.move(dt)) this.movedAt = now
    const rest = now - this.movedAt > 110 && this.fingers.size === 0
    const [front] = this.prints
    const since = now - this.printedAt
    if (!front.view || (rest ? (this.stale && since > 140) || !this.exact(front.view) : !this.covers(front.view) && since > Math.max(280, this.cost * 4))) this.print()
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / 0.16)
      this.dirty = true
    }
    const { x, z, heading, route, year } = this.host.scene()
    if (rest && since > 700 && year !== this.overYear) this.preview(year)
    const seen = `${x.toFixed(1)} ${z.toFixed(1)} ${heading.toFixed(2)} ${route?.length}`
    if (!this.dirty && seen === this.seen) return
    this.seen = seen
    this.dirty = false
    this.draw()
  }

  /** The list and the card, when something in them has changed. */
  refresh(): void {
    if (!this.open) return
    this.fill()
    this.dirty = true
  }

  // ---- Moving about ----

  private size(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.w = w
    this.h = h
    this.ratio = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(PIXELS / (w * h)))
    this.canvas.width = Math.round(w * this.ratio)
    this.canvas.height = Math.round(h * this.ratio)
    this.hold()
    this.stale = this.dirty = true
  }

  /** Never past the edge of the town, and never farther out than all of it. */
  private hold(): void {
    const { at, w, h } = this
    const { x0, z0, x1, z1 } = this.chart.edge
    at.k = Math.max(Math.min(w / (x1 - x0), h / (z1 - z0)), Math.min(MOST, at.k))
    const room = this.room()
    const clamp = (v: number, from: number, to: number) => (from > to ? (from + to) / 2 : Math.max(from, Math.min(to, v)))
    at.x = clamp(at.x, x0 + (w / 2 - room.left) / at.k, x1 - w / 2 / at.k)
    at.z = clamp(at.z, z0 + (h / 2 - room.top) / at.k, z1 - (h / 2 - room.bottom) / at.k)
  }

  /** How much of the screen the panels cover. */
  private room(): { left: number; top: number; bottom: number } {
    if (this.wide) return { left: this.lead.offsetWidth ? this.lead.offsetLeft + this.lead.offsetWidth : 0, top: 0, bottom: 0 }
    return { left: 0, top: this.lead.getBoundingClientRect().bottom, bottom: this.card.hidden ? 0 : this.card.offsetHeight }
  }

  /** Where the middle of the screen has to be for a place to land in the middle of what the panels leave free. */
  private middle(x: number, z: number, k: number): [number, number] {
    const { left, top, bottom } = this.room()
    return [x - left / 2 / k, z - (top - bottom) / 2 / k]
  }

  private home(k: number): void {
    const { x, z } = this.host.scene()
    this.fly(...this.middle(x, z, k), k)
  }

  private fly(x: number, z: number, k: number): void {
    const { at, w } = this
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const away = Math.hypot(x - at.x, z - at.z) * Math.sqrt(k * at.k)
    this.fling = this.zoom = null
    this.flight = { from: [at.x, at.z, Math.log(at.k)], to: [x, z, Math.log(k)], t: 0, dur: still ? 0.001 : 0.38 + Math.min(0.55, away / w / 6), dip: Math.min(1.1, Math.max(0, away / w - 0.8) * 0.45) }
  }

  /** The middle of a line, and the scale at which all of it shows. */
  private span(points: ArrayLike<number>): [x: number, z: number, k: number] {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < points.length; i += 2) {
      x0 = Math.min(x0, points[i])
      x1 = Math.max(x1, points[i])
      z0 = Math.min(z0, points[i + 1])
      z1 = Math.max(z1, points[i + 1])
    }
    const { left, top, bottom } = this.room()
    const k = Math.min((this.w - left - 90) / Math.max(20, x1 - x0), (this.h - top - bottom - 110) / Math.max(20, z1 - z0))
    return [(x0 + x1) / 2, (z0 + z1) / 2, k]
  }

  private fit(points: number[], still = false): void {
    const [x, z, most] = this.span(points)
    const k = Math.min(3, most)
    this.fly(...this.middle(x, z, k), k)
    if (still && this.flight) this.flight.dur = 0.001
  }

  private zoomBy(factor: number, x = this.w / 2, y = this.h / 2): void {
    this.flight = this.fling = null
    this.zoom = { k: Math.min(MOST, (this.zoom?.k ?? this.at.k) * factor), x, y }
  }

  /** Change the scale and keep the place under a point of the screen where it is. */
  private scale(k: number, x: number, y: number): void {
    const { at, w, h } = this
    const [px, pz] = [at.x + (x - w / 2) / at.k, at.z + (y - h / 2) / at.k]
    at.k = k
    this.hold()
    at.x = px - (x - w / 2) / at.k
    at.z = pz - (y - h / 2) / at.k
    this.hold()
  }

  /** Whatever is still in motion. True while something is. */
  private move(dt: number): boolean {
    const { at, flight, fling, zoom } = this
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / flight.dur)
      const e = smooth(flight.t)
      const [a, b] = [flight.from, flight.to]
      at.x = a[0] + (b[0] - a[0]) * e
      at.z = a[1] + (b[1] - a[1]) * e
      at.k = Math.exp(a[2] + (b[2] - a[2]) * e - flight.dip * Math.sin(Math.PI * flight.t))
      if (flight.t >= 1) this.flight = null
      this.hold()
    } else if (zoom) {
      const step = Math.log(zoom.k / at.k)
      const before = at.k
      this.scale(Math.abs(step) < 0.004 ? zoom.k : at.k * Math.exp(step * Math.min(1, dt * 14)), zoom.x, zoom.y)
      if (Math.abs(step) < 0.004 || at.k === before) this.zoom = null
    } else if (fling && this.fingers.size === 0) {
      at.x -= (fling.x * dt) / at.k
      at.z -= (fling.y * dt) / at.k
      const slow = Math.exp(-dt / 0.32)
      fling.x *= slow
      fling.y *= slow
      if (Math.hypot(fling.x, fling.y) < 12) this.fling = null
      this.hold()
    } else return this.dirty && this.fingers.size > 0
    this.dirty = true
    return true
  }

  private bind(): void {
    const { canvas, fingers, pressed } = this
    const spot = (event: PointerEvent | MouseEvent) => {
      const { left, top } = canvas.getBoundingClientRect()
      return { x: event.clientX - left, y: event.clientY - top }
    }
    let track: { x: number; y: number; t: number }[] = []
    let before: Spot | null = null
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button) return
      canvas.setPointerCapture(event.pointerId)
      this.search.blur()
      const p = spot(event)
      this.flight = this.fling = this.zoom = null
      if (!fingers.size) {
        Object.assign(pressed, { ...p, at: performance.now(), moved: 0 })
        track = []
      } else pressed.moved = 99
      fingers.set(event.pointerId, p)
    })
    canvas.addEventListener('pointermove', (event) => {
      const was = fingers.get(event.pointerId)
      if (!was) return
      const p = spot(event)
      const others = [...fingers.entries()].filter(([id]) => id !== event.pointerId).map(([, other]) => other)
      fingers.set(event.pointerId, p)
      const { at } = this
      if (others.length) {
        const [other] = others
        const [before, after] = [Math.hypot(was.x - other.x, was.y - other.y), Math.hypot(p.x - other.x, p.y - other.y)]
        const [mx, my] = [(p.x + other.x) / 2, (p.y + other.y) / 2]
        at.x -= (p.x - was.x) / 2 / at.k
        at.z -= (p.y - was.y) / 2 / at.k
        this.scale(at.k * (after / Math.max(1, before)), mx, my)
      } else {
        pressed.moved = Math.max(pressed.moved, Math.hypot(p.x - pressed.x, p.y - pressed.y))
        if (pressed.moved < 5) return
        at.x -= (p.x - was.x) / at.k
        at.z -= (p.y - was.y) / at.k
        track.push({ ...p, t: performance.now() })
        this.hold()
      }
      this.dirty = true
      this.movedAt = performance.now()
    })
    const up = (event: PointerEvent) => {
      if (!fingers.delete(event.pointerId) || fingers.size) return
      const now = performance.now()
      if (event.type === 'pointercancel') return
      if (pressed.moved < 7) {
        if (now - pressed.at > 600) return
        const p = spot(event)
        if (now - pressed.tapped < 320) {
          // The first of the two was not meant to pick anything.
          clearTimeout(this.waiting)
          if (this.chosen !== before) this.choose(before, false)
          this.zoomBy(2.2, p.x, p.y)
          pressed.tapped = 0
          return
        }
        pressed.tapped = now
        before = this.chosen
        this.tap(p.x, p.y)
        return
      }
      const recent = track.filter((one) => now - one.t < 90)
      const [first, last] = [recent[0], recent[recent.length - 1]]
      if (!first || last.t - first.t < 8) return
      const speed = 1000 / (last.t - first.t)
      this.fling = { x: (last.x - first.x) * speed, y: (last.y - first.y) * speed }
    }
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    this.root.addEventListener(
      'wheel',
      (event) => {
        // The game's camera listens for the wheel too.
        event.stopPropagation()
        if (event.target !== canvas) return
        event.preventDefault()
        const p = spot(event)
        const size = event.deltaY * (event.deltaMode === 1 ? 24 : 1)
        // A pinch on a trackpad comes in small steps, a mouse wheel in big ones.
        if (event.ctrlKey) {
          this.flight = this.fling = this.zoom = null
          this.scale(this.at.k * Math.exp(-size * 0.011), p.x, p.y)
          this.dirty = true
          this.movedAt = performance.now()
        } else this.zoomBy(Math.exp(-Math.max(-160, Math.min(160, size)) * 0.0032), p.x, p.y)
      },
      { passive: false },
    )
    // Safari tells of a pinch in its own way.
    let held = 1
    canvas.addEventListener('gesturestart', (event) => {
      event.preventDefault()
      held = this.at.k
    })
    canvas.addEventListener('gesturechange', (event) => {
      event.preventDefault()
      if (fingers.size) return
      const { scale } = event as unknown as { scale: number }
      const p = spot(event as MouseEvent)
      this.scale(held * scale, p.x, p.y)
      this.dirty = true
      this.movedAt = performance.now()
    })
  }

  private key(event: KeyboardEvent): void {
    if (!this.open || (event.target as HTMLElement).tagName === 'INPUT') return
    const push = (x: number, y: number) => {
      const { at } = this
      this.fly(at.x + (x * this.w * 0.28) / at.k, at.z + (y * this.h * 0.28) / at.k, at.k)
    }
    const act: Record<string, () => void> = {
      ArrowUp: () => push(0, -1), KeyW: () => push(0, -1),
      ArrowDown: () => push(0, 1), KeyS: () => push(0, 1),
      ArrowLeft: () => push(-1, 0), KeyA: () => push(-1, 0),
      ArrowRight: () => push(1, 0), KeyD: () => push(1, 0),
      Equal: () => this.zoomBy(1.6), NumpadAdd: () => this.zoomBy(1.6),
      Minus: () => this.zoomBy(1 / 1.6), NumpadSubtract: () => this.zoomBy(1 / 1.6),
      Slash: () => this.search.focus(),
    }
    if (!act[event.code] || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    act[event.code]()
  }

  /** Esc: put the card away first. False when there is nothing left to put away. */
  back(): boolean {
    if (!this.open || (!this.plan && !this.chosen)) return false
    if (this.plan && this.chosen) {
      this.plan = null
      this.choose(this.chosen, false)
    } else this.choose(null)
    return true
  }

  // ---- Drawing ----

  private get view(): View {
    const { at, ratio, canvas } = this
    return { x: at.x, z: at.z, scale: at.k * ratio, ratio, w: canvas.width, h: canvas.height, turn: 0 }
  }

  /** Whether a print reaches to every edge of the screen, at a scale that is not far off. */
  private covers(print: View): boolean {
    const { at, w, h, ratio } = this
    const [a, b] = [print.w / 2 / print.scale - w / 2 / at.k, print.h / 2 / print.scale - h / 2 / at.k]
    const size = (at.k * ratio) / print.scale
    return Math.abs(at.x - print.x) <= a && Math.abs(at.z - print.z) <= b && size < 1.7
  }

  private exact(print: View): boolean {
    const { at, w, h, ratio } = this
    return Math.abs((at.k * ratio) / print.scale - 1) < 0.002 && print.ratio === ratio && Math.abs(at.x - print.x) * at.k < w * SPARE * 0.6 && Math.abs(at.z - print.z) * at.k < h * SPARE * 0.6
  }

  private print(): void {
    const { w, h, ratio, at } = this
    const next = this.prints[1]
    const [wide, high] = [Math.round(w * (1 + SPARE * 2) * ratio), Math.round(h * (1 + SPARE * 2) * ratio)]
    if (next.canvas.width !== wide || next.canvas.height !== high) {
      next.canvas.width = wide
      next.canvas.height = high
    }
    const start = performance.now()
    const g = next.canvas.getContext('2d', { alpha: false })!
    const { year, goal } = this.host.scene()
    next.view = { x: at.x, z: at.z, scale: at.k * ratio, ratio, w: wide, h: high, turn: 0 }
    this.stale = false
    this.chart.paint(g, next.view, { year })
    next.hits = this.names.write(g, next.view, this.spots, year, [this.chosen?.key, goal?.key])
    this.fade = this.prints[0].view ? 0 : 1
    this.prints = [next, this.prints[0]]
    this.printedAt = performance.now()
    this.cost = this.printedAt - start
    this.dirty = true
  }

  private draw(): void {
    const { g, view } = this
    const [front, back] = this.prints
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalAlpha = 1
    g.fillStyle = INKS.ground
    g.fillRect(0, 0, view.w, view.h)
    const lay = ({ canvas, view: from }: Print) => {
      if (!from) return
      const size = view.scale / from.scale
      const [x, y] = project(view, from.x, from.z)
      const [left, top] = [x - (from.w / 2) * size, y - (from.h / 2) * size]
      const still = Math.abs(size - 1) < 1e-4
      g.imageSmoothingEnabled = !still
      if (still) g.drawImage(canvas, Math.round(left), Math.round(top))
      else g.drawImage(canvas, left, top, from.w * size, from.h * size)
    }
    if (this.overview && !(front.view && this.covers(front.view))) lay(this.overview)
    if (this.fade < 1) lay(back)
    g.globalAlpha = this.fade
    lay(front)
    g.globalAlpha = 1
    const scene = this.host.scene()
    const pt = this.ratio / view.scale
    aim(g, view)
    const plan = this.plan
    if (!plan && this.strip.length) this.band(pt)
    if (!plan && this.chosen?.icon === 'bus-front') this.loop(pt)
    const way = plan && plan.by !== 'fly' ? plan.ways[plan.by] : null
    if (way) {
      const split = way.at.findIndex((v) => v >= way.park - 0.01)
      if (way.park < way.length - 1) line(g, way.points.slice(split * 2), pt, 5, true)
      line(g, way.points.slice(0, split * 2 + 2), pt, 6.5)
      this.tail(way.points, plan!.spot, pt)
    } else if (plan) line(g, [scene.x, scene.z, plan.spot.x, plan.spot.z], pt, 5, true)
    else if (scene.route) {
      line(g, scene.route, pt, 6.5)
      if (scene.goal) this.tail(scene.route, scene.goal, pt)
    }
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0)
    const at = (x: number, z: number): [number, number] => {
      const [px, py] = project(view, x, z)
      return [px / this.ratio, py / this.ratio]
    }
    for (const { icon: glyph, x, z } of scene.rides) if (Math.hypot(x - scene.x, z - scene.z) * this.at.k > 16) mark(g, { kind: 'go', icon: glyph }, ...at(x, z), 20)
    if (this.at.k > 0.25) for (const bus of scene.buses) board(g, ...at(bus.x, bus.z), 18)
    const [x, y] = at(scene.x, scene.z)
    arrow(g, x, y, scene.heading, 30)
    const spot = plan?.spot ?? (this.strip.length ? null : this.chosen)
    if (scene.goal && scene.goal.key !== spot?.key) pin(g, { ...scene.goal, to: true }, ...at(scene.goal.x, scene.goal.z), PIN)
    if (spot) pin(g, { ...spot, to: plan !== null || spot.key === scene.goal?.key }, ...at(spot.x, spot.z), PIN)
  }

  /** Color in the street somebody chose. */
  private band(pt: number): void {
    const { g, strip } = this
    g.beginPath()
    for (const { line: points } of strip) for (let i = 0; i < points.length; i += 2) i ? g.lineTo(points[i], points[i + 1]) : g.moveTo(points[i], points[i + 1])
    g.lineJoin = g.lineCap = 'round'
    g.strokeStyle = INKS.walked
    g.globalAlpha = 0.26
    g.lineWidth = strip[0].road.w + 9 * pt
    g.stroke()
    g.globalAlpha = 1
  }

  /** Where the bus goes, once somebody asks about a stop. */
  private loop(pt: number): void {
    const { g } = this
    const way = this.host.busWay()
    g.beginPath()
    for (let i = 0; i < way.length; i += 2) g.lineTo(way[i], way[i + 1])
    g.lineJoin = g.lineCap = 'round'
    g.strokeStyle = INKS.bus
    g.globalAlpha = 0.75
    g.lineWidth = 4 * pt
    g.stroke()
    g.globalAlpha = 1
  }

  /** From the end of the street to the door. */
  private tail(points: number[], goal: Spot, pt: number): void {
    const [x, z] = points.slice(-2)
    if (Math.hypot(goal.x - x, goal.z - z) > 5) line(this.g, [x, z, goal.x, goal.z], pt, 4, true)
  }

  // ---- Choosing ----

  private tap(sx: number, sy: number): void {
    const [x, z] = locate(this.view, sx * this.ratio, sy * this.ratio)
    const { view, hits } = this.prints[0]
    const scene = this.host.scene()
    const near = scene.rides.find((ride) => Math.hypot(ride.x - x, ride.z - z) * this.at.k < 16)
    if (near) {
      const name = { bike: 'Your bike', car: 'Your car', helicopter: 'Your helicopter' }[near.icon] ?? 'Your ride'
      this.choose({ key: `ride ${near.icon}`, kind: 'go', icon: near.icon, rank: 2, name, x: near.x, z: near.z })
      return
    }
    if (view) {
      const [px, py] = project(view, x, z).map((v) => v / view.ratio)
      const under = hits.filter((hit) => px > hit.x0 - 4 && px < hit.x1 + 4 && py > hit.y0 - 4 && py < hit.y1 + 4)
      const away = (hit: Hit) => Math.hypot((hit.x0 + hit.x1) / 2 - px, (hit.y0 + hit.y1) / 2 - py)
      const hit = under.sort((a, b) => away(a) - away(b))[0]
      if (hit) {
        this.choose(hit.spot)
        return
      }
    }
    if (!this.wide && this.tab) {
      this.turnTo(null)
      return
    }
    if (this.chosen || this.plan) {
      this.choose(null)
      return
    }
    // Bare ground: a second tap may follow, to look closer.
    clearTimeout(this.waiting)
    this.waiting = window.setTimeout(() => this.open && this.choose(this.here(x, z)), 330)
  }

  /** What an empty spot on the map is called: a house number, or the street it is on. */
  private here(x: number, z: number): Spot {
    const door = this.at.k > 1 ? this.finder.door(x, z, 26) : null
    if (door) return { ...door, x, z }
    let best = 60
    let name = 'This spot'
    for (const { road, line: points, box } of this.chart.ways) {
      if (!road.n || box.x0 - best > x || box.x1 + best < x || box.z0 - best > z || box.z1 + best < z) continue
      for (let i = 2; i < points.length; i += 2) {
        const [ax, az] = [points[i - 2], points[i - 1]]
        const [dx, dz] = [points[i] - ax, points[i + 1] - az]
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z)
        if (d < best) [best, name] = [d, shorten(road.n)]
      }
    }
    return { key: `spot ${x.toFixed(0)} ${z.toFixed(0)}`, kind: 'street', icon: 'map-pin', rank: 4, name, x, z }
  }

  /** Put a place on the card, or put the card away. */
  private choose(spot: Spot | null, fly = true): void {
    if (!spot) {
      this.close()
      this.fill()
      return
    }
    this.chosen = spot
    this.strip = this.chart.ways.filter(({ road }) => `street ${road.n}` === spot.key)
    this.plan = null
    this.stale = true
    this.search.value = ''
    this.search.blur()
    const trip = this.host.trip()
    if (trip && trip.goal.key === spot.key) this.underway(trip)
    else this.place(spot)
    this.turnTo(this.wide ? this.tab : null)
    if (!fly) return
    if (this.strip.length) {
      const [x, z, most] = this.span(this.strip.flatMap((way) => [...way.line]))
      // A street across the whole town: its middle will do.
      const k = Math.max(0.32, Math.min(1.6, most))
      this.fly(...(most > 0.32 ? this.middle(x, z, k) : this.middle(spot.x, spot.z, k)), k)
      return
    }
    const [sx, sy] = project(this.view, spot.x, spot.z).map((v) => v / this.ratio)
    const { left, top, bottom } = this.room()
    const near = sx > left + 50 && sx < this.w - 50 && sy > top + 50 && sy < this.h - bottom - 40
    const k = Math.max(spot.kind === 'home' ? 2.4 : 1.1, this.at.k)
    if (!near || k > this.at.k * 1.3) this.fly(...this.middle(spot.x, spot.z, k), k)
  }

  private close(): void {
    this.chosen = this.plan = null
    this.strip = []
    this.card.hidden = true
    this.root.classList.remove('has-card')
    this.stale = true
  }

  private away(spot: Spot): number {
    const { x, z } = this.host.scene()
    return Math.hypot(spot.x - x, spot.z - z)
  }

  private lay(...inside: (Node | string)[]): void {
    this.card.replaceChildren(...inside)
    this.card.hidden = false
    this.card.scrollTop = 0
    this.root.classList.add('has-card')
    this.root.style.setProperty('--card', `${this.card.offsetHeight}px`)
  }

  private head(spot: Spot, title: string, note: string, close: () => void): HTMLElement {
    const shut = button('btn only-icon', close, icon('x'))
    shut.setAttribute('aria-label', 'Close')
    return make('header', 'map-head', badge(spot.icon, spot.kind, spot.kind === 'find' && !spot.done), make('div', 'map-title', make('h2', 'heading', title), make('p', '', note)), shut)
  }

  /** A place, and what to do about it. */
  private place(spot: Spot): void {
    const dist = far(this.away(spot))
    const inside: HTMLElement[] = [this.head(spot, spot.name, `${spot.word ?? KINDS[spot.kind].word} · ${dist} away`, () => this.choose(null))]
    if (spot.kind === 'do') {
      const item = this.host.activities().find((one) => `do ${one.id}` === spot.key)
      if (item) {
        const row = make('div', 'map-stars', stars(item.stars))
        if (item.record) row.append(make('span', 'numbers', item.record))
        inside.push(make('p', 'map-line', item.pitch), row)
      }
    } else if (spot.kind === 'find') inside.push(make('p', 'map-line', spot.done ? (spot.line ?? '') : 'You haven’t been here yet. Go and see what it is.'))
    else if (spot.icon === 'bus-front') inside.push(make('p', 'map-line', this.host.due(spot)))
    else if (spot.key.startsWith('street ')) {
      const share = this.host.streets().find((one) => `street ${one.name}` === spot.key)?.share ?? 0
      inside.push(bar(share, share >= 1 ? 'You have walked all of it' : `${percent(share)} walked`))
    }
    const go = button('btn primary', () => this.directions(spot), icon('navigation-2'), 'Directions')
    const jump = button('btn', () => this.host.jump(spot), 'Go there now')
    this.lay(...inside.filter((one) => one.textContent !== ''), make('div', 'map-acts', go, jump))
  }

  /** Ways to get there, and how long each takes. */
  private directions(spot: Spot): void {
    const ways: Partial<Record<Travel, Route>> = {}
    for (const by of ['foot', 'bike', 'car'] as const) {
      const way = this.host.way(spot, by)
      if (way) ways[by] = way
    }
    const now = this.host.riding()
    const short = (ways.foot?.length ?? this.away(spot)) < 450
    this.plan = { spot, by: now !== 'foot' ? now : short || !ways.bike ? 'foot' : 'bike', ways }
    this.trip()
    this.frame()
  }

  private frame(): void {
    const { plan } = this
    if (!plan) return
    const { x, z } = this.host.scene()
    const way = plan.by === 'fly' ? null : plan.ways[plan.by]
    this.fit([...(way?.points ?? []), x, z, plan.spot.x, plan.spot.z])
  }

  private trip(): void {
    const plan = this.plan!
    const { spot, by, ways } = plan
    const crow = this.away(spot)
    const way = by === 'fly' ? null : ways[by]
    const modes = make('div', 'seg-row map-modes')
    for (const [mode, sign, word] of MODES) {
      const seconds = mode === 'fly' ? crow / 24 + 6 : ways[mode]?.seconds
      if (seconds === undefined) continue
      const pick = button(mode === by ? 'btn on' : 'btn', () => {
        plan.by = mode
        this.trip()
        this.frame()
      }, icon(sign), make('span', 'numbers', minutes(seconds)))
      pick.setAttribute('aria-label', `${word}, ${minutes(seconds)}`)
      pick.setAttribute('aria-pressed', String(mode === by))
      modes.append(pick)
    }
    const steps = make('ol', 'map-steps')
    if (way) {
      way.steps.forEach((step, i) => {
        const next = way.steps[i + 1]
        const row = make('li', '', turnArrow(step.turn), make('span', '', step.say))
        if (next && next.at - step.at > 8) row.append(make('span', 'numbers map-far', far(next.at - step.at)))
        steps.append(row)
      })
    } else steps.append(make('li', '', turnArrow('ahead'), make('span', '', 'Straight there, over the roofs')))
    const note = way ? `${far(way.length)}${way.via ? ` via ${way.via}` : ''}` : `${far(crow)} as the crow flies`
    const start = button('btn primary wide', () => this.host.go(spot, plan.by), icon('navigation-2'), 'Start')
    this.dirty = true
    this.lay(this.head(spot, spot.name, note, () => this.back()), modes, steps, start)
  }

  /** The trip under way. */
  private underway({ goal, left, seconds }: { goal: Spot; left: number; seconds: number }): void {
    const stop = button('btn wide', () => {
      this.host.stop()
      this.choose(null)
    }, 'End directions')
    this.lay(this.head(goal, goal.name, `${far(left)} to go · ${minutes(seconds)}`, () => this.choose(null)), stop)
  }

  // ---- Lists ----

  private turnTo(tab: Tab | null): void {
    this.tab = tab
    this.fill()
  }

  private fill(): void {
    const { list, tab } = this
    const query = this.search.value.trim()
    for (const node of this.tabs.children) (node as HTMLElement).setAttribute('aria-pressed', String(!query && (node as HTMLElement).dataset.tab === tab))
    const rows: Node[] = []
    if (query) {
      const { x, z } = this.host.scene()
      const found = this.finder.find(query, x, z)
      rows.push(...found.map((spot) => this.row(spot, spot.word ?? KINDS[spot.kind].word)))
      if (!found.length) rows.push(make('p', 'map-none', 'Nothing by that name. Try a street, a shop or a house number.'))
    } else if (tab === 'do') {
      const items = this.host.activities()
      for (const spot of this.spots.filter((one) => one.kind === 'do').sort((a, b) => this.away(a) - this.away(b))) {
        const item = items.find((one) => `do ${one.id}` === spot.key)
        rows.push(this.row(spot, item?.where ?? '', item ? stars(item.stars) : undefined))
      }
      if (!rows.length) rows.push(make('p', 'map-none', 'Nothing to do in this year yet. Wind the town clock back to today.'))
    } else if (tab === 'places') {
      const places = this.spots.filter((one) => one.kind === 'find')
      const found = places.filter((one) => one.done)
      rows.push(bar(found.length / (places.length || 1), `${found.length} of ${places.length} found`))
      const near = (a: Spot, b: Spot) => this.away(a) - this.away(b)
      const add = (title: string, some: Spot[]) => {
        if (some.length) rows.push(make('h3', 'map-part', title), ...some.sort(near).map((spot) => this.row(spot, '')))
      }
      add('Still to find', places.filter((one) => !one.done))
      add('Found', found)
    } else if (tab === 'streets') {
      const streets = this.host.streets()
      const walked = streets.filter((one) => one.share >= 1)
      rows.push(bar(this.host.walked(), `${percent(this.host.walked())} of Lafayette walked`))
      rows.push(make('p', 'map-none', walked.length ? `${walked.length} of ${streets.length} streets from end to end.` : 'Walk a street from end to end and it goes on this list.'))
      const add = (title: string, some: { name: string; share: number }[]) => {
        if (some.length) rows.push(make('h3', 'map-part', title))
        for (const { name, share } of some) {
          const spot = this.street(name)
          if (spot) rows.push(this.row(spot, share >= 1 ? 'Walked end to end' : `${percent(share)} walked`))
        }
      }
      add('Under way', streets.filter((one) => one.share > 0.02 && one.share < 1).sort((a, b) => b.share - a.share).slice(0, 12))
      add('Done', walked.slice(0, 40))
    } else if (tab === 'hall') rows.push(...hall(this.host.hall()))
    list.hidden = rows.length === 0 || (this.wide && !this.card.hidden && !query)
    list.replaceChildren(...rows)
  }

  private street(name: string): Spot | undefined {
    return this.names.streets.find((one) => one.key === `street ${name}`)
  }

  private row(spot: Spot, note: string, extra?: Node): HTMLButtonElement {
    const words = make('span', 'map-words', make('strong', '', spot.name))
    if (note) words.append(make('small', '', note))
    if (extra) words.append(extra)
    return button('map-row', () => this.choose(spot), badge(spot.icon, spot.kind, spot.kind === 'find' && !spot.done), words, make('span', 'map-far numbers', far(this.away(spot))))
  }
}

function blank(): Print {
  return { canvas: document.createElement('canvas'), view: null, hits: [] }
}

const percent = (share: number) => (share > 0 && share < 0.01 ? 'Under 1%' : `${Math.floor(share * 100)}%`)

function bar(share: number, text: string): HTMLElement {
  const fill = make('i')
  fill.style.width = `${Math.round(Math.min(1, share) * 100)}%`
  return make('div', 'map-bar', make('p', 'numbers', text), make('span', '', fill))
}

/** The people behind the places that have been found, each once. */
function hall(credits: HallCredit[]): Node[] {
  if (!credits.length) return [make('p', 'map-none', 'The hall is quiet. Visit a landmark and the people who helped build it are entered here.')]
  const made = credits.some((credit) => isPlaceholderText(`${credit.name} ${credit.role} ${credit.contribution} ${credit.source}`))
  const groups = new Map<string, { credit: HallCredit; places: Set<string> }>()
  for (const credit of credits) {
    const key = `${credit.name}\n${credit.role}\n${credit.contribution}\n${credit.source}`
    const group = groups.get(key) ?? { credit, places: new Set() }
    group.places.add(credit.place)
    groups.set(key, group)
  }
  return [
    make('p', 'map-none', made ? 'Stand-in names. Researched credits replace them when the Lafayette research files are in.' : 'People and organizations behind the places you have found.'),
    ...[...groups.values()].map(({ credit, places }) =>
      make('article', 'hall-person', make('h4', '', credit.name), make('p', 'hall-role', credit.role), make('p', '', credit.contribution), make('p', 'hall-source', credit.source), make('p', '', [...places].join(' · '))),
    ),
  ]
}
