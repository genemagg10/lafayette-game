import type * as THREE from 'three'

export interface Line {
  x: number[]
  y: number[]
  z: number[]
}

/** A line by the metre, for trains on their tracks and cars on the freeway. */
export class Track {
  readonly length: number
  private readonly at: Float32Array
  private readonly n: number

  constructor(line: Line) {
    const { x, y, z } = line
    const far = [0]
    for (let k = 1; k < x.length; k++) far.push(far[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]))
    this.length = far[far.length - 1]
    this.n = Math.floor(this.length)
    this.at = new Float32Array((this.n + 1) * 3)
    for (let s = 0, k = 1; s <= this.n; s++) {
      while (k < x.length - 1 && far[k] < s) k++
      const t = (s - far[k - 1]) / (far[k] - far[k - 1] || 1)
      this.at.set([x[k - 1] + (x[k] - x[k - 1]) * t, y[k - 1] + (y[k] - y[k - 1]) * t, z[k - 1] + (z[k] - z[k - 1]) * t], s * 3)
    }
  }

  point(s: number, out: THREE.Vector3): THREE.Vector3 {
    const { at, n } = this
    const k = Math.max(0, Math.min(n - 1, Math.floor(s)))
    const t = s - k
    const o = k * 3
    return out.set(at[o] + (at[o + 3] - at[o]) * t, at[o + 1] + (at[o + 4] - at[o + 1]) * t, at[o + 2] + (at[o + 5] - at[o + 2]) * t)
  }

  /** Where along the line a place lies. From a good guess it only looks close by. */
  nearest(x: number, z: number, guess?: number): number {
    let [best, at] = [Infinity, 0]
    const [from, to] = guess === undefined ? [0, this.n] : [Math.max(0, Math.floor(guess) - 40), Math.min(this.n, Math.floor(guess) + 40)]
    for (let s = from; s <= to; s++) {
      const d = (this.at[s * 3] - x) ** 2 + (this.at[s * 3 + 2] - z) ** 2
      if (d < best) [best, at] = [d, s]
    }
    return at
  }
}
