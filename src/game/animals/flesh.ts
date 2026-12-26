import { BufferGeometry, Color, InterleavedBuffer, InterleavedBufferAttribute, Vector3, Vector4 } from 'three'

/*
 * Bodies made of rounded tubes and thin sheets, with hinges in them. Every animal faces north, stands
 * on y = 0 and is measured in metres, so its right side is at x > 0. How far each hinge is turned
 * comes from the animal's pose, sixteen numbers of its own. See herd.ts for the drawing.
 */

/** What a hinge does. A positive nod lifts what is ahead of it, a yaw turns it left, a roll lifts what is on the right. */
export const Turn = { nod: 0, yaw: 1, roll: 2, grow: 3 } as const
export type TurnKind = (typeof Turn)[keyof typeof Turn]

/** Kinds of coat. The fraction added to one says how strongly it shows. */
export const Coat = { plain: 0, feathers: 1, bars: 2, fur: 3, shine: 4, sheen: 5 } as const

export type Vec = readonly [x: number, y: number, z: number]
/** Which hinge something hangs from. */
export type Joint = number
/** Up to three hinges, the one nearest the body first, each with how far it is followed, usually 0 to 1. */
export type Holds = readonly (readonly [joint: Joint, much: number])[]

export interface Ring {
  /** Its middle. */
  x?: number
  y: number
  z: number
  /** Half its width and half its height. */
  w: number
  h: number
  /** Colors of the back, the flank and the belly. Each is the one before unless given. */
  top: number
  side?: number
  low?: number
  /** How far this ring follows each of the tube's hinges. */
  hold?: readonly number[]
  /** How far its shading melts into the body it grows from, 0 to 1. */
  meld?: number
}

/** The body around the root of a leg or a neck: the height of its middle, and half its width and height. */
export type Trunk = readonly [y: number, w: number, h: number]

interface Way {
  /** From the one nearest the body outward, at most three. */
  joints?: readonly Joint[]
  coat?: number
  sides?: number
  /** Rings put in between two that are given. */
  between?: number
  /** Mirror it to the other side of the body, on these hinges instead. */
  twin?: readonly Joint[]
  trunk?: Trunk
}

export interface Spot {
  at: Vec
  top: number
  under?: number
  hold?: readonly number[]
}

/** Numbers per corner: place, normal, color and coat, then along and around, hinges, and how far it follows each. */
const LAYOUT = [['position', 3], ['normal', 3], ['tone', 4], ['along', 2], ['joint', 3], ['hold', 3]] as const
const CORNER = 18
/** Where the hinges are in it. */
const JOINT = 12

const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** A smooth curve through four values. */
const curve = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))

const paint = new Color()
const rgb = (hex: number): Vec => [paint.setHex(hex).r, paint.g, paint.b]

interface Slice {
  at: Vector3
  w: number
  h: number
  colors: [Vec, Vec, Vec]
  hold: number[]
  meld: number
}

export class Flesh {
  /** Where each hinge is, and in the last number what it does and which part of the pose drives it. */
  readonly hinges: Vector4[] = []
  private readonly data: number[] = []
  private readonly index: number[] = []
  /** Set while a mirrored copy is made. */
  private flip = 1
  /** Made with few corners, to be seen from afar. */
  private readonly lite: boolean

  constructor(lite = false) {
    this.lite = lite
  }

  hinge(at: Vec, turn: TurnKind, pose: number): Joint {
    this.hinges.push(new Vector4(...at, turn * 16 + pose))
    return this.hinges.length - 1
  }

  /** The same hinge on the left and on the right. The left one takes the first number, the right one the second. */
  pair(at: Vec, turn: TurnKind, left: number, right = left): [Joint, Joint] {
    return [this.hinge([-at[0], at[1], at[2]], turn, left), this.hinge(at, turn, right)]
  }

  private corner(at: Vector3, normal: Vector3, color: Vec, coat: number, u: number, v: number, joints: readonly Joint[], hold: readonly number[]): number {
    const n = this.data.length / CORNER
    const { flip } = this
    this.data.push(at.x * flip, at.y, at.z, normal.x * flip, normal.y, normal.z, ...color, coat, u, v)
    for (let k = 0; k < 3; k++) this.data.push(joints[k] ?? 0)
    for (let k = 0; k < 3; k++) this.data.push(joints[k] === undefined ? 0 : this.sign(joints[k]) * (hold[k] ?? 0))
    return n
  }

