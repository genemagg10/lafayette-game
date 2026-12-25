import type { Manner, Sight, Mood } from './manner.ts'
import { wrapAngle } from './math.ts'

/** Something nearby that might turn a kid's head. */
export interface Draw extends Sight {
  /** How much it stands out, about 0 to 3. Nearer things count for more on top of this. */
  pull: number
  /** From how far off it can. */
  reach: number
  mood?: Mood
}

/** Decides what the kid you are playing looks at: keepsakes, passing cars, people on the sidewalk, and you. */
export class Sights {
  /** Seconds until the next look round. */
  private rest = 1.5
  private last: Sight['at'] | null = null
  private stood = 0
  private readonly found: Draw[] = []

  /** `gather` adds what is near. It is asked only when there is time to look. `eye` is the camera, or null when it should be left alone. */
  update(dt: number, manner: Manner, who: { x: number; z: number; heading: number; speed: number; busy: boolean }, eye: Sight['at'] | null, gather: (into: Draw[]) => void): void {
    this.stood = who.speed < 0.3 && !who.busy ? this.stood + dt : 0
    if (!manner.idle) return
    this.rest -= dt
    if (this.rest > 0) return
    const { found } = this
    found.length = 0
    gather(found)
    let best: Draw | null = null
    let most = 0.25
    // Standing still, a kid in full view of the camera looks back at it.
    if (eye && this.stood > 2.5) found.push({ at: eye, lift: 0, pull: 1.1, reach: 14, mood: 'warm' })
    for (const draw of found) {
      const [dx, dz] = [draw.at.x - who.x, draw.at.z - who.z]
      const far = Math.hypot(dx, dz)
      if (far > draw.reach || far < 0.5) continue
      const side = Math.abs(wrapAngle(Math.atan2(dx, -dz) - who.heading))
      if (side > 1.25) continue
      // The same thing twice running is dull, and anything is less so with a little chance in it.
      const score = draw.pull * (1.15 - far / draw.reach) * (1.2 - side * 0.35) * (draw.at === this.last ? 0.35 : 1) * (0.7 + Math.random() * 0.6)
      if (score > most) [best, most] = [draw, score]
    }
    const slow = who.speed < 0.3
    if (best) {
      const seconds = slow ? 1.6 + Math.random() * 2 : 0.8 + Math.random() * 0.8
      manner.look(best, seconds, manner.calm ? best.mood : undefined)
      this.last = best.at
      this.rest = slow ? 0.6 + Math.random() * 2 : 1.6 + Math.random() * 2.5
    } else this.rest = 0.4
  }
}
