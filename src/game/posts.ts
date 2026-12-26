import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu'
import { Fn, attribute, float, fract, luminance, mix, smoothstep, step, texture, uniform, uv, varying, vec3, vertexColor } from 'three/tsl'
import { MeshBuilder } from './geom.ts'
import { Halos, dusk, glareMaterial } from './halos.ts'
import type { Heightfield } from './height.ts'
import { MAST_LAMP, type Lamp } from './lamps.ts'
import { gradeNight } from './materials.ts'
import { hash01 } from './math.ts'
import { UI_FONT } from './pieces.ts'
import { ENDINGS, shorten } from './streetname.ts'

/**
 * What stands along the streets. Places come from the laser scan and from the painted corners;
 * scripts/streets makes the file. Headings are whole degrees, 0 is north. A name is a row in
 * `names`, or -1.
 */
export interface PostsFile {
  names: string[]
  /** Pole x and z, the way its traffic runs, metres of arm, lanes, stop line x and z, street ahead, junction, and 1 for whoever goes second. */
  signals: number[][]
  /** x, z, the way its traffic runs, that street, street ahead. */
  stops: number[][]
  /** x, z, the way the first street runs, both streets. */
  corners: number[][]
  /** x, z, which way it leans over the road, then 1 for a downtown lantern, 2 for an arm on a wooden pole, 3 or 4 for one or two heads in a parking lot. */
  lamps: number[][]
  /** x, z, away from the road. */
  seats: number[][]
  pots: number[][]
  /** x, z, the way the street runs, and the creek under it. */
  creeks: number[][]
}

/** One approach to a junction with lights. */
export interface Signal {
  /** Middle of the stop line, and the way its traffic runs. */
  x: number
  z: number
  dx: number
  dz: number
  /** When in the cycle it turns green, 0 to 1. */
  start: number
}

/** Seconds until both streets at a junction have had their turn. */
const CYCLE = 34
const GREEN = 0.38
const AMBER = 0.46
/** People get a head start on the hand that tells them to stay put. */
const WALK = 0.2

export function lightAt(signal: Signal, time: number): 'go' | 'slow' | 'stop' {
  const t = (time / CYCLE + 1 - signal.start) % 1
  return t < GREEN ? 'go' : t < AMBER ? 'slow' : 'stop'
}

type V = [x: number, y: number, z: number]
type Place = (right: number, up: number, near: number) => V

/** Faces that share one material: painted metal, and plates with lettering. */
class Metal extends MeshBuilder {
  private quad(a: V, b: V, c: V, d: V, n: V[], color: THREE.Color): void {
    const p = [a, b, c, d]
    for (const i of [0, 1, 2, 0, 2, 3]) this.vertex(...p[i], ...n[i], 0, 0, color)
  }

  /** A post or an arm from one point to another. */
  tube(a: V, b: V, ra: number, rb: number, sides: number, color: THREE.Color): void {
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
    const u = new THREE.Vector3(Math.abs(axis.y) > 0.9 ? 1 : 0, Math.abs(axis.y) > 0.9 ? 0 : 1, 0).cross(axis).normalize()
    const v = new THREE.Vector3().crossVectors(axis, u)
    const ring = Array.from({ length: sides + 1 }, (_, i): V => {
      const t = ((i + 0.5) / sides) * Math.PI * 2
      return [u.x * Math.cos(t) + v.x * Math.sin(t), u.y * Math.cos(t) + v.y * Math.sin(t), u.z * Math.cos(t) + v.z * Math.sin(t)]
    })
    const on = (p: V, n: V, r: number): V => [p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r]
    for (let i = 0; i < sides; i++) {
      const [m, n] = [ring[i], ring[i + 1]]
      this.quad(on(a, m, ra), on(a, n, ra), on(b, n, rb), on(b, m, rb), [m, n, n, m], color)
    }
  }

