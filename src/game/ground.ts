import { DataTexture, MeshStandardNodeMaterial, SRGBColorSpace, Vector4, type WebGPURenderer } from 'three/webgpu'
import { float, max, min, mix, positionWorld, smoothstep, step, texture, uniform, vec2, vec3 } from 'three/tsl'
import { loadKtx } from './ktx.ts'
import { broadGrain, fineNoise, grain, hillDry, macroNoise, turn, type SurfaceName } from './materials.ts'
import { unpack } from './unpack.ts'
import { dampened } from './wet.ts'

/**
 * The ground's own colour, from two public aerial surveys with the trees, roofs, cars and shadows
 * taken out: watered lawns, golden hills, dirt paths, school fields, patios. scripts/land makes it.
 */
const WEST = -2899.2
const NORTH = -2226.4
const WIDE = 5798
const DEEP = 4452

function plain(): DataTexture {
  const tex = new DataTexture(new Uint8Array([133, 124, 84, 255]), 1, 1)
  tex.colorSpace = SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

const photo = texture(plain())

type Vec2 = ReturnType<typeof vec2>
type Vec3 = ReturnType<typeof vec3>

/** Colour of the ground at a place, with edges roughened so its one-metre pixels never show. */
export function groundColour(xz: Vec2) {
  const wander = vec2(fineNoise(xz.mul(0.137)), fineNoise(xz.yx.mul(0.119))).sub(0.5).mul(2.2)
  const seen = photo.sample(xz.add(wander).sub(vec2(WEST, NORTH)).div(vec2(WIDE, DEEP)))
  // Shade in the survey can come out purple, which no soil or grass is.
  return vec3(seen.r, max(seen.g, seen.r.add(seen.b).mul(0.495)), seen.b)
}

/** What a colour in an aerial photo stands for, as shares from 0 to 1. */
export function kindOf(colour: Vec3) {
  const light = colour.dot(vec3(0.3, 0.59, 0.11))
  const most = max(colour.r, max(colour.g, colour.b))
  const least = min(colour.r, min(colour.g, colour.b))
  // Watered grass is greener than it is red. Straw never is.
  const lawn = smoothstep(0.95, 1.12, colour.g.div(colour.r))
  const paved = smoothstep(0.44, 0.3, float(1).sub(least.div(most))).mul(smoothstep(0.09, 0.15, light))
  const litter = smoothstep(0.25, 0.17, light)
  return { light, lawn, paved, litter }
}

/** The winter rain turns straw green, and leaves lawns, bark and paving as they are. */
export function seasonal(colour: Vec3): Vec3 {
  const { light, lawn, paved, litter } = kindOf(colour)
  const straw = float(1).sub(lawn).mul(float(1).sub(paved)).mul(float(1).sub(litter.mul(0.55)))
  const fresh = vec3(0.1, 0.18, 0.036).mul(light.mul(2.4).add(0.4))
  return mix(colour, fresh, straw.mul(float(1).sub(hillDry)).mul(0.9)) as unknown as Vec3
}

/** Height of the reservoir, and west, north, east and south of the ground around it. */
const lake = { level: uniform(-1000), box: uniform(new Vector4()) }

/** Have the ground round a sheet of water darken where the water reaches it. */
export function wetBank(level: number, rim: readonly (readonly [number, number])[]): void {
  const [xs, zs] = [rim.map(([x]) => x), rim.map(([, z]) => z)]
  lake.level.value = level
  lake.box.value.set(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs))
}

/** Whether ground at this height is under the reservoir, or in the mud beside it where nothing grows. */
export function soaked(x: number, y: number, z: number): boolean {
  const { x: west, y: north, z: east, w: south } = lake.box.value
  return y < lake.level.value + 0.3 && x > west && x < east && z > north && z < south
}

export function groundMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0 })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const turned = turn(xz)
  const macro = macroNoise(xz, turned)
  const base = groundColour(xz).rgb as unknown as Vec3
  const { lawn, paved, litter } = kindOf(base)
  // Two scales of the same photo, so the near ground has blades and the far hill has no grid.
  // Mostly light and dark: the photo's own colors, twigs and petals, turn purple on the survey's.
  const layered = (name: SurfaceName) => {
    const both = mix(grain(name, xz.mul(0.31)), broadGrain(name, turned.mul(0.047)), float(0.45))
    return mix(vec3(both.dot(vec3(0.3, 0.59, 0.11))), both, float(0.3))
  }
  const wild = mix(layered('dryGrass'), layered('soil'), litter)
  const grown = mix(wild, layered('grass'), lawn)
  const slab = mix(grain('concrete', xz.mul(0.19)), grain('asphalt', turned.mul(0.31)), float(0.6))
  const dry = seasonal(base).mul(mix(grown, slab, paved)).mul(macro.mul(0.34).add(0.85))
  // Damp mud along the waterline, wider in some places than in others.
  const above = positionWorld.y.sub(lake.level)
  const beside = step(lake.box.x, xz.x).mul(step(lake.box.y, xz.y)).mul(step(xz.x, lake.box.z)).mul(step(xz.y, lake.box.w))
  const damp = smoothstep(0.8, 0.1, above.add(fineNoise(xz.mul(0.31)).sub(0.5).mul(0.7))).mul(beside)
  mat.colorNode = dampened(mix(dry, vec3(0.05, 0.04, 0.026).mul(macro.mul(0.5).add(0.75)), damp.mul(0.9)) as unknown as Vec3) as never
  mat.roughnessNode = mix(float(0.97), float(0.5), damp.mul(damp)) as never
  return mat
}

/** The small picture is ready before the first frame. The full one takes its place when it lands. */
export async function loadGround(renderer: WebGPURenderer, base: string, size: 'small' | 'full'): Promise<void> {
  const tex = await loadKtx(renderer, base, `assets/land/${size === 'full' ? 'ground' : 'ground_s'}.ktx2`)
  if (!tex) return
  tex.anisotropy = 8
  const old = photo.value
  photo.value = tex
  old.dispose()
}

/** What grows at a place. */
export const Cover = { paved: 0, straw: 1, lawn: 2, litter: 3 } as const

/** The same picture sorted into kinds of ground, four metres to a cell. */
export class GroundCover {
  private readonly cells: Uint8Array
  private readonly cols: number
  private readonly rows: number

  constructor(file: ArrayBuffer) {
    const head = new DataView(file)
    this.cols = head.getUint16(4, true)
    this.rows = head.getUint16(6, true)
    this.cells = new Uint8Array(file, 8)
  }

  at(x: number, z: number): number {
    const i = Math.floor(((x - WEST) / WIDE) * this.cols)
    const j = Math.floor(((z - NORTH) / DEEP) * this.rows)
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return Cover.straw
    return this.cells[j * this.cols + i]
  }
}

export async function loadCover(base: string): Promise<GroundCover> {
  return new GroundCover(await unpack(await fetch(`${base}assets/land/cover.lft`)))
}
