import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Instances } from '../instances.ts'
import type { Host, Who } from './types.ts'

const MOST = 200
/** Gems come in runs of this many, this far apart, with a breather between runs. */
const RUN = 6
const STEP = 7
const GAP = 38
/** Seconds without a gem before the run is counted up. */
const PATIENCE = 4.5
const FAR = 260

interface Gem {
  x: number
  y: number
  z: number
  taken: boolean
}

/** A cut stone, point down. */
function stone(): THREE.BufferGeometry {
  const crown = new THREE.CylinderGeometry(0.16, 0.27, 0.12, 8, 1).translate(0, 0.06, 0)
  const point = new THREE.CylinderGeometry(0.27, 0, 0.34, 8, 1).translate(0, -0.17, 0)
  const geo = mergeGeometries([crown.toNonIndexed(), point.toNonIndexed()])
  geo.computeVertexNormals()
  return geo
}

/** Gems strung along the way to wherever you are heading, so the trip is part of the fun. */
export class Trail {
  private gems: Gem[] = []
  private readonly mesh: Instances
  private readonly dummy = new THREE.Object3D()
  private spin = 0
  private chain = 0
  private quiet = 0

  constructor(stage: THREE.Object3D) {
    const material = new THREE.MeshStandardMaterial({ color: 0x35c3a4, emissive: 0x0d8a78, emissiveIntensity: 0.85, roughness: 0.12, metalness: 0.1 })
    this.mesh = new Instances(stone(), material, MOST)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.shown = 0
    stage.add(this.mesh)
  }

  /** String gems along flat x, z pairs. */
  lay(points: number[], host: Host): void {
    this.clear()
    let next = 26
    let inRun = 0
    let walked = 0
    for (let i = 2; i < points.length && this.gems.length < MOST; i += 2) {
      const ax = points[i - 2]
      const az = points[i - 1]
      const dx = points[i] - ax
      const dz = points[i + 1] - az
      const len = Math.hypot(dx, dz)
      while (next <= walked + len && this.gems.length < MOST) {
        const t = (next - walked) / (len || 1)
        // Keep to the right of the line, where the traffic goes the same way.
        const x = ax + dx * t - (dz / (len || 1)) * 1.8
        const z = az + dz * t + (dx / (len || 1)) * 1.8
        if (!host.world.isDeep(x, z)) this.gems.push({ x, y: host.world.surface(x, z, null) + 0.85, z, taken: false })
        inRun++
        next += inRun % RUN === 0 ? GAP : STEP
      }
      walked += len
    }
  }

  clear(): void {
    this.gems = []
    this.mesh.visible = false
  }

  update(dt: number, who: Who, host: Host): void {
    if (this.chain > 0) {
      this.quiet += dt
      if (this.quiet > PATIENCE) this.count(host)
    }
    if (!this.gems.length) return
    this.spin += dt
    const reach = who.ride === 'car' ? 2.9 : who.ride === 'foot' ? 1.8 : 2.2
    let shown = 0
    for (let i = 0; i < this.gems.length; i++) {
      const gem = this.gems[i]
      if (gem.taken) continue
      const far = Math.hypot(gem.x - who.x, gem.z - who.z)
      if (far > FAR) continue
      if (far < reach && Math.abs(gem.y - who.y) < 3) {
        gem.taken = true
        this.chain++
        this.quiet = 0
        host.rewards.add(1)
        host.audio.ding(this.chain - 1)
        host.burst.sparkle(gem.x, gem.y, gem.z)
        continue
      }
      // They grow in from the distance instead of popping.
      const size = Math.min(1, (FAR - far) / 40)
      this.dummy.position.set(gem.x, gem.y + Math.sin(this.spin * 2.4 + i * 0.7) * 0.1, gem.z)
      this.dummy.rotation.y = this.spin * 2 + i * 0.5
      this.dummy.scale.setScalar(size)
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(shown++, this.dummy.matrix)
    }
    this.mesh.shown = shown
    this.mesh.visible = shown > 0
    if (shown) this.mesh.touch()
  }

  private count(host: Host): void {
    if (this.chain > 1) host.rewards.grant(0, `${this.chain} gems in a row`)
    this.chain = 0
  }
}
