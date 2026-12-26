import { MeshStandardNodeMaterial, PhysicalLightingModel, type Node, type NodeBuilder } from 'three/webgpu'
import { Fn, If, cameraPosition, cameraViewMatrix, float, fract, hash, mix, normalViewGeometry, normalWorld, normalWorldGeometry, positionWorld, roughness, sin, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { streaks } from './glints.ts'
import { mirrored } from './mirror.ts'
import { noiseTexture } from './noise.ts'
import { overcastShade, windTime } from './wind.ts'

type Float = Node<'float'>
type Vec2 = Node<'vec2'>
type Vec3 = Node<'vec3'>

/** 0 dry, 1 soaked. It takes a minute to dry. */
export const wetness = uniform(0)
/** How hard it rains right now. */
export const rainfall = uniform(0)

const noiseAt = (at: unknown) => texture(noiseTexture()).sample(at as never)

/** Rings where drops land, as the slope of the water. `size` is metres to a drop. */
function rings(at: Vec2, size: number, lot: number): Vec2 {
  const cell = at.div(size).floor()
  const id = cell.dot(vec2(1, 157)).add(100000 + lot)
  const beat = windTime.mul(hash(id).mul(0.5).add(0.9)).add(hash(id.add(7)).mul(9))
  const age = fract(beat)
  const roll = id.add(beat.floor().mul(31))
  const middle = vec2(hash(roll.add(3)), hash(roll.add(5))).mul(0.5).add(0.25)
  const off = at.div(size).sub(cell).sub(middle)
  const far = off.length().max(0.001)
  const front = far.sub(age.mul(0.3))
  const wave = sin(front.mul(70)).mul(smoothstep(0.075, 0, front.abs())).mul(age.oneMinus())
  return off.div(far).mul(wave) as unknown as Vec2
}

/** A field of them, gone where they would be too small to see. */
export const pelted = Fn(([at, away]: [Vec2, Float]) => {
  const slope = vec2(0, 0).toVar()
  If(rainfall.greaterThan(0.02).and(away.lessThan(34)), () => {
    slope.addAssign(rings(at, 0.23, 0).add(rings(at.add(vec2(0.11, 0.17)), 0.31, 5000)).mul(smoothstep(34, 8, away)).mul(rainfall))
  })
  return slope
})

export interface Gathered {
  radiance: Vec3 & { assign: (light: unknown) => void }
  reflectedLight: { directSpecular: { addAssign: (light: unknown) => void } }
}

/** What the sky and the street round about throw back off a wet street, and none of the sun, which is behind the clouds. */
class WetLight extends PhysicalLightingModel {
  override direct(struck: Parameters<PhysicalLightingModel['direct']>[0], builder: NodeBuilder): void {
    const { reflectedLight } = struck
    const shine = vec3(0).toVar()
    super.direct({ ...struck, reflectedLight: { ...reflectedLight, directSpecular: shine } } as typeof struck, builder)
    ;(reflectedLight as unknown as Gathered['reflectedLight']).directSpecular.addAssign(shine.mul(overcastShade.mul(wetness.min(1)).mul(0.92).oneMinus()))
  }

  override indirectSpecular(builder: NodeBuilder): void {
    const { radiance, reflectedLight } = (builder as unknown as { context: Gathered }).context
    If(wetness.greaterThan(0.004), () => {
      const toward = positionWorld.sub(cameraPosition).normalize().toVar()
      radiance.assign(mirrored(radiance, positionWorld, toward.reflect(normalWorld), float(0.28), float(18), float(1)))
      reflectedLight.directSpecular.addAssign(streaks(positionWorld, normalWorld, toward.negate(), roughness.clamp(0.05, 0.9)).mul(smoothstep(0, 0.4, wetness)))
    })
    super.indirectSpecular(builder)
  }
}

export class WetMaterial extends MeshStandardNodeMaterial {
  static override get type(): string {
    return 'WetMaterial'
  }

  override setupLightingModel(): PhysicalLightingModel {
    return new WetLight()
  }
}

interface Soak {
  /** How it looks dry. */
  color: Vec3
  roughness: Float
  /** How much darker it gets. Open-grained asphalt and concrete drink more than paint. */
  drink?: number
  /** How rough the film of water on it is. */
  film?: number
  /** How readily puddles form, 0 for never. */
  pools?: number
  /** Lies flat, and has no normals of its own. */
  flat?: boolean
}

/** Rain on something flat: it goes dark, then it shines, and water gathers in the dips and is the last to dry. */
export function soak(material: WetMaterial, { color, roughness, drink = 0.45, film = 0.13, pools = 1, flat = false }: Soak): void {
  const xz = vec2(positionWorld.x, positionWorld.z)
  /** How damp it is, how much of a puddle, and the lean of the water. Nothing is worked out while it is dry. */
  const water = Fn(() => {
    const out = vec4(0, 0, 0, 0).toVar()
    If(wetness.greaterThan(0.004), () => {
      const away = positionWorld.sub(cameraPosition).length()
      const dip = noiseAt(xz.mul(0.017)).r.mul(0.5).add(noiseAt(xz.yx.mul(0.071)).r.mul(0.42)).add(noiseAt(xz.mul(0.31)).g.mul(0.08)).toVar()
      // The film dries first where the ground is high.
      const damp = smoothstep(0, 0.3, wetness.sub(dip.oneMinus().sub(0.35).max(0).mul(0.35))).toVar()
      const brim = wetness.mul(0.36 * pools).add(0.1)
      const level = flat ? float(1) : smoothstep(0.984, 0.998, normalWorldGeometry.y)
      const pool = (pools ? smoothstep(brim, brim.sub(0.045), dip).mul(level).mul(smoothstep(0.02, 0.2, wetness)) : float(0)).toVar()
      // Stones stand up through a film, and rings run over a puddle.
      const grit = vec2(noiseAt(xz.mul(3.7)).g, noiseAt(xz.yx.mul(4.3).add(0.37)).g).sub(0.5).mul(damp).mul(pool.oneMinus()).mul(0.16)
      out.assign(vec4(damp, pool, grit.add(pelted(xz, away).mul(mix(damp.mul(0.05), float(0.32), pool)))))
    })
    return out
  })().toVar()
  const [damp, pool] = [water.x, water.y]
  const dark = mix(float(1), float(1 - drink), damp).mul(pool.mul(0.25).oneMinus())
  material.colorNode = mix(color, color.pow(vec3(1.12)).mul(1.1), damp).mul(dark) as never
  material.roughnessNode = mix(mix(roughness, float(film), damp), float(0.04), pool) as never
  const lean = cameraViewMatrix.transformDirection(vec3(1, 0, 0)).mul(water.z).add(cameraViewMatrix.transformDirection(vec3(0, 0, 1)).mul(water.w))
  material.normalNode = (flat ? cameraViewMatrix.transformDirection(vec3(0, 1, 0)) : normalViewGeometry).add(lean).normalize() as never
}

/** Bare ground and roofs, which only turn darker. */
export const dampened = (color: Vec3, drink = 0.3): Vec3 => color.mul(wetness.mul(drink).oneMinus()) as Vec3

