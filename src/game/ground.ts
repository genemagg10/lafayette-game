import { DataTexture, MeshStandardNodeMaterial, SRGBColorSpace, type Texture, type WebGPURenderer } from 'three/webgpu'
import { float, max, min, mix, positionWorld, smoothstep, texture, vec2, vec3 } from 'three/tsl'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { broadGrain, dryness, fineNoise, grain, hillDry, macroNoise, turn, type SurfaceName } from './materials.ts'
import { unpack } from './unpack.ts'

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

/** Colour of the ground at a place, with edges roughened so its one-metre pixels never show. */
export function groundColour(xz: Vec2) {
  const wander = vec2(fineNoise(xz.mul(0.137)), fineNoise(xz.yx.mul(0.119))).sub(0.5).mul(2.2)
  return photo.sample(xz.add(wander).sub(vec2(WEST, NORTH)).div(vec2(WIDE, DEEP)))
}

export function groundMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0 })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const turned = turn(xz)
  const macro = macroNoise(xz, turned)
  const base = groundColour(xz).rgb
  const light = base.dot(vec3(0.3, 0.59, 0.11))
  const most = max(base.r, max(base.g, base.b))
  const least = min(base.r, min(base.g, base.b))
  const lawn = smoothstep(0.04, 0.16, base.g.mul(2).sub(base.r).sub(base.b).div(base.r.add(base.g).add(base.b)))
  const paved = smoothstep(0.44, 0.3, float(1).sub(least.div(most))).mul(smoothstep(0.09, 0.15, light))
  const litter = smoothstep(0.25, 0.17, light)
  // Two scales of the same photo, so the near ground has blades and the far hill has no grid.
  const layered = (name: SurfaceName) => mix(grain(name, xz.mul(0.31)), broadGrain(name, turned.mul(0.047)), float(0.45))
  const wild = mix(layered('dryGrass'), layered('soil'), litter)
  const grown = mix(wild, layered('grass'), lawn)
  // Rain turns the straw green, and leaves lawns, bark and paving as they are.
  const straw = float(1).sub(lawn).mul(float(1).sub(paved)).mul(float(1).sub(litter.mul(0.55)))
  const fresh = vec3(0.115, 0.185, 0.05).mul(light.mul(2.4).add(0.35))
  const seasonal = mix(base, fresh, straw.mul(float(1).sub(hillDry)).mul(float(1).sub(dryness(macro).mul(0.35))))
  mat.colorNode = seasonal.mul(mix(grown, grain('concrete', xz.mul(0.37)), paved)).mul(macro.mul(0.34).add(0.85)) as never
  return mat
}

/** The small picture is ready before the first frame. The full one takes its place when it lands. */
export async function loadGround(renderer: WebGPURenderer, base: string, size: 'small' | 'full'): Promise<void> {
  const loader = new KTX2Loader().setTranscoderPath(`${base}basis/`)
  try {
    loader.detectSupport(renderer)
    const tex: Texture = await loader.loadAsync(`${base}assets/land/${size === 'full' ? 'ground' : 'ground_s'}.ktx2`)
    // The last few mips are smaller than a compressed block, which Safari reads as black.
    tex.mipmaps!.length = Math.min(tex.mipmaps!.length, 9)
    tex.colorSpace = SRGBColorSpace
    tex.anisotropy = 8
    tex.needsUpdate = true
    const old = photo.value
    photo.value = tex
    old.dispose()
  } catch (err) {
    console.warn('ground', err)
  } finally {
    loader.dispose()
  }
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