  /** A box around a middle point, given half its size along each axis. */
  box(at: Place, r: number, y: number, d: number, hr: number, hy: number, hd: number, color: THREE.Color): void {
    const o = at(0, 0, 0)
    const way = (p: V): V => [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
    const face = (n: V, a: V, b: V, c: V, e: V) => this.quad(a, b, c, e, [n, n, n, n], color)
    const p = (i: number, j: number, k: number) => at(r + hr * i, y + hy * j, d + hd * k)
    face(way(at(0, 0, 1)), p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1))
    face(way(at(0, 0, -1)), p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1))
    face(way(at(1, 0, 0)), p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1))
    face(way(at(-1, 0, 0)), p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1))
    face(way(at(0, 1, 0)), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1))
    face(way(at(0, -1, 0)), p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1))
  }

  /** The hood over a lens, seen from both sides. */
  hood(at: Place, r: number, y: number, d: number, size: number, long: number, color: THREE.Color): void {
    const o = at(0, 0, 0)
    const sides = 6
    for (let i = 0; i < sides; i++) {
      const [t0, t1] = [i, i + 1].map((k) => (-0.12 + (k / sides) * 1.24) * Math.PI)
      const at2 = (t: number, out: number) => at(r + Math.cos(t) * size, y + Math.sin(t) * size, d + out)
      const way = (t: number, s: number): V => {
        const p = at(Math.cos(t) * s, Math.sin(t) * s, 0)
        return [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
      }
      this.quad(at2(t0, 0), at2(t1, 0), at2(t1, long), at2(t0, long), [way(t0, 1), way(t1, 1), way(t1, 1), way(t0, 1)], color)
      this.quad(at2(t1, 0), at2(t0, 0), at2(t0, long), at2(t1, long), [way(t1, -1), way(t0, -1), way(t0, -1), way(t1, -1)], color)
    }
  }

  /** A sheet with lettering on it, facing you. Shaped by its corners, which are given in halves of its size. */
  plate(at: Place, r: number, y: number, d: number, w: number, h: number, cell: Cell | null, color: THREE.Color, corners = SQUARE): void {
    const o = at(0, 0, 0)
    const f = at(0, 0, 1)
    const n: V = [f[0] - o[0], f[1] - o[1], f[2] - o[2]]
    const put = ([i, j]: readonly [number, number]) => {
      const u = cell ? cell.u + (cell.w * (i + 1)) / 2 : 0
      const v = cell ? cell.v + (cell.h * (1 - j)) / 2 : 0
      this.vertex(...at(r + (i * w) / 2, y + (j * h) / 2, d), ...n, u, v, color)
    }
    for (let i = 1; i < corners.length - 1; i++) for (const k of [0, i, i + 1]) put(corners[k])
  }
}

const SQUARE: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
const EIGHT: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => {
  const t = ((i + 0.5) / 4) * Math.PI
  return [Math.cos(t) / Math.cos(Math.PI / 8), Math.sin(t) / Math.cos(Math.PI / 8)] as const
})

/** Where a sign's lettering is on the sheet, 0 to 1, from its top left corner. */
interface Cell {
  u: number
  v: number
  w: number
  h: number
}

const WIDE = 1024
const TALL = 2048

/** The lettering of every sign in town, as one sheet of how much ink there is. Each sign brings its own colors. */
class Ink {
  private readonly g: CanvasRenderingContext2D
  /** The first corner stays bare, for metal without any lettering. */
  private x = 8
  private y = 0
  private row = 8

  constructor() {
    const canvas = document.createElement('canvas')
    canvas.width = WIDE
    canvas.height = TALL
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) throw new Error('Canvas unavailable')
    g.fillStyle = '#000'
    g.fillRect(0, 0, WIDE, TALL)
    g.fillStyle = g.strokeStyle = '#fff'
    g.textBaseline = 'alphabetic'
    this.g = g
  }

  cell(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Cell {
    if (this.x + w + 2 > WIDE) {
      this.x = 0
      this.y += this.row + 2
      this.row = 0
    }
    const { g, x, y } = this
    g.save()
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    g.translate(x, y)
    draw(g)
    g.restore()
    this.x += w + 2
    this.row = Math.max(this.row, h)
    return { u: x / WIDE, v: y / TALL, w: w / WIDE, h: h / TALL }
  }

  /** Pixels a line of lettering takes. */
  measure(font: string, text: string): number {
    this.g.font = font
    return this.g.measureText(text).width
  }

  texture(): THREE.DataTexture {
    const rgba = this.g.getImageData(0, 0, WIDE, TALL).data
    const one = new Uint8Array(WIDE * TALL)
    for (let i = 0; i < one.length; i++) one[i] = rgba[i * 4]
    const tex = new THREE.DataTexture(one, WIDE, TALL, THREE.RedFormat, THREE.UnsignedByteType)
    tex.generateMipmaps = true
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.anisotropy = 8
    tex.needsUpdate = true
    return tex
  }
}

