import { Coat, Flesh, Turn, type Joint, type Ring, type Spot, type Vec } from './flesh.ts'

/** What each number of a bird's pose does. */
export const Wing = {
  legL: 0,
  legR: 1,
  footL: 2,
  footR: 3,
  neck: 4,
  head: 5,
  look: 6,
  /** Lifts the tail. */
  tail: 7,
  /** Spreads it. */
  fan: 8,
  /** Raises both open wings at the shoulder, and bends them at the wrist. */
  flap: 9,
  tip: 10,
  /** Size of the open wings and of the folded ones. One is 0 while the other is 1. */
  open: 11,
  fold: 12,
  /** Size of the legs, which go away in the air. */
  legs: 13,
  /** Size of the body feathers. */
  puff: 14,
  /** Drops the folded wings. */
  droop: 15,
} as const

const dot = (x: number, y: number, z: number, r: number, color: number): Ring[] => [
  { x, y, z: z + r, w: r * 0.5, h: r * 0.5, top: color },
  { x, y, z, w: r, h: r, top: color },
  { x, y, z: z - r, w: r * 0.5, h: r * 0.5, top: color },
]

/** Both eyes, black and wet, on the same hinges as the head. */
function eyes(bird: Flesh, [x, y, z]: Vec, r: number, joints: readonly Joint[], color = 0x0a0806): void {
  bird.tube(dot(x, y, z, r, color).map((ring) => ({ ...ring, hold: joints.map(() => 1) })), { joints, twin: joints, coat: Coat.shine + 0.9, sides: 6, between: 0 })
}

/** A pair of bird legs: a feathered thigh, a bare shank and three toes. */
function legs(bird: Flesh, { hip, ankle, shank, color, thigh, thick, toe, web }: { hip: Vec; ankle: Vec; shank: Vec; color: number; thigh: number; thick: number; toe: number; web?: boolean }): void {
  const [sizeL, sizeR] = bird.pair([0, hip[1], hip[2]], Turn.grow, Wing.legs)
  const [hipL, hipR] = bird.pair(hip, Turn.nod, Wing.legL, Wing.legR)
  const [ankleL, ankleR] = bird.pair(ankle, Turn.nod, Wing.footL, Wing.footR)
  const [right, left] = [[sizeR, hipR, ankleR], [sizeL, hipL, ankleL]]
  const x = hip[0]
  bird.tube([
    { x, y: hip[1] + thick * 3, z: hip[2], w: thick * 3.4, h: thick * 4.4, top: thigh, hold: [1, 0.6, 0] },
    { x, y: (hip[1] + ankle[1]) / 2, z: (hip[2] + ankle[2]) / 2, w: thick * 2.6, h: thick * 3.1, top: thigh, hold: [1, 1, 0] },
    { x, y: ankle[1] + thick, z: ankle[2], w: thick * 1.2, h: thick * 1.3, top: thigh, hold: [1, 1, 0.3] },
  ], { joints: right, twin: left, coat: Coat.feathers + 0.5, sides: 7, between: 1 })
  bird.tube([
    { x, y: ankle[1] + thick, z: ankle[2], w: thick, h: thick, top: color, hold: [1, 1, 0.5] },
    { x, y: ankle[1] - thick * 2, z: ankle[2], w: thick * 0.85, h: thick * 0.9, top: color, hold: [1, 1, 1] },
    { x: shank[0], y: shank[1] + thick * 0.5, z: shank[2], w: thick * 0.8, h: thick * 0.9, top: color, hold: [1, 1, 1] },
  ], { joints: right, twin: left, coat: Coat.shine + 0.25, sides: 5, between: 0 })
  const spread = web ? 0.55 : 0.62
  for (const [side, much] of [[-spread, 0.86], [0, 1], [spread, 0.86], [0.2, -0.42]] as const) {
    const [tx, tz] = [shank[0] + Math.sin(side) * toe * Math.abs(much), shank[2] - Math.cos(side) * toe * much]
    bird.tube([
      { x: shank[0], y: thick * 0.7, z: shank[2], w: thick * 0.75, h: thick * 0.7, top: color, hold: [1, 1, 1] },
      { x: tx, y: thick * 0.4, z: tz, w: thick * 0.35, h: thick * 0.4, top: color, hold: [1, 1, 1] },
    ], { joints: right, twin: left, coat: Coat.shine + 0.25, sides: 4, between: 0 })
  }
  if (web) {
    const point = (side: number, much: number): Spot => ({ at: [shank[0] + Math.sin(side) * toe * much, thick * 0.35, shank[2] - Math.cos(side) * toe * much], top: color, hold: [1, 1, 1] })
    bird.sheet([[point(-spread, 0.8), point(0, 0.05)], [point(0, 0.93), point(0, 0.05)], [point(spread, 0.8), point(0, 0.05)]], { joints: right, twin: left, coat: Coat.shine + 0.2 })
  }
}

interface WingPlan {
  shoulder: Vec
  /** Length of one wing, and how deep it is at the root, the wrist and the tip. */
  span: number
  depth: readonly [root: number, wrist: number, tip: number]
  /** How far the wing sweeps back at the tip. */
  sweep: number
  /** Colors above and below: the front of the wing, then the long feathers behind. */
  top: readonly [front: number, back: number]
  under: readonly [front: number, back: number]
  /** Long feathers that stand apart at the tip, like fingers. */
  fingers?: number
  tipColor?: number
  coat?: number
}

