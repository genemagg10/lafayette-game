import { clamp, damp, wrapAngle } from '../math.ts'
import { Paw } from './beasts.ts'
import { Animal, around, between, type Band, type Country, type Now } from './life.ts'
import { crouch, pace } from './poses.ts'

const STRIDE = 0.42

/** A squirrel and its tree. It sits up to eat, bounds about, and runs up the trunk when you come close. */
export class Squirrel implements Band {
  readonly members: [Animal]
  readonly leave = 95
  private readonly tree: { x: number; y: number; z: number; r: number }
  /** Where it is on the trunk. */
  private up = 0
  private turn = 0
  private high = 4
  private goal: { x: number; z: number }
  private scold = 2

  constructor(squirrel: Animal, tree: { x: number; y: number; z: number; r: number }, land: Country) {
    this.members = [squirrel]
    this.tree = tree
    const at = around(tree.x, tree.z, tree.r + 0.8, tree.r + 5, (x, z) => land.open(x, z, tree.y)) ?? { x: tree.x + tree.r + 0.6, z: tree.z }
    this.goal = at
    squirrel.put(at.x, land.floor(at.x, at.z, null), at.z, between(0, 6.28))
    squirrel.mood = 'sit'
    squirrel.t = between(1, 6)
  }

  get x(): number {
    return this.members[0].x
  }

  get z(): number {
    return this.members[0].z
  }

  update(dt: number, { you, time }: Now, land: Country): void {
    const [me] = this.members
    const { tree } = this
    const { pose } = me
    const d = me.far(you)
    const scared = d < 5.5 + you.speed * 0.8 && Math.abs(you.y - me.y) < 8
    me.t -= dt
    crouch(pose)
    if (me.mood === 'climb' || me.mood === 'cling' || me.mood === 'down') {
      this.climb(me, dt, time, d, land)
      return
    }
    if (scared) me.mood = 'dash'
    if (me.mood === 'dash') this.goal = tree
    else if (me.t <= 0) {
      if (me.mood === 'sit') {
        this.goal = around(tree.x, tree.z, tree.r + 0.7, tree.r + 6.5, (x, z) => land.open(x, z, me.y), 5) ?? this.goal
        ;[me.mood, me.t] = ['hop', 5]
      } else [me.mood, me.t] = ['sit', between(2.5, 8)]
    }
    const off = me.far(this.goal)
    if (me.mood === 'dash' && off < tree.r + 0.22) {
      me.mood = 'climb'
      this.turn = Math.atan2(me.z - tree.z, me.x - tree.x)
      this.up = 0.05
      this.high = between(3.2, 5.6)
      return
    }
    const going = me.mood === 'dash' || (me.mood === 'hop' && off > 0.3)
    if (me.mood === 'hop' && off <= 0.3) [me.mood, me.t] = ['sit', between(2.5, 8)]
    if (going) {
      // In short rushes, unless it is running for its tree.
      const rush = me.mood === 'dash' ? 5.2 : Math.sin(time * 3.1 + me.seed * 9) > -0.35 ? 1.9 : 0
      me.heading += clamp(wrapAngle(me.toward(this.goal) - me.heading), -1, 1) * Math.min(1, dt * 11)
      me.v = damp(me.v, rush, 12, dt)
      me.x += Math.sin(me.heading) * me.v * dt
      me.z -= Math.cos(me.heading) * me.v * dt
      me.y = land.floor(me.x, me.z, me.y)
    } else me.rest(dt)
    me.step = (me.step + (me.v * dt) / STRIDE) % 1000
    const go = clamp(me.v / 1.2, 0, 1)
    const t = me.step % 1
    if (go > 0.05) pace(pose, 'bound', me.step, go)
    me.lift = Math.max(0, Math.sin((t + 0.18) * Math.PI * 2)) * 0.05 * go
    // Up on its haunches with something in its paws.
    me.down = damp(me.down, me.mood === 'sit' && me.v < 0.2 ? 1 : 0, 9, dt)
    this.sit(me, me.down, time)
    me.pitch = 0.95 * me.down + Math.cos((t + 0.18) * Math.PI * 2) * 0.22 * go
    me.pivot = 0.03
    me.look = damp(me.look, Math.sin(Math.floor(time * 1.1 + me.seed * 9) * 2.4) * 0.6, 12, dt)
    pose[Paw.look] = me.look * me.down
    pose[Paw.tail] = -0.95 * go + 1.05 * me.down
    pose[Paw.wag] = Math.max(0, Math.sin(time * 1.7 + me.seed * 20) - 0.6) * Math.sin(time * 19) * 0.5
  }

  private sit(me: Animal, much: number, time: number): void {
    const { pose } = me
    const nibble = Math.sin(time * 17 + me.seed * 9) * 0.05
    pose[Paw.foreL] += (0.35 + nibble) * much
    pose[Paw.foreR] += (0.35 - nibble) * much
    pose[Paw.foldFL] += 0.9 * much
    pose[Paw.foldFR] += 0.9 * much
    pose[Paw.hindL] -= 0.75 * much
    pose[Paw.hindR] -= 0.75 * much
    pose[Paw.neck] -= (0.7 + nibble) * much
  }

  /** On the bark: up, holding on, or on the way down. */
  private climb(me: Animal, dt: number, time: number, d: number, land: Country): void {
    const { tree } = this
    const { pose } = me
    const wary = d < 11
    if (me.mood === 'climb' && this.up >= this.high) [me.mood, me.t] = ['cling', between(4, 8)]
    if (me.mood === 'cling' && me.t <= 0) [me.mood, me.t] = wary ? ['cling', between(2, 5)] : ['down', 20]
    if (me.mood === 'down' && wary) me.mood = 'climb'
    const speed = me.mood === 'climb' ? 2.6 : me.mood === 'down' ? -1.3 : 0
    // Round the trunk as it goes, to keep it between the two of you.
    this.up += speed * dt
    this.turn += dt * Math.abs(speed) * 0.55
    if (this.up <= 0) {
      this.up = 0
      me.mood = 'hop'
      me.t = 4
      me.pitch = 0
      me.roll = 0
      this.goal = around(tree.x, tree.z, tree.r + 1, tree.r + 5, (x, z) => land.open(x, z, tree.y), 5) ?? { x: me.x, z: me.z }
      return
    }
    const down = me.mood === 'down'
    // The trunk gets thinner as it goes up.
    const r = tree.r * (1 - this.up * 0.045) + 0.012
    me.x = tree.x + Math.cos(this.turn) * r
    me.z = tree.z + Math.sin(this.turn) * r
    me.y = tree.y + this.up
    me.lift = 0
    // Belly to the bark, nose up or down.
    me.heading = Math.atan2(Math.cos(this.turn), -Math.sin(this.turn)) + (down ? 0 : Math.PI)
    me.pitch = down ? -Math.PI / 2 : Math.PI / 2
    me.pivot = 0
    me.roll = 0
    me.step = (me.step + (Math.abs(speed) * dt) / STRIDE) % 1000
    if (speed) pace(pose, 'bound', me.step, 0.8)
    pose[Paw.tail] = -0.8 + (speed ? 0 : Math.max(0, Math.sin(time * 14)) * 0.35)
    pose[Paw.look] = speed ? 0 : Math.sin(time * 0.9) * 0.7
    pose[Paw.neck] = 0.35
    if (me.mood === 'cling' && wary) {
      this.scold -= dt
      if (this.scold < 0) {
        this.scold = between(3, 7)
        land.call('squirrel', me, 0.2)
      }
    }
  }
}
