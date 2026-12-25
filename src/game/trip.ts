import * as THREE from 'three'
import { makeBeam } from './beams.ts'
import { Trail } from './fun/trail.ts'
import type { Host, Who } from './fun/types.ts'
import { Progress } from './map/guide.ts'
import type { Spot } from './map/spots.ts'
import type { Route, Travel } from './route.ts'

export type Going = Travel | 'fly'
export type Find = (ax: number, az: number, bx: number, bz: number, by: Travel, heading?: number) => Route | null

/** Metres off the line, for this many seconds, before looking for a new way. */
const STRAY = 26
const LOST = 1.2
/** Closer than this to where it is going, the line needs no more changes. */
const NEAR = 60
/** Seconds on another ride before the way is planned for it. */
const SETTLE = 0.8
/** Metres a second in the air, for telling how long it takes. */
const AIR = 24

export function going(who: Who): Going {
  return who.flying || who.ride === 'heli' ? 'fly' : who.ride
}

/** The way to somewhere, planned again when the player strays from it or changes rides. */
export class Lead {
  readonly goal: Spot
  /** Null in the air, where there are no corners. */
  progress: Progress | null = null
  /** Metres and seconds still to go. */
  left = Infinity
  seconds = 0
  /** A new way has been found. */
  onPlan = () => {}
  private readonly find: Find
  private by: Going | null = null
  private from = [0, 0]
  private since = 0
  private astray = 0
  private changed = 0

  /** `route` when the way there is known already. */
  constructor(goal: Spot, find: Find, route: Route | null = null) {
    this.goal = goal
    this.find = find
    if (!route) return
    this.by = route.by
    this.progress = new Progress(route)
  }

  /** For the maps: x, z, x, z. */
  get line(): number[] {
    return this.progress?.route.points ?? [...this.from, this.goal.x, this.goal.z]
  }

  update(dt: number, who: Who): void {
    const { goal } = this
    const by = going(who)
    const crow = Math.hypot(goal.x - who.x, goal.z - who.z)
    this.from = [who.x, who.z]
    this.since += dt
    this.changed = by === this.by ? 0 : this.changed + dt
    this.progress?.move(who.x, who.z, who.heading, dt)
    this.astray = (this.progress?.off ?? 0) > STRAY ? this.astray + dt : 0
    if (this.by === null || this.changed > SETTLE || (this.astray > LOST && this.since > 3 && crow > NEAR)) this.plan(who, by, crow)
    if (this.progress) {
      this.left = this.progress.left + this.progress.off
      this.seconds = this.progress.seconds
    } else {
      this.left = crow
      this.seconds = crow / AIR
    }
  }

  private plan(who: Who, by: Going, crow: number): void {
    this.by = by
    this.since = this.astray = this.changed = 0
    const route = by === 'fly' || crow < 12 ? null : this.find(who.x, who.z, this.goal.x, this.goal.z, by, who.heading)
    this.progress = route && new Progress(route)
    this.progress?.move(who.x, who.z)
    this.onPlan()
  }
}

/** On the way to a place picked on the map or from the things to do: a beam where it ends and gems along it. */
export class Trip {
  lead: Lead | null = null
  /** Got there. */
  onArrive = (_goal: Spot) => {}
  private readonly host: Host
  private readonly find: Find
  private readonly trail: Trail
  private readonly beam: THREE.Group

  constructor(stage: THREE.Object3D, host: Host, find: Find) {
    this.host = host
    this.find = find
    this.trail = new Trail(stage)
    this.beam = makeBeam(0xffb52e, 9)
    this.beam.visible = false
    stage.add(this.beam)
  }

  start(goal: Spot): void {
    this.stop()
    const lead = new Lead(goal, this.find)
    lead.onPlan = () => this.lay()
    this.lead = lead
    this.beam.position.set(goal.x, this.host.world.surface(goal.x, goal.z, null), goal.z)
    this.beam.visible = true
  }

  stop(): void {
    this.lead = null
    this.beam.visible = false
    this.trail.clear()
  }

  update(dt: number, who: Who): void {
    this.trail.update(dt, who, this.host)
    const { lead } = this
    if (!lead) return
    this.who = who
    lead.update(dt, who)
    this.beam.scale.y = 1 + Math.sin(performance.now() / 420) * 0.04
    const { goal, progress } = lead
    const crow = Math.hypot(goal.x - who.x, goal.z - who.z)
    // The middle of a building is out of reach, so the end of the street in front of it will do.
    const there = progress ? crow < 14 || (progress.left < 9 && progress.off < 14 && crow < 90) : crow < 24
    if (!there) return
    this.stop()
    this.onArrive(goal)
  }

  private who: Who | null = null

  private lay(): void {
    const { lead, who } = this
    if (!lead || !who) return
    if (lead.progress) this.trail.lay(lead.progress.route, who.y, this.host)
    else this.trail.sky(who, lead.goal, this.host)
  }
}
