import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { carLamps, carMaterial, glassMaterial } from './carpaint.ts'
import { SHADOW_LAYER } from './forest.ts'
import { Instances } from './instances.ts'
import { Halos, glareMaterial } from './halos.ts'
import type { Glints } from './glints.ts'
import type { Lamplight } from './lamplight.ts'
import type { GroundPatches } from './shade.ts'

export { carLamps } from './carpaint.ts'

export const CAR_KINDS = ['sedan', 'ev', 'hatch', 'suv', 'offroad', 'minivan', 'pickup', 'van', 'bus', 'classic'] as const
export type CarKind = (typeof CAR_KINDS)[number]

export interface CarModel {
  body: THREE.BufferGeometry
  /** The windows, which can be seen through. The models below have solid ones. */
  glass: THREE.BufferGeometry
  wheel: THREE.BufferGeometry
  /** Body and wheels in one, for a few car lengths away. */
  mid: THREE.BufferGeometry
  /** The same from fewer triangles, for down the street. */
  far: THREE.BufferGeometry
  /** The same from a few hundred, for cars across a lot, and for the shadow of any that is not right here. */
  low: THREE.BufferGeometry
  radius: number
  track: number
  front: number
  rear: number
  /** From bumper to bumper, and from door to door. */
  long: number
  wide: number
  /** Where the driver sits. */
  seat: [number, number, number]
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
  /** On its way home by itself. */
  empty?: boolean
  /** How far off it is drawn, for one that is seen from farther away than the rest. */
  reach?: number
  /** The year from which it stands there. */
  since?: number
  /** Which of the two places on its sign a bus is headed for. */
  board?: 0 | 1
}

const loader = new GLTFLoader()
loader.setMeshoptDecoder(MeshoptDecoder)
const models = new Map<CarKind, Promise<CarModel>>()
/** Somebody to sit in the ones that are moving. Comes with the sedan. */
let driver: THREE.BufferGeometry | null = null

/** Where a pair of lamps is: out from the middle of the car, up from the road, and ahead of the middle or behind it. */
interface Lamps {
  out: number
  up: number
  along: number
}

/** The headlamps and the tail lamps of each model that is here. */
const LAMPS = new Map<CarKind, [Lamps, Lamps]>()
const MIDDLING: [Lamps, Lamps] = [{ out: 0.68, up: 0.7, along: 2.2 }, { out: 0.76, up: 0.93, along: -2.2 }]

/** A model marks every lamp with how it lights up: 1 for a headlamp's beam, a quarter for a tail lamp. */
function lampsOf(body: THREE.BufferGeometry): [Lamps, Lamps] {
  const at = body.getAttribute('position')
  const surf = body.getAttribute('_surf')
  const middle = (least: number, most: number, other: Lamps): Lamps => {
    let [n, out, up, along] = [0, 0, 0, 0]
    for (let i = 0; i < at.count; i++) {
      const mark = surf.getZ(i)
      if (mark < least || mark > most) continue
      n += 1
      out += Math.abs(at.getX(i))
      up += at.getY(i)
      along -= at.getZ(i)
    }
    return n ? { out: out / n, up: up / n, along: along / n } : other
  }
  return [middle(0.95, 1, MIDDLING[0]), middle(0.2, 0.3, MIDDLING[1])]
}

