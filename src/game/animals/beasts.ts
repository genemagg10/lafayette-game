import { Coat, Flesh, Turn, type Joint, type Ring, type Spot, type Trunk, type Vec } from './flesh.ts'

/** What each number of a four-legged animal's pose does. */
export const Paw = {
  /** Each leg at the shoulder or hip, forward. */
  foreL: 0,
  foreR: 1,
  hindL: 2,
  hindR: 3,
  /** Each leg folded, 0 to about 1.6. */
  foldFL: 4,
  foldFR: 5,
  foldHL: 6,
  foldHR: 7,
  neck: 8,
  head: 9,
  look: 10,
  /** Tail up, and to the side. */
  tail: 11,
  wag: 12,
  /** Ears turned back, and flicked. */
  ears: 13,
  /** Bends the back: haunches down for a sit. */
  sit: 14,
  jaw: 15,
} as const

interface LegPlan {
  /** From the body down: shoulder or hip, elbow or stifle, wrist or hock, and the foot. */
  joints: readonly [Vec, Vec, Vec, Vec]
  /** Half width and half depth at each, and at the foot. */
  thick: readonly (readonly [number, number])[]
  colors: readonly [upper: number, lower: number, foot: number]
  /** Colors on the inside and back. */
  pale?: number
  hoof?: number
  coat: number
  trunk: Trunk
  /** How far the knee and the hock turn as the leg folds. */
  fold?: readonly [number, number]
}

/** A pair of legs. Folding bends the elbow one way and the wrist the other, as it does on every one of these. */
function limbs(beast: Flesh, plan: LegPlan, hips: readonly [number, number], folds: readonly [number, number], back: boolean): void {
  const [a, b, c, d] = plan.joints
  const [hipL, hipR] = beast.pair(a, Turn.nod, ...hips)
  const [midL, midR] = beast.pair(b, Turn.nod, ...folds)
  const [lowL, lowR] = beast.pair(c, Turn.nod, ...folds)
  // The hind leg's hock folds forward as much as its knee folds back. The foreleg's wrist folds back and its elbow a little forward.
  const [mid, low] = plan.fold ?? (back ? [-0.9, 0.85] : [0.35, -1])
  const [upper, lower, foot] = plan.colors
  const pale = plan.pale ?? upper
  const [t0, t1, t2, t3, t4] = plan.thick
  const lerp = (p: Vec, q: Vec, t: number): Vec => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]
  const ring = ([x, y, z]: Vec, [w, h]: readonly [number, number], top: number, low_: number, hold: readonly number[], meld = 0): Ring => ({ x, y, z, w, h, top, side: top, low: low_, hold, meld })
  beast.tube([
    ring([a[0] * 0.8, a[1] + t0[1] * 0.7, a[2]], [t0[0] * 0.55, t0[1] * 0.35], upper, upper, [0.1, 0], 1),
    ring(a, t0, upper, upper, [0.6, 0], 0.95),
    ring(lerp(a, b, 0.6), [(t0[0] + t1[0] * 2) / 3, (t0[1] + t1[1] * 2) / 3], upper, pale, [1, 0], 0.55),
    ring(b, t1, upper, pale, [1, mid * 0.5], 0.1),
    ring(lerp(b, c, 0.5), [(t1[0] + t2[0]) / 2, (t1[1] + t2[1]) / 2], lower, pale, [1, mid]),
    ring(lerp(b, c, 0.9), t2, lower, pale, [1, mid]),
  ], { joints: [hipR, midR], twin: [hipL, midL], coat: plan.coat, sides: 9, between: 1, trunk: plan.trunk })
  beast.tube([
    ring(lerp(b, c, 0.86), t2, lower, pale, [1, mid, 0]),
    ring(c, [t2[0] * 1.08, t2[1] * 1.12], lower, pale, [1, mid, low * 0.5]),
    ring(lerp(c, d, 0.18), t3, lower, pale, [1, mid, low]),
    ring(lerp(c, d, 0.82), t3, lower, pale, [1, mid, low]),
    ring(lerp(c, d, 0.94), t4, foot, foot, [1, mid, low]),
    ...(plan.hoof === undefined ? [
      ring([d[0], d[1] * 0.55, d[2] - t4[1] * 0.5], [t4[0] * 1.12, t4[1] * 1.15], foot, foot, [1, mid, low]),
      ring([d[0], d[1] * 0.12, d[2] - t4[1] * 0.75], [t4[0] * 1.05, t4[1] * 1.25], foot, foot, [1, mid, low]),
    ] : []),
  ], { joints: [hipR, midR, lowR], twin: [hipL, midL, lowL], coat: plan.coat, sides: 8, between: 1 })
  if (plan.hoof !== undefined) {
    beast.tube([
      ring(lerp(c, d, 0.93), [t4[0] * 0.95, t4[1] * 0.95], plan.hoof, plan.hoof, [1, mid, low]),
      ring([d[0], 0.004, d[2] - t4[1] * 0.75], [t4[0] * 1.2, t4[1] * 1.5], plan.hoof, plan.hoof, [1, mid, low]),
    ], { joints: [hipR, midR, lowR], twin: [hipL, midL, lowL], coat: Coat.shine + 0.4, sides: 7, between: 0 })
  }
}

