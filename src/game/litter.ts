import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'
import type { Mover } from './traffic.ts'
import type { World } from './world.ts'

export type Thing = 'cone' | 'bin' | 'box'

interface Item {
  kind: Thing
  cell: string
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  turn: THREE.Quaternion
  /** Turning axis and speed. */
  axis: THREE.Vector3
  spin: number
  /** Lying or standing still. */
  still: boolean
  hit: boolean
  size: number
  tint: THREE.Color
}

/** Half height, weight, and how it bounces. */
const KINDS: Record<Thing, { half: number; radius: number; mass: number; bounce: number }> = {
  cone: { half: 0.35, radius: 0.24, mass: 0.05, bounce: 0.45 },
  bin: { half: 0.52, radius: 0.36, mass: 0.16, bounce: 0.24 },
  box: { half: 0.24, radius: 0.32, mass: 0.04, bounce: 0.3 },
}
const CELL = 26
const REACH = 105
const CAPACITY = 60
/** Lafayette puts out grey, blue and green carts. */
const CARTS = [0x3f474d, 0x2b5f94, 0x3f6b3c]

/** Cones, carts and cardboard along the curbs, light enough to send flying. They are back in place by the next visit. */
export class Litter {
  private readonly items: Item[] = []
  private readonly cells = new Set<string>()
  private readonly batches: Record<Thing, Instances>
  private readonly frame = new THREE.Object3D()
  private readonly twist = new THREE.Quaternion()
  private readonly world: World
  private year = 2026
  /** The square the curbs were last stocked around. Empty while some are still to do. */
  private stocked = ''
  /** Something was put out, taken in or moved since the last drawing. */
  private changed = true
  onHit: (kind: Thing, power: number, x: number, y: number, z: number) => void = () => {}

