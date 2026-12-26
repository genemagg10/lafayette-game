import { CustomBlending, DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Mesh, MeshStandardNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PhysicalLightingModel, RedFormat, RepeatWrapping, RGBAFormat, Vector4, type Node, type NodeBuilder } from 'three/webgpu'
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, mix, normalWorld, output, positionWorld, reflector, screenSize, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import { throughAir } from './fog.ts'
import type { Heightfield } from './height.ts'
import { hash01 } from './math.ts'
import { mirrored } from './mirror.ts'
import { sunk } from './sink.ts'
import { noiseTexture } from './noise.ts'
import { pelted, rainfall, type Gathered } from './wet.ts'
import { overcastShade, windStrength, windTime } from './wind.ts'

type Float = Node<'float'>
type Vec2 = Node<'vec2'>
type Vec3 = Node<'vec3'>

const SHEET = 256
/** The steepest slope the sheet can hold, in units of the usual one. */
const SPAN = 3.4

/**
 * Small waves, repeating. Red and green: which way the water leans. Blue: how much it leans at all,
 * so that waves too small for the picture still blur what the water mirrors instead of leaving it like glass.
 */
function ripples(): DataTexture {
  const [sx, sy] = [new Float32Array(SHEET * SHEET), new Float32Array(SHEET * SHEET)]
  const [cosX, sinX, cosY, sinY] = Array.from({ length: 4 }, () => new Float32Array(SHEET))
  for (let w = 0; w < 30; w++) {
    const crests = 2.5 + hash01(w * 13 + 5) ** 1.4 * 24
    const angle = (hash01(w * 7 + 1) - 0.5) * 2.5
    const [u, v] = [Math.round(Math.cos(angle) * crests), Math.round(Math.sin(angle) * crests)]
    const k = Math.hypot(u, v)
    if (!k) continue
    // A second wave twice as fine on the back of each one makes its crest sharp and its trough round.
    for (const [m, share] of [[1, 1], [2, 0.42]]) {
      const phase = hash01(w * 3) * 6.283 * m + (m === 2 ? Math.PI / 2 : 0)
      for (let i = 0; i < SHEET; i++) {
        const [a, b] = [((u * m * i) / SHEET) * Math.PI * 2 + phase, ((v * m * i) / SHEET) * Math.PI * 2]
        cosX[i] = Math.cos(a)
        sinX[i] = Math.sin(a)
        cosY[i] = Math.cos(b)
        sinY[i] = Math.sin(b)
      }
      const steep = share / k ** 0.35
      const [gx, gy] = [(steep * u) / k, (steep * v) / k]
      for (let y = 0, o = 0; y < SHEET; y++) {
        const [c, s] = [cosY[y], sinY[y]]
        for (let x = 0; x < SHEET; x++, o++) {
          const wave = cosX[x] * c - sinX[x] * s
          sx[o] += wave * gx
          sy[o] += wave * gy
        }
      }
    }
  }
  let sum = 0
  for (let o = 0; o < sx.length; o++) sum += sx[o] ** 2 + sy[o] ** 2
  const unit = 1 / Math.sqrt(sum / 2 / sx.length) / SPAN
  const data = new Uint8Array(SHEET * SHEET * 4)
  for (let o = 0; o < sx.length; o++) {
    const [a, b] = [Math.max(-1, Math.min(1, sx[o] * unit)), Math.max(-1, Math.min(1, sy[o] * unit))]
    data[o * 4] = Math.round(127.5 + a * 127.5)
    data[o * 4 + 1] = Math.round(127.5 + b * 127.5)
    data[o * 4 + 2] = Math.round(((a * a + b * b) / 2) * 255)
    data[o * 4 + 3] = 255
  }
  const tex = new DataTexture(data, SHEET, SHEET, RGBAFormat)
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 8
  tex.colorSpace = LinearSRGBColorSpace
  tex.needsUpdate = true
  return tex
}

const DEEPEST = 4
const CELL = 4

