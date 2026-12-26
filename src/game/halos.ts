import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, mix, positionGeometry, screenSize, smoothstep, uniform, varying, vec3, vec4 } from 'three/tsl'
import { hash01 } from './math.ts'
import { farHaze } from './wind.ts'

/** Smallest a light is ever drawn, in pixels from its middle to its edge. */
const LEAST = 2.4

/**
 * The glare around lamps at night. A few hundred metres off, a lamp is smaller than a pixel and its glare
 * is all there is to see of it, so this is also what the town is made of from the hills.
 */
export class Halos {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>
  /** 0 by day, 1 after dark. In between, each lamp comes on when it feels like it. */
  readonly power = uniform(0)
  private readonly spot: THREE.InstancedBufferAttribute
  private readonly tint: THREE.InstancedBufferAttribute
  private n = 0

  constructor(capacity: number, moving = false) {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    this.spot = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    if (moving) for (const attr of [this.spot, this.tint]) attr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('spot', this.spot)
    geo.setAttribute('tint', this.tint)
    geo.instanceCount = 0
    this.mesh = new THREE.Mesh(geo, haloMaterial(this.power, moving))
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

  /** Show what was put since the last time. */
  send(): void {
    const { n } = this
    this.mesh.geometry.instanceCount = n
    this.mesh.visible = n > 0 && this.power.value > 0.01
    for (const attr of [this.spot, this.tint]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, n * 4)
      attr.needsUpdate = n > 0
    }
    this.n = 0
  }

  /** Lamps that stay where they are. */
  light(power: number): void {
    this.power.value = power
    this.mesh.visible = power > 0.01 && this.mesh.geometry.instanceCount > 0
  }
}

function haloMaterial(power: Node<'float'>, moving: boolean): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  mat.fog = false
  const spot = attribute<'vec4'>('spot', 'vec4')
  const tint = attribute<'vec4'>('tint', 'vec4')
  const view = cameraViewMatrix.mul(vec4(spot.xyz, 1)).xyz
  const away = view.length().max(0.1)
  const lens = (cameraProjectionMatrix as unknown as { element: (i: number) => { y: Node<'float'> } }).element(1).y
  const pixel = away.mul(2).div(lens.mul(screenSize.y))
  const size = spot.w.mul(farHaze.mul(1.6).add(1)).max(pixel.mul(LEAST))
  // Held a little toward the eye, or the lamp would hide half of its own light.
  const near = view.mul(float(0.45).div(away).min(0.2).oneMinus())
  mat.vertexNode = cameraProjectionMatrix.mul(vec4(near.add(vec3(positionGeometry.xy.mul(size), 0)), 1)) as never
  const from = varying(positionGeometry.xy).length()
  const glow = from.oneMinus().max(0).pow(2.7).mul(0.3).add(smoothstep(0.26, 0, from).mul(0.9))
  // A street lamp shines down, so from above there is less of it.
  const above = moving ? float(1) : mix(float(1), float(0.5), smoothstep(0.1, 0.8, cameraPosition.y.sub(spot.y).div(away)))
  const on = moving ? power : smoothstep(tint.w.mul(0.6), tint.w.mul(0.6).add(0.2), power)
  const air = exp(away.mul(farHaze.mul(0.0024).add(0.00022)).negate())
  const strength = varying(on.mul(above).mul(air).mul(spot.w.div(size).min(1).pow(0.85)))
  mat.colorNode = varying(tint.xyz).mul(strength).mul(glow) as never
  return mat
}