/** Both wings spread out, thin and slightly cupped. They are there all the time, at no size while folded. */
function wings(bird: Flesh, { shoulder, span, depth, sweep, top, under, fingers = 0, tipColor = top[1], coat = Coat.plain }: WingPlan): void {
  const [sizeL, sizeR] = bird.pair(shoulder, Turn.grow, Wing.open)
  const [flapL, flapR] = [bird.hinge([-shoulder[0], shoulder[1], shoulder[2]], Turn.roll, Wing.flap), bird.hinge(shoulder, Turn.roll, Wing.flap)]
  const wrist = shoulder[0] + span * 0.46
  const [tipL, tipR] = [bird.hinge([-wrist, shoulder[1], shoulder[2]], Turn.roll, Wing.tip), bird.hinge([wrist, shoulder[1], shoulder[2]], Turn.roll, Wing.tip)]
  const [right, left] = [[sizeR, flapR, tipR], [sizeL, flapL, tipL]]
  const long = fingers ? span * 0.76 : span
  const rows: Spot[][] = []
  const steps = 8
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * (long / span)
    // Out to the wrist the front edge runs forward, and from there back.
    const lead = t < 0.46 ? -0.16 * Math.sin((t / 0.46) * Math.PI * 0.5) * depth[0] * 1.6 : -0.256 * depth[0] + ((t - 0.46) / 0.54) ** 1.5 * sweep
    const deep = t < 0.46 ? depth[0] + (depth[1] - depth[0]) * (t / 0.46) : depth[1] + (depth[2] - depth[1]) * ((t - 0.46) / 0.54) ** (fingers ? 1 : 1.6)
    const hold = [1, 1, Math.min(1, Math.max(0, (t - 0.36) / 0.2))]
    const x = shoulder[0] + t * span
    const front = shoulder[2] - depth[0] * 0.25 + lead
    const at = (share: number, y: number, a: number, b: number): Spot => ({ at: [x, shoulder[1] + y * deep, front + share * deep], top: a, under: b, hold })
    rows.push([at(0, 0, top[0], under[0]), at(0.14, 0.055, top[0], under[0]), at(0.45, 0.05, top[0], under[0]), at(0.58, 0.035, top[1], under[1]), at(1, -0.025, t > 0.72 ? tipColor : top[1], under[1])])
  }
  bird.sheet(rows, { joints: right, twin: left, coat })
  for (let i = 0; i < fingers; i++) {
    const share = (i + 0.5) / fingers
    const root = rows[steps]
    const [a, b] = [root[0].at, root[4].at]
    const z = a[2] + (b[2] - a[2]) * share
    // They splay: the first points out and a little forward, the last one back.
    const turn = -0.12 + share * 0.95
    const length = span * (0.3 - Math.abs(share - 0.35) * 0.16)
    const wide = (depth[2] / fingers) * 0.62
    const feather: Spot[][] = [0, 0.45, 0.85, 1].map((t) => {
      const [cx, cz] = [a[0] + Math.cos(turn) * length * t - 0.02 * span, z + Math.sin(turn) * length * t]
      const w = wide * (t === 1 ? 0.35 : 1 - t * 0.25)
      const y = a[1] + 0.02 * span * t * t
      const hold = [1, 1, 1 + 0.12 * t]
      return [
        { at: [cx + Math.sin(turn) * w * 0.5, y, cz - Math.cos(turn) * w * 0.5], top: tipColor, under: t > 0.6 ? tipColor : under[1], hold },
        { at: [cx - Math.sin(turn) * w * 0.5, y - 0.004, cz + Math.cos(turn) * w * 0.5], top: tipColor, under: t > 0.6 ? tipColor : under[1], hold },
      ]
    })
    bird.sheet(feather, { joints: right, twin: left })
  }
}

interface TailPlan {
  root: Vec
  length: number
  /** Width of one feather, and how many there are. */
  wide: number
  count: number
  /** How far the outermost turns when the tail is spread, in radians. */
  spread: number
  /** Colors from root to tip: where along the feather, above, below. */
  bands: readonly (readonly [at: number, top: number, under?: number])[]
  /** How far it hangs, per metre. */
  drop: number
  coat?: number
  /** How much of the shape is round at the end. */
  round?: number
  /** Outer feathers are this much shorter. */
  shorter?: number
}

/** A tail that opens like a fan. */
function tail(bird: Flesh, { root, length, wide, count, spread, bands, drop, coat = Coat.plain, round = 0.4, shorter = 0 }: TailPlan): void {
  const lift = bird.hinge(root, Turn.nod, Wing.tail)
  const fan = bird.hinge(root, Turn.yaw, Wing.fan)
  for (let i = 0; i < count; i++) {
    const side = count > 1 ? (i / (count - 1)) * 2 - 1 : 0
    // Feathers point back, so opening to the right means turning left.
    const hold = [-1, side * spread]
    const long = length * (1 - shorter * side * side)
    const y0 = root[1] - Math.abs(side) * 0.012 * length
    const rows = bands.map(([at, top, under = top]) => {
      const w = wide * (at > 0.9 ? 1 - round * ((at - 0.9) / 0.1) ** 2 : 0.45 + 0.55 * Math.min(1, at * 2.2)) * 0.5
      const [z, y] = [root[2] + at * long, y0 - at * long * drop - Math.abs(side) * 0.0004]
      const x = root[0] + side * wide * 0.22
      return [{ at: [x + w, y - w * 0.12, z] as Vec, top, under, hold }, { at: [x, y, z] as Vec, top, under, hold }, { at: [x - w, y - w * 0.12, z] as Vec, top, under, hold }]
    })
    bird.sheet(rows, { joints: [lift, fan], coat })
  }
}

