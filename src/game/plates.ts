import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { luminance, mix, step, texture, uv, vec3, vertexColor } from 'three/tsl'
import { MeshBuilder } from './geom.ts'
import { gradeNight } from './materials.ts'

/** What road signs are made of: posts, plates, and one sheet with all their lettering. */

export const STEEL = new THREE.Color(0x8b918f)
export const PLINTH = new THREE.Color(0x9b968c)
export const TIN = new THREE.Color(0x9ba19f)
export const SIGN_GREEN = new THREE.Color(0x0a6b4b)

export type V = [x: number, y: number, z: number]
/** From metres on a sign to a place in town. */
export type Place = (right: number, up: number, near: number) => V

/** Axes for someone reading a sign: to their right, up, and towards them. `dx, dz` is the way they are going. */
export function facing(x: number, y: number, z: number, dx: number, dz: number): Place {
  return (right, up, near) => [x - dz * right - dx * near, y + up, z + dx * right - dz * near]
}

/** The way a heading in degrees points, 0 being north. */
export const bearing = (degrees: number): [number, number] => [Math.sin((degrees * Math.PI) / 180), -Math.cos((degrees * Math.PI) / 180)]

/** Faces that share one material: painted metal, and plates with lettering. */
export class Metal extends MeshBuilder {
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
export const EIGHT: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => {
  const t = ((i + 0.5) / 4) * Math.PI
  return [Math.cos(t) / Math.cos(Math.PI / 8), Math.sin(t) / Math.cos(Math.PI / 8)] as const
})

/** Where a sign's lettering is on the sheet, 0 to 1, from its top left corner. */
export interface Cell {
  u: number
  v: number
  w: number
  h: number
}

const WIDE = 1024

/** The lettering of many signs, as one sheet of how much ink there is. Each sign brings its own colors. */
export class Ink {
  private readonly g: CanvasRenderingContext2D
  private readonly tall: number
  /** The first corner stays bare, for metal without any lettering. */
  private x = 8
  private y = 0
  private row = 8

  constructor(tall: number) {
    this.tall = tall
    const canvas = document.createElement('canvas')
    canvas.width = WIDE
    canvas.height = tall
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) throw new Error('Canvas unavailable')
    g.fillStyle = '#000'
    g.fillRect(0, 0, WIDE, tall)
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
    return { u: x / WIDE, v: y / this.tall, w: w / WIDE, h: h / this.tall }
  }

  /** Pixels a line of lettering takes. */
  measure(font: string, text: string): number {
    this.g.font = font
    return this.g.measureText(text).width
  }

  texture(): THREE.DataTexture {
    const rgba = this.g.getImageData(0, 0, WIDE, this.tall).data
    const one = new Uint8Array(WIDE * this.tall)
    for (let i = 0; i < one.length; i++) one[i] = rgba[i * 4]
    const tex = new THREE.DataTexture(one, WIDE, this.tall, THREE.RedFormat, THREE.UnsignedByteType)
    tex.generateMipmaps = true
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.anisotropy = 8
    tex.needsUpdate = true
    return tex
  }
}

/** Paint and lettering in one. The lettering is white on a dark sign and black on a pale one. */
export function metalMaterial(sheet: THREE.Texture): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0 })
  const paint = vertexColor().rgb
  const letters = mix(vec3(0.86), vec3(0.012), step(0.42, luminance(paint)))
  const face = mix(paint, letters, texture(sheet, uv()).r)
  mat.colorNode = face as never
  // Road signs throw light back, so they stay readable after dark.
  mat.emissiveNode = face.mul(gradeNight).mul(0.07) as never
  return mat
}