  constructor(scene: THREE.Scene, world: World) {
    this.world = world
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68 })
    const make = (geo: THREE.BufferGeometry) => {
      const mesh = new Instances(geo, mat, CAPACITY).setUsage(THREE.DynamicDrawUsage)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      mesh.shown = 0
      mesh.visible = false
      scene.add(mesh)
      return mesh
    }
    this.batches = { cone: make(cone()), bin: make(cart()), box: make(carton()) }
  }

  /** Set the curbs out again for another year. */
  setYear(year: number): void {
    if (year === this.year) return
    this.year = year
    this.items.length = 0
    this.changed = true
    this.stocked = ''
    this.cells.clear()
  }

  /** `y` is where the feet or the wheels are. */
  update(dt: number, x: number, y: number, z: number, player: Mover, reach: number): void {
    this.stock(x, z)
    const speed = Math.hypot(player.vx, player.vz)
    for (const item of this.items) {
      const look = KINDS[item.kind]
      const dx = item.x - x
      const dz = item.z - z
      const near = reach + look.radius
      if (dx * dx + dz * dz < near * near && Math.abs(item.y - look.half - y) < 1.3) {
        const d = Math.hypot(dx, dz) || 1
        const into = (player.vx * dx + player.vz * dz) / d - (item.vx * dx + item.vz * dz) / d
        item.x = x + (dx / d) * near
        item.z = z + (dz / d) * near
        this.changed = true
        if (into > 0.5) this.launch(item, (dx / d) * into * 0.85 + player.vx * 0.35, (dz / d) * into * 0.85 + player.vz * 0.35, Math.min(8, into * 0.36), speed)
      }
      if (item.still) continue
      this.tumble(item, dt)
      this.changed = true
    }
    if (this.changed) this.draw()
    this.changed = false
  }

  /** Air or a thump from (x, z). */
  blast(x: number, z: number, reach: number, power: number): void {
    for (const item of this.items) {
      const dx = item.x - x
      const dz = item.z - z
      const d = Math.hypot(dx, dz) || 1
      if (d > reach) continue
      const k = (1 - d / reach) * power
      if (k > 0.8) this.launch(item, (dx / d) * k, (dz / d) * k, k * 0.6, 0)
    }
  }

  private launch(item: Item, vx: number, vz: number, up: number, power: number): void {
    item.vx = vx
    item.vz = vz
    item.vy = Math.max(item.vy, up)
    const v = Math.hypot(vx, vz)
    if (v > 0.01) item.axis.set(vz / v, (Math.random() - 0.5) * 0.7, -vx / v).normalize()
    item.spin = Math.min(15, 1.5 + v * 0.9)
    item.still = false
    if (!item.hit && power > 0) this.onHit(item.kind, power, item.x, item.y, item.z)
    item.hit = true
  }

  private tumble(item: Item, dt: number): void {
    const look = KINDS[item.kind]
    item.vy -= 15 * dt
    const at = this.world.blockers.resolve(item.x + item.vx * dt, item.z + item.vz * dt, look.radius, item.y)
    if (at.hit) {
      item.vx *= -0.35
      item.vz *= -0.35
    }
    item.x = at.x
    item.z = at.z
    item.y += item.vy * dt
    item.turn.premultiply(this.twist.setFromAxisAngle(item.axis, item.spin * dt)).normalize()
    // Lying down it is only as high as it is wide.
    const upright = Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(item.turn).y)
    const rest = (look.radius + (look.half - look.radius) * upright) * item.size
    const floor = this.world.surface(item.x, item.z, item.y) + rest
    if (item.y > floor) return
    item.y = floor
    const slow = Math.exp(-(item.vy < -1 ? 6 : 3.2) * dt)
    item.vy = item.vy < -1.4 ? -item.vy * look.bounce : 0
    item.vx *= slow
    item.vz *= slow
    item.spin *= Math.exp(-3.4 * dt)
    if (Math.hypot(item.vx, item.vz) < 0.25 && item.vy === 0) item.still = true
  }

  /** Set out what belongs around here, a few squares a frame, and forget what was left behind. */
  private stock(x: number, z: number): void {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    if (this.stocked === `${cx},${cz}`) return
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]
      if (Math.hypot(item.x - x, item.z - z) < REACH + 45) continue
      this.items.splice(i, 1)
      this.cells.delete(item.cell)
      this.changed = true
    }
    if (this.cells.size > 400) this.cells.clear()
    const r = Math.ceil(REACH / CELL)
    let left = 3
    let known = true
    for (let j = -r; j <= r && left > 0; j++) {
      for (let i = -r; i <= r && left > 0; i++) {
        const key = `${cx + i},${cz + j}`
        if (this.cells.has(key) || this.items.some((item) => item.cell === key)) continue
        if (!this.world.surveyed((cx + i + 0.5) * CELL, (cz + j + 0.5) * CELL)) {
          known = false
          continue
        }
        this.cells.add(key)
        left -= 1
        this.fill(cx + i, cz + j, key)
        this.changed = true
      }
    }
    this.stocked = left > 0 && known ? `${cx},${cz}` : ''
  }

  private fill(i: number, j: number, key: string): void {
    const seed = Math.imul(i, 7919) + Math.imul(j, 104729)
    if (hash01(seed) > 0.4) return
    const { world } = this
    const px = (i + hash01(seed + 1)) * CELL
    const pz = (j + hash01(seed + 2)) * CELL
    const downtown = Math.hypot(px - 500, pz + 430) < 480
    const pick = hash01(seed + 3)
    const usual: Thing = downtown ? (pick < 0.55 ? 'cone' : pick < 0.8 ? 'box' : 'bin') : pick < 0.82 ? 'bin' : pick < 0.93 ? 'box' : 'cone'
    // Wheeled carts came decades after 1955.
    const kind = usual === 'bin' && this.year < 1980 ? 'box' : usual
    const count = kind === 'cone' ? 3 : kind === 'bin' ? 2 + Math.round(hash01(seed + 4)) : 2
    const gap = kind === 'cone' ? 1.6 : kind === 'bin' ? 0.86 : 0.7
    // Out of town, carts and cartons stand in front of a house, and nowhere else.
    const row = downtown || kind === 'cone' ? this.kerb(px, pz, count, gap) : world.homes.carts(i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL, count)
    for (const [n, { x, z, facing }] of row.entries()) {
      const y = world.surface(x, z, null)
      if (world.isDeep(x, z) || world.onPaved(x, z, y) || world.blockers.resolve(x, z, 0.4).hit) continue
      const size = kind === 'box' ? 0.75 + hash01(seed + n * 5) * 0.55 : 1
      const turn = facing + (hash01(seed + n * 11) - 0.5) * (kind === 'box' ? 2 : 0.25)
      this.items.push({
        kind, cell: key, x, y: y + KINDS[kind].half * size, z, vx: 0, vy: 0, vz: 0,
        turn: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn),
        axis: new THREE.Vector3(1, 0, 0), spin: 0, still: true, hit: false, size,
        tint: new THREE.Color(kind === 'bin' ? CARTS[n % 3] : 0xffffff),
      })
    }
  }

  /** Places in a row along the edge of the street nearest to a spot, on the spot's side. */
  private kerb(px: number, pz: number, count: number, gap: number): { x: number; z: number; facing: number }[] {
    const { world } = this
    const road = world.nearestRoad(px, pz, 24)
    if (!road) return []
    const away = Math.hypot(px - road.x, pz - road.z)
    if (away < 0.5) return []
    const [ux, uz] = [(px - road.x) / away, (pz - road.z) / away]
    const y = world.surface(road.x, road.z, null)
    const paved = (d: number) => world.onPaved(road.x + ux * d, road.z + uz * d, y)
    let out = road.w * 0.3
    while (out < road.w + 6 && paved(out)) out += 0.25
    out += 0.6
    // Nobody puts anything out on a median.
    if ([2, 4, 6].some((d) => paved(out + d))) return []
    return Array.from({ length: count }, (_, n) => ({ x: road.x + ux * out - uz * (n - 1) * gap, z: road.z + uz * out + ux * (n - 1) * gap, facing: Math.atan2(-ux, -uz) }))
  }

  private draw(): void {
    const n: Record<Thing, number> = { cone: 0, bin: 0, box: 0 }
    const { frame } = this
    for (const item of this.items) {
      const mesh = this.batches[item.kind]
      if (n[item.kind] >= CAPACITY) continue
      frame.position.set(item.x, item.y, item.z)
      frame.quaternion.copy(item.turn)
      frame.scale.setScalar(item.size)
      frame.updateMatrix()
      mesh.setMatrixAt(n[item.kind], frame.matrix)
      mesh.setColorAt(n[item.kind], item.tint)
      n[item.kind] += 1
    }
    for (const kind of ['cone', 'bin', 'box'] as const) {
      const mesh = this.batches[kind]
      mesh.shown = n[kind]
      mesh.visible = n[kind] > 0
      if (n[kind]) mesh.touch(n[kind])
    }
  }
}

