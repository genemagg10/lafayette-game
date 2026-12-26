import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, mix, positionGeometry, screenSize, smoothstep, uniform, varying, vec3, vec4 } from 'three/tsl'
import { hash01 } from './math.ts'
import { murk } from './wind.ts'

type Float = Node<'float'>

/** How far the lamps of the town are on: 0 by day, 1 after dark. */
export const dusk = uniform(0)

/** Smallest a light is ever drawn, in pixels from its middle to its edge. */
const LEAST = 2.4

/** What a light can go by when it decides how bright it is: the way to the eye, and a number of its own from 0 to 1. */
interface Sight {
  eye: Node<'vec3'>
  lot: Float
}

/**
 * The glare around lamps at night. A few hundred metres off, a lamp is smaller than a pixel and its glare
 * is all there is to see of it, so this is also what the town is made of from the hills.
 */
export class Halos {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>
  private readonly spot: THREE.InstancedBufferAttribute
  private readonly tint: THREE.InstancedBufferAttribute
  private n = 0

  /** `material` comes from `glareMaterial`. Without one these are street lamps. */
  constructor(capacity: number, material = lampGlare(), moving = false) {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    this.spot = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    if (moving) for (const attr of [this.spot, this.tint]) attr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('spot', this.spot)
    geo.setAttribute('tint', this.tint)
    geo.instanceCount = 0
    this.mesh = new THREE.Mesh(geo, material)
    this.mesh.name = 'halos'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.mesh.visible = false
  }

  /** `radius` is how far the glare reaches up close, in metres. */
  put(x: number, y: number, z: number, radius: number, r: number, g: number, b: number): void {
    if (this.n >= this.spot.count) return
    this.spot.setXYZW(this.n, x, y, z, radius)
    this.tint.setXYZW(this.n, r, g, b, hash01(this.n * 7 + 3))
    this.n += 1
  }

  /** Hand over what was put since the last time. */
  send(): void {
    const { n } = this
    this.mesh.geometry.instanceCount = n
    for (const attr of [this.spot, this.tint]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, n * 4)
      attr.needsUpdate = n > 0
    }
    this.n = 0
  }

  /** Nothing is drawn while everything is off. */
  show(on: boolean): void {
    this.mesh.visible = on && this.mesh.geometry.instanceCount > 0
  }
}

let lamps: MeshBasicNodeMaterial | null = null

/** Lamps over the ground shine down, so there is less of them from above. Each comes on when it feels like it. */
const lampGlare = () => (lamps ??= glareMaterial(({ eye, lot }) => mix(float(1), float(0.62), smoothstep(0.1, 0.8, eye.y)).mul(smoothstep(lot.mul(0.6), lot.mul(0.6).add(0.2), dusk))))

/**
 * Squares that turn to the eye. `on` is how much of a light goes that way. They are held `hold` metres
 * toward the eye, so that what a light hangs in does not hide it.
 */
export function glareMaterial(on: (sight: Sight) => Float, hold = 0.45): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  mat.fog = false
  const spot = attribute<'vec4'>('spot', 'vec4')
  const tint = attribute<'vec4'>('tint', 'vec4')
  const view = cameraViewMatrix.mul(vec4(spot.xyz, 1)).xyz
  const away = view.length().max(0.1)
  const lens = (cameraProjectionMatrix as unknown as { element: (i: number) => { y: Float } }).element(1).y
  const pixel = away.mul(2).div(lens.mul(screenSize.y))
  // Fog spreads it: wider, with more of it away from the lamp, the more of it there is on the way.
  const spread = murk.mul(smoothstep(4, 50, away))
  const reach = spot.w.mul(spread.mul(3).add(1))
  const size = reach.max(pixel.mul(LEAST))
  const near = view.mul(float(hold).div(away).min(0.2).oneMinus())
  mat.vertexNode = cameraProjectionMatrix.mul(vec4(near.add(vec3(positionGeometry.xy.mul(size), 0)), 1)) as never
  const from = varying(positionGeometry.xy).length()
  const glow = from.oneMinus().max(0).pow(2.7).mul(varying(spread).mul(0.5).add(0.3)).add(smoothstep(varying(spread).mul(-0.2).add(0.26), 0, from).mul(0.9))
  const air = exp(away.mul(murk.mul(0.0024).add(0.00022)).negate())
  const lit = on({ eye: cameraPosition.sub(spot.xyz).div(away), lot: tint.w })
  const strength = varying(lit.mul(air).mul(reach.div(size).min(1).pow(0.7)))
  mat.colorNode = varying(tint.xyz).mul(strength).mul(glow) as never
  return mat
}