/** A street name as a sign writes it: the name large, and what kind of street it is small and raised. */
function lettered(ink: Ink, name: string, h: number): { cell: Cell; aspect: number } {
  const words = shorten(name).split(' ')
  const kind = words.length > 1 && ENDINGS.has(words[words.length - 1]) ? words.pop() ?? '' : ''
  const main = words.join(' ')
  const big = `700 ${Math.round(h * 0.74)}px ${UI_FONT}`
  const small = `700 ${Math.round(h * 0.42)}px ${UI_FONT}`
  const [a, b] = [ink.measure(big, main), kind ? ink.measure(small, kind) + h * 0.14 : 0]
  const pad = h * 0.34
  const w = Math.ceil(a + b + pad * 2)
  const cell = ink.cell(w, h, (g) => {
    const line = Math.max(1, h * 0.045)
    g.lineWidth = line
    g.beginPath()
    g.roundRect(line * 1.2, line * 1.2, w - line * 2.4, h - line * 2.4, h * 0.12)
    g.stroke()
    g.font = big
    g.fillText(main, pad, h * 0.77)
    g.font = small
    g.fillText(kind, pad + a + h * 0.14, h * 0.54)
  })
  return { cell, aspect: w / h }
}

/** The name of a creek over its water, on one line or two. */
function brook(ink: Ink, name: string): Cell {
  const [w, h] = [228, 130]
  const words = name.split(' ')
  const kind = words.pop() ?? ''
  const main = words.join(' ')
  const size = Math.min(44, (44 * (w - 34)) / ink.measure(`700 44px ${UI_FONT}`, main))
  return ink.cell(w, h, (g) => {
    g.lineWidth = 4
    g.beginPath()
    g.roundRect(5, 5, w - 10, h - 10, 12)
    g.stroke()
    g.textAlign = 'center'
    g.font = `700 ${size}px ${UI_FONT}`
    g.fillText(main, w / 2, 50)
    g.font = `600 27px ${UI_FONT}`
    g.fillText(kind, w / 2, 79)
    g.lineCap = 'round'
    for (const y of [92, 104]) {
      g.beginPath()
      for (let x = 38; x <= w - 38; x += 2) g.lineTo(x, y + Math.sin((x - 38) * 0.165 + y) * 3.4)
      g.stroke()
    }
  })
}

const STEEL = new THREE.Color(0x8b918f)
const HOUSING = new THREE.Color(0x14171a)
const PLINTH = new THREE.Color(0x9b968c)
const SIGN_GREEN = new THREE.Color(0x0a6b4b)
const STOP_RED = new THREE.Color(0xb3202c)
const CREEK_BLUE = new THREE.Color(0x14506f)
const TIMBER = new THREE.Color(0x5d4128)
const TIN = new THREE.Color(0x9ba19f)

/** Axes for someone reading a sign: to their right, up, and towards them. `dx, dz` is the way they are going. */
function facing(x: number, y: number, z: number, dx: number, dz: number): Place {
  return (right, up, near) => [x - dz * right - dx * near, y + up, z + dx * right - dz * near]
}

const bearing = (degrees: number): [number, number] => [Math.sin((degrees * Math.PI) / 180), -Math.cos((degrees * Math.PI) / 180)]

/** Colored discs and figures behind the hoods. Which one is lit is worked out on the graphics card. */
class Lenses {
  private readonly pos: number[] = []
  private readonly col: number[] = []
  private readonly lamp: number[] = []
  /** Middle, color, the way it faces and its place in the cycle, for every lens of a traffic light. */
  readonly round: number[] = []

  private fan(at: Place, d: number, shape: (readonly [number, number])[], color: THREE.Color, start: number, which: number): void {
    for (let i = 1; i < shape.length - 1; i++) {
      for (const k of [0, i, i + 1]) {
        this.pos.push(...at(shape[k][0], shape[k][1], d))
        this.col.push(color.r, color.g, color.b)
        this.lamp.push(start, which)
      }
    }
  }

