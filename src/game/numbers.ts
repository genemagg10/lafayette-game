import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, LinearMipmapLinearFilter, Mesh, Vector3, type Material, type Matrix4 } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { mix, texture, uv, vec3, vertexColor } from 'three/tsl'
import { gradeNight } from './materials.ts'
import { UI_FONT } from './pieces.ts'

/** House numbers on one street: number, x and z of each, one after the other. */
export interface Doors {
  street: string
  at: number[]
}

let asked: Promise<Doors[]> | null = null

/** Every house number in town. Contra Costa County publishes them; scripts/map packs them. */
export function loadDoors(base: string): Promise<Doors[]> {
  asked ??= fetch(`${base}data/addresses.json`)
    .then((res) => res.json() as Promise<Record<string, number[]>>)
    // Each row is the step from the one before, in metres.
    .then((raw) => Object.entries(raw).map(([street, steps]) => {
      const at: number[] = []
      let [n, x, z] = [0, 0, 0]
      for (let i = 0; i < steps.length; i += 3) at.push((n += steps[i]), (x += steps[i + 1]), (z += steps[i + 2]))
      return { street, at }
    }))
  asked.catch(() => (asked = null))
  return asked
}

const CELL_W = 46
const CELL_H = 64

let shared: Material | null = null

/** One material for every number in town: the digits from one sheet, on whatever color the plate is. */
function plateMaterial(): Material {
  if (shared) return shared
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = CELL_H
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.fillStyle = '#000'
  g.fillRect(0, 0, 512, CELL_H)
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.font = `700 60px ${UI_FONT}`
  for (let i = 0; i < 10; i++) g.fillText(String(i), (i + 0.5) * CELL_W, 53)
  const map = new CanvasTexture(canvas)
  map.minFilter = LinearMipmapLinearFilter
  map.anisotropy = 8
  const mat = new MeshStandardNodeMaterial({ roughness: 0.45 })
  const plate = vertexColor().rgb
  const face = mix(plate, vec3(0.9, 0.92, 0.88), texture(map, uv()).r)
  mat.colorNode = face as never
  // They throw light back, so the fire crew can find the house.
  mat.emissiveNode = face.mul(gradeNight).mul(0.09) as never
  return (shared = mat)
}

/** House numbers on their way to one mesh. */
export class Plates {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly uv: number[] = []
  private readonly col: number[] = []
  private readonly index: number[] = []

  private quad(place: Matrix4, x0: number, x1: number, y0: number, y1: number, u0: number, u1: number, v0: number, v1: number, color: Color): void {
    const first = this.pos.length / 3
    const n = new Vector3(0, 0, 1).transformDirection(place)
    const p = new Vector3()
    for (const [x, y, u, v] of [[x0, y0, u0, v0], [x1, y0, u1, v0], [x1, y1, u1, v1], [x0, y1, u0, v1]]) {
      p.set(x, y, 0).applyMatrix4(place)
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(n.x, n.y, n.z)
      this.uv.push(u, v)
      this.col.push(color.r, color.g, color.b)
    }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }

  /** A plate `h` metres high around the middle of `place`, which it faces along +z. */
  add(text: string, place: Matrix4, h: number, color: Color): void {
    const w = (h * 0.86 * CELL_W) / CELL_H
    const half = (w * text.length) / 2
    const bare = 0.998
    // Its margin takes the empty end of the sheet.
    for (const [x0, x1, y0, y1] of [[-half - h * 0.16, -half, -h / 2, h / 2], [half, half + h * 0.16, -h / 2, h / 2], [-half, half, h * 0.43, h / 2], [-half, half, -h / 2, -h * 0.43]]) this.quad(place, x0, x1, y0, y1, bare, bare, 0.5, 0.5, color)
    for (let i = 0; i < text.length; i++) {
      const d = Number(text[i])
      this.quad(place, -half + i * w, -half + (i + 1) * w, -h * 0.43, h * 0.43, (d * CELL_W) / 512, ((d + 1) * CELL_W) / 512, 0, 1, color)
    }
  }

  mesh(): Mesh | null {
    if (!this.index.length) return null
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('normal', new Float32BufferAttribute(this.nor, 3))
    geo.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geo.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    geo.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
    const mesh = new Mesh(geo, plateMaterial())
    mesh.name = 'house-numbers'
    return mesh
  }
}
