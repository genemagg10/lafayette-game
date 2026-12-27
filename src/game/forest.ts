import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  NoColorSpace,
  PhysicalLightingModel,
  RedFormat,
  RepeatWrapping,
  Sphere,
  SRGBColorSpace,
  Texture,
  Vector3,
  Vector4,
  type NodeBuilder,
  type NodeMaterial,
  type PerspectiveCamera,
  type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn,
  attribute,
  atan,
  cameraViewMatrix,
  cos,
  cross,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  mod,
  normalLocal,
  normalView,
  normalize,
  positionGeometry,
  positionViewDirection,
  positionWorld,
  screenCoordinate,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { makeAgain } from './again.ts'
import { lowestLeaf } from './headroom.ts'
import { loadKtx } from './ktx.ts'
import type { Heightfield } from './height.ts'
import { unpack } from './unpack.ts'
import type { Work } from './slices.ts'
import { hash01 } from './math.ts'
import { leafGlow, windDir, windStrength, windTime } from './wind.ts'

/**
 * Every tree in town, where it really stands. The spots, heights and crown widths come from the
 * public laser survey of Lafayette, and scripts/forest turns them into the files read here.
 *
 * A tree is drawn one of three ways: as a full model near you, as a light one down the street, and
 * past that as a flat picture that turns to face you. They cross over in a fine dither, so nothing
 * pops. Its shadow is always the flat picture, turned to face the sun.
 */

/** Only the sun's shadow cameras see this layer. */
export const SHADOW_LAYER = 1

/** The files keep a crown radius in 8 cm steps and a height in 20 cm ones. */
const RADIUS_MAX = 0.08 * 255
const HEIGHT_MAX = 0.2 * 255
const TINT_MAX = 255 / 128
const TAU = Math.PI * 2
/** Pictures in the far atlas: across, down, and per tree going round and up. */
const ATLAS = { across: 16, down: 15, turns: 8, tilts: 3, size: 128 }
/** Cells on a side of the squares that far trees are drawn in. */
const SQUARE = 8

/** Trunk radius against crown radius, for oak, street tree, tall tree, conifer and shrub. */
const TRUNK = [0.1, 0.062, 0.088, 0.11, 0]

/** How far, in metres, trees are drawn whole, as light models, with a shadow, and at all. */
type Tier = { near: number; mid: number; shade: number; far: number }
const TIERS: Record<'low' | 'medium' | 'high', Tier> = {
  high: { near: 46, mid: 210, shade: 360, far: 4600 },
  medium: { near: 30, mid: 130, shade: 240, far: 3900 },
  low: { near: 17, mid: 72, shade: 120, far: 3200 },
}

export type ForestFiles = {
  models: ArrayBuffer
  trees: ArrayBuffer
  leaf: Texture
  leafCut: Texture
  bark: Texture
  far: Texture
  farShape: Texture
}