  disc(at: Place, r: number, y: number, d: number, size: number, color: THREE.Color, start: number, which: number): void {
    this.fan(at, d, Array.from({ length: 10 }, (_, i) => [r + Math.cos((i / 5) * Math.PI) * size, y + Math.sin((i / 5) * Math.PI) * size] as const), color, start, which)
    if (which > 2) return
    const [x, high, z] = at(r, y, d + 0.05)
    const [fx, , fz] = at(r, y, d + 1.05)
    this.round.push(x, high, z, color.r, color.g, color.b, fx - x, fz - z, start, which)
  }

  /** What there is to see of them from down the road at night. */
  glare(): Halos {
    const { round } = this
    const n = round.length / 10
    const halos = new Halos(n, signalGlare())
    const aim = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const [x, y, z, r, g, b, ...rest] = round.slice(i * 10, i * 10 + 10)
      halos.put(x, y, z, 0.62, r * 1.1, g * 1.1, b * 1.1)
      aim.set(rest, i * 4)
    }
    halos.mesh.geometry.setAttribute('aim', new THREE.InstancedBufferAttribute(aim, 4))
    halos.send()
    return halos
  }

  /** Every lens that is lit, for whoever it faces at `eye`. */
  shining(time: number, eye: THREE.Vector3, reach: number, use: (x: number, y: number, z: number, r: number, g: number, b: number) => void): void {
    const { round } = this
    for (let k = 0; k < round.length; k += 10) {
      const [dx, dz] = [eye.x - round[k], eye.z - round[k + 2]]
      if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue
      const t = (time / CYCLE + 1 - round[k + 8]) % 1
      if (round[k + 9] !== (t < GREEN ? 2 : t < AMBER ? 1 : 0)) continue
      const facing = (dx * round[k + 6] + dz * round[k + 7]) / Math.hypot(dx, dz)
      const power = Math.min(1, Math.max(0, (facing - 0.1) * 2.5)) * 22
      if (power > 0) use(round[k], round[k + 1], round[k + 2], round[k + 3] * power, round[k + 4] * power, round[k + 5] * power)
    }
  }

  /** The hand and the walking figure share one window. */
  figure(at: Place, r: number, y: number, d: number, start: number): void {
    const bar = (x0: number, y0: number, x1: number, y1: number, w: number, color: THREE.Color, which: number) => {
      const len = Math.hypot(x1 - x0, y1 - y0)
      const [nx, ny] = [(-(y1 - y0) / len) * w, ((x1 - x0) / len) * w]
      const side = [[x0 - nx, y0 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny], [x0 + nx, y0 + ny]] as const
      this.fan(at, d, side.map(([i, j]) => [r + i, y + j] as const), color, start, which)
    }
    bar(-0.045, -0.1, -0.045, 0.02, 0.055, HAND, 3)
    for (let i = 0; i < 4; i++) bar(-0.085 + i * 0.028, 0.02, -0.088 + i * 0.03, 0.095 + (i === 1 || i === 2 ? 0.02 : 0), 0.011, HAND, 3)
    bar(0.01, -0.05, 0.045, 0.0, 0.012, HAND, 3)
    this.disc(at, r + 0.005, y + 0.098, d, 0.021, FIGURE, start, 4)
    bar(0.0, 0.068, -0.006, -0.012, 0.022, FIGURE, 4)
    bar(-0.004, -0.01, 0.04, -0.1, 0.013, FIGURE, 4)
    bar(-0.006, -0.01, -0.05, -0.1, 0.013, FIGURE, 4)
    bar(0.004, 0.06, 0.05, 0.005, 0.01, FIGURE, 4)
    bar(-0.004, 0.06, -0.045, 0.0, 0.01, FIGURE, 4)
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(this.pos.length), 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    geo.setAttribute('aLamp', new THREE.Float32BufferAttribute(this.lamp, 2))
    return new THREE.Mesh(geo, material)
  }
}

const RED = new THREE.Color(0xff2414)
const YELLOW = new THREE.Color(0xffa414)
const GO = new THREE.Color(0x12e893)
const HAND = new THREE.Color(0xff6a1c)
const FIGURE = new THREE.Color(0xf2f4ff)

const clock = uniform(0)

