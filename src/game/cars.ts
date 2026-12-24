import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { attribute, float, uniform, vec3 } from 'three/tsl'
import type { GroundPatches } from './shade.ts'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export const CAR_KINDS = ['sedan', 'hatch', 'suv', 'pickup', 'classic'] as const
export type CarKind = (typeof CAR_KINDS)[number]

export interface CarModel {
  body: THREE.BufferGeometry
  wheel: THREE.BufferGeometry
  /** Body and wheels in one, from fewer triangles. */
  far: THREE.BufferGeometry
  radius: number
  track: number
  front: number
  rear: number
}

/** Anything drawn by the fleet. Parked cars leave the moving fields alone. */
export interface CarState {
  kind: CarKind
  paint: THREE.Color
  x: number
  y: number
  z: number
  heading: number
  pitch: number
  roll: number
  spin: number
  steer: number
  brake: number
  /** Metres per second. Only cars with a driver have one. */
  v?: number
}

/** Head and tail lamps. 0 by day. */
export const carLamps = uniform(0)

let material: MeshStandardNodeMaterial | null = null

/**
 * Every part of every car. Colour and finish are per vertex; `paint` is per car, with the
 * brake light in its fourth value.
 */
function carMaterial(): MeshStandardNodeMaterial {
  if (material) return material
  type V = { rgb: ReturnType<typeof vec3>; a: ReturnType<typeof float>; x: ReturnType<typeof float>; y: ReturnType<typeof float>; z: ReturnType<typeof float>; w: ReturnType<typeof float> }
  const tint = attribute('_tint', 'vec4') as unknown as V
  const surf = attribute('_surf', 'vec4') as unknown as V
  const paint = attribute('paint', 'vec4') as unknown as V
  const mat = new MeshStandardNodeMaterial({ envMapIntensity: 1.25 })
  // Colour was baked as a square root.
  const base = tint.rgb.mul(tint.rgb)
  mat.colorNode = base.mul(paint.rgb.sub(1).mul(tint.a).add(1)) as never
  mat.roughnessNode = surf.x as never
  mat.metalnessNode = surf.y as never
  mat.emissiveNode = vec3(1, 0.93, 0.78).mul(surf.z).mul(carLamps.mul(3.2).add(0.05)).add(vec3(1, 0.03, 0.02).mul(surf.w).mul(carLamps.mul(0.55).add(paint.w.mul(1.7)).add(0.05))) as never
  material = mat
  return mat
}

let models: Promise<Record<CarKind, CarModel>> | null = null

export function loadCars(base: string): Promise<Record<CarKind, CarModel>> {
  models ??= Promise.all(
    CAR_KINDS.map(async (kind) => {
      const { scene } = await new GLTFLoader().loadAsync(`${base}assets/cars/${kind}.glb`)
      const part = (name: string) => scene.getObjectByName(name) as THREE.Mesh
      const { radius, track, front, rear } = part('wheel').userData as Pick<CarModel, 'radius' | 'track' | 'front' | 'rear'>
      return [kind, { body: part('body').geometry, wheel: part('wheel').geometry, far: part('far').geometry, radius, track, front, rear }] as const
    }),
  ).then((list) => Object.fromEntries(list) as Record<CarKind, CarModel>)
  return models
}

/** One car as ordinary meshes, for the ones you can drive. */
export function singleCar(model: CarModel, color: number): { body: THREE.Mesh; wheel: () => THREE.Mesh; paint: THREE.BufferAttribute[] } {
  const paint: THREE.BufferAttribute[] = []
  const c = new THREE.Color(color)
  const dressed = (source: THREE.BufferGeometry) => {
    const geo = source.clone()
    const count = geo.getAttribute('position').count
    const data = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b, 0], i * 4)
    const attr = new THREE.BufferAttribute(data, 4)
    geo.setAttribute('paint', attr)
    paint.push(attr)
    const mesh = new THREE.Mesh(geo, carMaterial())
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }
  const body = dressed(model.body)
  const wheel = dressed(model.wheel)
  return { body, wheel: () => wheel.clone(), paint }
}

interface Batch {
  mesh: THREE.InstancedMesh
  paint: THREE.InstancedBufferAttribute
  n: number
}

const NEAR = 62
const CAPACITY = { body: 24, wheel: 96, far: 90 }

/** Draws every car on the street in three instanced batches per model: detailed, wheels, distant. */
export class Fleet {
  private readonly batches = new Map<string, Batch>()
  private models: Record<CarKind, CarModel> | null = null
  private readonly shade: GroundPatches
  private readonly glow: GroundPatches
  private readonly frame = new THREE.Object3D()
  private readonly axle = new THREE.Object3D()
  private readonly out = new THREE.Matrix4()
  /** How far away a car is still drawn. */
  range = 330