/** A wild turkey. Rio Grande birds, like all of them here: bronze, with buff tips on the tail. */
export function turkey(tom: boolean): Flesh {
  const bird = new Flesh()
  const bronze = tom ? 0x523a26 : 0x64503b
  const dark = tom ? 0x33231a : 0x4c3b2c
  const puff = bird.hinge([0, 0.5, 0.04], Turn.grow, Wing.puff)
  const coat = Coat.sheen + (tom ? 0.75 : 0.4)
  bird.tube([
    { y: 0.575, z: -0.275, w: 0.035, h: 0.045, top: dark, hold: [1] },
    { y: 0.555, z: -0.235, w: 0.095, h: 0.11, top: dark, hold: [1] },
    { y: 0.52, z: -0.12, w: 0.15, h: 0.165, top: bronze, side: bronze, low: dark, hold: [1] },
    { y: 0.515, z: 0.04, w: 0.162, h: 0.165, top: bronze, side: bronze, low: dark, hold: [1] },
    { y: 0.54, z: 0.18, w: 0.125, h: 0.125, top: bronze, side: dark, low: dark, hold: [1] },
    { y: 0.585, z: 0.3, w: 0.07, h: 0.06, top: bronze, side: dark, low: 0x5a4532, hold: [1] },
    { y: 0.6, z: 0.36, w: 0.035, h: 0.025, top: bronze, hold: [1] },
  ], { joints: [puff], coat, sides: 14, between: 3 })

  const neck = bird.hinge([0, 0.6, -0.2], Turn.nod, Wing.neck)
  const head = bird.hinge([0, 0.955, -0.268], Turn.nod, Wing.head)
  const look = bird.hinge([0, 0.955, -0.268], Turn.yaw, Wing.look)
  const skin = tom ? 0xa8584c : 0x8f8580
  const blue = tom ? 0x7f98ad : 0x8c949a
  bird.tube([
    { y: 0.53, z: -0.15, w: 0.085, h: 0.1, top: dark, hold: [0.15] },
    { y: 0.65, z: -0.225, w: 0.055, h: 0.062, top: dark, hold: [0.5] },
    { y: 0.76, z: -0.258, w: 0.031, h: 0.036, top: tom ? dark : 0x5b4836, hold: [0.8] },
    { y: 0.83, z: -0.264, w: 0.024, h: 0.028, top: tom ? 0x6b2f26 : 0x6d5b4a, hold: [0.93] },
    { y: 0.92, z: -0.266, w: 0.021, h: 0.025, top: skin, hold: [1] },
    { y: 0.985, z: -0.268, w: 0.019, h: 0.023, top: blue, hold: [1] },
  ], { joints: [neck], coat: Coat.feathers + 0.2, sides: 9, between: 2 })
  const top = [neck, look, head]
  bird.tube([
    { y: 0.985, z: -0.236, w: 0.01, h: 0.012, top: blue, hold: [1, 1, 1] },
    { y: 0.992, z: -0.262, w: 0.025, h: 0.027, top: blue, side: blue, low: skin, hold: [1, 1, 1] },
    { y: 0.986, z: -0.296, w: 0.0225, h: 0.023, top: blue, side: blue, low: skin, hold: [1, 1, 1] },
    { y: 0.977, z: -0.326, w: 0.013, h: 0.013, top: skin, hold: [1, 1, 1] },
    { y: 0.972, z: -0.334, w: 0.0105, h: 0.0105, top: 0xb7a383, hold: [1, 1, 1] },
    { y: 0.958, z: -0.368, w: 0.003, h: 0.004, top: 0xa8926f, hold: [1, 1, 1] },
  ], { joints: top, coat: Coat.shine + 0.25, sides: 8, between: 1 })
  eyes(bird, [0.0205, 0.994, -0.294], 0.0062, top)
  if (tom) {
    // The snood over the bill, the wattles under it, and the beard on the chest.
    bird.tube([
      { y: 0.99, z: -0.326, w: 0.006, h: 0.006, top: 0xb03a30, hold: [1, 1, 1] },
      { x: 0.009, y: 0.975, z: -0.346, w: 0.006, h: 0.006, top: 0xb03a30, hold: [1, 1, 1] },
      { x: 0.013, y: 0.94, z: -0.346, w: 0.005, h: 0.005, top: 0xa8332b, hold: [1, 1, 1] },
    ], { joints: top, coat: Coat.shine + 0.3, sides: 5, between: 1 })
    bird.tube([
      { y: 0.968, z: -0.312, w: 0.007, h: 0.007, top: 0xb03a30, hold: [1, 1, 0.8] },
      { y: 0.925, z: -0.3, w: 0.013, h: 0.017, top: 0xb03a30, hold: [1, 0.8, 0.5] },
      { y: 0.88, z: -0.292, w: 0.009, h: 0.011, top: 0xa8332b, hold: [1, 0.4, 0.1] },
    ], { joints: top, coat: Coat.shine + 0.3, sides: 6, between: 1 })
    bird.tube([
      { y: 0.6, z: -0.265, w: 0.013, h: 0.013, top: 0x120e0b },
      { y: 0.5, z: -0.31, w: 0.011, h: 0.011, top: 0x120e0b },
      { y: 0.375, z: -0.315, w: 0.004, h: 0.004, top: 0x120e0b },
    ], { sides: 5, between: 1 })
  }

  // Folded wings, with the barred flight feathers below.
  const [foldL, foldR] = bird.pair([0.13, 0.57, -0.1], Turn.grow, Wing.fold)
  const [droopL, droopR] = bird.pair([0.13, 0.6, -0.12], Turn.nod, Wing.droop)
  bird.tube([
    { x: 0.125, y: 0.585, z: -0.17, w: 0.012, h: 0.03, top: bronze, hold: [1, 0.3] },
    { x: 0.152, y: 0.565, z: -0.09, w: 0.026, h: 0.085, top: bronze, side: bronze, low: dark, hold: [1, 0.6] },
    { x: 0.162, y: 0.55, z: 0.05, w: 0.022, h: 0.09, top: bronze, side: tom ? 0x5a3b22 : 0x5e4731, low: dark, hold: [1, 1] },
    { x: 0.125, y: 0.555, z: 0.19, w: 0.014, h: 0.05, top: bronze, hold: [1, 1] },
    { x: 0.1, y: 0.565, z: 0.25, w: 0.005, h: 0.015, top: bronze, hold: [1, 1] },
  ], { joints: [foldR, droopR], twin: [foldL, droopL], coat, sides: 8, between: 2 })
  bird.tube([
    { x: 0.172, y: 0.49, z: -0.03, w: 0.008, h: 0.02, top: 0x2c2620, hold: [1, 1] },
    { x: 0.172, y: 0.482, z: 0.06, w: 0.012, h: 0.044, top: 0x2c2620, hold: [1, 1] },
    { x: 0.142, y: 0.49, z: 0.19, w: 0.01, h: 0.036, top: 0x2c2620, hold: [1, 1] },
    { x: 0.112, y: 0.505, z: 0.29, w: 0.004, h: 0.012, top: 0x2c2620, hold: [1, 1] },
  ], { joints: [foldR, droopR], twin: [foldL, droopL], coat: Coat.bars + 0.85, sides: 7, between: 2 })
  wings(bird, { shoulder: [0.1, 0.6, -0.08], span: 0.62, depth: [0.3, 0.32, 0.2], sweep: 0.1, top: [bronze, 0x2c2620], under: [0x4d3f31, 0x3a322a], fingers: 5, tipColor: 0x2c2620, coat: Coat.bars + 0.6 })

  tail(bird, {
    root: [0, 0.6, 0.31],
    length: tom ? 0.4 : 0.34,
    wide: 0.075,
    count: tom ? 15 : 11,
    spread: 1.35,
    drop: 0.13,
    bands: [[0, 0x4a3524], [0.3, 0x543c29], [0.72, 0x5c4330], [0.77, 0x17110d], [0.9, 0x17110d], [0.925, 0xc4a071], [1, 0xceb083]],
  })
  tail(bird, {
    root: [0, 0.613, 0.29],
    length: tom ? 0.2 : 0.17,
    wide: 0.06,
    count: 9,
    spread: 1.2,
    drop: 0.1,
    bands: [[0, bronze], [0.72, bronze], [0.8, 0x17110d], [0.88, 0xb28d60], [1, 0xc4a071]],
  })
  legs(bird, { hip: [0.075, 0.37, 0.05], ankle: [0.07, 0.255, 0.045], shank: [0.07, 0.012, 0.015], color: tom ? 0xa5574b : 0x9b6a5b, thigh: dark, thick: 0.0125, toe: 0.095 })
  return bird
}

