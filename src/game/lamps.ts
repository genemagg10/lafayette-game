import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Heightfield } from './height.ts'
import type { GroundPatches } from './shade.ts'

export interface Lamp {
  x: number
  z: number
  /** Which way the arm points, out over the road. */
  heading: number
}

const HEIGHT = 6.4
const ARM = 1.9
const RANGE = 430
const CAPACITY = 220

/** A tapered pole on a cast base, with a swept arm and a flat head. Local -z is over the road. */
function poleGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.05, 0.095, HEIGHT, 8, 1, true)
  pole.translate(0, HEIGHT / 2, 0)
  const base = new THREE.CylinderGeometry(0.13, 0.19, 0.55, 8)
  base.translate(0, 0.275, 0)
  const collar = new THREE.CylinderGeometry(0.1, 0.13, 0.12, 8)
  collar.translate(0, 0.61, 0)
  const arm = new THREE.TubeGeometry(
    new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, HEIGHT - 0.5, 0), new THREE.Vector3(0, HEIGHT + 0.25, -0.35), new THREE.Vector3(0, HEIGHT + 0.22, -ARM + 0.3)),
    7,
    0.035,
    6,
  )
  const head = new THREE.BoxGeometry(0.26, 0.09, 0.66)
  head.translate(0, HEIGHT + 0.22, -ARM)
  return mergeGeometries([pole, base, collar, arm, head]) ?? pole
}

/** Street lamps near the player, with the pool of light each one leaves on the ground. */
export class StreetLamps {
  private readonly lamps: (Lamp & { y: number })[]
  private readonly poles: THREE.InstancedMesh
  private readonly lenses: THREE.InstancedMesh
  private readonly lit: (Lamp & { y: number })[] = []
  private readonly at = new THREE.Vector2(Infinity, Infinity)
  private readonly glowMat: THREE.MeshStandardMaterial

  constructor(root: THREE.Object3D, lamps: Lamp[], height: Heightfield, glowMat: THREE.MeshStandardMaterial) {
    this.lamps = lamps.map((lamp) => ({ ...lamp, y: height.sample(lamp.x, lamp.z) }))
    this.glowMat = glowMat
    this.poles = new THREE.InstancedMesh(poleGeometry(), new THREE.MeshStandardMaterial({ color: 0x23292a, roughness: 0.55, metalness: 0.35 }), CAPACITY)
    const lens = new THREE.BoxGeometry(0.2, 0.03, 0.5)
    lens.translate(0, HEIGHT + 0.165, -ARM)
    this.lenses = new THREE.InstancedMesh(lens, glowMat, CAPACITY)
    this.poles.castShadow = true
    for (const mesh of [this.poles, this.lenses]) {
      mesh.name = 'street-lamps'
      mesh.frustumCulled = false
      mesh.count = 0
      root.add(mesh)
    }
  }

  /** Redraw the list once you have walked far enough for it to matter. */
  update(eye: THREE.Vector3): void {
    if (Math.hypot(eye.x - this.at.x, eye.z - this.at.y) < 30) return
    this.at.set(eye.x, eye.z)
    this.lit.length = 0
    const frame = new THREE.Object3D()
    for (const lamp of this.lamps) {
      const d = Math.hypot(lamp.x - eye.x, lamp.z - eye.z)
      if (d > RANGE || this.lit.length >= CAPACITY) continue
      frame.position.set(lamp.x, lamp.y, lamp.z)
      frame.rotation.y = -lamp.heading
      frame.updateMatrix()
      this.poles.setMatrixAt(this.lit.length, frame.matrix)
      this.lenses.setMatrixAt(this.lit.length, frame.matrix)
      this.lit.push(lamp)
    }
    for (const mesh of [this.poles, this.lenses]) {
      mesh.count = this.lit.length
      mesh.visible = this.lit.length > 0
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  /** Lay this frame's pools of light. */
  shine(glow: GroundPatches, eye: THREE.Vector3): void {
    const power = this.glowMat.emissiveIntensity
    if (power < 0.05) return
    for (const lamp of this.lit) {
      if (Math.hypot(lamp.x - eye.x, lamp.z - eye.z) > 190) continue
      const reach = ARM + 0.6
      glow.put(lamp.x + Math.sin(lamp.heading) * reach, lamp.y + 0.1, lamp.z - Math.cos(lamp.heading) * reach, lamp.heading, 17, 15, power * 5)
    }
  }
}
