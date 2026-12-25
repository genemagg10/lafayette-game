import type { Spot } from './map/spots.ts'

/** Seconds at a stop, enough to read its card. */
const STAY = 6

/** A way around the landmarks nobody has found yet, one after another, always on to the nearest. */
export class Tour {
  on = false
  private wait = 0
  private readonly led = new Set<string>()

  toggle(on: boolean): void {
    this.on = on
    this.wait = 0
    this.led.clear()
  }

  /** The next stop, once nothing has been going on for a while. Null while there is no need for one. */
  next(dt: number, busy: boolean, spots: Spot[], x: number, z: number): Spot | null {
    if (!this.on) return null
    this.wait = busy ? STAY : this.wait - dt
    if (this.wait > 0) return null
    const away = (spot: Spot) => Math.hypot(spot.x - x, spot.z - z)
    const [first] = spots.filter((spot) => spot.kind === 'find' && !spot.done && !this.led.has(spot.key) && away(spot) > 28).sort((a, b) => away(a) - away(b))
    if (first) this.led.add(first.key)
    else this.on = false
    return first ?? null
  }
}