/** The colors of a duck or goose. */
interface Plumage {
  head: number
  /** Along the crown and through the eye. */
  crown?: number
  ring?: number
  chest: number
  flank: number
  back: number
  belly: number
  rump: number
  tail: number
  wing: number
  /** The bright patch on the wing. */
  patch?: number
  bill: number
  feet: number
  cheek?: number
  /** How much the head gleams, 0 to 1. */
  gleam?: number
}

/** A mallard, afloat with the water at y = 0. On land its feet are `DUCK_LEGS` below that. */
export function mallard(drake: boolean): Flesh {
  const c: Plumage = drake
    ? { head: 0x1b6b3f, ring: 0xe9e6dc, chest: 0x5a3224, flank: 0xb7b3aa, back: 0x8d8578, belly: 0xc3bfb6, rump: 0x14171a, tail: 0xe4e1d8, wing: 0x92897b, patch: 0x3552b0, bill: 0xc2b13e, feet: 0xd2712d, gleam: 0.85 }
    : { head: 0xa48b67, crown: 0x5d4a35, chest: 0x7e6243, flank: 0x957856, back: 0x6d5439, belly: 0xac9472, rump: 0x6d5439, tail: 0xb39f80, wing: 0x735b40, patch: 0x3552b0, bill: 0xb56f36, feet: 0xd2712d }
  return waterfowl(c, {
    neck: [[0.055, -0.115, 0.05, 0.052], [0.1, -0.142, 0.034, 0.036], [0.145, -0.152, 0.027, 0.03], [0.185, -0.158, 0.026, 0.03]],
    head: [0.197, -0.163, 0.0295],
    bill: 0.056,
    long: 1,
  }, drake)
}

