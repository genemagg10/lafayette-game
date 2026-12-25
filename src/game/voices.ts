/**
 * The animals, the water and the roads of Lafayette, written out as sound.
 *
 * Nothing here is a recording. Each voice is put together from notes whose pitch, rhythm and
 * roughness follow the real thing: an oak titmouse says "peter peter peter" between three and five
 * kilohertz, a wrentit bounces like a dropped ball. That way there is nothing to download.
 * It runs in a worker (`voices.worker.ts`), away from the picture.
 */

export const RATE = 32000

/** A value over the course of a note: fixed, or points of [when from 0 to 1, how much]. */
type Curve = number | readonly (readonly [number, number])[]
type Roll = () => number

interface Color {
  /** How loud the second harmonic is next to the first, and the third, and so on. */
  over?: readonly number[]
  /** Loudness that flutters: times a second, and how deep from 0 to 1. */
  buzz?: readonly [number, number]
  /** Pitch that flutters: times a second, and by what share. */
  wobble?: readonly [number, number]
  /** Unsteady pitch, as a share. */
  rough?: number
  /** Seconds to come in, and to go out. */
  edge?: readonly [number, number]
}

/** Where a throat or a beak is loudest: middle in Hz, width in Hz, and how much. */
type Throat = readonly (readonly [number, number, number])[]

const TAU = Math.PI * 2