/** A pair of ears, cupped sheets from `root` to `tip`. */
function ears(beast: Flesh, { root, tip, wide, cup, out, inside, joints, turn }: { root: Vec; tip: Vec; wide: number; cup: number; out: number; inside: number; joints: readonly Joint[]; turn: readonly [Joint, Joint] }): void {
  const rows: Spot[][] = []
  const steps = 5
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const w = wide * Math.sin(Math.min(1, t * 0.86 + 0.16) * Math.PI) ** 0.75 * 0.5
    const mid: Vec = [root[0] + (tip[0] - root[0]) * t, root[1] + (tip[1] - root[1]) * t, root[2] + (tip[2] - root[2]) * t]
    // Across the ear, and forward out of its cup.
    const dir = Math.hypot(tip[0] - root[0], tip[1] - root[1]) || 1
    const [ax, ay] = [(tip[1] - root[1]) / dir, -(tip[0] - root[0]) / dir]
    const at = (side: number, deep: number): Spot => ({ at: [mid[0] + ax * w * side, mid[1] + ay * w * side, mid[2] - deep * cup * w], top: inside, under: out, hold: [1, 1, 1] })
    rows.push([at(-1, 0.9), at(-0.45, 0), at(0.45, 0), at(1, 0.9)])
  }
  beast.sheet(rows, { joints: [...joints, turn[1]], twin: [...joints, turn[0]], coat: Coat.fur + 0.3 })
}

function eyes(beast: Flesh, [x, y, z]: Vec, r: number, joints: readonly Joint[], color = 0x0b0705): void {
  const hold = joints.map(() => 1)
  beast.tube([-1, 0, 1].map((k) => ({ x: x + (k === 0 ? 0 : -r * 0.15), y, z: z + k * r, w: k ? r * 0.55 : r, h: k ? r * 0.5 : r * 0.92, top: color, hold })), { joints, twin: joints, coat: Coat.shine + 0.95, sides: 7, between: 1 })
}