  /** On a mirrored copy, rolling and looking aside go the other way. */
  private sign(joint: Joint): number {
    const turn = Math.floor(this.hinges[joint].w / 16)
    return this.flip < 0 && (turn === Turn.yaw || turn === Turn.roll) ? -1 : 1
  }

  private face(a: number, b: number, c: number): void {
    if (this.flip > 0) this.index.push(a, b, c)
    else this.index.push(a, c, b)
  }

  private twice(twin: readonly Joint[] | undefined, joints: readonly Joint[], make: (joints: readonly Joint[]) => void): this {
    make(joints)
    if (twin) {
      this.flip = -1
      make(twin)
      this.flip = 1
    }
    return this
  }

  /** A tube through some rings, rounded off at both ends. */
  tube(rings: readonly Ring[], { joints = [], twin, trunk, coat = 0, sides: around = 10, between = 2 }: Way = {}): this {
    const sides = this.lite ? Math.max(5, Math.round(around * 0.55)) : around
    const slices = smooth(rings, this.lite ? 0 : between, joints.length)
    const [head, foot] = [rings[0], rings[rings.length - 1]]
    // Keeps the back on top, whether the tube runs forward or back.
    const right = foot.z - head.z > Math.abs(foot.y - head.y) * 0.5 ? -1 : 1
    const points = slices.map(({ at, w, h }, i) => {
      const [a, b] = [slices[Math.max(0, i - 1)].at, slices[Math.min(slices.length - 1, i + 1)].at]
      const along = new Vector3().subVectors(b, a).normalize()
      // Across the animal, unless the tube itself runs across.
      const across = Math.abs(along.x) > 0.92 ? new Vector3(0, 0, along.x > 0 ? 1 : -1) : new Vector3(right, 0, 0)
      across.addScaledVector(along, -across.dot(along)).normalize()
      const up = new Vector3().crossVectors(across, along)
      return Array.from({ length: sides + 1 }, (_, k) => {
        const turn = (k / sides) * Math.PI * 2
        return at.clone().addScaledVector(across, Math.cos(turn) * w).addScaledVector(up, Math.sin(turn) * h)
      })
    })
    /** Straight out of either end. */
    const out = (i: number) => new Vector3().subVectors(slices[i].at, slices[i ? i - 1 : 1].at).normalize()
    return this.twice(twin, joints, (on) => {
      let far = 0
      const rows = slices.map((slice, i) => {
        if (i) far += slice.at.distanceTo(slices[i - 1].at)
        const [before, after] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]]
        const girth = Math.PI * (slice.w + slice.h)
        return points[i].map((at, k) => {
          const k0 = k === 0 ? sides - 1 : k - 1
          const k1 = k === sides ? 1 : k + 1
          const normal = new Vector3().subVectors(after[k], before[k]).cross(new Vector3().subVectors(points[i][k1], points[i][k0]))
          if (normal.lengthSq() < 1e-14) normal.subVectors(at, slice.at)
          normal.normalize()
          if (i === 0 || i === slices.length - 1) normal.lerp(out(i), 0.5).normalize()
          if (trunk && slice.meld > 0) {
            const [y, w, h] = trunk
            normal.lerp(new Vector3(at.x / (w * w), (at.y - y) / (h * h), 0).normalize(), slice.meld).normalize()
          }
          const lift = Math.sin((k / sides) * Math.PI * 2)
          const [top, side, low] = slice.colors
          const share = Math.min(1, Math.abs(lift) * 1.25) ** 1.4
          const to = lift > 0 ? top : low
          const color: Vec = [mix(side[0], to[0], share), mix(side[1], to[1], share), mix(side[2], to[2], share)]
          return this.corner(at, normal, color, coat, (k / sides) * girth, far, on, slice.hold)
        })
      })
      for (let i = 0; i + 1 < rows.length; i++) {
        for (let k = 0; k < sides; k++) {
          const [a, b, c, d] = [rows[i][k], rows[i][k + 1], rows[i + 1][k], rows[i + 1][k + 1]]
          this.face(a, c, b)
          this.face(c, d, b)
        }
      }
      for (const [i, first] of [[0, true], [rows.length - 1, false]] as const) {
        const { at, w, h, colors, hold } = slices[i]
        const normal = out(i)
        const tip = this.corner(at.clone().addScaledVector(normal, Math.min(w, h) * 0.35), normal, colors[1], coat, 0, i ? far : 0, on, hold)
        for (let k = 0; k < sides; k++) this.face(tip, rows[i][first ? k : k + 1], rows[i][first ? k + 1 : k])
      }
    })
  }

  /** A thin sheet with two faces: a wing, a feather, an ear. Rows run outward, points in a row from front to back. */
  sheet(rows: readonly (readonly Spot[])[], { joints = [], twin, coat = 0 }: Omit<Way, 'sides' | 'between' | 'trunk'> = {}): this {
    const spot = rows.map((row) => row.map(({ at }) => new Vector3(...at)))
    return this.twice(twin, joints, (on) => {
      for (const face of [1, -1]) {
        const ids = rows.map((row, i) => row.map(({ hold = [], top, under = top }, k) => {
          const out = spot[Math.min(rows.length - 1, i + 1)][k].clone().sub(spot[Math.max(0, i - 1)][k])
          const back = spot[i][Math.min(row.length - 1, k + 1)].clone().sub(spot[i][Math.max(0, k - 1)])
          const normal = back.cross(out).multiplyScalar(face)
          if (normal.lengthSq() < 1e-14) normal.set(0, face, 0)
          return this.corner(spot[i][k], normal.normalize(), rgb(face > 0 ? top : under), coat, spot[i][k].distanceTo(spot[i][0]), spot[i][k].distanceTo(spot[0][k]), on, hold)
        }))
        for (let i = 0; i + 1 < rows.length; i++) {
          for (let k = 0; k + 1 < rows[i].length; k++) {
            const [a, b, c, d] = [ids[i][k], ids[i][k + 1], ids[i + 1][k], ids[i + 1][k + 1]]
            if (face > 0) {
              this.face(a, b, c)
              this.face(c, b, d)
            } else {
              this.face(a, c, b)
              this.face(c, d, b)
            }
          }
        }
      }
    })
  }

  /** The finished body, whose hinges start at `first` in the table they are kept in. */
  done(first = 0): BufferGeometry {
    const geometry = new BufferGeometry()
    const data = new Float32Array(this.data)
    if (first) for (let i = JOINT; i < data.length; i += CORNER) for (let k = 0; k < 3; k++) data[i + k] += first
    // One buffer for everything about a corner, because WebGPU only takes eight per draw.
    const buffer = new InterleavedBuffer(data, CORNER)
    let at = 0
    for (const [name, size] of LAYOUT) {
      geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, at))
      at += size
    }
    geometry.setIndex(this.index)
    return geometry
  }
}

