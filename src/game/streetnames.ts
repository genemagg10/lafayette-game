import {
  BufferAttribute,
  Color,
  DataTexture,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  MeshBasicNodeMaterial,
  RedFormat,
  Sphere,
  UnsignedByteType,
  Vector3,
  type Camera,
} from 'three/webgpu'
import { attribute, mix, positionGeometry, select, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import { UI_FONT } from './pieces.ts'
import { shorten } from './streetname.ts'

/**
 * Street names for whoever flies over, lying flat on the road. Every letter is cut from one small
 * sheet, and all the names of a tile are a single draw. The graphics card turns each name so that
 * its letters point up the screen, so a thousand of them cost the game nothing.
 */

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,'’&-/()"
const FONT = `800 104px ${UI_FONT}`
/** Metres on the road for one pixel of the sheet. */
const SCALE = 4.3 / 160
const TALL = 160
const WIDE = 1024
/** Half the dark line around a letter, and a little air. */
const RIM = 13

interface Letter {
  /** On the sheet, in pixels: where its picture starts, and how wide that is. */
  x: number
  y: number
  w: number
}

interface Sheet {
  map: DataTexture
  tall: number
  letters: Map<string, Letter>
  /** Pixels a piece of text takes. */
  measure: (text: string) => number
}

/** The letters twice: with their dark line, and below that without. */
function cut(): Sheet {
  const canvas = document.createElement('canvas')
  canvas.width = WIDE
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('Canvas unavailable')
  const pen = () => {
    g.font = FONT
    g.textAlign = 'left'
    g.textBaseline = 'middle'
    g.lineWidth = 22
    g.lineJoin = 'round'
    g.strokeStyle = g.fillStyle = '#fff'
  }
  pen()
  const letters = new Map<string, Letter>()
  let [x, y] = [0, 0]
  for (const letter of LETTERS) {
    const w = Math.ceil(g.measureText(letter).width) + RIM * 2
    if (x + w > WIDE) [x, y] = [0, y + TALL]
    letters.set(letter, { x, y, w })
    x += w + 2
  }
  const half = y + TALL
  const tall = half * 2
  canvas.height = tall
  pen()
  for (const [letter, at] of letters) {
    g.strokeText(letter, at.x + RIM, at.y + 84)
    g.fillText(letter, at.x + RIM, half + at.y + 84)
  }
  const rgba = g.getImageData(0, 0, WIDE, tall).data
  const ink = new Uint8Array(WIDE * tall)
  for (let i = 0; i < ink.length; i++) ink[i] = rgba[i * 4 + 3]
  canvas.height = 1
  pen()
  const map = new DataTexture(ink, WIDE, tall, RedFormat, UnsignedByteType)
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  return { map, tall, letters, measure: (text) => g.measureText(text).width }
}

let sheet: Sheet | null = null
/** How clearly the names show. */
const fade = uniform(0)
/** Which ways on the ground are up and right on the screen. */
const upward = uniform(new Vector3())
const rightward = uniform(new Vector3())

let paint: MeshBasicNodeMaterial | null = null

function material({ map }: Sheet): MeshBasicNodeMaterial {
  if (paint) return paint
  paint = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 })
  const spot = attribute<'vec3'>('iSpot', 'vec3')
  // Which way the street runs, how far along the letter stands, and how wide it is.
  const run = attribute<'vec4'>('iRun', 'vec4')
  const cell = attribute<'vec4'>('iCell', 'vec4')
  const along = vec3(run.x, 0, run.y)
  const up = vec3(run.y, 0, run.x.negate())
  // The way it reads best from here, or the same upside down.
  const turn = select(up.dot(upward).add(along.dot(rightward).mul(0.45)).greaterThanEqual(0), 1, -1)
  const corner = positionGeometry
  paint.positionNode = spot.add(along.mul(run.z.add(corner.x.mul(run.w))).add(up.mul(corner.y.mul(4.3))).mul(turn)) as never
  const at = varying(vec2(cell.x.add(corner.x.mul(cell.z)), cell.y.add(corner.y.add(0.5).oneMinus().mul(cell.w))))
  const fill = varying(attribute<'float'>('iFill', 'float'))
  const [dark, light] = [new Color('rgb(10, 14, 18)'), new Color('#fffdf6')].map(({ r, g, b }) => vec3(r, g, b))
  paint.colorNode = vec4(mix(dark, light, fill), 1) as never
  paint.opacityNode = texture(map, at).r.mul(mix(0.92, 1, fill)).mul(fade) as never
  return paint
}