/** A small, repeatable source of chance. */
export function dice(seed: number): Roll {
  let a = (seed * 0x9e3779b1) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function read(curve: Curve, t: number): number {
  if (typeof curve === 'number') return curve
  let [t0, v0] = curve[0]
  for (const [t1, v1] of curve) {
    if (t < t1) {
      const k = (t - t0) / (t1 - t0)
      return v0 + (v1 - v0) * k * k * (3 - 2 * k)
    }
    t0 = t1
    v0 = v1
  }
  return v0
}

/** A strip of sound being written. A loop runs on from its end into its beginning. */
class Tape {
  readonly data: Float32Array<ArrayBuffer>
  readonly roll: Roll
  private readonly loop: boolean

  constructor(seconds: number, roll: Roll, loop = false) {
    this.data = new Float32Array(Math.ceil(seconds * RATE))
    this.roll = roll
    this.loop = loop
  }

  private put(i: number, v: number): void {
    if (this.loop) this.data[i % this.data.length] += v
    else if (i < this.data.length) this.data[i] += v
  }

  /** A clear note. */
  whistle(at: number, dur: number, hz: Curve, loud: Curve, { over = [], buzz, wobble, rough = 0, edge = [0.006, 0.012] }: Color = {}): void {
    const from = Math.round(at * RATE)
    const n = Math.round(dur * RATE)
    let phase = this.roll()
    let [stray, aim] = [0, 0]
    for (let i = 0; i < n; i++) {
      const t = i / n
      const s = i / RATE
      if (rough && i % 90 === 0) aim = (this.roll() - 0.5) * 2 * rough
      stray += (aim - stray) * 0.02
      let f = read(hz, t) * (1 + stray)
      if (wobble) f *= 1 + wobble[1] * Math.sin(TAU * wobble[0] * s)
      phase += f / RATE
      let a = read(loud, t) * ends(s, dur, edge)
      if (buzz) a *= 1 - buzz[1] * (0.5 + 0.5 * Math.cos(TAU * buzz[0] * s))
      let v = Math.sin(TAU * phase)
      for (let k = 0; k < over.length; k++) if (f * (k + 2) < RATE * 0.45) v += over[k] * Math.sin(TAU * phase * (k + 2))
      this.put(from + i, a * v)
    }
  }

  /** A rough one: many harmonics of a low note, shaped by a throat, with air in it. `open` moves the throat up and down. */
  croak(at: number, dur: number, hz: Curve, loud: Curve, throat: Throat, { rough = 0.02, buzz, edge = [0.008, 0.03] }: Color = {}, air = 0.3, open: Curve = 1): void {
    const from = Math.round(at * RATE)
    const n = Math.round(dur * RATE)
    const most = 28
    const mix = new Float32Array(most)
    const gust = resonators(throat.length)
    let phase = this.roll()
    let [stray, aim] = [0, 0]
    for (let i = 0; i < n; i++) {
      const t = i / n
      const s = i / RATE
      if (i % 60 === 0) aim = (this.roll() - 0.5) * 2 * rough
      stray += (aim - stray) * 0.04
      const f = read(hz, t) * (1 + stray)
      phase += f / RATE
      if (i % 64 === 0) {
        const wide = read(open, t)
        for (let k = 0; k < most; k++) {
          const h = f * (k + 1)
          let g = 0
          if (h < RATE * 0.45) for (const [mid, width, much] of throat) g += much / (1 + ((h - mid * wide) / width) ** 2)
          mix[k] = g / (1 + k * 0.04)
        }
        throat.forEach(([mid, width], k) => gust.tune(k, mid * wide, width * 1.6))
      }
      let v = 0
      for (let k = 0; k < most; k++) if (mix[k] > 0.004) v += mix[k] * Math.sin(TAU * phase * (k + 1))
      if (air) {
        const hiss = this.roll() * 2 - 1
        for (let k = 0; k < throat.length; k++) v += air * throat[k][2] * gust.pass(k, hiss) * 5
      }
      let a = read(loud, t) * ends(s, dur, edge)
      if (buzz) a *= 1 - buzz[1] * (0.5 + 0.5 * Math.cos(TAU * buzz[0] * s))
      this.put(from + i, a * v * 0.5)
    }
  }

  /** Something struck, or a bubble: a note that dies away. `rise` bends it upward. */
  knock(at: number, hz: number, fade: number, loud: number, rise = 0): void {
    const from = Math.round(at * RATE)
    const n = Math.round(fade * 6 * RATE)
    let phase = 0
    for (let i = 0; i < n; i++) {
      const s = i / RATE
      phase += (hz * (1 + (rise * s) / fade)) / RATE
      this.put(from + i, loud * Math.min(1, s * 1400) * Math.exp(-s / fade) * Math.sin(TAU * phase))
    }
  }

  /** Rushing air or water between two pitches. */
  rush(at: number, dur: number, hz: Curve, width: number, loud: Curve): void {
    const from = Math.round(at * RATE)
    const n = Math.round(dur * RATE)
    const gust = resonators(1)
    for (let i = 0; i < n; i++) {
      if (i % 64 === 0) gust.tune(0, read(hz, i / n), width)
      this.put(from + i, read(loud, i / n) * gust.pass(0, this.roll() * 2 - 1) * 4)
    }
  }

  /**
   * The soft tail that trees and walls give to a sound out of doors: `much` is how loud it is next to
   * the sound itself, `length` how many seconds it takes to fade.
   */
  outdoors(much: number, length = 0.12): this {
    const { data, roll } = this
    const taps = Array.from({ length: 56 }, () => {
      const late = 0.008 + roll() ** 1.6 * length * 3
      return [Math.round(late * RATE), (roll() < 0.5 ? -1 : 1) * Math.exp(-late / length)]
    })
    const whole = much / Math.sqrt(taps.reduce((sum, [, g]) => sum + g * g, 0))
    const dry = data.slice()
    let soft = 0
    for (let i = 0; i < data.length; i++) {
      let v = 0
      for (const [late, g] of taps) {
        if (i >= late) v += g * dry[i - late]
        else if (this.loop) v += g * dry[i - late + data.length]
      }
      // Leaves swallow the high notes first.
      soft += (v * whole - soft) * 0.6
      data[i] += soft
    }
    return this
  }

  /** As loud as it gets without breaking up. */
  done(): Float32Array<ArrayBuffer> {
    const { data } = this
    let most = 0
    for (const v of data) most = Math.max(most, Math.abs(v))
    if (most > 0) for (let i = 0; i < data.length; i++) data[i] *= 0.94 / most
    return data
  }
}

/** Filters that let one band through each. */
function resonators(count: number) {
  // For each: how it rings, how loud it is, and the last two samples in and out.
  const c = new Float64Array(count * 7)
  return {
    tune(k: number, hz: number, width: number): void {
      const r = Math.exp((-Math.PI * width) / RATE)
      c[k * 7] = 2 * r * Math.cos((TAU * Math.min(hz, RATE * 0.45)) / RATE)
      c[k * 7 + 1] = -r * r
      c[k * 7 + 2] = (1 - r * r) / 2
    },
    pass(k: number, x: number): number {
      const o = k * 7
      const y = c[o] * c[o + 3] + c[o + 1] * c[o + 4] + c[o + 2] * (x - c[o + 6])
      c[o + 4] = c[o + 3]
      c[o + 3] = y
      c[o + 6] = c[o + 5]
      c[o + 5] = x
      return y
    },
  }
}

/** How a note comes in and goes out. No time at all is fine for one that runs round a loop. */
function ends(s: number, dur: number, [into, out]: readonly [number, number]): number {
  return Math.min(1, into ? s / into : 1, out ? (dur - s) / out : 1)
}

const between = (roll: Roll, low: number, high: number) => low + (high - low) * roll()
const pick = <T>(roll: Roll, list: readonly T[]): T => list[Math.floor(roll() * list.length)]

type Score = (roll: Roll) => Tape

/** Chestnut-backed chickadee: thin high notes, then husky ones. "Tsick-a-dee-dee." */
const chickadee: Score = (roll) => {
  const t = new Tape(1.3, roll)
  let at = 0.02
  const high = between(roll, 7300, 7900)
  for (let k = 0; k < 2; k++) {
    t.whistle(at, 0.05, [[0, high], [0.25, high * 1.05], [1, high * 0.76]], [[0, 0.5], [0.3, 0.9], [1, 0.3]])
    at += 0.078
  }
  const low = between(roll, 540, 610)
  for (let k = 0, n = 2 + Math.floor(roll() * 3); k < n; k++) {
    t.croak(at, 0.1, [[0, low * 1.05], [1, low * 0.94]], [[0, 0.7], [0.4, 1], [1, 0.4]], [[3300, 420, 0.9], [4500, 520, 1], [5900, 500, 0.4]], { rough: 0.02 }, 0.16)
    at += 0.118
  }
  return t.outdoors(0.32)
}

/** Oak titmouse: "peter peter peter". */
const titmouse: Score = (roll) => {
  const t = new Tape(2.6, roll)
  const [a, b] = pick(roll, [[5000, 3250], [4400, 3000], [3300, 4500]])
  const beat = between(roll, 0.27, 0.35)
  for (let k = 0, n = 4 + Math.floor(roll() * 3); k < n; k++) {
    const at = 0.02 + k * beat
    const swell = Math.min(1, 0.55 + k * 0.2)
    t.whistle(at, 0.075, [[0, a * 1.04], [1, a * 0.93]], 0.7 * swell)
    t.whistle(at + 0.095, 0.12, [[0, b * 1.05], [0.4, b], [1, b * 0.97]], [[0, 0.6 * swell], [0.3, swell], [1, 0.5 * swell]])
  }
  return t.outdoors(0.32)
}

/** House finch: a long, tumbling warble that ends on a buzzy "wheer". */
const finch: Score = (roll) => {
  const t = new Tape(3.6, roll)
  let at = 0.02
  let hz = between(roll, 2800, 3800)
  for (let k = 0, n = 19 + Math.floor(roll() * 8); k < n; k++) {
    const dur = between(roll, 0.042, 0.1)
    const to = Math.min(5400, Math.max(2100, hz + between(roll, -1500, 1500)))
    const shape: Curve = roll() < 0.35 ? [[0, hz], [0.5, Math.max(hz, to) * 1.1], [1, to]] : [[0, hz], [1, to]]
    t.whistle(at, dur, shape, between(roll, 0.55, 1), { over: [0.06] })
    at += dur + between(roll, 0.012, 0.04)
    hz = roll() < 0.4 ? between(roll, 2300, 4800) : to
  }
  t.whistle(at + 0.02, 0.27, [[0, 4500], [0.3, 4100], [1, 2300]], [[0, 0.7], [0.5, 1], [1, 0.4]], { over: [0.3, 0.12], buzz: [118, 0.6], edge: [0.01, 0.05] })
  return t.outdoors(0.32)
}

/** California towhee: a metallic chink, over and over, sometimes running together. */
const towhee: Score = (roll) => {
  const run = roll() < 0.5
  const t = new Tape(run ? 2.6 : 3.4, roll)
  const hz = between(roll, 4300, 4900)
  let gap = run ? 0.34 : between(roll, 0.75, 1)
  for (let at = 0.02, k = 0; k < (run ? 16 : 4) && at < 3.2; k++) {
    t.whistle(at, 0.075, [[0, hz * 1.16], [0.12, hz], [1, hz * 0.93]], [[0, 1], [0.2, 0.7], [1, 0.05]], { over: [0.4, 0.12], edge: [0.002, 0.02] })
    at += gap
    if (run) gap = Math.max(0.075, gap * 0.82)
  }
  return t.outdoors(0.32)
}

/** Mourning dove: "coo-OO, oo, oo, oo". */
const dove: Score = (roll) => {
  const t = new Tape(4.6, roll)
  const hz = between(roll, 425, 470)
  const color: Color = { over: [0.05, 0.02], edge: [0.05, 0.12] }
  t.whistle(0.02, 0.8, [[0, hz * 0.95], [0.25, hz], [0.38, hz * 1.3], [0.52, hz * 1.24], [1, hz * 0.98]], [[0, 0.2], [0.24, 0.35], [0.42, 1], [0.7, 0.8], [1, 0.2]], color)
  for (let k = 0; k < 3; k++) t.whistle(1.3 + k * 0.95, 0.56, [[0, hz * 1.03], [0.3, hz * 1.05], [1, hz * 0.97]], [[0, 0.3], [0.3, 0.78 - k * 0.06], [1, 0.25]], color)
  return t.outdoors(0.36, 0.16)
}

/** American crow: "caw, caw, caw". */
const crow: Score = (roll) => {
  const t = new Tape(2.9, roll)
  const hz = between(roll, 470, 560)
  const dur = between(roll, 0.24, 0.34)
  const beat = dur + between(roll, 0.2, 0.36)
  for (let k = 0, n = 3 + Math.floor(roll() * 3); k < n; k++) {
    t.croak(0.02 + k * beat, dur, [[0, hz * 0.82], [0.22, hz * 1.12], [0.6, hz], [1, hz * 0.74]], [[0, 0.4], [0.2, 1], [0.7, 0.85], [1, 0.1]],
      [[1150, 260, 1], [1750, 330, 0.95], [2900, 600, 0.35]], { rough: 0.05, buzz: [between(roll, 60, 78), 0.28], edge: [0.018, 0.06] }, 0.5, [[0, 0.8], [0.25, 1.05], [1, 0.85]])
  }
  return t.outdoors(0.4, 0.2)
}

/** California scrub-jay: a scratchy, rising "shreeenk", or a run of "wenk wenk wenk". */
const jay: Score = (roll) => {
  if (roll() < 0.45) {
    const t = new Tape(1.1, roll)
    t.croak(0.02, 0.44, [[0, 430], [0.5, 540], [1, 640]], [[0, 0.4], [0.3, 0.9], [0.85, 1], [1, 0.3]], [[2700, 420, 0.9], [3800, 520, 1], [5200, 700, 0.35]], { rough: 0.07, buzz: [92, 0.4] }, 0.75, [[0, 0.82], [1, 1.14]])
    return t.outdoors(0.32)
  }
  const t = new Tape(2, roll)
  const hz = between(roll, 880, 1020)
  for (let k = 0, n = 5 + Math.floor(roll() * 4); k < n; k++) {
    t.croak(0.02 + k * 0.175, 0.12, [[0, hz * 0.86], [0.4, hz * 1.1], [1, hz * 0.9]], [[0, 0.6], [0.4, 1], [1, 0.35]], [[2700, 520, 1], [3900, 700, 0.8]], { rough: 0.04 }, 0.4)
  }
  return t.outdoors(0.32)
}

/** Wrentit, in the brush on the hills: a ball dropped and left to bounce. */
const wrentit: Score = (roll) => {
  const t = new Tape(4.4, roll)
  const hz = between(roll, 2650, 3050)
  let gap = between(roll, 0.38, 0.46)
  for (let at = 0.02, k = 0; at < 3.7; k++) {
    const loud = Math.min(1, 0.5 + k * 0.09) * Math.min(1, (3.8 - at) * 1.6)
    t.whistle(at, Math.min(0.052, gap * 0.72), [[0, hz * 1.06], [0.3, hz * 1.03], [1, hz * 0.93]], [[0, 0.7 * loud], [0.3, loud], [1, 0.3 * loud]], { over: [0.05] })
    at += gap
    gap = Math.max(0.062, gap * 0.855)
  }
  return t.outdoors(0.42, 0.16)
}

/** Acorn woodpecker, a clown on an old oak: "waka waka waka". */
const acorn: Score = (roll) => {
  const t = new Tape(2.2, roll)
  const hz = between(roll, 1080, 1240)
  const beat = between(roll, 0.25, 0.31)
  for (let k = 0, n = 3 + Math.floor(roll() * 4); k < n; k++) {
    const at = 0.02 + k * beat
    const soft = 1 - k * 0.07
    t.croak(at, 0.125, [[0, hz * 0.8], [0.45, hz * 1.35], [1, hz]], [[0, 0.5 * soft], [0.4, soft], [1, 0.4 * soft]], [[1500, 420, 1], [2900, 620, 0.7]], { rough: 0.05, buzz: [128, 0.25] }, 0.3)
    t.croak(at + 0.135, 0.085, [[0, hz * 0.95], [1, hz * 0.7]], 0.62 * soft, [[1100, 380, 1], [2500, 600, 0.4]], { rough: 0.05 }, 0.3)
  }
  return t.outdoors(0.32)
}

/** California quail, calling the family together: "chi-CA-go". */
const quail: Score = (roll) => {
  const t = new Tape(3.6, roll)
  const hz = between(roll, 0.94, 1.07)
  const color: Color = { over: [0.62, 0.3, 0.14, 0.06], rough: 0.02, buzz: [54, 0.16] }
  for (let k = 0, n = 3 + Math.floor(roll() * 2); k < n; k++) {
    const at = 0.02 + k * 0.84
    t.whistle(at, 0.1, [[0, 820 * hz], [1, 980 * hz]], [[0, 0.3], [0.6, 0.5], [1, 0.3]], color)
    t.whistle(at + 0.13, 0.25, [[0, 1020 * hz], [0.32, 1680 * hz], [0.75, 1610 * hz], [1, 1300 * hz]], [[0, 0.4], [0.3, 1], [0.8, 0.9], [1, 0.2]], color)
    t.whistle(at + 0.41, 0.2, [[0, 1180 * hz], [0.3, 1120 * hz], [1, 800 * hz]], [[0, 0.4], [0.3, 0.72], [1, 0.12]], color)
  }
  return t.outdoors(0.36, 0.16)
}

/** Red-tailed hawk, the scream that films give to eagles. */
const hawk: Score = (roll) => {
  const t = new Tape(3.6, roll)
  const hz = between(roll, 0.95, 1.05)
  t.whistle(0.02, between(roll, 2, 2.5), [[0, 2250 * hz], [0.05, 3200 * hz], [0.14, 3330 * hz], [0.45, 3000 * hz], [0.75, 2560 * hz], [1, 2050 * hz]],
    [[0, 0.4], [0.06, 1], [0.4, 0.86], [0.8, 0.5], [1, 0.1]], { over: [0.34, 0.16, 0.06], rough: 0.045, buzz: [190, 0.42], edge: [0.03, 0.3] })
  return t.outdoors(0.55, 0.3)
}

/** Red-winged blackbird in the reservoir's reeds: "conk-la-REEEE". */
const redwing: Score = (roll) => {
  const t = new Tape(1.9, roll)
  const hz = between(roll, 0.94, 1.06)
  t.whistle(0.02, 0.1, [[0, 1250 * hz], [0.5, 1750 * hz], [1, 1500 * hz]], 0.6, { over: [0.4, 0.2] })
  t.whistle(0.145, 0.075, [[0, 2700 * hz], [1, 2150 * hz]], 0.55, { over: [0.2] })
  t.whistle(0.26, 0.86, [[0, 3150 * hz], [0.3, 3500 * hz], [1, 3280 * hz]], [[0, 0.5], [0.35, 1], [0.8, 0.8], [1, 0.1]], { over: [0.22, 0.08], wobble: [between(roll, 58, 72), 0.11], buzz: [between(roll, 58, 72), 0.6], edge: [0.02, 0.12] })
  return t.outdoors(0.32)
}

/** American robin: phrase after phrase of round whistles. */
const robin: Score = (roll) => {
  const t = new Tape(5.6, roll)
  let at = 0.02
  while (at < 4.4) {
    for (let k = 0, n = 2 + Math.floor(roll() * 2); k < n; k++) {
      const hz = between(roll, 2000, 2900)
      const dur = between(roll, 0.1, 0.2)
      const shape: Curve = pick(roll, [[[0, hz], [0.5, hz * 1.24], [1, hz * 1.05]], [[0, hz * 1.22], [1, hz * 0.94]], [[0, hz * 0.92], [0.6, hz * 1.14], [1, hz * 1.2]]])
      t.whistle(at, dur, shape, [[0, 0.4], [0.4, between(roll, 0.75, 1)], [1, 0.3]], { over: [0.05], edge: [0.012, 0.025] })
      at += dur + 0.03
    }
    at += between(roll, 0.3, 0.52)
  }
  return t.outdoors(0.36, 0.16)
}

/** White-crowned sparrow, down from Alaska for the winter: a sad whistle, then a jumble. */
const whitecrown: Score = (roll) => {
  const t = new Tape(2.5, roll)
  const hz = between(roll, 3500, 3900)
  t.whistle(0.02, 0.42, [[0, hz * 0.98], [0.2, hz], [1, hz]], [[0, 0.3], [0.3, 0.9], [1, 0.6]], { edge: [0.03, 0.04] })
  t.whistle(0.5, 0.27, hz * 1.17, [[0, 0.4], [0.3, 0.9], [1, 0.6]], { edge: [0.02, 0.03] })
  t.whistle(0.82, 0.24, [[0, hz * 1.12], [1, hz * 1.05]], 0.9, { buzz: [92, 0.9], wobble: [92, 0.03] })
  for (let k = 0; k < 4; k++) t.whistle(1.1 + k * 0.115, 0.085, [[0, hz * 1.35], [1, hz * 0.86]], 0.75 - k * 0.06)
  t.whistle(1.58, 0.26, [[0, hz * 0.92], [1, hz * 0.88]], [[0, 0.7], [1, 0.4]], { buzz: [104, 0.9] })
  return t.outdoors(0.32)
}

/** Dark-eyed junco: one ringing trill. */
const junco: Score = (roll) => {
  const t = new Tape(2.3, roll)
  const hz = between(roll, 4200, 5000)
  const beat = 1 / between(roll, 12, 16)
  const n = Math.floor(1.6 / beat)
  for (let k = 0; k < n; k++) {
    const loud = Math.min(1, 0.4 + k * 0.12)
    t.whistle(0.02 + k * beat, beat * 0.72, [[0, hz * 1.16], [0.45, hz * 0.88], [1, hz * 1.05]], [[0, 0.5 * loud], [0.4, loud], [1, 0.3 * loud]])
  }
  return t.outdoors(0.32)
}

/** Black phoebe, near water and porches: "tee-hee, tee-hoo". */
const phoebe: Score = (roll) => {
  const t = new Tape(2.4, roll)
  const hz = between(roll, 0.95, 1.05)
  const say = (at: number, up: boolean) => {
    t.whistle(at, 0.13, [[0, 3500 * hz], [0.5, 3850 * hz], [1, 3700 * hz]], [[0, 0.4], [0.5, 0.75], [1, 0.4]], { over: [0.1] })
    t.whistle(at + 0.17, 0.21, up ? [[0, 3650 * hz], [1, 4900 * hz]] : [[0, 4800 * hz], [0.35, 4300 * hz], [1, 3300 * hz]], [[0, 0.6], [0.4, 1], [1, 0.3]], { over: [0.12], buzz: [150, 0.2] })
  }
  say(0.02, true)
  say(0.82, false)
  return t.outdoors(0.32)
}

/** Great horned owl: "who's awake? Me too." */
const owl: Score = (roll) => {
  const t = new Tape(4.3, roll)
  const hz = between(roll, 295, 345)
  const color: Color = { over: [0.1, 0.04], edge: [0.05, 0.1] }
  const say = (at: number, dur: number, up: number, loud: number) => t.whistle(at, dur, [[0, hz * up * 0.96], [0.25, hz * up * 1.03], [1, hz * up * 0.95]], [[0, 0.3 * loud], [0.3, loud], [1, 0.3 * loud]], color)
  say(0.02, 0.4, 1, 0.8)
  say(0.62, 0.13, 1.03, 0.55)
  say(0.8, 0.34, 1.08, 1)
  say(1.55, 0.46, 1, 0.85)
  say(2.45, 0.46, 0.98, 0.8)
  return t.outdoors(0.55, 0.32)
}

/** Western screech-owl: soft hoots that bounce to a stop. */
const screech: Score = (roll) => {
  const t = new Tape(2.9, roll)
  const hz = between(roll, 600, 700)
  let gap = 0.36
  for (let at = 0.02, k = 0; k < 11; k++) {
    const loud = Math.min(1, 0.45 + k * 0.12) * (k > 8 ? 0.7 : 1)
    t.whistle(at, 0.085, [[0, hz * 0.97], [0.4, hz * 1.03], [1, hz * 0.95]], [[0, 0.4 * loud], [0.4, loud], [1, 0.2 * loud]], { over: [0.06], edge: [0.015, 0.03] })
    at += gap
    gap = Math.max(0.105, gap * 0.8)
  }
  return t.outdoors(0.45, 0.24)
}

/** Northern mockingbird, who sings at night and says everything three times. */
const mockingbird: Score = (roll) => {
  const t = new Tape(7.4, roll)
  let at = 0.02
  while (at < 6.2) {
    const notes = Array.from({ length: 1 + Math.floor(roll() * 3) }, () => {
      const hz = between(roll, 1700, 4300)
      return { dur: between(roll, 0.05, 0.16), hz: [[0, hz], [0.5, hz * between(roll, 0.8, 1.35)], [1, hz * between(roll, 0.75, 1.25)]] as Curve, buzz: (roll() < 0.25 ? [between(roll, 70, 140), 0.7] : undefined) as Color['buzz'] }
    })
    const rest = between(roll, 0.05, 0.13)
    for (let k = 0, n = 3 + Math.floor(roll() * 3); k < n; k++) {
      for (const { dur, hz, buzz } of notes) {
        t.whistle(at, dur, hz, between(roll, 0.8, 1), { over: [0.08], buzz })
        at += dur + 0.025
      }
      at += rest
    }
    at += between(roll, 0.12, 0.3)
  }
  return t.outdoors(0.42, 0.2)
}

/** Wild turkey, a tom in spring. */
const gobble: Score = (roll) => {
  const t = new Tape(1.7, roll)
  const hz = between(roll, 0.92, 1.08)
  const throat: Throat = [[850, 240, 1], [1500, 340, 0.85], [2500, 520, 0.4]]
  t.croak(0.02, 0.09, [[0, 520 * hz], [1, 700 * hz]], 0.5, throat, { rough: 0.05 }, 0.25)
  for (let k = 0; k < 15; k++) {
    const u = k / 14
    const loud = Math.min(1, 0.55 + u * 3) * (1 - 0.55 * u)
    t.croak(0.14 + k * 0.056, 0.05, [[0, (940 - 340 * u) * hz], [0.4, (1060 - 360 * u) * hz], [1, (760 - 260 * u) * hz]], [[0, 0.5 * loud], [0.35, loud], [1, 0.25 * loud]], throat, { rough: 0.05, edge: [0.005, 0.012] }, 0.25)
  }
  return t.outdoors(0.42, 0.2)
}

/** Wild turkey hens talking as they walk. */
const yelp: Score = (roll) => {
  const t = new Tape(2.6, roll)
  const hz = between(roll, 0.92, 1.1)
  const beat = between(roll, 0.27, 0.33)
  for (let k = 0, n = 4 + Math.floor(roll() * 4); k < n; k++) {
    const loud = 0.7 + 0.3 * Math.sin((k / (n - 1)) * Math.PI)
    t.croak(0.02 + k * beat, 0.13, [[0, 680 * hz], [0.3, 980 * hz], [0.46, 640 * hz], [1, 540 * hz]], [[0, 0.4 * loud], [0.35, loud], [1, 0.35 * loud]], [[1000, 320, 1], [1900, 480, 0.8], [3000, 600, 0.3]], { rough: 0.05, buzz: [88, 0.3] }, 0.35)
  }
  return t.outdoors(0.32)
}

/** A mallard hen, who finds everything funny. */
const quack: Score = (roll) => {
  const t = new Tape(2.4, roll)
  const hz = between(roll, 240, 285)
  for (let k = 0, n = 1 + Math.floor(roll() * 6); k < n; k++) {
    const loud = k ? 0.95 * 0.85 ** k : 1
    t.croak(0.02 + k * 0.27, 0.19 - k * 0.012, [[0, hz * 0.95], [0.25, hz * 1.2], [1, hz * 0.88]], [[0, 0.5 * loud], [0.25, loud], [0.7, 0.75 * loud], [1, 0.15 * loud]], [[950, 260, 0.7], [1700, 360, 1], [2700, 480, 0.7]], { rough: 0.03 }, 0.3, [[0, 0.8], [0.3, 1.08], [1, 0.86]])
  }
  return t.outdoors(0.32)
}

/** Canada geese on the wing: "a-honk". */
const honk: Score = (roll) => {
  const t = new Tape(2.2, roll)
  for (let k = 0, n = 1 + Math.floor(roll() * 3), at = 0.02; k < n; k++) {
    const hz = between(roll, 0.86, 1.14)
    t.croak(at, 0.4, [[0, 350 * hz], [0.26, 390 * hz], [0.33, 610 * hz], [0.8, 585 * hz], [1, 450 * hz]], [[0, 0.35], [0.25, 0.5], [0.36, 1], [0.8, 0.8], [1, 0.1]], [[720, 240, 0.9], [1300, 330, 1], [2300, 520, 0.5]], { rough: 0.02 }, 0.14)
    at += between(roll, 0.42, 0.66)
  }
  return t.outdoors(0.45, 0.24)
}

/** Coyotes on the hills, two or three that sound like ten. */
const coyotes: Score = (roll) => {
  const t = new Tape(7.5, roll)
  for (let v = 0; v < 4; v++) {
    const hz = between(roll, 0.8, 1.35)
    let at = 0.05 + v * between(roll, 0.2, 0.7)
    while (at < 5.4) {
      if (roll() < 0.36) {
        const dur = between(roll, 0.8, 1.7)
        t.whistle(at, dur, [[0, 480 * hz], [0.18, 880 * hz], [0.5, 960 * hz], [0.8, 820 * hz], [1, 480 * hz]], [[0, 0.3], [0.2, 0.8], [0.7, 0.7], [1, 0.05]], { over: [0.5, 0.22, 0.08], rough: 0.02, wobble: [between(roll, 5, 8), 0.02], edge: [0.05, 0.2] })
        at += dur + between(roll, 0.1, 0.4)
      } else {
        for (let k = 0, n = 2 + Math.floor(roll() * 5); k < n; k++) {
          t.whistle(at, 0.11, [[0, 640 * hz], [0.4, between(roll, 1050, 1500) * hz], [1, 700 * hz]], between(roll, 0.4, 0.8), { over: [0.55, 0.3, 0.12], rough: 0.03 })
          at += between(roll, 0.15, 0.24)
        }
        at += between(roll, 0.1, 0.5)
      }
    }
  }
  return t.outdoors(0.9, 0.42)
}

/** Somebody's dog. */
const dog: Score = (roll) => {
  const t = new Tape(1.9, roll)
  const size = between(roll, 0, 1)
  const hz = 250 + size * size * 330
  const wide = 1 + size * 0.55
  for (let k = 0, n = 1 + Math.floor(roll() * 3); k < n; k++) {
    t.croak(0.02 + k * between(roll, 0.36, 0.46), 0.18 - size * 0.06, [[0, hz * 0.8], [0.2, hz * 1.5], [0.6, hz * 1.1], [1, hz * 0.7]], [[0, 0.5], [0.15, 1], [0.6, 0.6], [1, 0.05]], [[620 * wide, 210, 1], [1250 * wide, 330, 0.85], [2600 * wide, 620, 0.35]], { rough: 0.06, edge: [0.004, 0.05] }, 0.5, [[0, 0.7], [0.25, 1.12], [1, 0.75]])
  }
  return t.outdoors(0.38, 0.18)
}

/** A squirrel with something to complain about. */
const squirrel: Score = (roll) => {
  const t = new Tape(3, roll)
  let at = 0.02
  for (let k = 0, n = 6 + Math.floor(roll() * 4); k < n; k++) {
    t.croak(at, 0.07, [[0, 620], [0.3, 760], [1, 430]], [[0, 0.7], [0.2, 1], [1, 0.1]], [[1700, 420, 1], [3100, 700, 0.7]], { rough: 0.08, edge: [0.003, 0.03] }, 0.8)
    at += between(roll, 0.17, 0.25)
  }
  t.croak(at + 0.08, 0.5, [[0, 700], [0.3, 830], [1, 560]], [[0, 0.3], [0.3, 0.6], [1, 0.05]], [[1500, 380, 1], [2900, 620, 0.6]], { rough: 0.05, buzz: [42, 0.5] }, 0.5)
  return t.outdoors(0.32)
}

/** A woodpecker at work on a dead limb. */
const drum: Score = (roll) => {
  const t = new Tape(1.7, roll)
  const hz = between(roll, 780, 1150)
  const beat = 1 / between(roll, 17, 21)
  const n = Math.floor(between(roll, 0.8, 1.15) / beat)
  for (let k = 0; k < n; k++) {
    const loud = between(roll, 0.85, 1) * Math.min(1, 0.5 + k * 0.2) * Math.min(1, (n - k) * 0.25)
    const at = 0.02 + k * beat
    t.knock(at, hz, 0.0075, loud)
    t.knock(at, hz * 1.93, 0.005, loud * 0.6)
    t.knock(at, hz * 3.1, 0.0025, loud * 0.4)
  }
  return t.outdoors(0.45, 0.16)
}

/** One tree frog: "krek-ek". The dry rattle is some ninety beats a second. */
function ribbit(t: Tape, at: number, hz: number, loud: number, roll: Roll): void {
  const rate = between(roll, 84, 98)
  const say = (from: number, dur: number, up: number) => {
    const n = Math.floor(dur * rate)
    for (let k = 0; k < n; k++) {
      const u = k / n
      const g = loud * Math.min(1, 0.35 + u * 1.6) * (u > 0.85 ? 0.6 : 1)
      const f = hz * up * (1 + 0.12 * u)
      t.knock(from + k / rate, f, 0.0036, g * 0.6)
      t.knock(from + k / rate, f * 2.02, 0.0028, g)
    }
  }
  say(at, 0.19, 1)
  say(at + 0.235, 0.1, 1.1)
}

/** A tree frog by the creek, again and again. Loops. */
const frog: Score = (roll) => {
  const beat = between(roll, 0.72, 1)
  const t = new Tape(beat * 4, roll, true)
  const hz = between(roll, 1080, 1320)
  for (let k = 0; k < 4; k++) ribbit(t, k * beat + 0.02 + roll() * 0.03, hz, 1 - 0.1 * roll(), roll)
  return t.outdoors(0.3)
}

/** All of its neighbors. Loops. */
const frogs: Score = (roll) => {
  const t = new Tape(9, roll, true)
  for (let v = 0; v < 13; v++) {
    const hz = between(roll, 980, 1450)
    const beat = between(roll, 0.7, 1.05)
    const loud = 0.12 + 0.5 * roll() ** 2.4
    // They all go quiet now and then, and somebody starts again.
    const rest = roll() * 9
    for (let at = roll() * beat; at < 9 - beat * 0.5; at += beat * between(roll, 0.96, 1.04)) if ((at - rest + 9) % 9 > 1.8) ribbit(t, at, hz, loud, roll)
  }
  return t.outdoors(0.7, 0.2)
}

/** One field cricket. Loops. */
const cricket: Score = (roll) => {
  const beat = between(roll, 0.38, 0.46)
  const t = new Tape(beat * 6, roll, true)
  chirps(t, 0, beat, 6, between(roll, 4500, 4950), 1)
  return t.outdoors(0.25, 0.08)
}

function chirps(t: Tape, from: number, beat: number, count: number, hz: number, loud: number): void {
  for (let k = 0; k < count; k++) {
    for (let p = 0; p < 3; p++) t.whistle(from + k * beat + p * 0.029, 0.019, [[0, hz * 1.012], [1, hz * 0.985]], [[0, 0.4], [0.45, loud * (0.75 + p * 0.12)], [1, 0.2 * loud]], { over: [0.03], edge: [0.004, 0.006] })
  }
}

/** A warm night full of them, near and far. Loops. */
const crickets: Score = (roll) => {
  const t = new Tape(8.4, roll, true)
  for (let v = 0; v < 26; v++) {
    const count = 18 + Math.floor(roll() * 5)
    chirps(t, roll() * 8.4, 8.4 / count, count, between(roll, 4150, 5050), 0.06 + 0.4 * roll() ** 3)
  }
  // Tree crickets do not stop for breath.
  for (let v = 0; v < 5; v++) t.whistle(0, 8.4, Math.round(between(roll, 2900, 3500) * 8.4) / 8.4, 0.035 + 0.03 * roll(), { buzz: [Math.round(between(roll, 42, 54) * 8.4) / 8.4, 0.9], edge: [0, 0] })
  return t.outdoors(0.7, 0.18)
}

/** A creek over stones. Loops. */
const creek: Score = (roll) => {
  const t = new Tape(8, roll, true)
  for (let k = 0; k < 900; k++) {
    // Small bubbles are many and high, large ones few and low.
    const size = roll() ** 2.2
    const hz = 2600 - 2150 * size + between(roll, -160, 160)
    t.knock(roll() * 8, hz, 0.006 + 0.02 * size, (0.12 + 0.5 * roll() ** 3) * (0.5 + size), between(roll, 0.02, 0.12))
  }
  wash(t, 1500, 1500, 0.05, 3)
  wash(t, 520, 420, 0.05, 2)
  return t
}

/** A steady wash that swells a few times over its length and joins up at the ends. */
function wash(t: Tape, hz: number, width: number, loud: number, swells: number): void {
  const { data, roll } = t
  const n = data.length
  const gust = resonators(1)
  gust.tune(0, hz, width)
  const hiss = Float32Array.from({ length: n }, () => roll() * 2 - 1)
  const [a, b] = [roll() * TAU, roll() * TAU]
  // Once round to get going, so that the end runs into the beginning.
  for (let i = n - 4000; i < n; i++) gust.pass(0, hiss[i])
  for (let i = 0; i < n; i++) {
    const u = (i / n) * TAU
    const g = swells ? 1 + 0.3 * Math.sin(u * swells + a) + 0.18 * Math.sin(u * (swells * 2 + 1) + b) : 1
    data[i] += gust.pass(0, hiss[i]) * 4 * loud * g
  }
}

/** Ripples on the reservoir's shore. Loops. */
const shore: Score = (roll) => {
  const t = new Tape(12, roll, true)
  for (let at = 0; at < 11.4; at += between(roll, 0.8, 1.7)) {
    const loud = 0.3 + 0.7 * roll() ** 1.6
    const dur = between(roll, 1.1, 1.9)
    t.rush(at, dur, [[0, 380], [0.4, 640], [1, 340]], 460, [[0, 0], [0.2, loud * 0.3], [0.42, loud * 0.8], [0.65, loud * 0.35], [1, 0]])
    t.rush(at + dur * 0.3, dur * 0.7, [[0, 1500], [1, 1050]], 700, [[0, 0], [0.35, loud * 0.13], [1, 0]])
    // Water runs back out between the stones.
    for (let k = 0; k < 22; k++) t.knock(at + dur * (0.3 + 0.75 * roll()), between(roll, 430, 1250), between(roll, 0.01, 0.028), loud * between(roll, 0.06, 0.4), between(roll, 0.04, 0.16))
  }
  wash(t, 420, 500, 0.05, 2)
  return t
}

/** Rain on leaves and asphalt. Loops. */
const rain: Score = (roll) => {
  const t = new Tape(6, roll, true)
  wash(t, 3400, 4200, 0.2, 2)
  wash(t, 900, 900, 0.09, 1)
  for (let k = 0; k < 1500; k++) t.knock(roll() * 6, between(roll, 1300, 6400), between(roll, 0.0008, 0.0032), 0.05 + 0.5 * roll() ** 5)
  return t
}

/** Wind in dry leaves. Loops. */
const leaves: Score = (roll) => {
  const t = new Tape(7, roll, true)
  wash(t, 3900, 3000, 0.16, 2)
  wash(t, 6400, 3200, 0.09, 3)
  for (let k = 0; k < 420; k++) t.rush(roll() * 7, between(roll, 0.012, 0.05), between(roll, 3200, 7000), 2600, [[0, 0], [0.3, 0.05 + 0.3 * roll() ** 3], [1, 0]])
  return t
}

/** Tires on a road, many or few. Loops. */
const tires: Score = (roll) => {
  const t = new Tape(7, roll, true)
  wash(t, 900, 800, 0.36, 0)
  wash(t, 1900, 1500, 0.13, 0)
  wash(t, 260, 260, 0.16, 2)
  wash(t, 100, 90, 0.1, 3)
  return t
}

/** A BART train at speed: a roar, and rails that howl. Loops, and plays faster as the train does. */
const rails: Score = (roll) => {
  const t = new Tape(5, roll, true)
  wash(t, 130, 110, 0.18, 4)
  wash(t, 680, 520, 0.26, 3)
  wash(t, 1500, 1200, 0.11, 5)
  const whole = (hz: number) => Math.round(hz * 5) / 5
  for (const [hz, loud] of [[418, 0.1], [742, 0.2], [789, 0.13], [1236, 0.09], [1484, 0.07]]) {
    t.whistle(0, 5, whole(hz), loud, { wobble: [whole(between(roll, 2, 5)), 0.0025], buzz: [whole(between(roll, 1, 3)), 0.55], edge: [0, 0] })
  }
  // Four axles to a car over each joint.
  for (let at = 0; at < 4.99; at += 1.25) for (const late of [0, 0.075, 0.24, 0.315]) t.knock(at + late, 190, 0.02, 0.4)
  return t
}

/** The doors of a train, open or about to close. */
const chime: Score = (roll) => {
  const t = new Tape(2.2, roll)
  for (const [at, hz] of [[0.02, 659], [0.42, 523]]) for (const [k, loud, fade] of [[1, 0.8, 0.26], [2, 0.22, 0.16], [3.01, 0.08, 0.09]]) t.knock(at, hz * k, fade, loud)
  t.rush(0.9, 0.6, [[0, 2600], [1, 1500]], 1900, [[0, 0], [0.2, 0.2], [1, 0]])
  return t.outdoors(0.4, 0.2)
}

/** A heel and then a toe, on concrete or asphalt. */
const pave: Score = (roll) => {
  const t = new Tape(0.22, roll)
  t.knock(0.003, between(roll, 105, 135), 0.013, 0.9)
  t.rush(0.002, 0.03, between(roll, 750, 1100), 900, [[0, 0.5], [1, 0]])
  const toe = between(roll, 0.05, 0.075)
  t.rush(toe, 0.055, [[0, 1900], [1, 1300]], 1700, [[0, 0], [0.2, between(roll, 0.16, 0.3)], [1, 0]])
  return t
}

/** A lawn gives. */
const grass: Score = (roll) => {
  const t = new Tape(0.26, roll)
  t.knock(0.004, between(roll, 78, 96), 0.018, 0.5)
  t.rush(0, 0.16, [[0, 2700], [1, 1700]], 2300, [[0, 0], [0.22, 0.5], [0.6, 0.2], [1, 0]])
  for (let k = 0; k < 9; k++) t.rush(roll() * 0.13, 0.012, between(roll, 2600, 5200), 2400, [[0, 0], [0.4, 0.25 * roll()], [1, 0]])
  return t
}

/** Dry grass, leaves and trail dust. */
const crunch: Score = (roll) => {
  const t = new Tape(0.28, roll)
  t.knock(0.004, between(roll, 85, 110), 0.014, 0.6)
  for (let k = 0; k < 30; k++) {
    const at = roll() ** 1.4 * 0.19
    t.rush(at, between(roll, 0.004, 0.014), between(roll, 1500, 5200), 2000, [[0, 0], [0.3, (0.75 * roll() ** 1.5 + 0.1) * (1 - at * 3.4)], [1, 0]])
  }
  return t
}

/** The boards of a pier. */
const plank: Score = (roll) => {
  const t = new Tape(0.42, roll)
  const hz = between(roll, 140, 176)
  for (const [k, loud, fade] of [[1, 0.9, 0.05], [2.2, 0.4, 0.028], [3.7, 0.22, 0.016]]) t.knock(0.003, hz * k, fade, loud)
  t.knock(between(roll, 0.055, 0.08), hz * 1.12, 0.03, 0.34)
  t.rush(0.002, 0.02, 1300, 1200, [[0, 0.3], [1, 0]])
  return t
}

/** The hum and the small crackle under a high-voltage line. Loops. */
const line: Score = (roll) => {
  const t = new Tape(4, roll, true)
  for (const [hz, loud] of [[120, 0.5], [240, 0.32], [360, 0.12], [480, 0.1], [720, 0.04]]) t.whistle(0, 4, hz, loud, { edge: [0, 0], buzz: [0.5, 0.12] })
  for (let k = 0; k < 420; k++) t.knock(Math.floor(roll() * 480) / 120 + roll() * 0.0016, between(roll, 3000, 7000), 0.0006, 0.4 * roll() ** 2)
  return t
}

export const VOICES = {
  chickadee, titmouse, finch, towhee, dove, crow, jay, wrentit, acorn, quail, hawk, redwing, robin, whitecrown, junco, phoebe,
  owl, screech, mockingbird, gobble, yelp, quack, honk, coyotes, dog, squirrel, drum,
  frog, frogs, cricket, crickets, creek, shore, rain, leaves, tires, rails, line, chime, pave, grass, crunch, plank,
} satisfies Record<string, Score>

export type Voice = keyof typeof VOICES

/** One take of a voice. Another number gives another bird. */
export function sing(voice: Voice, take: number): Float32Array<ArrayBuffer> {
  return VOICES[voice](dice(take * 7919 + voice.length * 131 + voice.charCodeAt(1) * 17 + 1)).done()
}
