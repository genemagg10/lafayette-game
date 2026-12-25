import * as THREE from 'three'
import type { KidId } from '../kids.ts'
import type { Route } from '../route.ts'
import { makeBeam } from '../beams.ts'
import { Burst } from './burst.ts'
import { COLORS, type Colors } from './colors.ts'
import { Fishing } from './fishing.ts'
import { Kickabout } from './kick.ts'
import { Panel, type Entry } from './panel.ts'
import { Papers } from './papers.ts'
import { Run } from './runs.ts'
import { Trail } from './trail.ts'
import { Book, type Hands, type Host, type Pastime, type Who } from './types.ts'

export interface FunMark {
  id: string
  name: string
  x: number
  z: number
  kind: Pastime['kind'] | 'any'
  /** All three stars. */
  done: boolean
}

/** Something the game already runs by itself, listed with the rest. */
export interface Errand {
  id: string
  name: string
  where: string
  pitch: string
  spot(x: number, z: number): { x: number; z: number } | null
}

/** Close enough to say you have arrived. */
const THERE = 16
/** Off the line by this much, find a new way. */
const STRAY = 45

/** Everything there is to do in town: where it is, how to get there, and how well it went. */
export class Fun {
  readonly panel = new Panel()
  private readonly host: Host
  private readonly pastimes: Pastime[]
  private readonly errands: Errand[]
  private readonly colors: Colors
  private readonly book = new Book('seen', { opened: false })
  private readonly burst: Burst
  private readonly trail: Trail
  private readonly beam: THREE.Group
  private readonly find: (ax: number, az: number, bx: number, bz: number) => Route | null
  private guide: { id: string; name: string; x: number; z: number } | null = null
  /** Where the guide leads. */
  private path: number[] | null = null
  private left = 0
  private sinceRoute = 0
  private live = true
  private who: Who | null = null
  private kid: KidId = 'milo'
  /** What the result on show would start again. */
  private again: Pastime | null = null

  constructor(stage: THREE.Object3D, host: Omit<Host, 'burst' | 'shout' | 'meter' | 'result'>, find: Fun['find'], errands: Errand[], colors: Colors) {
    this.burst = new Burst(stage)
    this.trail = new Trail(stage)
    this.find = find
    this.errands = errands
    this.colors = colors
    this.host = {
      ...host,
      burst: this.burst,
      shout: (text, tone = 'plain') => this.panel.shout(text, tone),
      meter: (value, label) => this.panel.meter(value, label),
      result: (result) => {
        const from = this.pastimes.find((item) => item.id === result.id)
        this.again = from && from.kind !== 'foot' ? from : null
        this.panel.result(result, this.again ? (host.touch() ? 'Go again' : 'Go again (E)') : null)
      },
    }
    const papers = Papers.on(this.host)
    this.pastimes = [...(papers ? [papers] : []), new Fishing(this.host), new Kickabout(this.host), ...Run.all(this.host)]
    for (const item of this.pastimes) item.build(stage)
    this.beam = makeBeam(0xffb52e, 9)
    this.beam.visible = false
    stage.add(this.beam)
    const { panel } = this
    panel.onOpen = () => {
      this.book.data.opened = true
      this.book.save()
      if (document.pointerLockElement) document.exitPointerLock()
      this.refresh()
    }
    panel.onGuide = (id) => {
      if (this.guide?.id === id) this.unguide()
      else this.lead(id)
      panel.toggle(false)
    }
    panel.onStop = () => {
      this.running?.stop()
      panel.toggle(false)
    }
    panel.onColor = (id) => this.choose(id)
    panel.onAgain = () => this.restart()
    window.addEventListener('keydown', (event) => {
      if (event.code === 'KeyG' && !event.repeat && this.ready()) panel.toggle()
    })
  }

  /** The game sets this: true while somebody is playing and nothing else covers the screen. */
  ready = () => false

  /** For the map. */
  marks(): FunMark[] {
    if (!this.live) return []
    return this.pastimes.map(({ id, name, x, z, kind, stars }) => ({ id, name, x, z, kind, done: stars === 3 }))
  }

  /** The line to draw on the map. */
  get route(): number[] | null {
    return this.running?.way ?? this.path
  }

  private get running(): Pastime | undefined {
    return this.pastimes.find((item) => item.busy)
  }

  /** Something is under way or being headed for, so nothing else should offer itself. */
  get busy(): boolean {
    return this.guide !== null || this.running !== undefined
  }

  /** 1955 has none of this yet. */
  setLive(on: boolean): void {
    if (on === this.live) return
    this.live = on
    this.beam.parent!.visible = on
    if (on) return
    this.running?.stop()
    this.unguide()
    this.panel.hideResult()
  }

  /** What E would do here. */
  offer(): string | null {
    if (!this.live || !this.who) return null
    const { running, who } = this
    if (running) return running.offer(who)
    if (this.again && this.panel.showing) return 'Go again'
    for (const item of this.pastimes) {
      const text = item.offer(who)
      if (text) return text
    }
    return null
  }