/** The names on one tile. Give them all, then take the mesh. */
export class StreetNames {
  private readonly spots: number[] = []
  private readonly runs: number[] = []
  private readonly cells: number[] = []
  private readonly fills: number[] = []

  /** Written along dx, dz, with its middle at x, z. */
  add(title: string, x: number, y: number, z: number, dx: number, dz: number): void {
    const { letters, measure, tall } = (sheet ??= cut())
    const span = Math.hypot(dx, dz) || 1
    const text = [...shorten(title).toUpperCase().normalize('NFD')].filter((letter) => letters.has(letter)).join('')
    const long = measure(text)
    // All the dark lines first, so that none crosses the letter before it.
    for (const fill of [0, 1]) {
      for (let i = 0; i < text.length; i++) {
        if (text[i] === ' ') continue
        const cell = letters.get(text[i])!
        const start = measure(text.slice(0, i + 1)) - measure(text[i]) - RIM - long / 2
        this.spots.push(x, y, z)
        this.runs.push(dx / span, dz / span, start * SCALE, cell.w * SCALE)
        this.cells.push(cell.x / WIDE, (cell.y + (fill * tall) / 2) / tall, cell.w / WIDE, TALL / tall)
        this.fills.push(fill)
      }
    }
  }

  mesh(): Mesh | null {
    const count = this.fills.length
    if (!count) return null
    const geo = new InstancedBufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0]), 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.setAttribute('iSpot', new InstancedBufferAttribute(new Float32Array(this.spots), 3))
    geo.setAttribute('iRun', new InstancedBufferAttribute(new Float32Array(this.runs), 4))
    geo.setAttribute('iCell', new InstancedBufferAttribute(new Float32Array(this.cells), 4))
    geo.setAttribute('iFill', new InstancedBufferAttribute(new Float32Array(this.fills), 1))
    geo.instanceCount = count
    const low = new Vector3(Infinity, Infinity, Infinity)
    const high = new Vector3(-Infinity, -Infinity, -Infinity)
    const at = new Vector3()
    for (let i = 0; i < count; i++) {
      at.fromArray(this.spots, i * 3)
      low.min(at)
      high.max(at)
    }
    const middle = low.clone().add(high).multiplyScalar(0.5)
    geo.boundingSphere = new Sphere(middle, middle.distanceTo(high) + 20)
    const mesh = new Mesh(geo, material(sheet!))
    mesh.name = 'street-names'
    mesh.visible = !hidden
    mesh.renderOrder = 6
    mesh.userData.unique = true
    all.add(mesh)
    geo.addEventListener('dispose', () => all.delete(mesh))
    return mesh
  }
}

const all = new Set<Mesh>()
let hidden = true

/** Names show in the overhead view and are gone once the camera is down at the street. */
export function turnStreetNames(camera: Camera, high: number): void {
  const look = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
  fade.value = MathUtils.smoothstep(high, 34, 72) * MathUtils.smoothstep(Math.max(0, -look.y), 0.4, 0.66)
  upward.value.set(0, 1, 0).applyQuaternion(camera.quaternion).setY(0)
  rightward.value.set(1, 0, 0).applyQuaternion(camera.quaternion).setY(0)
  const none = fade.value <= 0.001
  if (none === hidden) return
  hidden = none
  for (const mesh of all) mesh.visible = !none
}