/** Rings in between, along a smooth curve through the ones given. */
function smooth(rings: readonly Ring[], between: number, joints: number): Slice[] {
  const slices: Slice[] = []
  const keys = rings.map(({ x = 0, y, z, w, h, top, side = top, low = side, hold = [], meld = 0 }) => ({ n: [x, y, z, w, h, meld], colors: [rgb(top), rgb(side), rgb(low)] as [Vec, Vec, Vec], hold: Array.from({ length: joints }, (_, k) => hold[k] ?? 0) }))
  for (let i = 0; i < keys.length; i++) {
    const [a, b, c, d] = [keys[Math.max(0, i - 1)], keys[i], keys[Math.min(keys.length - 1, i + 1)], keys[Math.min(keys.length - 1, i + 2)]]
    for (let k = 0; k <= (i + 1 < keys.length ? between : 0); k++) {
      const t = k / (between + 1)
      const n = b.n.map((_, j) => curve(a.n[j], b.n[j], c.n[j], d.n[j], t))
      const blend = (p: Vec, q: Vec): Vec => [mix(p[0], q[0], t), mix(p[1], q[1], t), mix(p[2], q[2], t)]
      slices.push({
        at: new Vector3(n[0], n[1], n[2]),
        w: Math.max(0.0008, n[3]),
        h: Math.max(0.0008, n[4]),
        colors: [blend(b.colors[0], c.colors[0]), blend(b.colors[1], c.colors[1]), blend(b.colors[2], c.colors[2])],
        hold: b.hold.map((v, j) => mix(v, c.hold[j], t)),
        meld: mix(b.n[5], c.n[5], t),
      })
    }
  }
  return slices
}
