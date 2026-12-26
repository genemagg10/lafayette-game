import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, color, float, mix, positionView, smoothstep, uniform, vec3 } from 'three/tsl'
import { Instances } from './instances.ts'
import type { Progress } from './map/guide.ts'
import { gradeNight } from './materials.ts'
import { raised } from './sink.ts'
import type { World } from './world.ts'

/** One chevron for each of these many metres of the way, over the next stretch of it. */
const EVERY = 9
const MOST = 15
/** The first one is this far ahead. */
const AHEAD = 8
/** Drawn long, as road markings are, so that they still read from behind the wheel. */
const WIDE = 1.15
const LONG = 1.8
const ARM = 1.5
const RIM = 0.15
/** Metres a second at which the light runs along them. */
const RUN = 26

/** A flat arrowhead pointing north, with a white rim. `rim` is 1 on the edge and 0 on the blue. */
function shape(): THREE.BufferGeometry {
  const edge = (wide: number, tip: number, tail: number, arm: number, y: number): number[][] => [
    [0, y, -tip],
    [wide, y, tail],
    [wide, y, tail + arm],
    [0, y, -tip + arm],
    [-wide, y, tail + arm],
    [-wide, y, tail],
  ]
  const outer = edge(WIDE + RIM, LONG / 2 + RIM * 3, LONG / 2 - RIM * 1.5, ARM + RIM * 4, 0)
  const inner = edge(WIDE, LONG / 2, LONG / 2, ARM, 0.012)
  const at = [...outer, ...inner].flat()
  const quads = [[0, 3, 2, 1], [0, 5, 4, 3]]
  const index = quads.flatMap(([a, b, c, d]) => [0, 6].flatMap((o) => [a + o, b + o, c + o, a + o, c + o, d + o]))
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(12).fill([0, 1, 0]).flat(), 3))
  geo.setAttribute('rim', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0], 1))
  geo.setIndex(index)
  return geo
}

/** Blue arrowheads on the road, showing the next stretch of the way. */
export class Chevrons {
  private readonly mesh: Instances
  private readonly light = uniform(0)
  private readonly world: World
  private readonly spots = new Map<number, THREE.Matrix4>()
  private of: Progress | null = null
  private shown = ''

  constructor(stage: THREE.Object3D, world: World) {
    this.world = world
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
    const far = positionView.z.negate()
    const wave = float(1).sub(smoothstep(0, 13, far.sub(this.light).abs()))
    const blue = mix(color(0x1f86d6), color(0x7fd0ff), wave)
    material.colorNode = mix(blue, vec3(1, 1, 1), attribute<'float'>('rim', 'float')).mul(mix(float(1), float(0.4), gradeNight))
    material.opacityNode = smoothstep(150, 95, far).mul(smoothstep(3, 8, far)).mul(0.94)
    material.vertexNode = raised() as never
    material.fog = true
    this.mesh = new Instances(shape(), material, MOST)
    this.mesh.name = 'chevrons'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 3
    this.mesh.shown = 0
    this.mesh.visible = false
    stage.add(this.mesh)
  }

  update(dt: number, progress: Progress | null, y: number): void {
    if (progress !== this.of) {
      this.of = progress
      this.spots.clear()
      this.shown = ''
    }
    this.mesh.visible = progress !== null
    if (!progress) return
    this.light.value = (this.light.value + dt * RUN) % 190
    const { route, along, off } = progress
    const from = Math.ceil((along + AHEAD) / EVERY)
    const to = Math.min(from + MOST, Math.floor((route.length - 3) / EVERY) + 1)
    const key = off > 40 ? '' : `${from} ${to}`
    if (key === this.shown) return
    this.shown = key
    this.mesh.shown = key ? Math.max(0, to - from) : 0
    if (!this.mesh.shown) return
    let height = y
    for (let k = from; k < to; k++) {
      let spot = this.spots.get(k)
      if (!spot) this.spots.set(k, (spot = this.stand(route, k * EVERY, height)))
      height = spot.elements[13]
      this.mesh.setMatrixAt(k - from, spot)
    }
    for (const k of this.spots.keys()) if (k < from) this.spots.delete(k)
    this.mesh.touch(this.mesh.shown)
  }

  /** Lay one flat on the street, turned the way the line goes there. */
  private stand({ points, at, side }: Progress['route'], along: number, y: number): THREE.Matrix4 {
    const spot = (s: number): [number, number] => {
      let k = at.findIndex((v) => v >= s)
      if (k < 1) k = k < 0 ? at.length - 1 : 1
      const t = Math.max(0, Math.min(1, (s - at[k - 1]) / (at[k] - at[k - 1] || 1)))
      return [points[k * 2 - 2] + (points[k * 2] - points[k * 2 - 2]) * t, points[k * 2 - 1] + (points[k * 2 + 1] - points[k * 2 - 1]) * t]
    }
    const [[ax, az], [bx, bz], [mx, mz]] = [spot(along - 2.5), spot(along + 2.5), spot(along)]
    const size = Math.hypot(bx - ax, bz - az) || 1
    const [dx, dz] = [(bx - ax) / size, (bz - az) / size]
    const lane = side[Math.max(1, at.findIndex((v) => v >= along))] ?? 0
    const [x, z] = [mx - dz * lane, mz + dx * lane]
    const high = (px: number, pz: number) => this.world.surface(px, pz, y)
    const [front, back, right, left] = [high(x + dx, z + dz), high(x - dx, z - dz), high(x - dz, z + dx), high(x + dz, z - dx)]
    const [forward, across] = [new THREE.Vector3(dx * 2, front - back, dz * 2).normalize(), new THREE.Vector3(-dz * 2, right - left, dx * 2).normalize()]
    const up = across.clone().cross(forward).normalize()
    if (up.y < 0) up.negate()
    across.copy(forward).cross(up).normalize()
    return new THREE.Matrix4().makeBasis(across, up, forward.clone().negate()).setPosition(x, (front + back + right + left) / 4 + 0.035, z)
  }
}