/** How deep the reservoir is, up to four metres, and where on the map its sheet lies: west, north, one over its width and depth. */
const bed = { map: texture(new DataTexture(new Uint8Array([255]), 1, 1, RedFormat)), box: uniform(new Vector4(0, 0, 0, 0)) }

/** Read how deep the water is all over the reservoir, so that its edges are shallow. */
export function sound(level: number, rim: readonly (readonly [number, number])[], height: Heightfield): void {
  const [xs, zs] = [rim.map(([x]) => x), rim.map(([, z]) => z)]
  const [west, north] = [Math.min(...xs) - CELL, Math.min(...zs) - CELL]
  const [cols, rows] = [Math.ceil((Math.max(...xs) + CELL - west) / CELL), Math.ceil((Math.max(...zs) + CELL - north) / CELL)]
  const data = new Uint8Array(cols * rows)
  for (let j = 0, o = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, o++) data[o] = Math.round(Math.max(0, Math.min(1, (level - height.sample(west + (i + 0.5) * CELL, north + (j + 0.5) * CELL)) / DEEPEST)) * 255)
  }
  const tex = new DataTexture(data, cols, rows, RedFormat)
  tex.minFilter = tex.magFilter = LinearFilter
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  bed.map.value.dispose()
  bed.map.value = tex
  bed.box.value.set(west, north, 1 / (cols * CELL), 1 / (rows * CELL))
}

const noiseAt = (at: Vec2) => texture(noiseTexture()).sample(at as never)

let sheet: DataTexture | null = null

/** How the surface leans at a spot, and how much of its leaning is lost between two pixels. */
function surface(xz: Vec2): { lean: Vec2; lost: Float } {
  const map = texture((sheet ??= ripples()))
  // Puffs of wind roughen it in patches that wander over the lake, and leave others like glass.
  const puffs = noiseAt(xz.mul(0.0043).add(windTime.mul(vec2(0.0021, 0.0013)))).r.mul(0.7).add(noiseAt(xz.yx.mul(0.017).sub(windTime.mul(0.0032))).r.mul(0.3))
  const wind = windStrength.sub(0.2).mul(0.16).add(0.01).mul(smoothstep(0.38, 0.68, puffs).mul(1.5).add(0.28)).toVar()
  // No two stretches of water share a pattern, or its rows would show from the dam.
  const bent = xz.add(vec2(noiseAt(xz.mul(0.0061)).r, noiseAt(xz.yx.mul(0.0073)).r).sub(0.5).mul(22)).toVar()
  let lean = vec2(0, 0) as unknown as Vec2
  let lost = float(0) as unknown as Float
  for (const [tile, turn, speed, share] of [[3.7, 0.4, 0.5, 0.72], [9.1, -0.5, 0.85, 0.58], [37, 1.1, 1.5, 0.38]]) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)]
    const along = vec2(bent.x.mul(c).add(bent.y.mul(s)).sub(windTime.mul(speed)), bent.y.mul(c).sub(bent.x.mul(s))).div(tile)
    const read = map.sample(along)
    const tilt = read.rg.mul(2).sub(1).mul(SPAN)
    lean = lean.add(vec2(tilt.x.mul(c).sub(tilt.y.mul(s)), tilt.x.mul(s).add(tilt.y.mul(c))).mul(share)) as unknown as Vec2
    lost = lost.add(read.b.mul(SPAN * SPAN).sub(tilt.dot(tilt).mul(0.5)).max(0).mul(share * share)) as unknown as Float
  }
  return { lean: lean.mul(wind) as Vec2, lost: lost.mul(wind).mul(wind) as Float }
}

type Glass = ReturnType<typeof reflector>

/** Where the ruffled part of a wave looks: mostly up, since the sides that face you are the ones you see. */
const FACETS = [
  [-0.75, 0.2],
  [0.05, 0.27],
  [0.8, 0.25],
  [1.6, 0.17],
  [2.6, 0.11],
]