/** A Canada goose, afloat with the water at y = 0. */
export function goose(): Flesh {
  return waterfowl(
    { head: 0x15120f, chest: 0xa99a82, flank: 0x86735d, back: 0x66543f, belly: 0xb7a88f, rump: 0xe8e4d8, tail: 0x15120f, wing: 0x705d48, bill: 0x15120f, feet: 0x1c1916, cheek: 0xece7db },
    { neck: [[0.06, -0.12, 0.052, 0.056], [0.115, -0.158, 0.03, 0.034], [0.18, -0.166, 0.0215, 0.0235], [0.245, -0.168, 0.0195, 0.021], [0.292, -0.176, 0.0205, 0.022]], head: [0.304, -0.186, 0.0245], bill: 0.036, long: 1.02 },
    false,
  )
}

/** How far a duck's feet are below its waterline, in its own size. */
export const DUCK_LEGS = 0.068

function waterfowl(c: Plumage, { neck: way, head: [hy, hz, hr], bill, long }: { neck: readonly (readonly [y: number, z: number, w: number, h: number])[]; head: readonly [number, number, number]; bill: number; long: number }, curl: boolean): Flesh {
  const bird = new Flesh()
  const feathers = Coat.feathers + 0.5
  const puff = bird.hinge([0, 0.04, 0.03], Turn.grow, Wing.puff)
  const z = (at: number) => at * long
  bird.tube([
    { y: 0.045, z: z(-0.185), w: 0.022, h: 0.024, top: c.chest, hold: [1] },
    { y: 0.045, z: z(-0.165), w: 0.056, h: 0.06, top: c.chest, hold: [1] },
    { y: 0.04, z: z(-0.1), w: 0.084, h: 0.082, top: c.chest, hold: [1] },
    { y: 0.037, z: z(-0.055), w: 0.093, h: 0.088, top: c.back, side: c.flank, low: c.belly, hold: [1] },
    { y: 0.037, z: z(0.06), w: 0.094, h: 0.087, top: c.back, side: c.flank, low: c.belly, hold: [1] },
    { y: 0.048, z: z(0.14), w: 0.072, h: 0.065, top: c.back, side: c.flank, low: c.belly, hold: [1] },
    { y: 0.062, z: z(0.175), w: 0.054, h: 0.045, top: c.rump, hold: [1] },
    { y: 0.076, z: z(0.225), w: 0.028, h: 0.02, top: c.rump, hold: [1] },
    { y: 0.082, z: z(0.25), w: 0.012, h: 0.006, top: c.rump, hold: [1] },
  ], { joints: [puff], coat: feathers, sides: 13, between: 2 })

  const neck = bird.hinge([0, 0.075, -0.12], Turn.nod, Wing.neck)
  const head = bird.hinge([0, hy - 0.02, hz + 0.004], Turn.nod, Wing.head)
  const look = bird.hinge([0, hy - 0.02, hz + 0.004], Turn.yaw, Wing.look)
  const gleam = c.gleam ? Coat.sheen + c.gleam : Coat.fur + 0.2
  const last = way.length - 1
  const ringAt = c.ring ? 1 : -1
  bird.tube(way.map(([y, at, w, h], i) => ({ y, z: at, w, h, top: i === 0 ? c.chest : i === ringAt ? c.ring! : c.head, hold: [Math.min(1, 0.15 + (i / last) * 0.95)] })), { joints: [neck], coat: c.gleam ? Coat.feathers + 0.1 : Coat.fur + 0.2, sides: 9, between: 2 })
  const top = [neck, look, head]
  const all = [1, 1, 1]
  const crown = c.crown ?? c.head
  bird.tube([
    { y: hy - 0.004, z: hz + hr * 1.2, w: hr * 0.4, h: hr * 0.45, top: crown, side: c.head, hold: all },
    { y: hy, z: hz + hr * 0.6, w: hr * 0.88, h: hr * 0.92, top: crown, side: c.cheek ?? c.head, hold: all },
    ...(c.cheek ? [{ y: hy, z: hz + hr * 0.1, w: hr * 0.92, h: hr * 0.97, top: crown, side: c.cheek, hold: all }] : []),
    { y: hy + 0.001, z: hz - hr * 0.35, w: hr * 0.88, h: hr * 0.95, top: crown, side: c.head, hold: all },
    { y: hy - 0.006, z: hz - hr * 1.15, w: hr * 0.52, h: hr * 0.55, top: crown, side: c.head, hold: all },
    { y: hy - 0.009, z: hz - hr * 1.45, w: hr * 0.4, h: hr * 0.36, top: c.bill, hold: all },
  ], { joints: top, coat: gleam, sides: 10, between: 2 })
  // A flat bill, broad at the end.
  bird.tube([
    { y: hy - 0.009, z: hz - hr * 1.3, w: hr * 0.42, h: hr * 0.4, top: c.bill, hold: all },
    { y: hy - 0.015, z: hz - hr * 1.3 - bill * 0.45, w: hr * 0.36, h: hr * 0.2, top: c.bill, hold: all },
    { y: hy - 0.019, z: hz - hr * 1.3 - bill * 0.85, w: hr * 0.42, h: hr * 0.13, top: c.bill, hold: all },
    { y: hy - 0.021, z: hz - hr * 1.3 - bill, w: hr * 0.24, h: hr * 0.07, top: c.bill, hold: all },
  ], { joints: top, coat: Coat.shine + 0.45, sides: 8, between: 1 })
  eyes(bird, [hr * 0.7, hy + hr * 0.32, hz - hr * 0.5], hr * 0.19, top)

  const [foldL, foldR] = bird.pair([0.07, 0.08, -0.06], Turn.grow, Wing.fold)
  bird.tube([
    { x: 0.066, y: 0.066, z: z(-0.095), w: 0.009, h: 0.016, top: c.wing, hold: [1] },
    { x: 0.076, y: 0.061, z: z(-0.05), w: 0.023, h: 0.037, top: c.wing, side: c.wing, low: c.flank, hold: [1] },
    { x: 0.076, y: 0.063, z: z(0.05), w: 0.023, h: 0.039, top: c.wing, side: c.wing, low: c.flank, hold: [1] },
    { x: 0.052, y: 0.08, z: z(0.14), w: 0.018, h: 0.027, top: c.wing, hold: [1] },
    { x: 0.026, y: 0.092, z: z(0.215), w: 0.006, h: 0.008, top: c.wing, hold: [1] },
  ], { joints: [foldR], twin: [foldL], coat: feathers, sides: 8, between: 2 })
  if (c.patch) {
    bird.tube([
      { x: 0.098, y: 0.056, z: z(0.03), w: 0.0035, h: 0.008, top: 0xe9e6dc, hold: [1] },
      { x: 0.097, y: 0.057, z: z(0.044), w: 0.0045, h: 0.013, top: c.patch, hold: [1] },
      { x: 0.091, y: 0.06, z: z(0.082), w: 0.0045, h: 0.013, top: c.patch, hold: [1] },
      { x: 0.086, y: 0.062, z: z(0.098), w: 0.003, h: 0.007, top: 0xe9e6dc, hold: [1] },
    ], { joints: [foldR], twin: [foldL], coat: Coat.shine + 0.4, sides: 6, between: 1 })
  }
  wings(bird, { shoulder: [0.055, 0.085, -0.07], span: 0.39, depth: [0.15, 0.13, 0.03], sweep: 0.1, top: [c.wing, c.patch ?? 0x3d3228], under: [0xc9c2b4, 0xa69c8c], tipColor: 0x40362b })
  tail(bird, { root: [0, 0.08, z(0.215)], length: 0.085, wide: 0.032, count: 7, spread: 0.7, drop: -0.12, round: 0.75, shorter: 0.25, bands: [[0, c.tail], [0.6, c.tail], [1, c.tail]] })
  if (curl) {
    bird.tube([
      { y: 0.09, z: 0.215, w: 0.007, h: 0.004, top: c.rump },
      { y: 0.108, z: 0.24, w: 0.007, h: 0.004, top: c.rump },
      { y: 0.121, z: 0.225, w: 0.005, h: 0.003, top: c.rump },
    ], { sides: 5, between: 2 })
  }
  legs(bird, { hip: [0.042, -0.012, 0.03], ankle: [0.042, -0.03, 0.03], shank: [0.042, -DUCK_LEGS + 0.004, 0.024], color: c.feet, thigh: c.belly, thick: 0.0058, toe: 0.05, web: true })
  return bird
}

