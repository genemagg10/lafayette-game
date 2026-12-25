import * as THREE from 'three'
import { F_BUILDING, F_PARKING, F_ROAD, F_WATER, type Heightfield } from './height.ts'
import { Cover, groundColour, seasonal } from './ground.ts'
import { grassMaterial, flowerMaterial, meadowReach } from './materials.ts'
import { hash01 } from './math.ts'
import type { Work } from './slices.ts'
import type { Season } from './types.ts'

const GRASS_MAX = 21000
const FLOWER_MAX = 2600
/** Milliseconds a frame may spend on planting. */
const PLANT_MS = 2

const TIER = {
  high: { reach: 62, step: 0.74 },
  medium: { reach: 42, step: 0.92 },
  low: { reach: 26, step: 1.15 },
}

/** Three upright cards through one root. Every normal points up, so a clump takes the light of the ground it stands on. */
function clump(width: number, height: number): THREE.BufferGeometry {
  const position: number[] = []
  const normal: number[] = []
  const uv: number[] = []
  const tip: number[] = []
  const index: number[] = []
  for (let k = 0; k < 3; k++) {
    const yaw = (k * Math.PI) / 3
    const c = (Math.cos(yaw) * width) / 2
    const s = (Math.sin(yaw) * width) / 2
    const base = k * 4
    position.push(-c, 0, -s, c, 0, s, c, height, s, -c, height, -s)
    normal.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0)
    uv.push(0, 0, 1, 0, 1, 1, 0, 1)
    tip.push(0, 0, 1, 1)
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1))
  geo.setIndex(index)
  return geo
}

const SPRING = [0xf0852b, 0xf29a34, 0xf4efe2, 0x7c6bc4, 0xf2cf56]

/**
 * Grass around the player. Clumps sit on a fixed world grid, so walking reveals new ones
 * at the edge and never moves the ones underfoot.
 */
export class Meadow {
  season: Season = 'summer'
  /** Driveways and asphalt. */
  keepOff: ((x: number, z: number) => boolean) | null = null
  /** What grows at a place. See `Cover`. */
  cover: ((x: number, z: number) => number) | null = null
  private quality: keyof typeof TIER
  private dirty = true
  /** The patch being planted. The last one stays up until it is done. */
  private patch: Work | null = null
  private readonly at = new THREE.Vector2(Infinity, Infinity)
  private readonly grass: THREE.InstancedMesh
  private readonly flowers: THREE.InstancedMesh
  private readonly height: Heightfield

  constructor(scene: THREE.Object3D, height: Heightfield, quality: keyof typeof TIER) {
    this.height = height
    this.quality = quality
    this.grass = new THREE.InstancedMesh(clump(1.05, 0.46), grassMaterial((xz) => seasonal(groundColour(xz).rgb as never)), GRASS_MAX)
    this.flowers = new THREE.InstancedMesh(clump(0.62, 0.42), flowerMaterial(), FLOWER_MAX)
    this.flowers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FLOWER_MAX * 3), 3)
    for (const mesh of [this.grass, this.flowers]) {
      mesh.name = 'meadow'
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      mesh.count = 0
      scene.add(mesh)
    }
  }

  setQuality(quality: keyof typeof TIER): void {
    this.quality = quality
    this.dirty = true
  }

  setSeason(season: Season): void {
    this.season = season
    this.dirty = true
  }

  /** Scatter again on the next frame, after travel. */
  bump(): void {
    this.dirty = true
    this.patch = null
  }

  update(x: number, z: number, agl: number): void {
    const { reach } = TIER[this.quality]
    meadowReach.value = reach
    // From the air the clumps are smaller than a pixel.
    const aloft = agl > 55
    this.grass.visible = !aloft && this.grass.count > 0
    this.flowers.visible = !aloft && this.flowers.count > 0
    if (aloft) return
    if (!this.patch) {
      if (!this.dirty && Math.hypot(x - this.at.x, z - this.at.y) < 7) return
      this.patch = this.scatter(x, z)
      this.at.set(x, z)
      this.dirty = false
    }
    const until = performance.now() + PLANT_MS
    do {
      if (!this.patch.next().done) continue
      this.patch = null
      return
    } while (performance.now() < until)
  }

  private *scatter(x: number, z: number): Work {
    const { reach, step } = TIER[this.quality]
    const frame = new THREE.Object3D()
    const up = new THREE.Vector3(0, 1, 0)
    const slope = new THREE.Vector3()
    const spin = new THREE.Quaternion()
    const color = new THREE.Color()
    const h = this.height
    // The shader sinks clumps past `reach`. Plant a little beyond it, so the next few steps are covered.
    const span = reach + 8
    let grass = 0
    let flowers = 0
    const i0 = Math.floor((x - span) / step)
    const i1 = Math.ceil((x + span) / step)
    const j0 = Math.floor((z - span) / step)
    const j1 = Math.ceil((z + span) / step)
    for (let j = j0; j <= j1; j++) {
      yield
      for (let i = i0; i <= i1 && grass < GRASS_MAX; i++) {
        const seed = i * 73 + j * 151
        const px = (i + hash01(seed)) * step
        const pz = (j + hash01(seed + 1)) * step
        const d = Math.hypot(px - x, pz - z)
        if (d > span) continue
        const n = hash01(seed + 2)
        // Thin out with distance, where clumps overlap on screen.
        if (n < (d / span) * 0.5 - 0.08) continue
        if (!this.open(px, pz)) continue
        const cover = this.cover?.(px, pz) ?? Cover.straw
        if (cover === Cover.paved || (cover === Cover.litter && hash01(seed + 5) > 0.22)) continue
        slope.set(h.sample(px - 1, pz) - h.sample(px + 1, pz), 2, h.sample(px, pz - 1) - h.sample(px, pz + 1)).normalize()
        frame.quaternion.setFromUnitVectors(up, slope).multiply(spin.setFromAxisAngle(up, n * 40))
        frame.position.set(px, h.sample(px, pz) - 0.02, pz)
        const lawn = cover === Cover.lawn
        const tall = lawn ? 0.3 + n * 0.16 : 0.6 + hash01(seed + 3) * 0.75
        frame.scale.set(0.85 + n * 0.45, tall, 0.85 + n * 0.45)
        frame.updateMatrix()
        this.grass.setMatrixAt(grass, frame.matrix)
        grass += 1
        // Spring flowers come in drifts of one colour.
        const drift = hash01(Math.floor(px / 9) * 31 + Math.floor(pz / 9) * 17)
        if (this.season !== 'spring' || lawn || flowers >= FLOWER_MAX || drift < 0.45 || hash01(seed + 4) > 0.4) continue
        frame.scale.set(1, 0.8 + n * 0.5, 1)
        frame.updateMatrix()
        this.flowers.setMatrixAt(flowers, frame.matrix)
        this.flowers.setColorAt(flowers, color.setHex(SPRING[Math.floor(drift * 97) % SPRING.length]))
        flowers += 1
      }
    }
    this.grass.count = grass
    this.flowers.count = flowers
    this.grass.visible = grass > 0
    this.flowers.visible = flowers > 0
    this.grass.instanceMatrix.needsUpdate = true
    this.flowers.instanceMatrix.needsUpdate = true
    if (this.flowers.instanceColor) this.flowers.instanceColor.needsUpdate = true
  }

  private open(x: number, z: number): boolean {
    if (!this.height.inBounds(x, z, 2)) return false
    if (this.height.flag(x, z) & (F_ROAD | F_WATER | F_BUILDING | F_PARKING)) return false
    return !this.keepOff?.(x, z)
  }
}