/** 1 while a lens is lit. Each knows its place in the cycle, so nothing has to be told when a light changes. */
const litNow = (lamp: Node<'vec2'>) =>
  Fn(() => {
    const t = fract(clock.div(CYCLE).add(1).sub(lamp.x))
    const go = step(t, GREEN)
    const stop = step(AMBER, t)
    const walk = step(t, WALK)
    // The hand blinks once a second for whoever is still crossing.
    const hand = walk.oneMinus().mul(stop.max(step(0.5, fract(clock))))
    const is = (which: number) => step(which - 0.5, lamp.y).mul(step(lamp.y, which + 0.5))
    return is(0).mul(stop).add(is(1).mul(go.oneMinus().mul(stop.oneMinus()))).add(is(2).mul(go)).add(is(3).mul(hand)).add(is(4).mul(walk))
  })()

function lensMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial()
  mat.colorNode = vertexColor().rgb.mul(mix(float(0.035), float(1.7), varying(litNow(attribute<'vec2'>('aLamp', 'vec2'))))) as never
  return mat
}

/** Glare after dark, for whoever the signal faces. */
function signalGlare() {
  const aim = attribute<'vec4'>('aim', 'vec4')
  return glareMaterial(({ eye }) => smoothstep(0.1, 0.6, eye.xz.dot(aim.xy)).mul(litNow(aim.zw)).mul(dusk))
}

function metalMaterial(sheet: THREE.Texture): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0 })
  const paint = vertexColor().rgb
  // White on a dark sign, black on a pale one.
  const letters = mix(vec3(0.86), vec3(0.012), step(0.42, luminance(paint)))
  const face = mix(paint, letters, texture(sheet, uv()).r)
  mat.colorNode = face as never
  // Road signs throw light back, so they stay readable after dark.
  mat.emissiveNode = face.mul(gradeNight).mul(0.07) as never
  return mat
}

const ARM_Y = 5.6

/** Signals, stop signs and street names, and what else needs to know where the posts are. */
export class Posts {
  readonly root = new THREE.Group()
  readonly signals: Signal[] = []
  readonly lenses = new Lenses()
  halos: Halos | null = null
  /** The signs at the creeks. */
  brooks: THREE.Object3D | null = null
  /** Every street lamp, with the ones on top of signal poles. */
  readonly lamps: Lamp[]
  /** Where traffic stops for a sign, and the way it is going. */
  readonly stops: { x: number; z: number; dx: number; dz: number }[]
  private readonly cells = new Map<string, { x: number; z: number; y: number; r: number }[]>()

  constructor(file: PostsFile, height: Heightfield) {
    this.lamps = file.lamps.map(([x, z, h, kind]) => ({ x, z, heading: (h * Math.PI) / 180, acorn: kind === 1, hung: kind === 2, heads: kind > 2 ? kind - 2 : 0 }))
    this.stops = file.stops.map(([x, z, h]) => {
      const [dx, dz] = bearing(h)
      return { x, z, dx, dz }
    })
    for (const [x, z, h, , , bx, bz, , junction, second] of file.signals) {
      const [dx, dz] = bearing(h)
      this.signals.push({ x: bx, z: bz, dx, dz, start: (hash01(junction * 13 + 5) + second * 0.5) % 1 })
      this.stand(x, z, height, 0.17)
    }
    for (const lamp of this.lamps) if (!lamp.hung) this.stand(lamp.x, lamp.z, height, lamp.heads ? 0.27 : lamp.acorn ? 0.13 : 0.11)
    for (const [i, [x, z, h, , lanes]] of file.signals.entries()) {
      if (lanes < 2 || file.signals.slice(0, i).some((s) => s[0] === x && s[1] === z)) continue
      this.lamps.push({ x, z, heading: ((h - 90) * Math.PI) / 180, mast: true })
    }
  }

  private stand(x: number, z: number, height: Heightfield, r: number): void {
    const key = `${Math.floor(x / 32)},${Math.floor(z / 32)}`
    const list = this.cells.get(key) ?? []
    list.push({ x, z, y: height.top(x, z), r })
    this.cells.set(key, list)
  }