function painted(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex)
  const count = geo.getAttribute('position').count
  const data = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b], i * 3)
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3))
  return geo
}

/** Every shape is centred on its own middle. */
function cone(): THREE.BufferGeometry {
  const slice = (y0: number, y1: number, hex: number) => {
    const r = (y: number) => 0.155 - y * 0.185
    return painted(new THREE.CylinderGeometry(r(y1), r(y0), y1 - y0, 18, 1, true).translate(0, (y0 + y1) / 2 - 0.35, 0), hex)
  }
  const orange = 0xe8561c
  return mergeGeometries([
    painted(new THREE.BoxGeometry(0.38, 0.045, 0.38).translate(0, -0.327, 0), 0x25262a),
    slice(0.04, 0.3, orange), slice(0.3, 0.42, 0xf1efe9), slice(0.42, 0.5, orange), slice(0.5, 0.57, 0xf1efe9), slice(0.57, 0.7, orange),
    painted(new THREE.CircleGeometry(0.0255, 12).rotateX(-Math.PI / 2).translate(0, 0.35, 0), 0x3a1a0e),
  ])
}

function cart(): THREE.BufferGeometry {
  const tub = new THREE.BoxGeometry(0.58, 0.88, 0.66, 1, 1, 1)
  const pos = tub.getAttribute('position')
  // Narrower at the foot.
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0) pos.setXYZ(i, pos.getX(i) * 0.82, pos.getY(i), pos.getZ(i) * 0.76)
  tub.computeVertexNormals()
  const wheel = (x: number) => painted(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 14).rotateZ(Math.PI / 2).translate(x, -0.41, -0.29), 0x1a1b1d)
  return mergeGeometries([
    painted(tub.translate(0, -0.02, 0), 0xffffff),
    painted(new THREE.BoxGeometry(0.64, 0.06, 0.74).translate(0, 0.45, 0.01), 0xdadada),
    painted(new THREE.BoxGeometry(0.5, 0.05, 0.05).translate(0, 0.44, -0.4), 0x8a8a8a),
    wheel(-0.27), wheel(0.27),
  ])
}

function carton(): THREE.BufferGeometry {
  return mergeGeometries([
    painted(new THREE.BoxGeometry(0.62, 0.48, 0.5), 0xb58a58),
    painted(new THREE.BoxGeometry(0.07, 0.484, 0.504), 0xd6bd8d),
  ])
}