/** Places are stored as 16-bit steps, and directions with a spare fourth number that WebGPU has no use for. */
function unpack(geo: THREE.BufferGeometry, span: number): THREE.BufferGeometry {
  for (const [name, scale] of [['position', span], ['normal', 1]] as const) {
    const from = geo.getAttribute(name)
    const to = new Float32Array(from.count * 3)
    for (let i = 0; i < from.count; i++) to.set([from.getX(i) * scale, from.getY(i) * scale, from.getZ(i) * scale], i * 3)
    geo.setAttribute(name, new THREE.BufferAttribute(to, 3))
  }
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

async function open(url: string): Promise<{ part: (name: string) => THREE.BufferGeometry; has: (name: string) => boolean; sizes: Record<string, unknown> }> {
  const { scene } = await loader.loadAsync(url)
  let span = 1
  let sizes = {}
  scene.traverse(({ userData }) => {
    if (!userData.span) return
    span = userData.span
    sizes = { ...sizes, ...userData }
  })
  return { part: (name) => unpack((scene.getObjectByName(name) as THREE.Mesh).geometry, span), has: (name) => !!scene.getObjectByName(name), sizes }
}

export function loadCar(base: string, kind: CarKind): Promise<CarModel> {
  let found = models.get(kind)
  if (!found) {
    found = open(`${base}assets/cars/${kind}.glb`).then(({ part, has, sizes }) => {
      if (has('driver')) driver = part('driver')
      const { radius, track, front, rear, long, wide, seat } = sizes as unknown as CarModel
      const body = part('body')
      LAMPS.set(kind, lampsOf(body))
      return { body, glass: part('glass'), wheel: part('wheel'), mid: part('mid'), far: part('far'), low: part('low'), radius, track, front, rear, long, wide, seat }
    })
    // Try again the next time somebody asks.
    found.catch(() => models.delete(kind))
    models.set(kind, found)
  }
  return found
}

/** The parts of something there is only one of. */
export async function loadCraft<T extends string>(base: string, name: string, parts: readonly T[]): Promise<Record<T, THREE.BufferGeometry>> {
  const { part } = await open(`${base}assets/cars/${name}.glb`)
  return Object.fromEntries(parts.map((name) => [name, part(name)])) as Record<T, THREE.BufferGeometry>
}

/** One part of one vehicle as an ordinary mesh, with a paint of its own. */
export function painted(source: THREE.BufferGeometry, c: THREE.Color, glass = false): THREE.Mesh<THREE.BufferGeometry> {
  const geo = source.clone()
  const count = geo.getAttribute('position').count
  const data = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b, 0], i * 4)
  geo.setAttribute('paint', new THREE.BufferAttribute(data, 4))
  const mesh = new THREE.Mesh(geo, glass ? glassMaterial() : carMaterial())
  mesh.castShadow = !glass
  mesh.receiveShadow = !glass
  if (glass) mesh.renderOrder = GLAZED
  return mesh
}

/** One car as ordinary meshes, for the ones you can drive. */
export function singleCar(model: CarModel, c: THREE.Color): { body: THREE.Mesh; wheel: () => THREE.Mesh; paint: THREE.BufferAttribute[] } {
  const body = painted(model.body, c)
  const glass = painted(model.glass, c, true)
  body.add(glass)
  const wheel = painted(model.wheel, c)
  // The sun sees the same stand-in as for the rest of the traffic, or fine stripes of its own shadow run along the doors.
  body.castShadow = wheel.castShadow = false
  const stand = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', model.far.getAttribute('position')).setIndex(model.far.index), UNSEEN)
  stand.scale.copy(SHRINK.cast)
  stand.castShadow = true
  stand.layers.set(SHADOW_LAYER)
  body.add(stand)
  return { body, wheel: () => wheel.clone(), paint: [body, glass, wheel].map((mesh) => mesh.geometry.getAttribute('paint') as THREE.BufferAttribute) }
}

interface Batch {
  mesh: Instances
  /** What only the sun sees has none. */
  paint: THREE.InstancedBufferAttribute | null
  n: number
}

/** Windows go on after the soft patches on the ground, which are seen through them. */
const GLAZED = 3

/**
 * Each model is drawn in batches: the few nearest in full, with separate wheels and windows to see through, plainer
 * ones down the street, and a few hundred triangles across a parking lot. Shadows come from stand-ins that only the
 * sun sees.
 */
const PARTS = {
  body: { from: 'body', size: 12 },
  glass: { from: 'glass', size: 12 },
  wheel: { from: 'wheel', size: 48 },
  mid: { from: 'mid', size: 40 },
  far: { from: 'far', size: 90 },
  low: { from: 'low', size: 420 },
  cast: { from: 'far', size: 20 },
  castLow: { from: 'low', size: 140 },
} as const
type Part = keyof typeof PARTS
/** Stand-ins are a little smaller than the car, so it is never in its own stand-in's shadow. */
const SHRINK = { cast: new THREE.Vector3(0.95, 0.97, 0.98), castLow: new THREE.Vector3(0.93, 0.95, 0.95) }

/**
 * Metres from the camera to where each model gives way to the next. A full parking lot has a hundred cars closer than
 * that, so only this many of the nearest are drawn in full, in some detail, and with a shadow that shows their windows.
 */
const REACH = {
  high: { full: 12, some: 40, crisp: 24, near: 28, mid: 58, middle: 110, range: 340 },
  medium: { full: 8, some: 24, crisp: 14, near: 20, mid: 38, middle: 75, range: 260 },
  low: { full: 4, some: 12, crisp: 8, near: 13, mid: 24, middle: 48, range: 180 },
}
const SHIRTS = [0x8d3b34, 0x34506b, 0xb9b4a6, 0x3f5a45, 0x2b2c30, 0x9a7b4f, 0x6d5a7d, 0xd8d4c8].map((c) => new THREE.Color(c))
/** Shadows beyond this are lost in the coarse part of the map. */
const SHADED = 120