  /** Poles solid enough to stop someone, near a spot. */
  *near(x: number, z: number, reach: number): Iterable<{ x: number; z: number; y: number; r: number }> {
    const far = reach + 0.2
    for (let j = Math.floor((z - far) / 32); j <= Math.floor((z + far) / 32); j++) {
      for (let i = Math.floor((x - far) / 32); i <= Math.floor((x + far) / 32); i++) {
        for (const pole of this.cells.get(`${i},${j}`) ?? []) if (Math.abs(pole.x - x) < far && Math.abs(pole.z - z) < far) yield pole
      }
    }
  }

  /** Time as the traffic knows it. */
  tick(time: number): void {
    clock.value = time
  }

  /** Put it all up. A step at a time, since the lettering takes a while. */
  *build(file: PostsFile, height: Heightfield): Generator<void> {
    const ink = new Ink()
    const cells = new Map<string, { cell: Cell; aspect: number }>()
    const name = (id: number, h: number) => {
      const key = `${id},${h}`
      let made = cells.get(key)
      if (!made) cells.set(key, (made = lettered(ink, file.names[id], h)))
      return made
    }
    const signs = new Metal()
    let n = 0
    const halt = ink.cell(120, 120, (g) => {
      g.lineWidth = 5
      g.beginPath()
      for (const [i, j] of EIGHT) g.lineTo(60 + i * 54, 60 - j * 54)
      g.closePath()
      g.stroke()
      // Sign lettering is narrower than ours.
      g.font = `700 52px ${UI_FONT}`
      g.textAlign = 'center'
      g.translate(60, 79)
      g.scale(0.74, 1)
      g.fillText('STOP', 0, 0)
    })
    /** Two name plates crossed on top of a post, each lying along its own street. */
    const names = (x: number, y: number, z: number, h: number, own: number, other: number) => {
      const [dx, dz] = bearing(h)
      for (const [id, wx, wz, up] of [[other, dx, dz, 0], [own, -dz, dx, 0.215]] as const) {
        if (id < 0) continue
        const { cell, aspect } = name(id, 28)
        for (const s of [1, -1]) signs.plate(facing(x, y + up, z, wx * s, wz * s), 0, 0, 0.012, 0.2 * aspect, 0.2, cell, SIGN_GREEN)
      }
    }
    for (const [x, z, h, own, other] of file.stops) {
      const [dx, dz] = bearing(h)
      const y = height.top(x, z)
      const at = facing(x, y, z, dx, dz)
      signs.tube(at(0, -0.1, 0), at(0, 3.28, 0), 0.034, 0.034, 4, TIN)
      signs.plate(at, 0, 2.42, 0.04, 0.762, 0.762, halt, STOP_RED, EIGHT)
      signs.plate(facing(x, y, z, -dx, -dz), 0, 2.42, -0.036, 0.762, 0.762, null, TIN, EIGHT)
      names(x, y + 2.94, z, h, own, other)
      if (++n % 60 === 0) yield
    }
    for (const [x, z, h, own, other] of file.corners) {
      const y = height.top(x, z)
      signs.tube([x, y - 0.1, z], [x, y + 2.86, z], 0.034, 0.034, 4, TIN)
      names(x, y + 2.52, z, h, own, other)
      if (++n % 60 === 0) yield
    }
    yield
    const brooks = new Metal()
    const creeks = new Map<number, Cell>()
    for (const [x, z, h, id] of file.creeks) {
      const [dx, dz] = bearing(h)
      const y = height.top(x, z)
      const at = facing(x, y, z, dx, dz)
      let cell = creeks.get(id)
      if (!cell) creeks.set(id, (cell = brook(ink, file.names[id])))
      brooks.box(at, 0, 0.8, 0, 0.05, 0.95, 0.05, TIMBER)
      brooks.box(at, 0, 1.42, 0, 0.43, 0.26, 0.062, TIMBER)
      for (const s of [1, -1]) brooks.plate(facing(x, y, z, dx * s, dz * s), 0, 1.42, 0.066, 0.8, 0.456, cell, CREEK_BLUE)
    }
    yield
    const { lenses } = this
    const junctions = new Map<number, Metal>()
    const poles = new Set<string>()
    for (const [i, row] of file.signals.entries()) {
      const [x, z, h, reach, lanes, , , ahead, junction] = row
      let metal = junctions.get(junction)
      if (!metal) junctions.set(junction, (metal = new Metal()))
      const [dx, dz] = bearing(h)
      const id = `${x},${z}`
      const first = !poles.has(id)
      poles.add(id)
      this.signal(metal, lenses, facing(x, height.top(x, z), z, dx, dz), reach, lanes, this.signals[i].start, first, ahead < 0 ? null : name(ahead, 50))
      if (i % 16 === 15) yield
    }
    yield
    const material = metalMaterial(ink.texture())
    yield
    const add = (metal: Metal, label: string, shadow: boolean) => {
      const geo = metal.geometry()
      if (!geo) return null
      const mesh = new THREE.Mesh(geo, material)
      mesh.name = label
      mesh.castShadow = shadow
      mesh.receiveShadow = true
      this.root.add(mesh)
      return mesh
    }
    add(signs, 'street-signs', false)
    this.brooks = add(brooks, 'creek-signs', false)
    for (const metal of junctions.values()) add(metal, 'signals', true)
    const lamps = lenses.mesh(lensMaterial())
    lamps.name = 'signal-lamps'
    this.halos = lenses.glare()
    this.root.add(lamps, this.halos.mesh)
  }