async function picture(url: string, kind: 'colour' | 'shape' | 'cut', half: boolean): Promise<Texture> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} ${res.status}`)
  // The file is a hundredth of the size of the picture in it, so that is what stays.
  const file = await res.blob()
  const unfold = async () => {
    const image = await createImageBitmap(file, { colorSpaceConversion: 'none' })
    if (!half) return image
    const small = document.createElement('canvas')
    small.width = image.width / 2
    small.height = image.height / 2
    const g = small.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(image, 0, 0, small.width, small.height)
    image.close()
    return small
  }
  const tex = new Texture((await unfold()) as unknown as HTMLCanvasElement)
  if (kind === 'cut') tex.format = RedFormat
  tex.flipY = false
  tex.colorSpace = kind === 'colour' ? SRGBColorSpace : NoColorSpace
  tex.minFilter = LinearMipmapLinearFilter
  tex.needsUpdate = true
  tex.onUpdate = () => {
    const image = tex.image as unknown as ImageBitmap | HTMLCanvasElement
    if ('close' in image) image.close()
    else image.width = image.height = 1
  }
  makeAgain(async () => {
    tex.image = (await unfold()) as unknown as HTMLCanvasElement
    tex.needsUpdate = true
  })
  return tex
}

/** `small` halves the pictures of shapes, for devices with little graphics memory. The renderer has to be ready before it can say how it wants the rest packed. */
export async function loadForest(base: string, small: boolean, ready: Promise<WebGPURenderer>): Promise<ForestFiles> {
  const at = `${base}assets/forest/`
  const packed = async (file: string) => {
    const tex = await loadKtx(await ready, base, `assets/forest/${file}.ktx2`)
    if (!tex) throw new Error(`${file} unavailable`)
    return tex
  }
  const [models, trees, leaf, leafCut, bark, far, farShape] = await Promise.all([
    fetch(`${at}models.lft`).then(unpack),
    fetch(`${at}trees.lft`).then(unpack),
    packed('leaf'),
    picture(`${at}leafa.webp`, 'cut', small),
    picture(`${at}bark.webp`, 'colour', false),
    packed('far'),
    picture(`${at}farn.webp`, 'shape', small),
  ])
  leaf.anisotropy = 4
  leafCut.anisotropy = 4
  for (const tex of [leafCut, bark]) {
    tex.wrapS = RepeatWrapping
    tex.wrapT = RepeatWrapping
  }
  return { models, trees, leaf, leafCut, bark, far, farShape }
}

/** The woods past the edge of the map. */
export async function loadBeyond(base: string): Promise<ArrayBuffer> {
  return unpack(await fetch(`${base}assets/forest/beyond.lft`))
}

/** Where the picture is taken from. Shadow passes have cameras of their own, so shaders read this one. */
const eye = uniform(new Vector3())
/** The player's shoulders, and how strongly to clear the view to them. */
const subject = uniform(new Vector4())
/** Unit vector to whatever casts the shadows. */
const lightFrom = uniform(new Vector3(0.3, 0.8, 0.4))
/** Leaf colour against the pictures, which are stored brighter than life because eight bits go further there. */
const leafTone = uniform(new Vector3(0.56, 0.62, 0.4))
const barkTone = uniform(new Vector3(0.62, 0.58, 0.54))
/** How much of the baked shade inside a crown is kept, and how strongly the sun comes through a leaf. */
const depth = uniform(0.82)
const through = uniform(1.1)
export const forestLook = { leafTone, barkTone, depth, through }

/** Where full models give way to light ones, and those to pictures: start and end of each change. */
const swap = uniform(new Vector4(40, 46, 190, 210))

type Vec2 = ReturnType<typeof vec2>
type Vec3 = ReturnType<typeof vec3>
type Vec4 = ReturnType<typeof vec4>
type Float = ReturnType<typeof float>

const iPos = attribute('iPos', 'vec3') as unknown as Vec3
const iSize = attribute('iSize', 'vec4') as unknown as Vec4
const iTint = attribute('iTint', 'vec4') as unknown as Vec4
const crown = iSize.x.mul(RADIUS_MAX) as unknown as Float
const tall = iSize.y.mul(HEIGHT_MAX) as unknown as Float
const yaw = iSize.z.mul(TAU) as unknown as Float

/** Distance, counted so that a big tree keeps its detail for longer than a small one. */
const away = varying(length(iPos.xz.sub(eye.xz)).mul(float(10).div(max(tall, float(1))).clamp(0.62, 1.7))) as unknown as Float
/** The same fine pattern for every tree, so where one version leaves off the next takes over. */
const grainAt = fract(float(52.9829189).mul(fract(screenCoordinate.x.mul(0.06711056).add(screenCoordinate.y.mul(0.00583715))))) as unknown as Float
const pastNear = smoothstep(swap.x, swap.y, away) as unknown as Float
const pastMid = smoothstep(swap.z, swap.w, away) as unknown as Float

/** Turn a direction with the tree. */
const turned = (v: Vec3) => vec3(v.x.mul(cos(yaw)).add(v.z.mul(sin(yaw))), v.y, v.z.mul(cos(yaw)).sub(v.x.mul(sin(yaw))))

/** Leaves let the sun through, and shine when you look toward it. */
const glowThrough = positionViewDirection.negate().dot(cameraViewMatrix.transformDirection(lightFrom)).max(0).pow(4).mul(lightFrom.y.mul(3).clamp(0, 1)).mul(leafGlow) as unknown as Vec3

type Struck = Parameters<PhysicalLightingModel['direct']>[0]

/**
 * Leaves have the normals of the whole crown, so on its far side they look away from the eye. The light
 * takes that for the steepest of glances and gives them the shine of a wet road, like frost under a low moon.
 */
class LeafLight extends PhysicalLightingModel {
  override direct(struck: Struck, builder: NodeBuilder): void {
    const { reflectedLight } = struck
    const shine = vec3(0).toVar()
    super.direct({ ...struck, reflectedLight: { ...reflectedLight, directSpecular: shine } } as Struck, builder)
    const facing = smoothstep(0.05, 0.75, normalView.dot(positionViewDirection))
    ;(reflectedLight.directSpecular as unknown as { addAssign: (light: unknown) => void }).addAssign(shine.mul(facing))
  }
}

class LeafMaterial extends MeshStandardNodeMaterial {
  override setupLightingModel(): PhysicalLightingModel {
    return new LeafLight()
  }
}

/** A small tree is trimmed over the street too, but keeps this much of its height. */
const KEPT = 0.55
/** The first of the hedges among the models. Those stand beside the street and are never trimmed from below. */
const HEDGES = 8

/** A model with real leaves and limbs. `leafy` is 1 on leaves, and `lod` 1 on the light version. */
function modelMaterial(files: ForestFiles, west: number, north: number): MeshStandardNodeMaterial {
  const mat = new LeafMaterial({ roughness: 0.82, metalness: 0, side: DoubleSide, alphaTest: 0.5 })
  const leafy = varying(attribute('leafy', 'float')) as unknown as Float
  const lod = varying(attribute('lod', 'float')) as unknown as Float
  const shade = varying(attribute('shade', 'float')) as unknown as Float
  const at = attribute('uv', 'vec2') as unknown as Vec2
  mat.positionNode = Fn(() => {
    const p = positionGeometry.toVar()
    const local = vec3(p.x.mul(crown), p.y.mul(tall), p.z.mul(crown))
    normalLocal.assign(turned(normalLocal as unknown as Vec3))
    const lean = p.y.mul(p.y).mul(tall).mul(0.022)
    const wave = sin(iPos.x.mul(0.063).add(iPos.z.mul(0.051)).add(windTime.mul(1.25)).add(yaw)).mul(0.55).add(sin(windTime.mul(0.37).add(iPos.x.mul(0.017))).mul(0.45))
    const flutter = sin(windTime.mul(2.7).add(p.x.mul(9)).add(p.z.mul(7)).add(p.y.mul(11))).mul(0.045).mul(attribute('leafy', 'float') as unknown as Float)
    const blow = windStrength.mul(wave.mul(lean).add(flutter))
    return iPos.add(turned(local as unknown as Vec3)).add(vec3(windDir.x.mul(blow), flutter.mul(windStrength).mul(0.6), windDir.y.mul(blow)))
  })() as never
  mat.normalNode = cameraViewMatrix.transformDirection(normalLocal).normalize() as never
  // Trimmed to just above whatever has to pass below, a little higher here than there.
  const reach = turned(vec3(positionGeometry.x.mul(crown), 0, positionGeometry.z.mul(crown)) as unknown as Vec3)
  const most = mix(tall.mul(1 - KEPT), float(-9), step(HEDGES - 0.5, iSize.w.mul(255)))
  const ragged = sin(positionGeometry.x.mul(31).add(positionGeometry.y.mul(47)).add(positionGeometry.z.mul(23))).mul(0.3)
  const trimmed = varying(lowestLeaf(iPos.xz.add(reach.xz).sub(vec2(west, north))).min(iPos.y.add(most)).add(ragged)) as unknown as Float
  const tint = varying(iTint.xyz.mul(TINT_MAX)) as unknown as Vec3
  // Read a sharper copy than the distance asks for, and stretch its light and dark: a crown is a
  // thousand small leaves, and the smooth copy turns it into a painting of one.
  const sprig = texture(files.leaf, at).bias(float(-0.9)).rgb
  const leaves = sprig.mul(sprig.g.div(0.3).pow(0.55).clamp(0.45, 1.75)).mul(tint).mul(leafTone)
  const wood = texture(files.bark, at.mul(8)).rgb.mul(barkTone)
  const dim = mix(float(1), shade, depth)
  const skin = mix(wood, leaves, leafy).mul(dim)
  mat.colorNode = vec4(skin, 1) as never
  mat.emissiveNode = leaves.mul(vec3(1.05, 1.1, 0.5)).mul(glowThrough.mul(leafy).mul(dim).mul(through)) as never
  // The shadow is cast by a flat picture through the middle of the tree. Read it from a little nearer the sun.
  mat.receivedShadowPositionNode = positionWorld.add(lightFrom.mul(varying(crown).mul(leafy).mul(0.55))) as never
  mat.opacityNode = Fn(() => {
    const spread = at.mul(vec2(1536, 768))
    const blur = max(length(spread.dFdx()), length(spread.dFdy())).max(1).log2()
    const cut = texture(files.leafCut, at).bias(float(-0.6)).r.mul(blur.mul(0.2).add(1))
    // A card seen edge-on is only a streak, and close by a long one.
    const face = cross(positionWorld.dFdx(), positionWorld.dFdy()).normalize()
    const toEye = eye.sub(positionWorld)
    const near = length(toEye).toVar()
    const flat = face.dot(toEye.div(near)).abs()
    const streak = mix(float(0.42), float(0.2), smoothstep(6, 28, near))
    const solid = mix(float(1), step(0.36, cut).mul(step(streak, flat.add(grainAt.mul(0.12)))), leafy).toVar()
    // The light model takes up exactly where the full one leaves off.
    const nearer = step(pastNear, grainAt)
    const farther = float(1).sub(nearer).mul(step(pastMid, grainAt))
    solid.mulAssign(mix(nearer, farther, lod))
    solid.mulAssign(step(trimmed, positionWorld.y.add(float(1).sub(leafy).mul(100))))
    // Clear a line of sight from the lens to the player, and the lens itself.
    const line = subject.xyz.sub(eye)
    const along = eye.sub(positionWorld).negate().dot(line).div(line.dot(line).max(0.01)).toVar()
    const off = length(positionWorld.sub(eye.add(line.mul(along))))
    const between = step(0.0, along).mul(step(along, 0.94)).mul(float(1).sub(smoothstep(0.55, 1.5, off))).mul(subject.w)
    const inLens = float(1).sub(smoothstep(0.7, 1.9, near))
    solid.mulAssign(step(max(between, inLens).mul(0.94), grainAt))
    return solid
  })() as never
  return mat
}

/** A square turned to face `dir`, a unit vector, and which pictures of the tree belong on it. */
function facing(dir: Vec3) {
  const flat = max(length(dir.xz), float(0.0001))
  const right = vec3(dir.z.div(flat), 0, dir.x.div(flat).negate())
  const up = cross(dir, right)
  const steep = dir.y.abs()
  const reach = crown.mul(iTint.w.mul(TINT_MAX))
  const wide = reach.mul(1.04)
  const high = tall.mul(0.5).mul(flat).add(reach.mul(steep)).mul(1.04)
  const place = iPos
    .add(vec3(0, tall.mul(0.5), 0))
    .add(right.mul(positionGeometry.x.mul(wide)))
    .add(up.mul(positionGeometry.y.mul(high)))
  const turn = fract(atan(dir.x, dir.z).div(TAU).sub(iSize.z)).mul(ATLAS.turns)
  const first = floor(turn)
  const second = mod(first.add(1), ATLAS.turns)
  // Each tree changes tilt at its own moment.
  const nudge = iSize.z.sub(0.5).mul(0.1)
  const tilt = step(nudge.add(0.3), steep).add(step(nudge.add(0.72), steep))
  const model = floor(iSize.w.mul(255).add(0.5))
  const row = model.mul(ATLAS.tilts).add(tilt).mul(ATLAS.turns)
  const spot = (k: Float) => {
    const cell = row.add(k)
    return vec2(
      mod(cell, ATLAS.across).add(positionGeometry.x.mul(0.5)).add(0.5).div(ATLAS.across),
      floor(cell.div(ATLAS.across)).add(0.5).sub(positionGeometry.y.mul(0.5)).div(ATLAS.down),
    )
  }
  const at = varying(vec4(spot(first as unknown as Float), spot(second as unknown as Float))) as unknown as Vec4
  const blend = varying(fract(turn)) as unknown as Float
  return { place, at, blend }
}

function farMaterial(files: ForestFiles): MeshStandardNodeMaterial {
  const mat = new LeafMaterial({ roughness: 0.9, metalness: 0, side: DoubleSide, alphaTest: 0.5 })
  const middle = iPos.add(vec3(0, tall.mul(0.5), 0))
  const { place, at, blend } = facing(normalize(eye.sub(middle)) as unknown as Vec3)
  // Trees that are drawn as models are folded away here.
  mat.positionNode = Fn(() => {
    const here = step(swap.z, length(iPos.xz.sub(eye.xz)).mul(float(10).div(max(tall, float(1))).clamp(0.62, 1.7)))
    return mix(iPos, place, here)
  })() as never
  const shape = mix(texture(files.farShape, at.xy), texture(files.farShape, at.zw), blend)
  const spin = varying(vec2(cos(yaw), sin(yaw))) as unknown as Vec2
  const normal = Fn(() => {
    const n = shape.xy.mul(2).sub(1).toVar()
    const y = float(1).sub(n.dot(n)).max(0.0025).sqrt()
    return cameraViewMatrix.transformDirection(vec3(n.x.mul(spin.x).add(n.y.mul(spin.y)), y, n.y.mul(spin.x).sub(n.x.mul(spin.y)))).normalize()
  })()
  mat.normalNode = normal as never
  const tint = varying(iTint.xyz.mul(TINT_MAX).mul(leafTone)) as unknown as Vec3
  const leaves = mix(texture(files.far, at.xy).rgb, texture(files.far, at.zw).rgb, blend).mul(tint)
  mat.colorNode = vec4(leaves, 1) as never
  mat.emissiveNode = leaves.mul(vec3(1.05, 1.15, 0.45)).mul(glowThrough.mul(through).mul(0.55)) as never
  mat.opacityNode = step(0.4, cover(shape.z as unknown as Float, at.xy as unknown as Vec2)).mul(step(grainAt, pastMid)) as never
  return mat
}

/** A blurred copy of a cut-out loses its thin parts, so ask less of it the smaller it is drawn. */
function cover(cut: Float, at: Vec2) {
  const spread = at.mul(vec2(ATLAS.across * ATLAS.size, ATLAS.down * ATLAS.size))
  const blur = max(length(spread.dFdx()), length(spread.dFdy())).max(1).log2()
  return cut.mul(blur.mul(0.2).add(1))
}

function shadeMaterial(files: ForestFiles): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ side: DoubleSide, alphaTest: 0.5 })
  const { place, at, blend } = facing(lightFrom as unknown as Vec3)
  mat.positionNode = place as never
  const cut = mix(texture(files.farShape, at.xy).b, texture(files.farShape, at.zw).b, blend) as unknown as Float
  // Sun finds its way between the leaves.
  const gaps = texture(files.leafCut, at.xy.mul(vec2(ATLAS.across * 0.5, ATLAS.down)).add(varying(iSize.z))).r
  mat.colorNode = vec4(0, 0, 0, step(0.42, cut.mul(gaps.mul(0.85).add(0.3)))) as never
  return mat
}

/** Places for copies of one shape, filled again whenever the view changes. */
class Copies {
  readonly mesh: Mesh<InstancedBufferGeometry, NodeMaterial>
  n = 0
  private readonly pos: InstancedBufferAttribute
  private readonly size: InstancedBufferAttribute
  private readonly tint: InstancedBufferAttribute
  private readonly room: number

  constructor(shape: BufferGeometry, material: NodeMaterial, room: number) {
    this.room = room
    const geo = new InstancedBufferGeometry()
    geo.index = shape.index
    for (const [name, attr] of Object.entries(shape.attributes)) geo.setAttribute(name, attr)
    this.pos = new InstancedBufferAttribute(new Float32Array(room * 3), 3)
    this.size = new InstancedBufferAttribute(new Uint8Array(room * 4), 4, true)
    this.tint = new InstancedBufferAttribute(new Uint8Array(room * 4), 4, true)
    for (const attr of [this.pos, this.size, this.tint]) attr.setUsage(DynamicDrawUsage)
    geo.setAttribute('iPos', this.pos)
    geo.setAttribute('iSize', this.size)
    geo.setAttribute('iTint', this.tint)
    geo.instanceCount = 0
    this.mesh = new Mesh(geo, material)
    this.mesh.frustumCulled = false
  }

  add(from: Trees, i: number): void {
    if (this.n >= this.room) return
    const k = this.n++
    const p = this.pos.array
    p[k * 3] = from.x[i]
    p[k * 3 + 1] = from.y[i]
    p[k * 3 + 2] = from.z[i]
    for (let c = 0; c < 4; c++) {
      this.size.array[k * 4 + c] = from.size[i * 4 + c]
      this.tint.array[k * 4 + c] = from.tint[i * 4 + c]
    }
  }

  send(): void {
    this.mesh.geometry.instanceCount = this.n
    this.mesh.visible = this.n > 0
    if (!this.n) return
    for (const attr of [this.pos, this.size, this.tint]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, this.n * attr.itemSize)
      attr.needsUpdate = true
    }
  }
}

type Trees = {
  count: number
  x: Float32Array
  y: Float32Array
  z: Float32Array
  /** Crown radius, height, heading and model, a byte each. */
  size: Uint8Array
  /** Red, green, blue, and how far the widest branch reaches past the crown radius. */
  tint: Uint8Array
}

const roomFor = (count: number): Trees => ({
  count,
  x: new Float32Array(count),
  y: new Float32Array(count),
  z: new Float32Array(count),
  size: new Uint8Array(count * 4),
  tint: new Uint8Array(count * 4),
})

/** Trees by squares of the ground they stand on, so that those around a place are found at once. */
interface Stand {
  trees: Trees
  cols: number
  rows: number
  cell: number
  originX: number
  originZ: number
  /** The first tree of each cell. One more entry than there are cells. */
  start: Uint32Array
}

export type Trunk = { x: number; z: number; y: number; r: number }

export class Forest {
  readonly root = new Group()
  /** Every tree in town. */
  private readonly town: Stand
  /** Those, and the woods around the map once they are here. */
  private readonly stands: Stand[]
  private readonly shapes: Shape[]
  /** Sixteen tones of leaves, three bytes each. */
  private readonly palette: Uint8Array
  private readonly far: { card: BufferGeometry; material: NodeMaterial }
  /** The far pictures, square by square. */
  private readonly squares: Mesh[] = []
  private readonly near: Copies[] = []
  private readonly mid: Copies[] = []
  private readonly shade: Copies
  private readonly shadeAt = new Vector3(Infinity, 0, 0)
  private readonly lastEye = new Vector3(Infinity, 0, 0)
  private readonly lastView = new Vector4()
  private readonly frustum = new Frustum()
  private readonly matrix = new Matrix4()
  private readonly ball = new Sphere()
  private tier: Tier = TIERS.high
  private stale = true

  /** `bank` finds a spot out of the water for a tree that the survey put in a creek, which it sees only from above. */
  constructor(files: ForestFiles, height: Heightfield, bank: (x: number, z: number) => [number, number]) {
    this.root.name = 'forest'
    const { originX, originZ } = height
    const shapes = (this.shapes = readModels(files.models))
    const head = new DataView(files.trees)
    const count = head.getUint32(4, true)
    const [cols, rows] = [head.getUint16(8, true), head.getUint16(10, true)]
    const cell = head.getFloat32(12, true)
    const pitch = head.getFloat32(16, true)
    let o = 20
    const take = (n: number) => new Uint8Array(files.trees, (o += n) - n, n)
    const palette = (this.palette = take(48))
    const cells = cols * rows
    const counts = take(cells * 2)
    const [dx, dz, tallness, radius, sort] = [take(count), take(count), take(count), take(count), take(count)]
    const trees = roomFor(count)
    const start = new Uint32Array(cells + 1)
    this.town = { trees, cols, rows, cell, originX, originZ, start }
    this.stands = [this.town]
    let i = 0
    for (let c = 0; c < cells; c++) {
      start[c] = i
      const cx = originX + (c % cols) * cell
      const cz = originZ + Math.floor(c / cols) * cell
      for (const end = i + counts[c * 2] + counts[c * 2 + 1] * 256; i < end; i++) {
        const [x, z] = bank(cx + dx[i] * pitch, cz + dz[i] * pitch)
        const model = sort[i] >> 4
        const tone = sort[i] & 15
        trees.x[i] = x
        trees.z[i] = z
        trees.y[i] = height.sample(x, z) - 0.06
        // Where the ground was dug away for the station there is a floor now, and nothing grows through a bridge.
        const gone = height.before(x, z) !== null || height.span(x, z) !== null
        trees.size.set([gone ? 0 : radius[i], gone ? 0 : tallness[i], (dx[i] * 73 + dz[i] * 151 + i * 37) & 255, model], i * 4)
        trees.tint.set([palette[tone * 3], palette[tone * 3 + 1], palette[tone * 3 + 2], Math.round(shapes[model].wide * 128)], i * 4)
      }
    }
    start[cells] = i

    const model = modelMaterial(files, height.originX, height.originZ)
    for (const { full, light } of shapes) {
      this.near.push(new Copies(full, model, 220))
      this.mid.push(new Copies(light, model, 2200))
    }
    const card = new BufferGeometry()
    card.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    card.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3))
    card.setIndex([0, 1, 2, 0, 2, 3])
    this.shade = new Copies(card, shadeMaterial(files), 6000)
    for (const copies of [...this.near, ...this.mid]) {
      copies.mesh.receiveShadow = true
      copies.mesh.name = 'trees'
      this.root.add(copies.mesh)
    }
    this.shade.mesh.castShadow = true
    this.shade.mesh.layers.set(SHADOW_LAYER)
    this.shade.mesh.name = 'tree-shadows'
    this.root.add(this.shade.mesh)
    this.far = { card, material: farMaterial(files) }
    for (const work = this.raiseFar(this.town, SQUARE); !work.next().done; );
  }

  /**
   * Carry the woods on past the edge of the map, where nobody gets to but everybody can see. The file says where
   * something grows, and each tree is a copy of one in town. `ground` is the height out there.
   */
  *surround(file: ArrayBuffer, ground: (x: number, z: number) => number): Work {
    const head = new DataView(file)
    const [cols, rows] = [head.getUint16(4, true), head.getUint16(6, true)]
    const [originX, originZ, cell] = [8, 12, 16].map((at) => head.getFloat32(at, true))
    const cells = cols * rows
    const tones = new Uint8Array(file, 20, cells)
    // Places for trees in each square, and the wider ones for trees that stand for four.
    const layers = [{ side: 6, bytes: 5, at: 20 + cells, wide: 1, tall: 1 }, { side: 3, bytes: 2, at: 20 + cells * 6, wide: 1.9, tall: 1.35 }]
    const spots: number[] = []
    const start = new Uint32Array(cells + 1)
    for (let c = 0; c < cells; c++) {
      start[c] = spots.length
      layers.forEach(({ side, bytes, at }, layer) => {
        for (let k = 0; k < side * side; k++) if (head.getUint8(at + c * bytes + (k >> 3)) & (1 << (k & 7))) spots.push(layer * 64 + k)
      })
    }
    start[cells] = spots.length
    const trees = roomFor(spots.length)
    const like = this.town.trees
    for (let c = 0; c < cells; c++) {
      if (c % cols === 0) yield
      for (let i = start[c]; i < start[c + 1]; i++) {
        const { side, wide, tall } = layers[spots[i] >> 6]
        const k = spots[i] & 63
        const about = (n: number) => 0.5 + (hash01(i * 3 + n) - 0.5) * 0.8
        const x = originX + ((c % cols) + ((k % side) + about(0)) / side) * cell
        const z = originZ + (Math.floor(c / cols) + (Math.floor(k / side) + about(1)) / side) * cell
        // Any grown tree will do, but none so big or small that the wood gets lumps or holes.
        let twin = Math.floor(hash01(i * 3 + 2) * like.count)
        for (let n = 0; n < 40 && (like.size[twin * 4] < 55 || like.size[twin * 4] > 102 || like.size[twin * 4 + 3] > 7); n++) twin = (twin + 7919) % like.count
        const [r, h, , model] = like.size.subarray(twin * 4, twin * 4 + 4)
        const tone = hash01(i * 5) < 0.6 ? tones[c] : Math.floor(hash01(i * 7) * 16)
        trees.x[i] = x
        trees.z[i] = z
        trees.y[i] = ground(x, z) - 0.4
        trees.size.set([Math.min(255, r * wide), Math.min(255, h * tall), hash01(i * 11) * 255, model], i * 4)
        trees.tint.set([...this.palette.subarray(tone * 3, tone * 3 + 3), Math.round(this.shapes[model].wide * 128)], i * 4)
      }
    }
    const stand = { trees, cols, rows, cell, originX, originZ, start }
    yield* this.raiseFar(stand, SQUARE * 2)
    this.stands.push(stand)
    this.stale = true
    this.shadeAt.x = Infinity
  }

  setQuality(quality: 'low' | 'medium' | 'high'): void {
    this.tier = TIERS[quality]
    const { near, mid } = this.tier
    swap.value.set(near * 0.84, near, mid * 0.88, mid)
    this.stale = true
    this.shadeAt.x = Infinity
  }

  /** The far pictures never move, so each square of `side` cells of them is sent once. */
  private *raiseFar({ trees, start, cols, rows }: Stand, side: number): Work {
    const { card, material } = this.far
    for (let j = 0; j < rows; j += side) {
      for (let i = 0; i < cols; i += side) {
        const list: number[] = []
        for (let b = j; b < Math.min(rows, j + side); b++) for (let a = i; a < Math.min(cols, i + side); a++) for (let t = start[b * cols + a]; t < start[b * cols + a + 1]; t++) list.push(t)
        if (!list.length) continue
        const geo = new InstancedBufferGeometry()
        geo.index = card.index
        geo.setAttribute('position', card.getAttribute('position'))
        geo.setAttribute('normal', card.getAttribute('normal'))
        const pos = new Float32Array(list.length * 3)
        const size = new Uint8Array(list.length * 4)
        const tint = new Uint8Array(list.length * 4)
        const low = new Vector3(Infinity, Infinity, Infinity)
        const high = new Vector3(-Infinity, -Infinity, -Infinity)
        list.forEach((t, k) => {
          pos.set([trees.x[t], trees.y[t], trees.z[t]], k * 3)
          size.set(trees.size.subarray(t * 4, t * 4 + 4), k * 4)
          tint.set(trees.tint.subarray(t * 4, t * 4 + 4), k * 4)
          low.set(Math.min(low.x, trees.x[t]), Math.min(low.y, trees.y[t]), Math.min(low.z, trees.z[t]))
          high.set(Math.max(high.x, trees.x[t]), Math.max(high.y, trees.y[t] + 40), Math.max(high.z, trees.z[t]))
        })
        geo.setAttribute('iPos', new InstancedBufferAttribute(pos, 3))
        geo.setAttribute('iSize', new InstancedBufferAttribute(size, 4, true))
        geo.setAttribute('iTint', new InstancedBufferAttribute(tint, 4, true))
        geo.instanceCount = list.length
        const middle = low.clone().add(high).multiplyScalar(0.5)
        geo.boundingSphere = new Sphere(middle, middle.distanceTo(high) + 12)
        const mesh = new Mesh(geo, material)
        mesh.name = 'far-trees'
        this.root.add(mesh)
        this.squares.push(mesh)
        yield
      }
    }
  }

  /** `player` is null when there is nobody to keep in view. */
  update(camera: PerspectiveCamera, light: Vector3, player: { x: number; y: number; z: number } | null): void {
    const at = camera.position
    eye.value.copy(at)
    if (light.lengthSq() > 0) lightFrom.value.copy(light).normalize()
    if (player) subject.value.set(player.x, player.y + 1.2, player.z, 1)
    else subject.value.w = 0
    const { near, mid, shade } = this.tier
    const q = camera.quaternion
    const turned = Math.abs(q.x - this.lastView.x) + Math.abs(q.y - this.lastView.y) + Math.abs(q.z - this.lastView.z) + Math.abs(q.w - this.lastView.w)
    if (this.stale || turned > 0.03 || at.distanceToSquared(this.lastEye) > 2) {
      this.stale = false
      this.lastEye.copy(at)
      this.lastView.set(q.x, q.y, q.z, q.w)
      camera.updateMatrixWorld()
      this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth)
      for (const copies of this.near) copies.n = 0
      for (const copies of this.mid) copies.n = 0
      for (const stand of this.stands) {
        const { trees } = stand
        const { x, y, z, size } = trees
        // A big tree counts as nearer than it is, up to this much.
        const visit = (i: number) => {
          const h = size[i * 4 + 1] * 0.2
          const d = Math.hypot(x[i] - at.x, z[i] - at.z) * Math.min(1.7, Math.max(0.62, 10 / Math.max(h, 1)))
          if (d > mid + 3) return
          const r = size[i * 4] * 0.08
          this.ball.center.set(x[i], y[i] + h * 0.5, z[i])
          this.ball.radius = Math.max(h * 0.5, r * 1.5) + 2 + d * 0.05
          if (!this.frustum.intersectsSphere(this.ball)) return
          const model = size[i * 4 + 3]
          if (d < near + 3) this.near[model].add(trees, i)
          if (d > near * 0.84 - 3) this.mid[model].add(trees, i)
        }
        this.around(at.x, at.z, mid / 0.62 + 4, visit, stand)
      }
      for (const copies of this.near) copies.send()
      for (const copies of this.mid) copies.send()
      // Past this a tree is a speck in the haze.
      for (const square of this.squares) {
        const { center, radius } = square.geometry.boundingSphere!
        square.visible = at.distanceTo(center) - radius < this.tier.far
      }
    }
    if (Math.hypot(at.x - this.shadeAt.x, at.z - this.shadeAt.z) > 14) {
      this.shadeAt.copy(at)
      this.shade.n = 0
      for (const stand of this.stands) this.around(at.x, at.z, shade, (i) => this.shade.add(stand.trees, i), stand)
      this.shade.send()
    }
  }

  /** Visit every tree in the cells within `reach` of a point. Some are a little farther off. */
  private around(x: number, z: number, reach: number, visit: (i: number) => void, stand = this.town): void {
    const { cols, rows, cell, start, originX, originZ } = stand
    const i0 = Math.max(0, Math.floor((x - reach - originX) / cell))
    const i1 = Math.min(cols - 1, Math.floor((x + reach - originX) / cell))
    const j0 = Math.max(0, Math.floor((z - reach - originZ) / cell))
    const j1 = Math.min(rows - 1, Math.floor((z + reach - originZ) / cell))
    for (let j = j0; j <= j1; j++) {
      const gz = Math.max(originZ + j * cell - z, z - originZ - (j + 1) * cell, 0)
      for (let i = i0; i <= i1; i++) {
        const gx = Math.max(originX + i * cell - x, x - originX - (i + 1) * cell, 0)
        if (gx * gx + gz * gz > reach * reach) continue
        const c = j * cols + i
        for (let t = start[c]; t < start[c + 1]; t++) visit(t)
      }
    }
  }

  /** Middle and radius of every crown in a box, for the map. */
  crowns({ x0, z0, x1, z1 }: { x0: number; z0: number; x1: number; z1: number }, visit: (x: number, z: number, r: number) => void): void {
    const { x, z, size } = this.town.trees
    this.around((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + 8, (i) => {
      const r = size[i * 4] * 0.08
      if (x[i] + r > x0 && x[i] - r < x1 && z[i] + r > z0 && z[i] - r < z1) visit(x[i], z[i], r)
    })
  }

  /** The tree whose trunk is closest to a point, within two metres of it. */
  nearest(x: number, z: number): { id: number; x: number; y: number; z: number; tall: number; conifer: boolean } | null {
    const { trees } = this.town
    let [id, best] = [-1, 2]
    this.around(x, z, 2, (i) => {
      const d = Math.hypot(trees.x[i] - x, trees.z[i] - z)
      if (d < best) [id, best] = [i, d]
    })
    if (id < 0) return null
    return { id, x: trees.x[id], y: trees.y[id], z: trees.z[id], tall: trees.size[id * 4 + 1] * 0.2, conifer: trees.size[id * 4 + 3] >> 1 === 3 }
  }

  /** `count` places on a tree, `leafy` of them out among the leaves and the rest on its bark. */
  *perches(id: number, count: number, leafy: number): Iterable<[number, number, number]> {
    const { trees } = this.town
    const [wide, tall, turn] = [trees.size[id * 4] * 0.08, trees.size[id * 4 + 1] * 0.2, (trees.size[id * 4 + 2] / 255) * TAU]
    const { full } = this.shapes[trees.size[id * 4 + 3]]
    const at = full.getAttribute('position')
    const leaf = full.getAttribute('leafy')
    const index = full.index!.array
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    // Faces of each sort with the area up to and including them, to pick from by size.
    const sorts = [0, 1].map(() => ({ faces: [] as number[], area: [] as number[], all: 0 }))
    const corner = (k: number) => [at.getX(k) * wide, at.getY(k) * tall, at.getZ(k) * wide]
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [corner(index[t]), corner(index[t + 1]), corner(index[t + 2])]
      // The foot of the trunk stays bare, and so do the twigs at the very top.
      const mid = (a[1] + b[1] + c[1]) / 3 / tall
      if (mid < 0.06 || mid > 0.97) continue
      const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const sort = sorts[leaf.getX(index[t]) > 0.5 ? 1 : 0]
      sort.all += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
      sort.faces.push(t)
      sort.area.push(sort.all)
    }
    for (let n = 0; n < count; n++) {
      const { faces, area, all } = sorts[n < count * leafy ? 1 : 0]
      if (!all) continue
      const want = hash01(id * 31 + n * 7 + 1) * all
      let [lo, hi] = [0, area.length - 1]
      while (lo < hi) {
        const half = (lo + hi) >> 1
        if (area[half] < want) lo = half + 1
        else hi = half
      }
      const t = faces[lo]
      let [u, v] = [hash01(id * 17 + n * 13 + 2), hash01(id * 23 + n * 11 + 3)]
      if (u + v > 1) [u, v] = [1 - u, 1 - v]
      const [a, b, c] = [corner(index[t]), corner(index[t + 1]), corner(index[t + 2])]
      const [px, py, pz] = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * u + (c[k] - a[k]) * v)
      yield [trees.x[id] + px * cos + pz * sin, trees.y[id] + py, trees.z[id] + pz * cos - px * sin]
    }
  }

  /** Some tree between `near` and `far` from a point, taller than a person. */
  perch(x: number, z: number, near: number, far: number): { x: number; y: number; z: number; tall: number } | null {
    const { trees } = this.town
    let found = -1
    let seen = 0
    this.around(x, z, far, (i) => {
      const d = Math.hypot(trees.x[i] - x, trees.z[i] - z)
      if (d < near || d > far || trees.size[i * 4 + 1] < 20) return
      if (Math.random() * ++seen < 1) found = i
    })
    return found < 0 ? null : { x: trees.x[found], y: trees.y[found], z: trees.z[found], tall: trees.size[found * 4 + 1] * 0.2 }
  }

  /** How many trees stand within `reach` of a point. */
  count(x: number, z: number, reach: number): number {
    const { trees } = this.town
    let n = 0
    this.around(x, z, reach, (i) => {
      if (Math.hypot(trees.x[i] - x, trees.z[i] - z) < reach) n++
    })
    return n
  }

  /** Trunks whose bark comes within `reach` of a point. */
  trunks(x: number, z: number, reach: number): Trunk[] {
    const out: Trunk[] = []
    const { trees } = this.town
    this.around(x, z, reach + 1.5, (i) => {
      const r = TRUNK[trees.size[i * 4 + 3] >> 1] * trees.size[i * 4] * 0.08
      if (r > 0 && Math.hypot(trees.x[i] - x, trees.z[i] - z) < reach + r) out.push({ x: trees.x[i], z: trees.z[i], y: trees.y[i], r })
    })
    return out
  }
}

/** Numbers per corner of a model: place, normal, picture, shade, leafy, lod, and a spare. */
const CORNER = 12

type Shape = { full: BufferGeometry; light: BufferGeometry; wide: number }

function readModels(file: ArrayBuffer): Shape[] {
  const view = new DataView(file)
  const kinds = view.getUint16(4, true)
  let head = 8
  let o = head + kinds * 2 * 16
  const read = (lod: number) => {
    const verts = view.getUint32(head, true)
    const corners = view.getUint32(head + 4, true)
    const wide = view.getFloat32(head + 12, true)
    head += 16
    // One buffer for everything about a corner, because WebGPU only takes eight per draw.
    const data = new Float32Array(verts * CORNER)
    for (let i = 0; i < verts; i++, o += 16) {
      const k = i * CORNER
      for (let c = 0; c < 3; c++) {
        data[k + c] = view.getInt16(o + c * 2, true) / 8000
        data[k + 3 + c] = view.getInt8(o + 8 + c) / 127
      }
      data[k + 6] = view.getUint16(o + 12, true) / 65535
      data[k + 7] = view.getUint16(o + 14, true) / 65535
      data[k + 8] = view.getUint8(o + 6) / 255
      data[k + 9] = view.getUint8(o + 7) > 127 ? 1 : 0
      data[k + 10] = lod
    }
    const packed = new InterleavedBuffer(data, CORNER)
    const geo = new BufferGeometry()
    geo.setAttribute('position', new InterleavedBufferAttribute(packed, 3, 0))
    geo.setAttribute('normal', new InterleavedBufferAttribute(packed, 3, 3))
    geo.setAttribute('uv', new InterleavedBufferAttribute(packed, 2, 6))
    geo.setAttribute('shade', new InterleavedBufferAttribute(packed, 1, 8))
    geo.setAttribute('leafy', new InterleavedBufferAttribute(packed, 1, 9))
    geo.setAttribute('lod', new InterleavedBufferAttribute(packed, 1, 10))
    geo.setIndex(new BufferAttribute(new Uint16Array(file.slice(o, o + corners * 2)), 1))
    o += corners * 2
    o += (4 - (o % 4)) % 4
    return { geo, wide }
  }
  const out: Shape[] = []
  for (let k = 0; k < kinds; k++) {
    const full = read(0)
    const light = read(1)
    out.push({ full: full.geo, light: light.geo, wide: full.wide })
  }
  return out
}
