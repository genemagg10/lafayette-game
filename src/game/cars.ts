import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { attribute, float, step, uniform, vec3 } from 'three/tsl'
import { SHADOW_LAYER } from './forest.ts'
import { Instances } from './instances.ts'
import type { GroundPatches } from './shade.ts'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export const CAR_KINDS = ['sedan', 'hatch', 'suv', 'pickup', 'classic'] as const
export type CarKind = (typeof CAR_KINDS)[number]

export interface CarModel {
  body: THREE.BufferGeometry
  wheel: THREE.BufferGeometry
  /** Body and wheels in one, from fewer triangles. */
  far: THREE.BufferGeometry
  /** The same from a few hundred, for cars across a lot, and for the shadow of any that is not right here. */
  low: THREE.BufferGeometry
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
  /** How far off it is drawn, for one that is seen from farther away than the rest. */
  reach?: number
}

/** Head and tail lamps. 0 by day. */
export const carLamps = uniform(0)

let material: MeshStandardNodeMaterial | null = null

/**
 * Every part of every car. Colour and finish are per vertex; `paint` is per car, with the
 * brake light in its fourth value, or -1 when all its lamps are off.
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
  const lamps = carLamps.mul(step(-0.5, paint.w))
  mat.emissiveNode = vec3(1, 0.93, 0.78).mul(surf.z).mul(lamps.mul(3.2).add(0.05)).add(vec3(1, 0.03, 0.02).mul(surf.w).mul(lamps.mul(0.55).add(paint.w.max(0).mul(1.7)).add(0.05))) as never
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
      return [kind, { body: part('body').geometry, wheel: part('wheel').geometry, far: part('far').geometry, low: part('low').geometry, radius, track, front, rear }] as const
    }),
  ).then((list) => Object.fromEntries(list) as Record<CarKind, CarModel>)
  return models
}

/** One car as ordinary meshes, for the ones you can drive. */
export function singleCar(model: CarModel, c: THREE.Color): { body: THREE.Mesh; wheel: () => THREE.Mesh; paint: THREE.BufferAttribute[] } {
  const paint: THREE.BufferAttribute[] = []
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
  mesh: Instances
  /** What only the sun sees has none. */
  paint: THREE.InstancedBufferAttribute | null
  n: number
}

/**
 * Each model is drawn in batches: detailed with separate wheels close by, plainer down the street, and
 * a few hundred triangles across a parking lot. Shadows come from stand-ins that only the sun sees.
 */
const PARTS = {
  body: { from: 'body', size: 20 },
  wheel: { from: 'wheel', size: 80 },
  far: { from: 'far', size: 90 },
  low: { from: 'low', size: 420 },
  cast: { from: 'far', size: 20 },
  castLow: { from: 'low', size: 140 },
} as const
type Part = keyof typeof PARTS
/** Stand-ins are a little smaller than the car, so it is never in its own stand-in's shadow. */
const SHRINK = { cast: new THREE.Vector3(0.975, 0.985, 0.985), castLow: new THREE.Vector3(0.93, 0.95, 0.95) }

/** Metres from the camera: how far cars are drawn in full, plainly, and at all. */
const REACH = {
  high: { near: 32, middle: 95, range: 340 },
  medium: { near: 22, middle: 70, range: 260 },
  low: { near: 15, middle: 45, range: 180 },
}
/** Shadows beyond this are lost in the coarse part of the map. */
const SHADED = 120

/** Draws every car on the street and in the lots. */
export class Fleet {
  private readonly batches = new Map<string, Batch>()
  private models: Record<CarKind, CarModel> | null = null
  private readonly shade: GroundPatches
  private readonly glow: GroundPatches
  private readonly frame = new THREE.Object3D()
  private readonly axle = new THREE.Object3D()
  private readonly out = new THREE.Matrix4()
  private readonly view = new THREE.Frustum()
  private readonly spot = new THREE.Vector3()
  private reach = REACH.high