  private signal(metal: Metal, lenses: Lenses, at: Place, reach: number, lanes: number, start: number, first: boolean, name: { cell: Cell; aspect: number } | null): void {
    const armY = (s: number) => ARM_Y + Math.min(1, s / 9) * 0.42
    const high = lanes > 1
    if (first) {
      metal.tube(at(0, -0.2, 0), at(0, 0.16, 0), 0.36, 0.34, 10, PLINTH)
      metal.tube(at(0, 0.1, 0), at(0, ARM_Y + 0.3, 0), 0.155, 0.115, 10, STEEL)
      if (high) {
        metal.tube(at(0, ARM_Y + 0.3, 0), at(0, MAST_LAMP.y - 0.25, 0), 0.085, 0.06, 8, STEEL)
        metal.tube(at(0, MAST_LAMP.y - 0.35, 0), at(-MAST_LAMP.reach + 0.3, MAST_LAMP.y, 0), 0.04, 0.03, 6, STEEL)
        metal.box(at, -MAST_LAMP.reach, MAST_LAMP.y, 0, 0.34, 0.05, 0.14, STEEL)
      }
    }
    metal.tube(at(0, ARM_Y, 0), at(-reach, armY(reach), 0), 0.085, 0.045, 8, STEEL)
    const head = (s: number, y: number, d: number) => {
      metal.box(at, s, y, d + 0.02, 0.17, 0.53, 0.1, HOUSING)
      metal.box(at, s, y, d + 0.11, 0.29, 0.66, 0.008, HOUSING)
      for (const [k, color] of [RED, YELLOW, GO].entries()) {
        metal.hood(at, s, y + 0.345 * (1 - k), d + 0.12, 0.15, 0.24, HOUSING)
        lenses.disc(at, s, y + 0.345 * (1 - k), d + 0.124, 0.137, color, start, k)
      }
    }
    // One over each lane from the far end in, and one on the pole for whoever is close.
    const room = reach - 0.25
    let over = Math.min(lanes, 3)
    while (over > 1 && (room - 1.2) / over < 1.6) over--
    const gap = Math.min(3.4, (room - 1.2) / over)
    for (let i = 0; i < over; i++) head(-(room - i * gap), armY(room - i * gap), 0.08)
    head(-0.02, 3.35, 0.24)
    const people = (to: Place, begin: number) => {
      metal.box(to, 0, 2.5, 0.27, 0.19, 0.19, 0.1, HOUSING)
      lenses.figure(to, 0, 2.5, 0.375, begin)
    }
    people(at, start)
    // And one for those crossing in front of this traffic, who go with the other street.
    people((right, up, near) => at(-near, up, right), (start + 0.5) % 1)
    if (name) {
      const h = 0.44
      const free = room - (over - 1) * gap - 0.85
      const w = Math.min(h * name.aspect, Math.max(1.5, free))
      metal.plate(at, -0.55 - w / 2, armY(0.55 + w / 2) + 0.02, 0.1, w, w / name.aspect, name.cell, SIGN_GREEN)
      metal.plate((right, up, near) => at(-right, up, -near), 0.55 + w / 2, armY(0.55 + w / 2) + 0.02, -0.095, w, w / name.aspect, null, TIN)
    }
  }
}