interface Look {
  /** Height of the surface. */
  level: Float
  /** How far the waves between two pixels lean. */
  rough: Float
  /** The scene again, seen from below the water, `scale` of the picture's size. */
  glass: Glass | null
  scale: number
  /** How much of it there is at a spot, from nothing on the bank to 1. */
  share?: Float
}

/** Water mirrors the shore and the sky, and smears them the more it is ruffled. The sun only glitters on it when it is out. */
class WaterLight extends PhysicalLightingModel {
  private readonly look: Look

  constructor(look: Look) {
    super()
    this.look = look
  }

  override direct(struck: Parameters<PhysicalLightingModel['direct']>[0], builder: NodeBuilder): void {
    const { reflectedLight } = struck
    const shine = vec3(0).toVar()
    super.direct({ ...struck, reflectedLight: { ...reflectedLight, directSpecular: shine } } as typeof struck, builder)
    ;(reflectedLight as unknown as Gathered['reflectedLight']).directSpecular.addAssign(shine.mul(overcastShade.mul(0.94).oneMinus()).mul(this.look.share ?? 1))
  }

  override indirectSpecular(builder: NodeBuilder): void {
    const { radiance } = (builder as unknown as { context: Gathered }).context
    const { level, rough, glass, scale } = this.look
    const toward = positionWorld.sub(cameraPosition).normalize().toVar()
    const ahead = vec3(toward.x, 0, toward.z).normalize().toVar()
    /** Which way light comes from that a wave leaning `much` toward you throws at you. */
    const facet = (much: number) => {
      const way = toward.reflect(normalWorld.sub(ahead.mul(rough.mul(much))).normalize() as never) as unknown as Vec3
      return vec3(way.x, way.y.max(0.012), way.z)
    }
    /** How many times to halve a picture so many pixels tall for all that a wave throws together. */
    const soft = (tall: number | Float) => rough.mul(0.4).mul((cameraProjectionMatrix as unknown as { element: (i: number) => Node<'vec4'> }).element(1).y).mul(tall).max(1).log2()
    if (glass) {
      const blur = soft(screenSize.y.mul(scale) as unknown as Float).toVar()
      const seen = vec3(0).toVar()
      for (const [much, share] of FACETS) {
        // The mirror's picture is the one seen from as far below the water as the camera is above it.
        const goal = positionWorld.add(facet(much).mul(130))
        const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(goal.x, level.mul(2).sub(goal.y), goal.z, 1)).toVar()
        const at = clip.xy.div(clip.w).mul(vec2(0.5, -0.5)).add(0.5).toVar()
        const rim = at.min(at.oneMinus())
        const there = glass.sample(vec2(at.x.oneMinus(), at.y)).level(blur).rgb.min(vec3(14))
        seen.addAssign(mix(radiance, there, smoothstep(-0.02, 0.05, rim.x.min(rim.y))).mul(share))
      }
      radiance.assign(seen)
    } else radiance.assign(mirrored(radiance, positionWorld, facet(0.6), float(1.2), float(520), soft(540).add(0.5)))
    if (this.look.share) radiance.mulAssign(this.look.share)
    super.indirectSpecular(builder)
  }
}

class WaterMaterial extends MeshStandardNodeMaterial {
  static override get type(): string {
    return 'WaterMaterial'
  }

  look: Look | null = null

  override setupLightingModel(): PhysicalLightingModel {
    return new WaterLight(this.look!)
  }
}

