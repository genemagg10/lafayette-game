import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, smoothstep, uv } from 'three/tsl'

const CAPACITY = 320

/**
 * Soft dark patches under cars and people. The sun's shadow map is too coarse to darken
 * the last few centimetres where a tyre or a shoe meets the ground, and small devices
 * have no shadow map at all.
 */
export class GroundPatches {
  private readonly mesh: THREE.InstancedMesh
  private readonly strength: THREE.InstancedBufferAttribute
  private readonly frame = new THREE.Object3D()
  private n = 0

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(1, 1)
    geo.rotateX(-Math.PI / 2)
    this.strength = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1)
    this.strength.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('strength', this.strength)
    const mat = new MeshBasicNodeMaterial({ color: 0x07080a, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })
    const strength = attribute('strength', 'float') as never
    const from = uv().sub(0.5).abs().mul(2)
    mat.opacityNode = smoothstep(1, 0, from.sub(0.35).max(0).div(0.65).length()).mul(strength) as never
    this.mesh = new THREE.InstancedMesh(geo, mat, CAPACITY)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.mesh.name = 'ground-shade'
    this.mesh.visible = false
    this.frame.rotation.order = 'YXZ'
    scene.add(this.mesh)
  }

  put(x: number, y: number, z: number, heading: number, width: number, length: number, strength: number, pitch = 0): void {
    if (this.n >= CAPACITY || strength < 0.02) return
    this.frame.position.set(x, y + 0.03, z)
    this.frame.rotation.set(pitch, -heading, 0)
    this.frame.scale.set(width, 1, length)
    this.frame.updateMatrix()
    this.mesh.setMatrixAt(this.n, this.frame.matrix)
    this.strength.setX(this.n, strength)
    this.n += 1
  }

  /** Send this frame's patches to the GPU and start over. */
  flush(): void {
    this.mesh.count = this.n
    this.mesh.visible = this.n > 0
    this.mesh.instanceMatrix.needsUpdate = true
    this.strength.needsUpdate = true
    this.n = 0
  }
}