/** A black-tailed deer, the kind that eats the roses here. */
export function deer(kind: 'doe' | 'buck' | 'fawn'): Flesh {
  const beast = new Flesh()
  const fur = Coat.fur + 0.45
  const [back, side, belly] = kind === 'fawn' ? [0x8a5a35, 0x9c6a40, 0xd8c3a2] : [0x6d543d, 0x8a6c4e, 0xbfa886]
  const [pale, dark] = [0xd9cab0, 0x2a1f18]
  const sit = beast.hinge([0, 0.6, 0.05], Turn.nod, Paw.sit)
  beast.tube([
    { y: 0.69, z: -0.47, w: 0.045, h: 0.06, top: side, side, low: side },
    { y: 0.685, z: -0.425, w: 0.09, h: 0.125, top: back, side, low: side },
    { y: 0.67, z: -0.31, w: 0.122, h: 0.18, top: back, side, low: dark === 0 ? side : 0x7a6248 },
    { y: 0.655, z: -0.1, w: 0.142, h: 0.178, top: back, side, low: belly },
    { y: 0.655, z: 0.1, w: 0.145, h: 0.166, top: back, side, low: belly, hold: [0.2] },
    { y: 0.685, z: 0.29, w: 0.134, h: 0.162, top: back, side, low: belly, hold: [0.8] },
    { y: 0.7, z: 0.43, w: 0.105, h: 0.135, top: back, side, low: pale, hold: [1] },
    { y: 0.71, z: 0.505, w: 0.06, h: 0.085, top: back, side: pale, low: pale, hold: [1] },
    { y: 0.715, z: 0.53, w: 0.02, h: 0.03, top: pale, hold: [1] },
  ], { joints: [sit], coat: fur, sides: 14, between: 2 })

  const neck = beast.hinge([0, 0.74, -0.36], Turn.nod, Paw.neck)
  const head = beast.hinge([0, 1.1, -0.585], Turn.nod, Paw.head)
  const look = beast.hinge([0, 1.1, -0.585], Turn.yaw, Paw.look)
  const thick = kind === 'buck' ? 1.22 : 1
  beast.tube([
    { y: 0.7, z: -0.32, w: 0.105 * thick, h: 0.15 * thick, top: back, side, low: side, hold: [0.05], meld: 1 },
    { y: 0.82, z: -0.425, w: 0.074 * thick, h: 0.1 * thick, top: back, side, low: side, hold: [0.5], meld: 0.45 },
    { y: 0.96, z: -0.515, w: 0.05 * thick, h: 0.069 * thick, top: back, side, low: side, hold: [0.9] },
    { y: 1.07, z: -0.572, w: 0.045 * thick, h: 0.06, top: back, side, low: pale, hold: [1] },
    { y: 1.13, z: -0.598, w: 0.04, h: 0.045, top: back, side, low: pale, hold: [1] },
  ], { joints: [neck], coat: fur, sides: 12, between: 3, trunk: [0.67, 0.122, 0.18] })
  const top = [neck, look, head]
  const all = [1, 1, 1]
  beast.tube([
    { y: 1.135, z: -0.552, w: 0.028, h: 0.032, top: back, side, low: side, hold: all },
    { y: 1.142, z: -0.585, w: 0.048, h: 0.055, top: back, side, low: pale, hold: all },
    { y: 1.13, z: -0.65, w: 0.052, h: 0.058, top: dark, side, low: pale, hold: all },
    { y: 1.105, z: -0.715, w: 0.042, h: 0.05, top: 0x5a4533, side, low: pale, hold: all },
    { y: 1.075, z: -0.78, w: 0.03, h: 0.036, top: 0x8a745c, side: 0xa8957a, low: pale, hold: all },
    { y: 1.053, z: -0.822, w: 0.0265, h: 0.029, top: 0xa8957a, side: pale, low: pale, hold: all },
    { y: 1.047, z: -0.84, w: 0.018, h: 0.019, top: 0x14100e, side: 0x1c1613, low: pale, hold: all },
    { y: 1.047, z: -0.846, w: 0.008, h: 0.009, top: 0x14100e, hold: all },
  ], { joints: top, coat: Coat.fur + 0.25, sides: 11, between: 2 })
  eyes(beast, [0.0455, 1.136, -0.672], 0.0135, top)
  const turn = beast.pair([0.032, 1.175, -0.578], Turn.yaw, Paw.ears)
  ears(beast, { root: [0.03, 1.17, -0.578], tip: [0.155, 1.265, -0.555], wide: 0.082, cup: 0.55, out: back, inside: 0xcbb69c, joints: [neck, head], turn })

  if (kind === 'buck') {
    // Each side forks, and forks again.
    const antler = (points: readonly Vec[], r: number) => beast.tube(points.map(([x, y, z], i) => ({ x, y, z, w: r * (1 - (i / points.length) * 0.75), h: r * (1 - (i / points.length) * 0.75), top: 0x8f7455, hold: all })), { joints: top, twin: top, coat: Coat.shine + 0.15, sides: 6, between: 2 })
    antler([[0.028, 1.19, -0.61], [0.06, 1.27, -0.6], [0.125, 1.36, -0.58], [0.16, 1.47, -0.63], [0.15, 1.56, -0.7]], 0.0125)
    antler([[0.125, 1.355, -0.58], [0.17, 1.44, -0.53], [0.18, 1.53, -0.53]], 0.0095)
    antler([[0.158, 1.46, -0.625], [0.185, 1.53, -0.61], [0.19, 1.58, -0.62]], 0.007)
    antler([[0.045, 1.225, -0.605], [0.055, 1.27, -0.645]], 0.007)
  }

  limbs(beast, {
    trunk: [0.67, 0.125, 0.18],
    joints: [[0.076, 0.61, -0.325], [0.08, 0.5, -0.275], [0.08, 0.31, -0.3], [0.08, 0.03, -0.295]],
    thick: [[0.052, 0.09], [0.036, 0.05], [0.0205, 0.024], [0.0135, 0.0165], [0.018, 0.02]],
    colors: [side, side, 0x6d5640], pale: 0xb39d7e, hoof: 0x1b1512, coat: fur,
  }, [Paw.foreL, Paw.foreR], [Paw.foldFL, Paw.foldFR], false)
  limbs(beast, {
    trunk: [0.69, 0.134, 0.16],
    joints: [[0.07, 0.67, 0.34], [0.08, 0.5, 0.29], [0.08, 0.36, 0.45], [0.08, 0.03, 0.42]],
    thick: [[0.07, 0.14], [0.05, 0.095], [0.0215, 0.032], [0.0145, 0.018], [0.018, 0.021]],
    colors: [side, side, 0x6d5640], pale: 0xb39d7e, hoof: 0x1b1512, coat: fur,
  }, [Paw.hindL, Paw.hindR], [Paw.foldHL, Paw.foldHR], true)

  const tail = beast.hinge([0, 0.765, 0.5], Turn.nod, Paw.tail)
  const wag = beast.hinge([0, 0.765, 0.5], Turn.yaw, Paw.wag)
  beast.tube([
    { y: 0.765, z: 0.49, w: 0.025, h: 0.022, top: back, side: back, low: 0xefe6d6, hold: [-0.4, 1] },
    { y: 0.72, z: 0.535, w: 0.034, h: 0.024, top: 0x2f251d, side: 0x2f251d, low: 0xefe6d6, hold: [-1, 1] },
    { y: 0.64, z: 0.558, w: 0.031, h: 0.021, top: 0x15110e, side: 0x15110e, low: 0xefe6d6, hold: [-1, 1] },
    { y: 0.575, z: 0.562, w: 0.012, h: 0.01, top: 0x15110e, hold: [-1, 1] },
  ], { joints: [tail, wag], coat: fur, sides: 8, between: 2 })

  if (kind === 'fawn') {
    // White spots in rows down the back.
    for (let i = 0; i < 26; i++) {
      const row = i % 3
      const z = -0.36 + Math.floor(i / 3) * 0.094 + row * 0.031
      const a = 0.42 + row * 0.36
      const [w, h, y] = [0.128, 0.17, 0.668 + Math.max(0, z - 0.1) * 0.08]
      beast.tube([-1, 0, 1].map((k) => ({ x: Math.sin(a) * w * 1.02, y: y + Math.cos(a) * h * 0.985, z: z + k * 0.012, w: k ? 0.004 : 0.008, h: k ? 0.004 : 0.008, top: 0xf0e4cc })), { twin: [], coat: Coat.fur + 0.1, sides: 5, between: 0 })
    }
  }
  return beast
}

