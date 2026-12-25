import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clamp } from './math.ts'

/** Height, distance from the nose end of the wagon (ahead is negative), half width and half height. */
type Ring = [y: number, z: number, wide: number, high: number]

/** Rump to muzzle. */
const BODY: Ring[] = [
  [1.0, 0.02, 0.03, 0.04], [1.01, -0.04, 0.17, 0.2], [1.0, -0.2, 0.245, 0.29], [0.96, -0.5, 0.255, 0.3], [0.95, -0.8, 0.245, 0.3],
  [0.99, -1.05, 0.215, 0.29], [1.1, -1.24, 0.15, 0.24], [1.28, -1.39, 0.105, 0.17], [1.43, -1.51, 0.09, 0.13], [1.49, -1.62, 0.095, 0.12],
  [1.43, -1.76, 0.08, 0.1], [1.33, -1.89, 0.06, 0.072], [1.27, -1.97, 0.052, 0.056], [1.25, -1.995, 0.01, 0.01],
]
const MANE: Ring[] = [
  [1.25, -1.0, 0.01, 0.02], [1.35, -1.13, 0.025, 0.07], [1.47, -1.27, 0.028, 0.08], [1.57, -1.42, 0.028, 0.08], [1.61, -1.56, 0.03, 0.06], [1.56, -1.68, 0.02, 0.03],
]
const TAIL: Ring[] = [[1.13, 0, 0.03, 0.03], [1.07, 0.08, 0.05, 0.05], [0.86, 0.13, 0.065, 0.06], [0.62, 0.13, 0.055, 0.05], [0.44, 0.1, 0.01, 0.01]]

/** Skin stretched over rings that stand square to the line through their middles. */
function loft(rings: Ring[], sides = 12): THREE.BufferGeometry {
  const at: number[] = []
  const index: number[] = []
  rings.forEach(([y, z, wide, high], i) => {
    const before = rings[Math.max(0, i - 1)]
    const after = rings[Math.min(rings.length - 1, i + 1)]
    const dy = after[0] - before[0]
    const dz = after[1] - before[1]
    const len = Math.hypot(dy, dz) || 1
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2
      const up = Math.cos(a) * high
      at.push(Math.sin(a) * wide, y - (dz / len) * up, z + (dy / len) * up)
      if (i === 0) continue
      const here = i * sides + k
      const next = i * sides + ((k + 1) % sides)
      index.push(here - sides, next, here, here - sides, next - sides, next)
    }
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

const HIP = 0.82
const KNEE = 0.4

/** Left fore, right fore, left hind, right hind: when each foot falls, as a part of the stride. */
const TROT = [0, 0.5, 0.5, 0]
const GALLOP = [0, 0.13, 0.52, 0.64]

/** One of the pair that pulls the wagon. */
export class Pony {
  readonly group = new THREE.Group()
  private readonly trunk = new THREE.Group()
  private readonly legs: { hip: THREE.Group; knee: THREE.Group; hind: boolean }[] = []

  constructor(coat: number, hair: number) {
    const hide = new THREE.MeshStandardMaterial({ color: coat, roughness: 0.62 })
    const dark = new THREE.MeshStandardMaterial({ color: hair, roughness: 0.85 })
    const strap = new THREE.MeshStandardMaterial({ color: 0x241a14, roughness: 0.6 })
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const mesh = new THREE.Mesh(geo, mat)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }
    const ear = (x: number) => new THREE.ConeGeometry(0.032, 0.13, 7).rotateZ(-x * 3).translate(x, 1.65, -1.6)
    add(this.trunk, mergeGeometries([loft(BODY), ...[0.05, -0.05].map((x) => ear(x).deleteAttribute('uv'))]), hide)
    add(this.trunk, mergeGeometries([loft(MANE, 8), loft(TAIL, 8)]), dark)
    // Collar, and the band round the barrel.
    add(this.trunk, mergeGeometries([
      new THREE.TorusGeometry(0.27, 0.035, 7, 20).scale(0.78, 1.08, 1).rotateX(0.62).translate(0, 1.04, -1.13),
      new THREE.TorusGeometry(0.29, 0.016, 6, 20).scale(0.89, 1.05, 1).translate(0, 0.955, -0.72),
    ]), strap)
    this.group.add(this.trunk)
    const thigh = new THREE.CylinderGeometry(0.095, 0.05, HIP - KNEE, 9).translate(0, (KNEE - HIP) / 2, 0)
    const shin = new THREE.CylinderGeometry(0.045, 0.036, KNEE - 0.08, 9).translate(0, (0.08 - KNEE) / 2, 0)
    const hoof = new THREE.CylinderGeometry(0.045, 0.062, 0.09, 10).translate(0, 0.045 - KNEE, -0.01)
    for (const z of [-1.02, -0.17]) {
      for (const x of [-0.14, 0.14]) {
        const hip = new THREE.Group()
        const knee = new THREE.Group()
        hip.position.set(x, HIP, z)
        knee.position.y = KNEE - HIP
        add(hip, thigh, hide)
        add(knee, shin, hide)
        add(knee, hoof, strap)
        hip.add(knee)
        this.group.add(hip)
        this.legs.push({ hip, knee, hind: z > -0.5 })
      }
    }
  }

  /** `stride` counts strides, and `pace` is in metres per second. */
  step(stride: number, pace: number): void {
    const run = THREE.MathUtils.smoothstep(pace, 7, 10.5)
    const reach = Math.min(1, pace / 1.2) * Math.min(0.78, 0.24 + pace * 0.045)
    this.legs.forEach(({ hip, knee, hind }, i) => {
      const a = (stride + TROT[i] + (GALLOP[i] - TROT[i]) * run) * Math.PI * 2
      hip.rotation.x = Math.sin(a) * reach
      // The foot folds up on its way forward.
      const lift = Math.max(0, Math.cos(a)) * reach
      knee.rotation.x = -lift * (hind ? 1.25 : 1.7)
    })
    const beat = stride * Math.PI * 2
    const bounce = clamp(pace * 0.012, 0, 0.1)
    this.trunk.position.y = Math.abs(Math.sin(beat)) * bounce * (1 - run * 0.4)
    this.trunk.rotation.x = Math.sin(beat + 0.6) * 0.075 * run
  }
}