/** A duckling, afloat. */
export function duckling(): Flesh {
  const bird = new Flesh()
  const [down, dark] = [0xe0bd55, 0x6b5330]
  bird.tube([
    { y: 0.018, z: -0.046, w: 0.012, h: 0.013, top: down },
    { y: 0.017, z: -0.028, w: 0.027, h: 0.028, top: dark, side: down },
    { y: 0.016, z: 0.012, w: 0.031, h: 0.029, top: dark, side: down },
    { y: 0.021, z: 0.045, w: 0.016, h: 0.014, top: dark, side: down },
    { y: 0.028, z: 0.062, w: 0.004, h: 0.003, top: dark },
  ], { coat: Coat.fur + 0.6, sides: 9, between: 2 })
  const neck = bird.hinge([0, 0.03, -0.035], Turn.nod, Wing.neck)
  const look = bird.hinge([0, 0.055, -0.045], Turn.yaw, Wing.look)
  const all = [1, 1]
  bird.tube([
    { y: 0.028, z: -0.032, w: 0.016, h: 0.017, top: down, hold: [0.3, 0] },
    { y: 0.052, z: -0.043, w: 0.013, h: 0.014, top: down, hold: [1, 0.5] },
  ], { joints: [neck, look], coat: Coat.fur + 0.6, sides: 7, between: 1 })
  bird.tube([
    { y: 0.066, z: -0.026, w: 0.008, h: 0.009, top: dark, side: down, hold: all },
    { y: 0.068, z: -0.043, w: 0.019, h: 0.019, top: dark, side: down, hold: all },
    { y: 0.064, z: -0.06, w: 0.01, h: 0.01, top: dark, side: down, hold: all },
    { y: 0.06, z: -0.068, w: 0.007, h: 0.004, top: 0x4a4038, hold: all },
    { y: 0.058, z: -0.083, w: 0.006, h: 0.0022, top: 0x4a4038, hold: all },
  ], { joints: [neck, look], coat: Coat.fur + 0.5, sides: 8, between: 1 })
  eyes(bird, [0.0155, 0.071, -0.052], 0.0036, [neck, look])
  return bird
}

