import { damp, headingFromForward } from '../math.ts'
import type { Rest } from '../wires.ts'
import { Wing } from './birds.ts'
import { Animal, between, pick, type Band, type Country, type Now } from './life.ts'
import { settle, soar } from './poses.ts'

/** Birds in a row on a wire. They leave together when something fast goes under, and settle on the next one along. */
export class Perched implements Band {
  readonly members: Animal[]
  readonly leave = 130
  x = 0
  z = 0
  private rest: Rest
  private readonly rests: (x: number, z: number, reach: number) => Iterable<Rest>
  private readonly at: number[] = []
  private readonly side: number

  constructor(members: Animal[], rest: Rest, rests: (x: number, z: number, reach: number) => Iterable<Rest>) {
    this.members = members
    this.rest = rest
    this.rests = rests
    this.side = Math.random() < 0.5 ? 0 : Math.PI
    this.seat(rest)
    members.forEach((bird, i) => Object.assign(bird, spot(rest, this.at[i]), { heading: this.facing(rest) + between(-0.3, 0.3) }))
  }

  /** Hand out places along a wire, closer together than strangers would sit. */
  private seat(rest: Rest): void {
    const long = Math.hypot(rest.b.x - rest.a.x, rest.b.z - rest.a.z)
    let at = between(0.15, 0.75)
    this.members.forEach((bird, i) => {
      this.at[i] = Math.min(0.96, at)
      at += (bird.size * between(0.7, 2.4)) / long
    })
    this.rest = rest
    this.x = (rest.a.x + rest.b.x) / 2
    this.z = (rest.a.z + rest.b.z) / 2
  }

  private facing({ a, b }: Rest): number {
    return headingFromForward(-(b.z - a.z), b.x - a.x) + this.side
  }

  update(dt: number, { you, time }: Now, land: Country): void {
    const { members } = this
    if (!members.some(({ hop }) => hop)) {
      const at = members[members.length >> 1]
      const d = Math.hypot(at.x - you.x, at.z - you.z)
      const high = Math.abs(you.y - at.y) < 5
      if ((high && d < 6 + you.speed * 0.7) || (you.speed > 8 && d < 9)) this.startle(you.x, you.z, land)
    }
    members.forEach((bird, i) => {
      const { pose } = bird
      const s = bird.glide(dt)
      settle(pose)
      if (s) {
        // Small birds beat a few times and then shut their wings for a moment.
        const small = bird.size < 0.25
        bird.step += dt * (small ? 11 : 6)
        const shut = small && s > 0.15 && s < 0.85 && (time * 1.8 + bird.seed * 5) % 1 > 0.66
        if (!shut) soar(pose, bird.step, s > 0.86 ? 1.1 : 0.95, 0.1)
        pose[Wing.legs] = s < 0.1 || s > 0.88 ? 1 : 0
        pose[Wing.fan] = s > 0.86 ? 0.9 : 0.2
        return
      }
      if (s === null && !bird.hop) {
        Object.assign(bird, spot(this.rest, this.at[i]))
        const face = this.facing(this.rest) + (bird.seed - 0.5) * 0.7
        bird.heading = damp(bird.heading, bird.heading + Math.atan2(Math.sin(face - bird.heading), Math.cos(face - bird.heading)), 6, dt)
        bird.roll = 0
      }
      // Upright, the way they sit on something thin.
      bird.pitch = 0.38 + Math.sin(time * 0.8 + bird.seed * 30) * 0.05
      bird.look = damp(bird.look, Math.sin(Math.floor(time * 1.3 + bird.seed * 9) * 2.4) * 1.1, 14, dt)
      pose[Wing.look] = bird.look
      pose[Wing.head] = -0.3
      pose[Wing.legL] = pose[Wing.legR] = -0.3
      pose[Wing.tail] = -0.25 + Math.max(0, Math.sin(time * 2.1 + bird.seed * 40) - 0.9) * 3
    })
  }

  startle(x: number, z: number, land: Country): void {
    const { members } = this
    if (members.some(({ hop }) => hop) || Math.hypot(this.x - x, this.z - z) > 40) return
    const next = [...this.rests(this.x, this.z, 85)].filter((rest) => rest !== this.rest && Math.hypot((rest.a.x + rest.b.x) / 2 - x, (rest.a.z + rest.b.z) / 2 - z) > 22)
    if (!next.length) return
    const rest = pick(next)
    this.seat(rest)
    const bow = between(6, 15) * (Math.random() < 0.5 ? 1 : -1)
    members.forEach((bird, i) => {
      bird.pitch = 0.1
      bird.fly(spot(rest, this.at[i]), between(10, 12.5), between(2.5, 6), bow + between(-3, 3), Math.random() * 0.35)
    })
    if (members[0].kind === 'crow') land.call('crow', members[0], 0.35)
  }
}

/** A place on a wire, `t` of the way along. */
function spot({ a, b, sag }: Rest, t: number): { x: number; y: number; z: number } {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t), z: a.z + (b.z - a.z) * t }
}