const UNSEEN = new THREE.MeshBasicMaterial()

/** Draws every car on the street and in the lots. */
export class Fleet {
  private readonly batches = new Map<string, Batch>()
  private readonly models = new Map<CarKind, CarModel | null>()
  private readonly scene: THREE.Scene
  private readonly base: string
  private readonly shirts = new WeakMap<CarState, THREE.Color>()
  private shirt = 0
  /** Cars close enough to be drawn in detail, how far off each is, and whether it is in view. Kept between frames to save making them again. */
  private readonly close: { car: CarState; d: number; seen: boolean }[] = []
  private readonly shade: GroundPatches
  private readonly lamplight: Lamplight
  private readonly glints: Glints
  private readonly halos = new Halos(900, glareMaterial(() => carLamps), true)
  private readonly frame = new THREE.Object3D()
  private readonly axle = new THREE.Object3D()
  private readonly out = new THREE.Matrix4()
  private readonly spare = new THREE.Matrix4()
  private readonly view = new THREE.Frustum()
  private readonly spot = new THREE.Vector3()
  private reach = REACH.high

  constructor(scene: THREE.Scene, base: string, shade: GroundPatches, lamplight: Lamplight, glints: Glints) {
    this.shade = shade
    this.lamplight = lamplight
    this.glints = glints
    scene.add(this.halos.mesh)
    this.frame.rotation.order = 'YXZ'
    this.axle.rotation.order = 'YXZ'
    this.scene = scene
    this.base = base
  }

  /** Models come the first time one is wanted, so nobody waits for a bus in 1955. */
  private want(kind: CarKind): void {
    this.models.set(kind, null)
    void loadCar(this.base, kind)
      .then((model) => {
        for (const [part, { from, size }] of Object.entries(PARTS) as [Part, (typeof PARTS)[Part]][]) this.add(`${kind}:${part}`, part, model[from], size)
        if (driver && !this.batches.has('driver')) this.add('driver', 'body', driver, 24)
        this.models.set(kind, model)
      })
      .catch((err) => console.warn('car unavailable', err))
  }

