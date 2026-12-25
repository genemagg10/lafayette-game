import * as THREE from 'three'
import type { KidId } from '../kids.ts'
import { minutes } from '../map/guide.ts'
import type { Spot } from '../map/spots.ts'
import { Trip, type Find } from '../trip.ts'
import { Burst } from './burst.ts'
import { COLORS, type Colors } from './colors.ts'
import { Fishing } from './fishing.ts'
import { Kickabout } from './kick.ts'
import { Panel, type Entry } from './panel.ts'
import { Papers } from './papers.ts'
import { Run } from './runs.ts'
import { Book, type Hands, type Host, type Pastime, type Who } from './types.ts'

export interface FunMark {
  id: string
  name: string
  where: string
  pitch: string
  record: string
  stars: number
  x: number
  z: number
  kind: Pastime['kind']
}

/** Something the game already runs by itself, listed with the rest. */
export interface Errand {
  id: string
  name: string
  where: string
  pitch: string
  spot(x: number, z: number): { x: number; z: number } | null
}

/** Everything there is to do in town: where it is, how to get there, and how well it went. */
export class Fun {
  readonly panel = new Panel()
  private readonly host: Host
  private readonly pastimes: Pastime[]
  private readonly errands: Errand[]
  private readonly colors: Colors
  private readonly book = new Book('seen', { opened: false })
  /** The way to whatever was picked, here or on the map. */
  readonly trip: Trip
  private readonly burst: Burst
  /** What the activities put up around town. */
  private readonly props = new THREE.Group()
  private live = true
  private who: Who | null = null
  private kid: KidId = 'milo'
  /** What the result on show would start again. */
  private again: Pastime | null = null

  constructor(stage: THREE.Object3D, host: Omit<Host, 'burst' | 'shout' | 'meter' | 'result'>, find: Find, errands: Errand[], colors: Colors) {
    this.burst = new Burst(stage)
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
    for (const item of this.pastimes) item.build(this.props)
    stage.add(this.props)
    this.trip = new Trip(stage, this.host, find)
    this.trip.onArrive = (goal) => {
      this.host.audio.found()
      // Where something can be done, the button that starts it says enough.
      if (goal.kind !== 'do') this.host.toast(`Here you are: ${goal.name}.`)
    }
    const { panel } = this
    panel.onOpen = () => {
      this.book.data.opened = true
      this.book.save()
      if (document.pointerLockElement) document.exitPointerLock()
      this.refresh()
    }
    panel.onGuide = (id) => {
      if (this.heading(id)) this.trip.stop()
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
    return this.pastimes.map(({ id, name, where, pitch, record, x, z, kind, stars }) => ({ id, name, where, pitch, record, x, z, kind, stars }))
  }

  /** What is under way. */
  get running(): Pastime | undefined {
    return this.pastimes.find((item) => item.busy)
  }

  /** Whether the trip goes to where this is done. */
  private heading(id: string): boolean {
    return this.trip.lead?.goal.key === `do ${id}`
  }

  /** Something is under way or being headed for, so nothing else should offer itself. */
  get busy(): boolean {
    return this.trip.lead !== null || this.running !== undefined
  }

  /** 1955 has none of this yet. */
  setLive(on: boolean): void {
    if (on === this.live) return
    this.live = on
    this.props.visible = on
    this.trip.stop()
    if (on) return
    this.running?.stop()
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
    if (this.heading(item.id)) this.trip.stop()
    item.use(who)
    return true
  }

  private restart(): void {
    this.panel.hideResult()
    if (this.again && this.who) this.again.use(this.who)
    this.again = null
  }

  label(): string {
    const { lead } = this.trip
    if (this.live && this.running) return this.running.label()
    return lead?.progress ? `${lead.goal.name} · ${minutes(lead.seconds)}` : ''
  }

  update(dt: number, who: Who, hands: Hands, kid: KidId): void {
    this.who = who
    this.kid = kid
    this.burst.update(dt)
    this.panel.update(dt)
    this.panel.score(this.pastimes.reduce((sum, item) => sum + item.stars, 0), this.pastimes.length * 3, !this.book.data.opened)
    this.trip.update(dt, who)
    if (this.live) for (const item of this.pastimes) item.update(dt, who, hands)
  }

  private lead(id: string): void {
    const { who } = this
    const item = this.pastimes.find((one) => one.id === id)
    const errand = this.errands.find((one) => one.id === id)
    const spot = item ?? (who && errand?.spot(who.x, who.z))
    if (spot) this.go({ key: `do ${id}`, kind: 'do', icon: 'star', rank: 2, name: (item ?? errand)!.name, x: spot.x, z: spot.z })
  }

  /** Lead the way to a place. */
  go(goal: Spot): void {
    this.trip.start(goal)
    this.host.toast('Follow the blue line. There are gems along the way.')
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
          ...this.pastimes.map((item) => ({ id: item.id, name: item.name, where: item.where, pitch: item.pitch, kind: item.kind, record: item.record, next: item.next, stars: item.stars, far: far(item), guided: this.heading(item.id) })),
          ...this.errands.map((item) => ({ id: item.id, name: item.name, where: item.where, pitch: item.pitch, kind: 'any', record: '', next: '', stars: null, far: far(who && item.spot(who.x, who.z)), guided: this.heading(item.id) })),
        ]
      : []
    this.panel.fill(entries, this.host.rewards.gems, this.kid, this.colors, this.running?.name ?? null)
  }
}