/** A lake or a pond. With a `glass` it mirrors everything around it, otherwise what is in the picture. */
export function waterMaterial(glass: Glass | null = null, scale = 1): MeshStandardNodeMaterial {
  const material = new WaterMaterial({ color: 0xffffff, metalness: 0 })
  material.name = 'water'
  const xz = vec2(positionWorld.x, positionWorld.z) as unknown as Vec2
  const away = positionWorld.sub(cameraPosition).length()
  const { lean, lost } = surface(xz)
  // Rain dulls it, far off as a whole and close by with a ring for each drop.
  const spread = lost.add(rainfall.mul(0.0035)).toVar()
  const tilt = lean.sub(pelted(xz, away as never).mul(0.4))
  const normal = vec3(tilt.x.negate(), 1, tilt.y.negate()).normalize().toVar()
  material.normalNode = cameraViewMatrix.transformDirection(normal) as never
  material.roughnessNode = spread.mul(2).add(0.0016).sqrt().sqrt() as never
  material.look = { level: positionWorld.y as unknown as Float, rough: spread.sqrt() as unknown as Float, glass, scale }

  const { map, box } = bed
  const at = xz.sub(box.xy).mul(box.zw)
  const inside = step(0, at.x).mul(step(0, at.y)).mul(step(at.x, 1)).mul(step(at.y, 1)).mul(step(1e-6, box.z))
  const lap = noiseAt(xz.mul(0.09).add(windTime.mul(0.011))).g.sub(0.5).mul(0.06)
  const deep = mix(float(DEEPEST), map.sample(at as never).r.mul(DEEPEST).add(lap), inside).max(0)
  /** How much of the ground under the water still shows. */
  const clear = exp(deep.mul(-1.5)).toVar()
  const facing = normal.dot(cameraPosition.sub(positionWorld).normalize()).clamp()
  const glance = facing.oneMinus().pow(5).mul(0.98).add(0.02)
  const down = positionWorld.sub(cameraPosition).normalize().y.negate().clamp(0, 1)
  const body = mix(vec3(0.018, 0.05, 0.052), vec3(0.027, 0.078, 0.064), down.mul(0.6).add(noiseAt(xz.mul(0.0031) as unknown as Vec2).r.mul(0.4)))
  material.colorNode = mix(body, vec3(0.13, 0.125, 0.07), clear.mul(0.5)).mul(clear.oneMinus()) as never
  // What it mirrors stays whole where the water is shallow, so the color is not weakened along with the rest.
  material.opacityNode = clear.mul(glance.oneMinus()).oneMinus() as never
  material.transparent = true
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = OneMinusSrcAlphaFactor
  // The bank gives way with distance, so the water has to give way as much, or it would climb.
  material.vertexNode = sunk(vec3(0, 1, 0)) as never
  return material
}

/** How much wider a creek is with the wet gravel along it. */
export const BESIDE = 1.4

/**
 * A creek: clear over its stones by the banks, brown and green in the middle, with riffles that run downstream.
 * `flow` has the way across from -1 to 1, gravel included, metres downstream and across, and 0 where it goes into
 * a pipe. `way` is the direction it runs.
 */