  constructor(scene: THREE.Scene, base: string, shade: GroundPatches, glow: GroundPatches) {
    this.shade = shade
    this.glow = glow
    this.frame.rotation.order = 'YXZ'
    this.axle.rotation.order = 'YXZ'
    void loadCars(base)
      .then((loaded) => {
        for (const kind of CAR_KINDS) {
          for (const part of ['body', 'wheel', 'far'] as const) {
            const size = CAPACITY[part]
            const geo = new THREE.BufferGeometry()
            for (const [name, attr] of Object.entries(loaded[kind][part].attributes)) geo.setAttribute(name, attr)
            geo.setIndex(loaded[kind][part].index)
            const paint = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4)
            paint.setUsage(THREE.DynamicDrawUsage)
            geo.setAttribute('paint', paint)
            const mesh = new THREE.InstancedMesh(geo, carMaterial(), size)
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
            mesh.name = `fleet-${kind}-${part}`
            mesh.castShadow = part !== 'far'
            mesh.receiveShadow = part !== 'far'
            mesh.frustumCulled = false
            mesh.count = 0
            mesh.visible = false
            scene.add(mesh)
            this.batches.set(`${kind}:${part}`, { mesh, paint, n: 0 })
          }
        }
        this.models = loaded
      })
      .catch((err) => console.warn('cars unavailable', err))
  }

  draw(cars: Iterable<CarState>, camera: THREE.Camera): void {
    if (!this.models) return
    for (const batch of this.batches.values()) batch.n = 0
    const eye = camera.position
    const look = camera.getWorldDirection(new THREE.Vector3())
    for (const car of cars) {
      const dx = car.x - eye.x
      const dz = car.z - eye.z
      const d = Math.hypot(dx, dz)
      if (d > this.range) continue
      // Close cars behind the lens stay, since their shadows can still reach into view.
      if (d > 26 && (dx * look.x + dz * look.z) / d < 0.2 && look.y > -0.6) continue
      const model = this.models[car.kind]
      if (d < 90) this.shade.put(car.x, car.y, car.z, car.heading, 2.5, 5.3, 0.72, car.pitch)
      // Parked cars never move, so their lamps are off.
      if (d < 130 && car.v !== undefined) beam(this.glow, car.x, car.y, car.z, car.heading, car.pitch)
      this.frame.position.set(car.x, car.y, car.z)
      this.frame.rotation.set(car.pitch, -car.heading, car.roll)
      this.frame.updateMatrix()
      if (d > NEAR || !this.put(`${car.kind}:body`, this.frame.matrix, car)) {
        this.put(`${car.kind}:far`, this.frame.matrix, car)
        continue
      }
      for (const z of [model.front, model.rear]) {
        for (const side of [1, -1]) {
          this.axle.position.set(side * model.track, model.radius, z)
          this.axle.rotation.set(car.spin * -side, (side < 0 ? Math.PI : 0) + (z === model.front ? -car.steer : 0), 0)
          this.axle.updateMatrix()
          this.put(`${car.kind}:wheel`, this.out.multiplyMatrices(this.frame.matrix, this.axle.matrix), car)
        }
      }
    }
    for (const { mesh, paint, n } of this.batches.values()) {
      mesh.count = n
      mesh.visible = n > 0
      if (!n) continue
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, n * 16)
      mesh.instanceMatrix.needsUpdate = true
      paint.clearUpdateRanges()
      paint.addUpdateRange(0, n * 4)
      paint.needsUpdate = true
    }
  }

  private put(key: string, matrix: THREE.Matrix4, car: CarState): boolean {
    const batch = this.batches.get(key)
    if (!batch || batch.n >= batch.mesh.instanceMatrix.count) return false
    batch.mesh.setMatrixAt(batch.n, matrix)
    batch.paint.setXYZW(batch.n, car.paint.r, car.paint.g, car.paint.b, car.brake)
    batch.n += 1
    return true
  }
}

/** Colours as they turn up in a California car park: mostly white, grey and black. */
const PAINTS = [0xe9eaea, 0xe9eaea, 0xd9dadb, 0x9a9da0, 0x6e7276, 0x3a3d41, 0x17181a, 0x1c1d20, 0x24344d, 0x6d1a1c, 0x2d4a41, 0x8a8371, 0x3f5f7d]
const CLASSIC_PAINTS = [0x9fc4bd, 0xe8dcc0, 0x7f2a2a, 0x24302c, 0x5d7f99, 0xc9b277, 0xd8d5cc]

/** Headlamps on the road ahead of a car. */
export function beam(glow: GroundPatches, x: number, y: number, z: number, heading: number, pitch: number): void {
  const reach = 8.6
  glow.put(x + Math.sin(heading) * reach, y + Math.sin(pitch) * reach, z - Math.cos(heading) * reach, heading, 6.4, 14, carLamps.value * 9, pitch)
}

export function carLook(seed: number, year: number): { kind: CarKind; paint: THREE.Color } {
  const a = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
  const b = Math.abs(Math.sin(seed * 78.233) * 12345.678) % 1
  if (year < 1970) return { kind: 'classic', paint: new THREE.Color(CLASSIC_PAINTS[Math.floor(b * CLASSIC_PAINTS.length)]) }
  const kind: CarKind = a < 0.4 ? 'suv' : a < 0.68 ? 'sedan' : a < 0.86 ? 'hatch' : 'pickup'
  return { kind, paint: new THREE.Color(PAINTS[Math.floor(b * PAINTS.length)]) }
}

export function parkedCar(x: number, y: number, z: number, heading: number, seed: number): CarState {
  return { ...carLook(seed, 2026), x, y, z, heading, pitch: 0, roll: 0, spin: seed % 6, steer: 0, brake: 0 }
}