  private add(key: string, part: Part, source: THREE.BufferGeometry, size: number): void {
    const casts = part === 'cast' || part === 'castLow'
    const geo = new THREE.BufferGeometry()
    for (const [name, attr] of Object.entries(source.attributes)) if (!casts || name === 'position') geo.setAttribute(name, attr)
    geo.setIndex(source.index)
    let paint: THREE.InstancedBufferAttribute | null = null
    if (!casts) {
      paint = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4)
      paint.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('paint', paint)
    }
    const mesh = new Instances(geo, casts ? UNSEEN : part === 'glass' ? glassMaterial() : carMaterial(), size)
    mesh.setUsage(THREE.DynamicDrawUsage)
    mesh.name = `fleet-${key}`
    mesh.castShadow = casts
    mesh.receiveShadow = !casts && part !== 'glass'
    if (part === 'glass') mesh.renderOrder = GLAZED
    if (casts) mesh.layers.set(SHADOW_LAYER)
    mesh.frustumCulled = false
    mesh.shown = 0
    mesh.visible = false
    this.scene.add(mesh)
    this.batches.set(key, { mesh, paint, n: 0 })
  }

  setQuality(tier: 'low' | 'medium' | 'high'): void {
    this.reach = REACH[tier]
  }

  /** Metres from the middle of a car to its bumper and to its door. A middling one until its model is here. */
  half(kind: CarKind): [number, number] {
    const model = this.models.get(kind)
    return model ? [model.long / 2, model.wide / 2] : [2.3, 0.92]
  }

  /** How far away a car is still drawn. */
  get range(): number {
    return this.reach.range
  }

  draw(cars: Iterable<CarState>, camera: THREE.Camera): void {
    for (const batch of this.batches.values()) batch.n = 0
    const eye = camera.position
    camera.updateWorldMatrix(true, false)
    this.view.setFromProjectionMatrix(this.out.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const { full, some, crisp, near, mid, middle, range } = this.reach
    const night = carLamps.value > 0.02
    let close = 0
    for (const car of cars) {
      const d = Math.hypot(car.x - eye.x, car.z - eye.z)
      if (night && car.v !== undefined && d < 1800) this.glare(car, eye, d)
      if (d > (car.reach ?? range)) continue
      const model = this.models.get(car.kind)
      if (!model) {
        if (model === undefined) this.want(car.kind)
        continue
      }
      // Parked cars never move, so their lamps are off.
      if (d < 110 && car.v !== undefined) headlamps(this.lamplight, car, model.long / 2)
      this.spot.set(car.x, car.y + 0.8, car.z)
      // A car just out of view can still throw its shadow into it.
      const inside = this.margin()
      const half = model.long / 2 + 0.4
      if (inside < -8.5 - half || (inside < -half && d > SHADED)) continue
      const seen = inside >= -half
      if (seen && d < 90) this.shade.put(car.x, car.y, car.z, car.heading, model.wide + 0.6, model.long + 0.55, 0.72, car.pitch)
      if (d < mid) {
        const row = (this.close[close] ??= { car, d, seen })
        row.car = car
        row.d = d
        row.seen = seen
        close += 1
        continue
      }
      this.pose(car)
      if (d < SHADED) this.stand('castLow', car)
      if (seen && (d > middle || !this.put(`${car.kind}:far`, this.frame.matrix, car))) this.put(`${car.kind}:low`, this.frame.matrix, car)
    }
    this.halos.send()
    this.halos.show(night)
    this.close.length = close
    this.close.sort((a, b) => a.d - b.d)
    let drawn = 0
    for (const [i, { car, d, seen }] of this.close.entries()) {
      this.pose(car)
      if (!(i < crisp && d < near + 6 && this.stand('cast', car))) this.stand('castLow', car)
      if (!seen) continue
      const rank = drawn++
      if (rank < full && d < near && this.whole(car)) continue
      if (rank < some && this.put(`${car.kind}:mid`, this.frame.matrix, car)) continue
      if (!this.put(`${car.kind}:far`, this.frame.matrix, car)) this.put(`${car.kind}:low`, this.frame.matrix, car)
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

  /** The glare of its lamps: white from ahead, red from behind. Far off the two on each end are one. */
  private glare(car: CarState, eye: THREE.Vector3, d: number): void {
    const [sin, cos] = [Math.sin(car.heading), -Math.cos(car.heading)]
    const facing = ((eye.x - car.x) * sin + (eye.z - car.z) * cos) / Math.max(1, d)
    const ahead = facing > 0
    const lamps = (LAMPS.get(car.kind) ?? MIDDLING)[ahead ? 0 : 1]
    const power = Math.min(1, Math.abs(facing) * 1.6) * (ahead ? 1 : car.brake ? 1.5 : 0.7)
    if (power < 0.05) return
    carGlints(this.glints, car, eye, car.kind, car.brake > 0)
    // Just off the glass, or half the glare would be inside the car.
    const reach = lamps.along * 1.02
    const [x, z] = [car.x + sin * reach, car.z + cos * reach]
    const y = car.y + lamps.up + Math.sin(car.pitch) * reach
    const pair = d < 160
    for (const side of pair ? [-1, 1] : [0]) {
      const out = side * lamps.out
      const k = pair ? power : power * 1.6
      if (ahead) this.halos.put(x - cos * out, y, z + sin * out, 0.5, k * 1.25, k * 1.18, k * 1.05)
      else this.halos.put(x - cos * out, y, z + sin * out, 0.34, k * 1.1, k * 0.05, k * 0.025)
    }
  }

  private pose(car: CarState): void {
    this.frame.position.set(car.x, car.y, car.z)
    this.frame.rotation.set(car.pitch, -car.heading, car.roll)
    this.frame.updateMatrix()
  }

  /** Everything there is to a car that is right here. */
  private whole(car: CarState): boolean {
    if (!this.put(`${car.kind}:body`, this.frame.matrix, car)) return false
    this.put(`${car.kind}:glass`, this.frame.matrix, car)
    const model = this.models.get(car.kind)!
    for (const z of [model.front, model.rear]) {
      for (const side of [1, -1]) {
        this.axle.position.set(side * model.track, model.radius, z)
        this.axle.rotation.set(car.spin * -side, (side < 0 ? Math.PI : 0) + (z === model.front ? -car.steer : 0), 0)
        this.axle.updateMatrix()
        this.put(`${car.kind}:wheel`, this.out.multiplyMatrices(this.frame.matrix, this.axle.matrix), car)
      }
    }
    if (car.v === undefined || car.empty) return true
    let shirt = this.shirts.get(car)
    if (!shirt) this.shirts.set(car, (shirt = SHIRTS[this.shirt++ % SHIRTS.length]))
    this.put('driver', this.out.copy(this.frame.matrix).multiply(this.spare.makeTranslation(...model.seat)), car, shirt)
    return true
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

  private put(key: string, matrix: THREE.Matrix4, car: CarState, paint = car.paint): boolean {
    const batch = this.batches.get(key)
    if (!batch || batch.n >= batch.mesh.capacity) return false
    batch.mesh.setMatrixAt(batch.n, matrix)
    const lamp = car.v === undefined && !car.brake ? -1 : car.brake
    batch.paint?.setXYZW(batch.n, paint.r, paint.g, paint.b, car.kind === 'bus' && key !== 'driver' ? lamp + 2 + (car.board ?? 0) * 2 : lamp)
    batch.n += 1
    return true
  }
}

/** Colors as they turn up in a California car park: mostly white, grey and black. */
const PAINTS = [0xe9eaea, 0xe9eaea, 0xe2e1dc, 0xc3c6c8, 0x9a9da0, 0x6e7276, 0x4a4d52, 0x3a3d41, 0x17181a, 0x101113, 0x1c1d20, 0x1d2f52, 0x2a5688, 0x7c1518, 0xa31d1d, 0x2d4a41, 0x857c69, 0x5d6b70]
const CLASSIC_PAINTS = [0x74b0a6, 0xe8dcc0, 0x7f2a2a, 0x24302c, 0x5d86a8, 0xc9a95e, 0xd8d5cc, 0x17181a]
/** What a dirt road suits, and what a fleet orders. */
const TRAIL_PAINTS = [0xb9a27c, 0x4c5a3d, 0xd1531f, 0x8fa3a8, 0xe9eaea, 0x17181a, 0x1f5fa0]
const FLEET_PAINTS = [0xe9eaea, 0xe9eaea, 0xe9eaea, 0x24425e, 0xb8bbbd]
/** The share of each kind on the street, adding up to 1. */
const MIX: [CarKind, number][] = [['suv', 0.32], ['sedan', 0.17], ['ev', 0.14], ['hatch', 0.1], ['pickup', 0.09], ['minivan', 0.08], ['offroad', 0.06], ['van', 0.04]]

/** The streaks its lamps leave on a wet street: white from ahead, red from behind. */
export function carGlints(glints: Glints, car: { x: number; y: number; z: number; heading: number }, eye: THREE.Vector3, kind: CarKind, brake: boolean): void {
  if (carLamps.value < 0.02) return
  const [sin, cos] = [Math.sin(car.heading), -Math.cos(car.heading)]
  const d = Math.max(1, Math.hypot(eye.x - car.x, eye.z - car.z))
  const facing = ((eye.x - car.x) * sin + (eye.z - car.z) * cos) / d
  const ahead = facing > 0
  const power = Math.min(1, Math.abs(facing) * 1.6) * carLamps.value * (ahead ? 15 : brake ? 9 : 4)
  const lamps = (LAMPS.get(kind) ?? MIDDLING)[ahead ? 0 : 1]
  const [x, z] = [car.x + sin * lamps.along, car.z + cos * lamps.along]
  const pair = d < 45
  for (const side of pair ? [-1, 1] : [0]) {
    const out = side * lamps.out
    const k = pair ? power : power * 2
    glints.offer(x - cos * out, car.y + lamps.up, z + sin * out, k, k * (ahead ? 0.94 : 0.045), k * (ahead ? 0.84 : 0.02))
  }
}

/** What a car's headlamps light up. `nose` is how far its front is from its middle. */
export function headlamps(lamplight: Lamplight, car: { x: number; y: number; z: number; heading: number }, nose = 2.3): void {
  if (carLamps.value > 0.02) lamplight.beam(car.x + Math.sin(car.heading) * nose, car.y, car.z - Math.cos(car.heading) * nose, car.heading, carLamps.value)
}

export function carLook(seed: number, year: number): { kind: CarKind; paint: THREE.Color } {
  const a = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
  const b = Math.abs(Math.sin(seed * 78.233) * 12345.678) % 1
  const pick = (paints: number[]) => new THREE.Color(paints[Math.floor(b * paints.length)])
  if (year < 1970) return { kind: 'classic', paint: pick(CLASSIC_PAINTS) }
  let upTo = 0
  const kind = MIX.find(([, share]) => (upTo += share) > a)?.[0] ?? 'suv'
  return { kind, paint: pick(kind === 'offroad' ? TRAIL_PAINTS : kind === 'van' ? FLEET_PAINTS : PAINTS) }
}

export function parkedCar(x: number, y: number, z: number, heading: number, seed: number, year: number): CarState {
  return { ...carLook(seed, year), x, y, z, heading, pitch: 0, roll: 0, spin: Math.abs(seed) % 6, steer: 0, brake: 0 }
}
