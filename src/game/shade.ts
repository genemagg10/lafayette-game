import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, smoothstep, uv, vec3 } from 'three/tsl'

const CAPACITY = 320

/**
 * Soft patches laid on the ground. `shade` darkens under cars and people. The sun's shadow map is too coarse to darken
 * the last few centimetres where a tyre or a shoe meets the ground, and small devices
 * have no shadow map at all. `glow` lights the ground below street lamps and ahead of
 * headlamps without adding a light to every material in the town.
 */
export class GroundPatches {
  private readonly mesh: THREE.InstancedMesh
  private readonly strength: THREE.InstancedBufferAttribute
  private readonly frame = new THREE.Object3D()
  private n = 0

  constructor(scene: THREE.Scene, kind: 'shade' | 'glow') {
    const geo = new THREE.PlaneGeometry(1, 1)
    geo.rotateX(-Math.PI / 2)
    this.strength = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1)
    this.strength.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('strength', this.strength)
    const mat = new MeshBasicNodeMaterial({ color: 0x07080a, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })
    const strength = attribute('strength', 'float') as never
    const from = uv().sub(0.5).abs().mul(2)
    if (kind === 'shade') {
      mat.opacityNode = smoothstep(1, 0, from.sub(0.35).max(0).div(0.65).length()).mul(strength) as never
    } else {
      // Adds a multiple of what is already there, so a lit pavement still looks like pavement.
      const fall = smoothstep(1, 0, from.length())
      mat.fog = false
      mat.toneMapped = false
      mat.colorNode = vec3(1, 0.74, 0.44).mul(fall.mul(fall)).mul(strength) as never
      mat.blending = THREE.CustomBlending
      mat.blendSrc = THREE.DstColorFactor
      mat.blendDst = THREE.OneFactor
      mat.polygonOffsetFactor = -8
      mat.polygonOffsetUnits = -8
    }
    this.mesh = new THREE.InstancedMesh(geo, mat, CAPACITY)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.mesh.name = `ground-${kind}`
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