export function creekMaterial(): MeshStandardNodeMaterial {
  const material = new WaterMaterial({ color: 0xffffff, metalness: 0 })
  material.name = 'creek'
  const flow = varying(attribute<'vec4'>('flow', 'vec4'))
  const way = varying(attribute<'vec2'>('way', 'vec2'))
  const xz = vec2(positionWorld.x, positionWorld.z) as unknown as Vec2
  // Its banks wander in and out by more than the map knows.
  const off = flow.x.abs().mul(BESIDE).add(noiseAt(xz.mul(0.13)).r.sub(0.5).mul(0.55)).add(noiseAt(xz.mul(0.7)).g.sub(0.5).mul(0.2)).toVar()
  const share = smoothstep(0.98, 0.84, off).mul(smoothstep(0, 1, flow.w)).toVar()
  // Gravel and mud under it and along it, which stay wet.
  const grit = noiseAt(xz.mul(0.43) as unknown as Vec2).toVar()
  const gravel = smoothstep(1.32, 0.95, off.add(grit.b.sub(0.5).mul(0.5))).mul(smoothstep(1, 0.86, flow.x.abs())).mul(smoothstep(0, 1, flow.w)).mul(0.8).toVar()
  const stones = mix(vec3(0.05, 0.041, 0.029), vec3(0.17, 0.155, 0.13), smoothstep(0.5, 0.64, grit.r).mul(noiseAt(vec2(xz.y, xz.x).mul(0.61) as unknown as Vec2).g))
  const deep = smoothstep(0.95, 0.2, off).mul(0.62)
  // Pools lie still, and between them the water hurries over stones.
  const haste = smoothstep(0.42, 0.66, noiseAt(vec2(flow.y.mul(0.021), 0.37) as unknown as Vec2).r).mul(0.85).add(0.15).toVar()
  const map = texture((sheet ??= ripples()))
  let lean = vec2(0, 0) as unknown as Vec2
  let lost = float(0) as unknown as Float
  for (const [tile, speed, much] of [[2.6, 0.62, 0.6], [1.1, 0.95, 0.5]]) {
    const read = map.sample(vec2(flow.y.sub(windTime.mul(speed)), flow.z).div(tile))
    const tilt = read.rg.mul(2).sub(1).mul(SPAN)
    lean = lean.add(tilt.mul(much)) as unknown as Vec2
    lost = lost.add(read.b.mul(SPAN * SPAN).sub(tilt.dot(tilt).mul(0.5)).max(0).mul(much * much)) as unknown as Float
  }
  const rough = haste.mul(0.085).toVar()
  const away = positionWorld.sub(cameraPosition).length()
  const spread = lost.mul(rough).mul(rough).add(rainfall.mul(0.0035)).toVar()
  // From along and across to the map's own axes.
  const local = lean.mul(rough)
  const tilt = vec2(way.x.mul(local.x).sub(way.y.mul(local.y)), way.y.mul(local.x).add(way.x.mul(local.y))).sub(pelted(xz, away as never).mul(0.4))
  const normal = vec3(tilt.x.negate(), 1, tilt.y.negate()).normalize().toVar()
  material.normalNode = cameraViewMatrix.transformDirection(normal) as never
  material.roughnessNode = mix(0.75, spread.mul(2).add(0.003).sqrt().sqrt(), share) as never
  material.look = { level: positionWorld.y as unknown as Float, rough: spread.sqrt() as unknown as Float, glass: null, scale: 1, share: share as unknown as Float }

  const clear = exp(deep.mul(-3.4)).toVar()
  const facing = normal.dot(cameraPosition.sub(positionWorld).normalize()).clamp()
  const glance = facing.oneMinus().pow(5).mul(0.98).add(0.02)
  const body = mix(vec3(0.03, 0.036, 0.022), vec3(0.052, 0.05, 0.028), noiseAt(xz.mul(0.09) as unknown as Vec2).b)
  // How much of what lies below comes through.
  const through = mix(1, clear.mul(glance.oneMinus()), share).toVar()
  material.colorNode = body.mul(clear.oneMinus()).mul(share).add(stones.mul(gravel).mul(through)) as never
  material.opacityNode = through.mul(gravel.oneMinus()).oneMinus() as never
  material.transparent = true
  material.depthWrite = false
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = OneMinusSrcAlphaFactor
  // Haze lies over as much of it as there is.
  material.fog = false
  material.outputNode = vec4(throughAir(output.rgb.div(output.a.max(0.01)) as unknown as Vec3, positionWorld as unknown as Vec3).mul(output.a), output.a) as never
  return material
}

/** The reservoir with everything around it mirrored, which draws the scene a second time. */
export class MirrorLake extends Mesh {
  private readonly glass: Glass

  constructor(flat: Mesh, scale: number) {
    const glass = reflector({ resolutionScale: scale, generateMipmaps: true })
    super(flat.geometry, waterMaterial(glass, scale))
    this.glass = glass
    this.name = 'water'
    this.position.copy(flat.position)
    this.rotation.copy(flat.rotation)
    this.add(glass.target)
  }

  dispose(): void {
    this.removeFromParent()
    ;(this.material as MeshStandardNodeMaterial).dispose()
    this.glass.dispose()
  }
}