  constructor(scene: THREE.Scene, base: string, shade: GroundPatches, glow: GroundPatches) {
    this.shade = shade
    this.glow = glow
    this.frame.rotation.order = 'YXZ'
    this.axle.rotation.order = 'YXZ'
    const unseen = new THREE.MeshBasicMaterial()
    void loadCars(base)
      .then((loaded) => {
        for (const kind of CAR_KINDS) {
          for (const [part, { from, size }] of Object.entries(PARTS) as [Part, (typeof PARTS)[Part]][]) {
            const casts = part === 'cast' || part === 'castLow'
            const source = loaded[kind][from]
            const geo = new THREE.BufferGeometry()
            for (const [name, attr] of Object.entries(source.attributes)) if (!casts || name === 'position') geo.setAttribute(name, attr)
            geo.setIndex(source.index)
            let paint: THREE.InstancedBufferAttribute | null = null
            if (!casts) {
              paint = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4)
              paint.setUsage(THREE.DynamicDrawUsage)
              geo.setAttribute('paint', paint)
            }
            const mesh = new Instances(geo, casts ? unseen : carMaterial(), size)
            mesh.setUsage(THREE.DynamicDrawUsage)
            mesh.name = `fleet-${kind}-${part}`
            mesh.castShadow = casts
            mesh.receiveShadow = !casts
            if (casts) mesh.layers.set(SHADOW_LAYER)
            mesh.frustumCulled = false
            mesh.shown = 0
            mesh.visible = false
            scene.add(mesh)
            this.batches.set(`${kind}:${part}`, { mesh, paint, n: 0 })
          }
        }
        this.models = loaded
      })
      .catch((err) => console.warn('cars unavailable', err))
  }

  setQuality(tier: 'low' | 'medium' | 'high'): void {
    this.reach = REACH[tier]
  }

  /** How far away a car is still drawn. */
  get range(): number {
    return this.reach.range
  }

  draw(cars: Iterable<CarState>, camera: THREE.Camera): void {
    if (!this.models) return
    for (const batch of this.batches.values()) batch.n = 0
    const eye = camera.position
    camera.updateWorldMatrix(true, false)
    this.view.setFromProjectionMatrix(this.out.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const { near, middle, range } = this.reach
    for (const car of cars) {
      const d = Math.hypot(car.x - eye.x, car.z - eye.z)
      if (d > (car.reach ?? range)) continue
      // Parked cars never move, so their lamps are off.
      if (d < 130 && car.v !== undefined) beam(this.glow, car.x, car.y, car.z, car.heading, car.pitch)
      this.spot.set(car.x, car.y + 0.8, car.z)
      // A car just out of view can still throw its shadow into it.
      const inside = this.margin()
      if (inside < -11 || (inside < -2.7 && d > SHADED)) continue
      this.frame.position.set(car.x, car.y, car.z)
      this.frame.rotation.set(car.pitch, -car.heading, car.roll)
      this.frame.updateMatrix()
      if (d < SHADED && !(d < near && this.stand('cast', car))) this.stand('castLow', car)
      if (inside < -2.7) continue
      if (d < 90) this.shade.put(car.x, car.y, car.z, car.heading, 2.5, 5.3, 0.72, car.pitch)
      if (d > near || !this.put(`${car.kind}:body`, this.frame.matrix, car)) {
        if (d > middle || !this.put(`${car.kind}:far`, this.frame.matrix, car)) this.put(`${car.kind}:low`, this.frame.matrix, car)
        continue
      }
      const model = this.models[car.kind]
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
      mesh.shown = n
      mesh.visible = n > 0
      if (!n) continue
      mesh.touch(n)
      if (!paint) continue
      paint.clearUpdateRanges()
      paint.addUpdateRange(0, n * 4)
      paint.needsUpdate = true
    }
  }

  /** How far `spot` is inside the sides of the view, in metres. Negative outside. */
  private margin(): number {
    let least = Infinity
    // The other two are the near and far planes.
    for (let k = 0; k < 4; k++) least = Math.min(least, this.view.planes[k].distanceToPoint(this.spot))
    return least
  }

  /** Put a stand-in where the car is, for the sun. */
  private stand(part: 'cast' | 'castLow', car: CarState): boolean {
    return this.put(`${car.kind}:${part}`, this.out.copy(this.frame.matrix).scale(SHRINK[part]), car)
  }

  private put(key: string, matrix: THREE.Matrix4, car: CarState): boolean {
    const batch = this.batches.get(key)
    if (!batch || batch.n >= batch.mesh.capacity) return false
    batch.mesh.setMatrixAt(batch.n, matrix)
    batch.paint?.setXYZW(batch.n, car.paint.r, car.paint.g, car.paint.b, car.v === undefined && !car.brake ? -1 : car.brake)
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

export function parkedCar(x: number, y: number, z: number, heading: number, seed: number, year: number): CarState {
  return { ...carLook(seed, year), x, y, z, heading, pitch: 0, roll: 0, spin: Math.abs(seed) % 6, steer: 0, brake: 0 }
}