interface Perching {
  /** Length from bill to tail. The shape is drawn for a bird of 1. */
  body: number
  wing: number
  belly: number
  head: number
  /** How much the neck gleams. */
  gleam: number
  tail: number
  bill: number
  feet: number
  /** Length and depth of the bill. */
  beak: readonly [number, number]
  /** Two dark bars across the wing. */
  bars?: number
  /** Size of the head and stoutness of the body. */
  big?: number
  stout?: number
  eye?: number
  tailLong?: number
}

/** A crow, a pigeon or any small bird, 1 metre long. It is drawn at its own size. */
export function perching(c: Perching): Flesh {
  const bird = new Flesh()
  const stout = c.stout ?? 1
  const big = c.big ?? 1
  const coat = Coat.feathers + 0.2
  bird.tube([
    { y: 0.36, z: -0.255, w: 0.03, h: 0.035, top: c.belly },
    { y: 0.35, z: -0.225, w: 0.085 * stout, h: 0.095 * stout, top: c.body, side: c.body, low: c.belly },
    { y: 0.315, z: -0.1, w: 0.125 * stout, h: 0.14 * stout, top: c.body, side: c.body, low: c.belly },
    { y: 0.29, z: 0.05, w: 0.115 * stout, h: 0.12 * stout, top: c.body, side: c.body, low: c.belly },
    { y: 0.275, z: 0.19, w: 0.07, h: 0.06, top: c.body, side: c.body, low: c.belly },
    { y: 0.265, z: 0.28, w: 0.03, h: 0.018, top: c.body },
  ], { coat, sides: 11, between: 2 })
  const neck = bird.hinge([0, 0.4, -0.17], Turn.nod, Wing.neck)
  const [hx, hz, hr] = [0.505, -0.285, 0.072 * big]
  const head = bird.hinge([0, hx - 0.02, hz + 0.02], Turn.nod, Wing.head)
  const look = bird.hinge([0, hx - 0.02, hz + 0.02], Turn.yaw, Wing.look)
  const all = [1, 1, 1]
  const top = [neck, look, head]
  bird.tube([
    { y: 0.345, z: -0.165, w: 0.1 * stout, h: 0.11 * stout, top: c.body, side: c.body, low: c.belly, hold: [0.1] },
    { y: 0.42, z: -0.225, w: 0.076, h: 0.082, top: c.head, side: c.head, low: c.belly, hold: [0.55] },
    { y: 0.485, z: -0.262, w: 0.06 * big, h: 0.066 * big, top: c.head, hold: [1] },
  ], { joints: [neck], coat: c.gleam ? Coat.sheen + c.gleam : coat, sides: 9, between: 2 })
  bird.tube([
    { y: hx, z: hz + hr * 1.12, w: hr * 0.4, h: hr * 0.45, top: c.head, hold: all },
    { y: hx + 0.004, z: hz + hr * 0.45, w: hr * 0.9, h: hr * 0.94, top: c.head, hold: all },
    { y: hx + 0.002, z: hz - hr * 0.35, w: hr * 0.84, h: hr * 0.88, top: c.head, hold: all },
    { y: hx - 0.012, z: hz - hr * 1.12, w: hr * 0.42, h: hr * 0.42, top: c.head, hold: all },
  ], { joints: top, coat, sides: 9, between: 2 })
  const [bl, bd] = c.beak
  bird.tube([
    { y: hx - 0.013, z: hz - hr * 0.95, w: bd * 0.95, h: bd, top: c.bill, hold: all },
    { y: hx - 0.018, z: hz - hr * 0.95 - bl * 0.6, w: bd * 0.55, h: bd * 0.68, top: c.bill, hold: all },
    { y: hx - 0.034, z: hz - hr * 0.95 - bl, w: bd * 0.12, h: bd * 0.12, top: c.bill, hold: all },
  ], { joints: top, coat: Coat.shine + 0.4, sides: 7, between: 1 })
  eyes(bird, [hr * 0.78, hx + hr * 0.2, hz - hr * 0.52], hr * 0.17, top, c.eye)

  const [foldL, foldR] = bird.pair([0.1, 0.37, -0.16], Turn.grow, Wing.fold)
  const bar = c.bars ?? c.wing
  bird.tube([
    { x: 0.088, y: 0.37, z: -0.2, w: 0.012, h: 0.03, top: c.wing, hold: [1] },
    { x: 0.11 * stout, y: 0.335, z: -0.12, w: 0.03, h: 0.072, top: c.wing, hold: [1] },
    { x: 0.108 * stout, y: 0.314, z: 0.02, w: 0.03, h: 0.07, top: c.wing, side: bar, low: bar, hold: [1] },
    { x: 0.098 * stout, y: 0.307, z: 0.06, w: 0.028, h: 0.06, top: c.wing, hold: [1] },
    { x: 0.066, y: 0.298, z: 0.18, w: 0.02, h: 0.036, top: c.wing, side: bar, low: bar, hold: [1] },
    { x: 0.034, y: 0.29, z: 0.35, w: 0.004, h: 0.01, top: c.tail, hold: [1] },
  ], { joints: [foldR], twin: [foldL], coat, sides: 8, between: 2 })
  wings(bird, { shoulder: [0.075, 0.37, -0.12], span: 0.88, depth: [0.33, 0.32, 0.1], sweep: 0.24, top: [c.wing, c.bars ?? c.tail], under: [c.belly, c.wing], tipColor: c.tail })
  const long = c.tailLong ?? 0.3
  tail(bird, { root: [0, 0.27, 0.22], length: long, wide: 0.085, count: 7, spread: 0.6, drop: 0.08, round: 0.5, bands: [[0, c.body], [0.7, c.tail], [1, c.tail]] })
  legs(bird, { hip: [0.055, 0.2, 0.0], ankle: [0.055, 0.13, 0.025], shank: [0.055, 0.012, -0.005], color: c.feet, thigh: c.belly, thick: 0.0125, toe: 0.11 })
  return bird
}