/** The shapes a dog comes in. */
export interface Breed {
  fur: number
  belly: number
  /** Length of the coat: 0 is a Labrador, 1 a golden retriever. */
  shaggy: number
  ear: 'drop' | 'up'
  collar: number
  /** Darker along the back and on the face. */
  saddle?: number
  mask?: number
}

/** A dog about the size of a retriever. */
export function dog({ fur: back, belly, shaggy, ear, collar, saddle = back, mask = back }: Breed): Flesh {
  const beast = new Flesh()
  const fur = Coat.fur + 0.5
  const deep = shaggy * 0.03
  beast.tube([
    { y: 0.43, z: -0.29, w: 0.035, h: 0.05, top: back, side: back, low: belly },
    { y: 0.425, z: -0.265, w: 0.075, h: 0.1, top: back, side: back, low: belly },
    { y: 0.42 - deep / 2, z: -0.18, w: 0.095, h: 0.135 + deep / 2, top: saddle, side: back, low: belly },
    { y: 0.42 - deep / 2, z: -0.05, w: 0.105, h: 0.13 + deep / 2, top: saddle, side: back, low: belly },
    { y: 0.435, z: 0.1, w: 0.09, h: 0.105, top: saddle, side: back, low: belly },
    { y: 0.445, z: 0.23, w: 0.088, h: 0.11, top: saddle, side: back, low: belly },
    { y: 0.445, z: 0.3, w: 0.06, h: 0.085, top: back, side: back, low: back },
    { y: 0.455, z: 0.325, w: 0.02, h: 0.03, top: back },
  ], { coat: fur, sides: 12, between: 2 })

  const neck = beast.hinge([0, 0.48, -0.23], Turn.nod, Paw.neck)
  const head = beast.hinge([0, 0.64, -0.335], Turn.nod, Paw.head)
  const look = beast.hinge([0, 0.64, -0.335], Turn.yaw, Paw.look)
  beast.tube([
    { y: 0.45, z: -0.19, w: 0.088, h: 0.115, top: back, side: back, low: belly, hold: [0.05], meld: 1 },
    { y: 0.53, z: -0.265, w: 0.064 + deep * 0.3, h: 0.08 + deep * 0.4, top: back, side: back, low: belly, hold: [0.6], meld: 0.35 },
    { y: 0.61, z: -0.32, w: 0.054 + deep * 0.15, h: 0.06 + deep * 0.15, top: back, side: back, low: belly, hold: [1] },
    { y: 0.665, z: -0.345, w: 0.05, h: 0.05, top: back, hold: [1] },
  ], { joints: [neck], coat: fur, sides: 11, between: 3, trunk: [0.42, 0.095, 0.135] })
  beast.tube([
    { y: 0.565, z: -0.292, w: 0.062 + deep * 0.25, h: 0.074 + deep * 0.3, top: collar, hold: [0.77] },
    { y: 0.584, z: -0.305, w: 0.06 + deep * 0.22, h: 0.07 + deep * 0.28, top: collar, hold: [0.88] },
  ], { joints: [neck], coat: Coat.shine + 0.3, sides: 12, between: 1 })
  const top = [neck, look, head]
  const all = [1, 1, 1]
  beast.tube([
    { y: 0.67, z: -0.29, w: 0.034, h: 0.036, top: back, hold: all },
    { y: 0.682, z: -0.325, w: 0.06, h: 0.058, top: back, hold: all },
    { y: 0.677, z: -0.375, w: 0.061, h: 0.057, top: back, side: back, low: back, hold: all },
    { y: 0.658, z: -0.415, w: 0.044, h: 0.043, top: mask, side: mask, low: belly, hold: all },
    { y: 0.645, z: -0.45, w: 0.034, h: 0.034, top: mask, side: mask, low: belly, hold: all },
    { y: 0.639, z: -0.495, w: 0.029, h: 0.028, top: mask, side: mask === back ? belly : mask, low: belly, hold: all },
    { y: 0.637, z: -0.512, w: 0.019, h: 0.019, top: mask, side: mask === back ? belly : mask, low: belly, hold: all },
  ], { joints: top, coat: Coat.fur + 0.3, sides: 11, between: 2 })
  // Nose, and a mouth that opens to pant.
  beast.tube([
    { y: 0.654, z: -0.503, w: 0.009, h: 0.007, top: 0x15100e, hold: all },
    { y: 0.654, z: -0.514, w: 0.0125, h: 0.0095, top: 0x15100e, hold: all },
    { y: 0.65, z: -0.52, w: 0.007, h: 0.006, top: 0x15100e, hold: all },
  ], { joints: top, coat: Coat.shine + 0.8, sides: 7, between: 1 })
  const jaw = beast.hinge([0, 0.628, -0.425], Turn.nod, Paw.jaw)
  beast.tube([
    { y: 0.625, z: -0.42, w: 0.021, h: 0.012, top: 0xb4585a, side: belly, low: belly, hold: [1, 1, 0] },
    { y: 0.62, z: -0.46, w: 0.021, h: 0.012, top: 0xc26466, side: belly, low: belly, hold: [1, 1, 1] },
    { y: 0.618, z: -0.496, w: 0.014, h: 0.008, top: 0xc26466, side: belly, low: belly, hold: [1, 1, 1] },
  ], { joints: [neck, look, jaw], coat: Coat.shine + 0.2, sides: 8, between: 1 })
  eyes(beast, [0.037, 0.69, -0.411], 0.0098, top, 0x1d0f08)
  const turn = beast.pair([0.045, 0.715, -0.325], ear === 'up' ? Turn.yaw : Turn.roll, Paw.ears)
  if (ear === 'up') ears(beast, { root: [0.034, 0.72, -0.325], tip: [0.055, 0.805, -0.32], wide: 0.06, cup: 0.5, out: mask, inside: 0xc99c88, joints: [neck, head], turn })
  else {
    const flap = (y: number, z: number, x: number): Spot => ({ at: [x, y, z], top: back, under: 0xb98a78, hold: [1, 1, 1] })
    beast.sheet([
      [flap(0.722, -0.36, 0.045), flap(0.722, -0.325, 0.045), flap(0.716, -0.295, 0.043)],
      [flap(0.7, -0.368, 0.066), flap(0.7, -0.328, 0.069), flap(0.696, -0.288, 0.064)],
      [flap(0.65, -0.367, 0.073), flap(0.645, -0.332, 0.077), flap(0.65, -0.3, 0.071)],
      [flap(0.61, -0.355, 0.07), flap(0.6, -0.338, 0.071), flap(0.612, -0.318, 0.069)],
    ], { joints: [neck, head, turn[1]], twin: [neck, head, turn[0]], coat: Coat.fur + 0.4 })
  }

  limbs(beast, {
    trunk: [0.42, 0.097, 0.135],
    joints: [[0.062, 0.375, -0.21], [0.072, 0.29, -0.175], [0.072, 0.155, -0.195], [0.072, 0.03, -0.195]],
    thick: [[0.04, 0.066], [0.03 + deep * 0.2, 0.038 + deep * 0.4], [0.0215, 0.024], [0.019, 0.021], [0.024, 0.025]],
    colors: [back, back, belly], pale: belly, coat: fur,
  }, [Paw.foreL, Paw.foreR], [Paw.foldFL, Paw.foldFR], false)
  limbs(beast, {
    trunk: [0.44, 0.09, 0.11],
    joints: [[0.055, 0.425, 0.205], [0.074, 0.29, 0.17], [0.07, 0.165, 0.28], [0.07, 0.03, 0.255]],
    thick: [[0.052, 0.1], [0.04, 0.066], [0.0205, 0.028], [0.019, 0.021], [0.024, 0.025]],
    colors: [back, back, belly], pale: belly, coat: fur,
  }, [Paw.hindL, Paw.hindR], [Paw.foldHL, Paw.foldHR], true)

  const tail = beast.hinge([0, 0.5, 0.31], Turn.nod, Paw.tail)
  const wag = beast.hinge([0, 0.5, 0.31], Turn.yaw, Paw.wag)
  const bush = 1 + shaggy * 1.1
  beast.tube([
    { y: 0.5, z: 0.295, w: 0.022, h: 0.024, top: back, side: back, low: belly, hold: [-0.4, 0.5] },
    { y: 0.485, z: 0.37, w: 0.018, h: 0.022 * bush, top: saddle, side: back, low: belly, hold: [-1, 0.9] },
    { y: 0.455, z: 0.46, w: 0.016, h: 0.024 * bush, top: saddle, side: back, low: belly, hold: [-1.1, 1.1] },
    { y: 0.44, z: 0.545, w: 0.011, h: 0.015 * bush, top: saddle, side: back, low: belly, hold: [-1.25, 1.25] },
    { y: 0.442, z: 0.585, w: 0.003, h: 0.004, top: back, hold: [-1.3, 1.3] },
  ], { joints: [tail, wag], coat: fur, sides: 8, between: 2 })
  return beast
}