  /** True when the press was meant for something here. */
  use(): boolean {
    const { who } = this
    if (!this.live || !who) return false
    const { running } = this
    if (running) {
      const mine = running.offer(who) !== null
      if (mine) running.use(who)
      return mine
    }
    if (this.again && this.panel.showing) {
      this.restart()
      return true
    }
    const item = this.pastimes.find((one) => one.offer(who) !== null)
    if (!item) return false
    this.panel.hideResult()
    if (this.guide?.id === item.id) this.unguide()
    item.use(who)
    return true
  }

  private restart(): void {
    this.panel.hideResult()
    if (this.again && this.who) this.again.use(this.who)
    this.again = null
  }

  label(): string {
    if (!this.live) return ''
    const { running, guide } = this
    if (running) return running.label()
    if (!guide) return ''
    return `${guide.name} · ${this.left > 950 ? `${(this.left / 1000).toFixed(1)} km` : `${Math.round(this.left / 10) * 10} m`}`
  }

  update(dt: number, who: Who, hands: Hands, kid: KidId): void {
    this.who = who
    this.kid = kid
    this.burst.update(dt)
    this.panel.update(dt)
    this.panel.score(this.pastimes.reduce((sum, item) => sum + item.stars, 0), this.pastimes.length * 3, !this.book.data.opened)
    if (!this.live) return
    for (const item of this.pastimes) item.update(dt, who, hands)
    this.trail.update(dt, who, this.host)
    if (this.guide) this.steer(dt, who)
  }

  private lead(id: string): void {
    const { who } = this
    if (!who) return
    const item = this.pastimes.find((one) => one.id === id)
    const errand = this.errands.find((one) => one.id === id)
    const spot = item ?? errand?.spot(who.x, who.z)
    if (!spot) return
    this.guide = { id, name: (item ?? errand)!.name, x: spot.x, z: spot.z }
    this.beam.position.set(spot.x, this.host.world.surface(spot.x, spot.z, null), spot.z)
    this.beam.visible = true
    this.plot(who)
    this.host.toast('Follow the gold line. There are gems along the way.')
  }

  private plot(who: Who): void {
    const { guide } = this
    if (!guide) return
    this.sinceRoute = 0
    const far = Math.hypot(guide.x - who.x, guide.z - who.z)
    const way = far > 60 ? this.find(who.x, who.z, guide.x, guide.z) : null
    this.path = way?.points ?? [who.x, who.z, guide.x, guide.z]
    this.trail.lay(this.path, this.host)
  }

  private steer(dt: number, who: Who): void {
    const guide = this.guide!
    this.sinceRoute += dt
    this.beam.scale.y = 1 + Math.sin(performance.now() / 420) * 0.04
    if (Math.hypot(guide.x - who.x, guide.z - who.z) < THERE) {
      this.host.audio.found()
      this.unguide()
      return
    }
    const { off, left } = progress(this.path!, who.x, who.z)
    this.left = left
    // From the air there is no wrong turn.
    if (off > STRAY && this.sinceRoute > 4 && who.agl < 12) this.plot(who)
  }

  private unguide(): void {
    this.guide = null
    this.path = null
    this.beam.visible = false
    this.trail.clear()
  }

  private choose(id: string): void {
    const color = COLORS.find((item) => item.id === id)
    if (!color) return
    if (!this.colors.owns(id)) {
      if (!this.host.rewards.spend(color.price)) return
      this.colors.own(id)
      this.host.audio.found()
    } else this.host.audio.tick()
    this.colors.wear(this.kid, id)
    this.refresh()
  }

  private refresh(): void {
    const { who } = this
    const far = (at: { x: number; z: number } | null) => (at && who ? Math.hypot(at.x - who.x, at.z - who.z) : 0)
    const entries: Entry[] = this.live
      ? [
          ...this.pastimes.map((item) => ({ id: item.id, name: item.name, where: item.where, pitch: item.pitch, kind: item.kind, record: item.record, next: item.next, stars: item.stars, far: far(item), guided: this.guide?.id === item.id })),
          ...this.errands.map((item) => ({ id: item.id, name: item.name, where: item.where, pitch: item.pitch, kind: 'any', record: '', next: '', stars: null, far: far(who && item.spot(who.x, who.z)), guided: this.guide?.id === item.id })),
        ]
      : []
    this.panel.fill(entries, this.host.rewards.gems, this.kid, this.colors, this.running?.name ?? null)
  }
}

/** How far off the line, and how much of it is left. */
function progress(points: number[], x: number, z: number): { off: number; left: number } {
  let off = Infinity
  let left = 0
  let behind = 0
  for (let i = points.length - 2; i >= 2; i -= 2) {
    const [ax, az, bx, bz] = points.slice(i - 2, i + 2)
    const dx = bx - ax
    const dz = bz - az
    const len = Math.hypot(dx, dz)
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len || 1)))
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z)
    if (d < off) {
      off = d
      left = behind + len * (1 - t) + d
    }
    behind += len
  }
  return { off, left }
}