/** A bird of prey, 1 metre from wing tip to wing tip, with the wing at y = 0. */
export function raptor(kind: 'hawk' | 'vulture'): Flesh {
  const bird = new Flesh()
  const hawk = kind === 'hawk'
  const back = hawk ? 0x5b4431 : 0x211b18
  const belly = hawk ? 0xd8c8ab : 0x1b1614
  const bib = hawk ? 0x6e4b30 : 0x1b1614
  bird.tube([
    { y: -0.004, z: -0.16, w: 0.016, h: 0.018, top: bib },
    { y: -0.008, z: -0.12, w: 0.04, h: 0.04, top: back, side: back, low: bib },
    { y: -0.01, z: -0.03, w: 0.052, h: 0.05, top: back, side: back, low: belly },
    { y: -0.008, z: 0.06, w: 0.04, h: 0.037, top: back, side: back, low: hawk ? 0x7a5a3e : belly },
    { y: 0, z: 0.14, w: 0.02, h: 0.015, top: back, side: back, low: belly },
  ], { coat: Coat.feathers + 0.3, sides: 10, between: 2 })
  const neck = bird.hinge([0, 0.002, -0.13], Turn.nod, Wing.neck)
  const look = bird.hinge([0, 0.002, -0.14], Turn.yaw, Wing.look)
  const all = [1, 1]
  const skin = hawk ? back : 0xb0483c
  const r = hawk ? 0.027 : 0.019
  bird.tube([
    { y: 0, z: -0.13, w: r * 1.2, h: r * 1.2, top: back, hold: [0.3, 0.2] },
    { y: 0.004, z: -0.158, w: r, h: r, top: skin, side: skin, low: hawk ? belly : skin, hold: all },
    { y: 0.002, z: -0.178, w: r * 0.8, h: r * 0.82, top: skin, side: skin, low: hawk ? belly : skin, hold: all },
    { y: -0.002, z: -0.192, w: r * 0.42, h: r * 0.5, top: hawk ? 0xc9a94a : 0xe5dcc8, hold: all },
    { y: -0.012, z: -0.204, w: r * 0.12, h: r * 0.24, top: hawk ? 0x2a2724 : 0xe5dcc8, hold: all },
  ], { joints: [neck, look], coat: Coat.feathers + 0.1, sides: 8, between: 1 })
  eyes(bird, [r * 0.78, 0.007, -0.177], r * 0.17, [neck, look])
  // Held shut, for a bird on a pole.
  const [foldL, foldR] = bird.pair([0.04, 0, -0.09], Turn.grow, Wing.fold)
  bird.tube([
    { x: 0.034, y: 0.008, z: -0.12, w: 0.008, h: 0.014, top: back, hold: [1] },
    { x: 0.05, y: 0, z: -0.07, w: 0.012, h: 0.034, top: back, hold: [1] },
    { x: 0.046, y: 0, z: 0.03, w: 0.011, h: 0.03, top: back, hold: [1] },
    { x: 0.022, y: 0.004, z: 0.17, w: 0.004, h: 0.01, top: back, hold: [1] },
  ], { joints: [foldR], twin: [foldL], coat: Coat.feathers + 0.3, sides: 7, between: 2 })
  // Hawks are pale below with a dark front edge. Vultures are black, with silver flight feathers.
  wings(bird, {
    shoulder: [0.035, 0.008, -0.02],
    span: 0.465,
    depth: hawk ? [0.19, 0.2, 0.13] : [0.17, 0.18, 0.13],
    sweep: hawk ? 0.035 : 0.02,
    top: [back, hawk ? 0x4a3829 : 0x2a2320],
    under: hawk ? [0xd8c09c, 0xf0e7d5] : [0x1f1a17, 0xa6a29e],
    fingers: hawk ? 5 : 6,
    tipColor: hawk ? 0x3c2f25 : 0x3a3532,
  })
  tail(bird, hawk
    ? { root: [0, 0, 0.1], length: 0.19, wide: 0.052, count: 9, spread: 0.62, drop: 0, round: 0.35, bands: [[0, back, belly], [0.25, 0xa8512c, 0xd9a988], [0.88, 0xb55a30, 0xdcae8d], [0.93, 0x33251c, 0x9a7a62], [1, 0xc79a76, 0xd9b79b]] }
    : { root: [0, 0, 0.1], length: 0.17, wide: 0.05, count: 8, spread: 0.3, drop: 0, round: 0.5, bands: [[0, back], [1, 0x2a2320, 0x5f5a56]] })
  legs(bird, { hip: [0.022, -0.035, 0.045], ankle: [0.022, -0.075, 0.045], shank: [0.022, -0.1, 0.035], color: hawk ? 0xd0ac3e : 0xb99a86, thigh: belly, thick: 0.0055, toe: 0.03 })
  return bird
}