/** A fox squirrel, rusty with a big tail. */
export function squirrel(): Flesh {
  const beast = new Flesh()
  const [back, belly] = [0x7b5a3c, 0xb9743f]
  const fur = Coat.fur + 0.55
  const sit = beast.hinge([0, 0.055, 0.045], Turn.nod, Paw.sit)
  beast.tube([
    { y: 0.062, z: -0.092, w: 0.013, h: 0.017, top: back, side: back, low: belly, hold: [1] },
    { y: 0.066, z: -0.07, w: 0.025, h: 0.03, top: back, side: back, low: belly, hold: [1] },
    { y: 0.066, z: -0.02, w: 0.031, h: 0.034, top: back, side: back, low: belly, hold: [0.9] },
    { y: 0.068, z: 0.045, w: 0.038, h: 0.042, top: back, side: back, low: belly, hold: [0.3] },
    { y: 0.06, z: 0.09, w: 0.026, h: 0.03, top: back, side: back, low: belly },
    { y: 0.055, z: 0.108, w: 0.008, h: 0.01, top: back },
  ], { joints: [sit], coat: fur, sides: 10, between: 2 })
  const neck = beast.hinge([0, 0.08, -0.075], Turn.nod, Paw.neck)
  const look = beast.hinge([0, 0.085, -0.08], Turn.yaw, Paw.look)
  const top = [sit, look, neck]
  const all = [1, 1, 1]
  beast.tube([
    { y: 0.074, z: -0.062, w: 0.024, h: 0.027, top: back, side: back, low: belly, hold: [1, 0.2, 0.3], meld: 0.8 },
    { y: 0.093, z: -0.088, w: 0.0235, h: 0.024, top: back, side: back, low: belly, hold: all },
    { y: 0.095, z: -0.108, w: 0.021, h: 0.0215, top: back, side: 0x9a6a42, low: belly, hold: all },
    { y: 0.088, z: -0.126, w: 0.012, h: 0.0125, top: back, side: belly, low: belly, hold: all },
    { y: 0.086, z: -0.133, w: 0.004, h: 0.0045, top: 0x2a1c14, hold: all },
  ], { joints: top, coat: fur, sides: 9, between: 2, trunk: [0.066, 0.031, 0.034] })
  eyes(beast, [0.0165, 0.101, -0.109], 0.0054, top)
  const turn = beast.pair([0.014, 0.115, -0.09], Turn.yaw, Paw.ears)
  ears(beast, { root: [0.012, 0.113, -0.09], tip: [0.017, 0.134, -0.086], wide: 0.019, cup: 0.4, out: back, inside: belly, joints: [sit, neck], turn })
  const small = (x: number, y: number, z: number, long: number, thick: number, hips: readonly [number, number], folds: readonly [number, number], back_: boolean) =>
    limbs(beast, {
      trunk: [0.066, 0.034, 0.038],
      joints: [[x, y, z], [x + 0.004, y * 0.62, z - (back_ ? long * 0.35 : -long * 0.2)], [x + 0.004, y * 0.3, z + (back_ ? long * 0.3 : -long * 0.05)], [x + 0.004, 0.006, z + (back_ ? long * 0.15 : -long * 0.1)]],
      thick: [[thick, thick * 1.7], [thick * 0.6, thick * 0.85], [thick * 0.32, thick * 0.38], [thick * 0.28, thick * 0.34], [thick * 0.42, thick * 0.62]],
      colors: [back, back, belly], pale: belly, coat: fur, fold: back_ ? [-0.55, 0.85] : undefined,
    }, hips, folds, back_)
  small(0.02, 0.055, -0.055, 0.05, 0.0125, [Paw.foreL, Paw.foreR], [Paw.foldFL, Paw.foldFR], false)
  small(0.026, 0.06, 0.055, 0.075, 0.02, [Paw.hindL, Paw.hindR], [Paw.foldHL, Paw.foldHR], true)
  // The tail goes up behind the back and curls out at the top. `tail` lays it down flat for a run.
  const tail = beast.hinge([0, 0.06, 0.1], Turn.nod, Paw.tail)
  const wag = beast.hinge([0, 0.06, 0.1], Turn.yaw, Paw.wag)
  beast.tube([
    { y: 0.06, z: 0.1, w: 0.01, h: 0.012, top: back, side: back, low: belly, hold: [-0.4, 0.4] },
    { y: 0.065, z: 0.14, w: 0.02, h: 0.023, top: back, side: belly, low: belly, hold: [-0.9, 0.8] },
    { y: 0.105, z: 0.165, w: 0.029, h: 0.03, top: back, side: belly, low: belly, hold: [-1, 1] },
    { y: 0.165, z: 0.16, w: 0.032, h: 0.032, top: back, side: belly, low: belly, hold: [-1.05, 1] },
    { y: 0.215, z: 0.17, w: 0.03, h: 0.029, top: back, side: belly, low: belly, hold: [-1.1, 1] },
    { y: 0.238, z: 0.205, w: 0.02, h: 0.02, top: back, side: belly, low: belly, hold: [-1.15, 1] },
    { y: 0.236, z: 0.228, w: 0.005, h: 0.005, top: belly, hold: [-1.15, 1] },
  ], { joints: [tail, wag], coat: Coat.fur + 0.9, sides: 9, between: 2 })
  return beast
}
