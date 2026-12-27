import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cross, float, length, max, min, mix, normalize, positionGeometry, screenSize, smoothstep, varying, vec3 } from 'three/tsl'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { gradeNight } from './materials.ts'
import { hash01 } from './math.ts'
import { Parts } from './parts.ts'
import type { Work } from './slices.ts'

/**
 * Overhead lines, on the streets that have them: wooden poles, the power on top and the telephone lower down.
 * And the 115,000 volt line that crosses the hills from Moraga. scripts/fixtures finds them in the laser scan.
 */
export interface WiresFile {
  /** One row for each line: x, z and the height of the top wires, pole after pole. */
  lines: number[][]
  /** Wires that hold the end of a line up against the pull: which line, 0 for its first pole and 1 for its last, and x and z of the anchor. */
  stays: [line: number, end: number, x: number, z: number][]
  /** Steel towers in a row: x, z and height. */
  grid: number[]
}

interface Pole {
  x: number
  y: number
  z: number
  /** Height of the top wires. */
  h: number
  /** The way the line runs. */
  dx: number
  dz: number
  seed: number
  /** The one the wires go on to. */
  next?: Pole
}

/** A run of wire a bird could sit on: its ends, and how far it sags. */
export interface Rest {
  a: THREE.Vector3
  b: THREE.Vector3
  sag: number
}

/** The pole is modelled this tall and stretched to fit. */
const TALL = 11
const NEAR = 300
const FAR = 1500
/** Wires are too fine to see from here on. */
const FAINT = 780
/** Side of a square of town whose wires are drawn together. */
const CELL = 600

/** Where each wire hangs: metres to the right, metres below the top, half as thick as it is, and how much it sags. */
const HANG = [
  [-1.12, 0, 0.007, 1],
  [0.44, 0, 0.007, 1],
  [1.12, 0, 0.007, 1],
  [0.17, 2.05, 0.014, 1.15],
  [0.16, 4.15, 0.03, 1.25],
  [0.16, 4.5, 0.018, 1.4],
] as const

const WOOD = 0x94806a

function poleShape(): THREE.BufferGeometry {
  const parts = new Parts()
  parts.add(new THREE.CylinderGeometry(0.115, 0.17, TALL + 0.55, 8, 1).translate(0, (TALL + 0.05) / 2 - 0.2, 0), WOOD)
  // Crossarm, its braces, and three insulators.
  parts.add(new THREE.BoxGeometry(2.5, 0.115, 0.095).translate(0, TALL - 0.26, -0.155), 0x85725d)
  for (const side of [-1, 1]) {
    parts.add(new THREE.BoxGeometry(0.93, 0.035, 0.012).rotateZ(side * 0.62).translate(side * 0.38, TALL - 0.58, -0.2), 0x6f7472)
  }
  for (const [x] of HANG.slice(0, 3)) {
    parts.add(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 5).translate(x, TALL - 0.14, -0.155), 0x5c6160)
    parts.add(new THREE.CylinderGeometry(0.035, 0.062, 0.11, 8).translate(x, TALL - 0.05, -0.155), 0x6b4334)
  }
  parts.add(new THREE.BoxGeometry(0.09, 0.3, 0.12).translate(0.14, TALL - 2.05, 0), 0x6f7472)
  parts.add(new THREE.BoxGeometry(0.1, 0.55, 0.1).translate(0.13, TALL - 4.32, 0), 0x2b2e30)
  // A tag, and the strip that shows it to headlights.
  parts.add(new THREE.BoxGeometry(0.1, 0.16, 0.01).translate(0, 1.75, -0.165), 0xc8cbc7)
  parts.add(new THREE.BoxGeometry(0.085, 0.42, 0.01).translate(0, 1.32, -0.168), 0xd9b32a)
  return parts.geometry()
}

/** The same from far off. */
function plainPole(): THREE.BufferGeometry {
  return new Parts()
    .add(new THREE.CylinderGeometry(0.115, 0.17, TALL + 0.05, 4, 1, true).translate(0, (TALL + 0.05) / 2, 0), WOOD)
    .add(new THREE.BoxGeometry(2.5, 0.12, 0.1).translate(0, TALL - 0.26, 0), 0x85725d)
    .geometry()
}

/** The gray can that brings the voltage down for the houses. */
function transformer(): THREE.BufferGeometry {
  const y = TALL - 1.75
  const parts = new Parts()
  parts.add(new THREE.CylinderGeometry(0.255, 0.255, 0.86, 14).translate(0, y, 0.46), 0x9aa19f)
  parts.add(new THREE.CylinderGeometry(0.265, 0.265, 0.05, 14).translate(0, y + 0.44, 0.46), 0x858c8a)
  parts.add(new THREE.SphereGeometry(0.26, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.3, 1).translate(0, y + 0.46, 0.46), 0x9aa19f)
  parts.add(new THREE.CylinderGeometry(0.03, 0.045, 0.26, 7).translate(0.08, y + 0.62, 0.42), 0x6b4334)
  for (const dy of [-0.28, 0.28]) parts.add(new THREE.BoxGeometry(0.08, 0.06, 0.26).translate(0, y + dy, 0.2), 0x6f7472)
  parts.add(new THREE.BoxGeometry(0.02, 1.5, 0.02).translate(0.09, TALL - 0.75, 0.3), 0x2b2e30)
  return parts.geometry()
}

/** Which way the tower's steel runs, as pairs of points. Local -z is along the line; made 1 m tall per metre of `h`. */
function lattice(h: number): [THREE.Vector3, THREE.Vector3, number][] {
  const waist = h - 10.5
  const half = (y: number) => (y > waist ? 0.62 : 0.62 + ((waist - y) / waist) * (1.1 + waist * 0.085))
  const at = (y: number, i: number, r = half(y)) => new THREE.Vector3(i === 0 || i === 3 ? -r : r, y, i < 2 ? -r : r)
  const out: [THREE.Vector3, THREE.Vector3, number][] = []
  const rings: number[] = [0]
  while (rings[rings.length - 1] < h - 2) rings.push(Math.min(h - 1.6, rings[rings.length - 1] + Math.max(1.35, half(rings[rings.length - 1]) * 2.1)))
  for (let k = 0; k + 1 < rings.length; k++) {
    const [a, b] = [rings[k], rings[k + 1]]
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      out.push([at(a, i), at(b, i), 0.075])
      out.push([at(a, i), at(b, j), 0.035], [at(a, j), at(b, i), 0.035], [at(b, i), at(b, j), 0.035])
    }
  }
  const top = rings[rings.length - 1]
  for (let i = 0; i < 4; i++) out.push([at(top, i), new THREE.Vector3(0, h, 0), 0.05])
  for (const drop of ARMS) {
    const y = h - drop
    for (const side of [-1, 1]) {
      const tip = new THREE.Vector3(side * REACH, y, 0)
      for (const z of [-1, 1]) {
        out.push([new THREE.Vector3(side * 0.62, y, z * 0.62), tip, 0.05])
        out.push([new THREE.Vector3(side * 0.62, y + 1.15, z * 0.62), tip, 0.04])
      }
    }
  }
  return out
}

/** Metres from the top of a tower to each of its three arms, how far they reach, and how long the insulators hang. */
const ARMS = [2.9, 5.7, 8.5] as const
const REACH = 3.3
const STRING = 1.15

/** Thin things as ribbons that turn to face the camera and never get thinner than the picture can show. */
class Threads {
  private readonly at: number[] = []
  private readonly way: number[] = []
  private readonly thick: number[] = []
  private readonly tone: number[] = []
  private readonly index: number[] = []

  /** `n` pieces from a to b, sagging by `sag` metres in the middle. */
  add(a: THREE.Vector3, b: THREE.Vector3, thick: number, sag: number, n: number, tone: number): void {
    const first = this.thick.length
    const d = new THREE.Vector3()
    for (let i = 0; i <= n; i++) {
      const t = i / n
      d.subVectors(b, a)
      d.y -= 4 * sag * (1 - 2 * t)
      d.normalize()
      for (const side of [-1, 1]) {
        this.at.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t), a.z + (b.z - a.z) * t)
        this.way.push(Math.round(d.x * 127), Math.round(d.y * 127), Math.round(d.z * 127), side * 127)
        this.thick.push(thick)
        this.tone.push(tone)
      }
      if (i) {
        const k = first + i * 2
        this.index.push(k - 2, k - 1, k, k - 1, k + 1, k)
      }
    }
  }

  mesh(material: THREE.Material): THREE.Mesh | null {
    if (!this.index.length) return null
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.at, 3))
    geo.setAttribute('aWay', new THREE.BufferAttribute(new Int8Array(this.way), 4, true))
    geo.setAttribute('aThick', new THREE.BufferAttribute(new Float32Array(this.thick), 1))
    geo.setAttribute('aTone', new THREE.BufferAttribute(new Float32Array(this.tone), 1))
    geo.setIndex(this.index)
    const mesh = new THREE.Mesh(geo, material)
    mesh.name = 'wires'
    return mesh
  }
}

/** Seen from `from` metres on, and gone by `to`. */
export function threadMaterial(from: number, fade: number, to: number): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
  mat.forceSinglePass = true
  const way = attribute<'vec4'>('aWay', 'vec4')
  const off = cameraPosition.sub(positionGeometry)
  const far = length(off)
  const lens = (cameraProjectionMatrix as unknown as { element: (i: number) => { y: ReturnType<typeof float> } }).element(1).y
  const pixel = far.mul(2).div(lens.mul(screenSize.y))
  const thick = attribute<'float'>('aThick', 'float')
  mat.positionNode = Fn(() => {
    const side = normalize(cross(way.xyz, off))
    return positionGeometry.add(side.mul(way.w).mul(thick.add(pixel)))
  })() as never
  // How much of a pixel the thread covers, so that it gets fainter with distance and not jagged.
  const half = varying(thick.div(pixel)).mul(1.35).add(0.03)
  const d = abs(varying(way.w)).mul(varying(thick.div(pixel)).add(1))
  const cover = max(min(half, d.add(0.5)).sub(max(half.negate(), d.sub(0.5))), 0).min(1)
  const near = from > 0 ? smoothstep(from, from + 60, varying(far)) : float(1)
  mat.opacityNode = cover.mul(near).mul(smoothstep(fade, to, varying(far)).oneMinus()) as never
  mat.colorNode = vec3(varying(attribute<'float'>('aTone', 'float'))).mul(vec3(0.97, 1, 1.02)).mul(mix(float(1), float(0.06), gradeNight)) as never
  return mat
}

/** A spot on a pole: metres to the right of the line, height over the ground, and metres along the line. */
const on = (p: Pole, right: number, up: number, ahead = 0) => new THREE.Vector3(p.x - p.dz * right + p.dx * ahead, p.y + up, p.z + p.dx * right + p.dz * ahead)

/** One of the wires between two poles, the same one every time. */
function sit(a: Pole, b: Pole): Rest {
  const [right, down, thick, slack] = HANG[Math.floor(a.seed * 5)]
  const up = (p: Pole) => p.h - (down * p.h) / TALL + thick
  return { a: on(a, right, up(a), down ? 0 : 0.155), b: on(b, right, up(b), down ? 0 : 0.155), sag: ((b.x - a.x) ** 2 + (b.z - a.z) ** 2) * SAG * slack }
}

/** How far a wire sags, per square metre of its length. */
const SAG = 0.00034
/** Dark against the sky, as wire is. */
const WIRE = 0.032
const STEEL = 0.3

export class Wires {
  readonly root = new THREE.Group()
  readonly poles: Pole[] = []
  /** Steel ones, of the high-voltage line. */
  readonly towers: Pole[] = []
  private readonly file: WiresFile
  private readonly cells = new Map<string, Pole[]>()
  private readonly sits = new Map<Pole, Rest>()
  private readonly at = new THREE.Vector2(Infinity, Infinity)
  private readonly spans: THREE.Mesh[] = []
  private near: Instances | null = null
  private far: Instances | null = null
  private cans: Instances | null = null
  private readonly solid: { tower: Pole; mesh: THREE.Mesh | null }[] = []
  private readonly stays: { pole: Pole; foot: THREE.Vector3 }[]
  private steel: THREE.MeshStandardMaterial | null = null

  constructor(file: WiresFile, height: Heightfield) {
    this.file = file
    this.root.name = 'overhead'
    const row = (at: number[], into: Pole[]) => {
      const n = at.length / 3
      const p = (i: number) => [at[Math.min(n - 1, Math.max(0, i)) * 3], at[Math.min(n - 1, Math.max(0, i)) * 3 + 1]]
      for (let i = 0; i < n; i++) {
        const [x, z] = p(i)
        // Square to the way it turns at a bend.
        const way = [p(i - 1), p(i), p(i + 1)]
        let [dx, dz] = [0, 0]
        for (const [a, b] of [[way[0], way[1]], [way[1], way[2]]]) {
          const l = Math.hypot(b[0] - a[0], b[1] - a[1])
          if (l > 0) [dx, dz] = [dx + (b[0] - a[0]) / l, dz + (b[1] - a[1]) / l]
        }
        const l = Math.hypot(dx, dz) || 1
        into.push({ x, y: height.top(x, z), z, h: at[i * 3 + 2], dx: dx / l, dz: dz / l, seed: hash01(x * 1.7 + z * 3.1) })
      }
    }
    const ends = file.lines.map((line) => {
      const first = this.poles.length
      row(line, this.poles)
      for (let i = first; i + 1 < this.poles.length; i++) this.poles[i].next = this.poles[i + 1]
      return [this.poles[first], this.poles[this.poles.length - 1]]
    })
    this.stays = (file.stays ?? []).map(([line, end, x, z]) => ({ pole: ends[line][end], foot: new THREE.Vector3(x, height.top(x, z), z) }))
    row(file.grid, this.towers)
    for (const pole of this.poles) {
      const key = `${Math.floor(pole.x / 64)},${Math.floor(pole.z / 64)}`
      const list = this.cells.get(key)
      if (list) list.push(pole)
      else this.cells.set(key, [pole])
    }
  }

  /** Poles solid enough to stop someone, near a spot. */
  *around(x: number, z: number, reach: number): Iterable<{ x: number; z: number; y: number; r: number }> {
    const far = reach + 0.2
    for (let j = Math.floor((z - far) / 64); j <= Math.floor((z + far) / 64); j++) {
      for (let i = Math.floor((x - far) / 64); i <= Math.floor((x + far) / 64); i++) {
        for (const pole of this.cells.get(`${i},${j}`) ?? []) if (Math.abs(pole.x - x) < far && Math.abs(pole.z - z) < far) yield { x: pole.x, z: pole.z, y: pole.y, r: 0.18 }
      }
    }
  }

  /** Wires that start at a pole within reach of a spot, one from each. */
  *rests(x: number, z: number, reach: number): Iterable<Rest> {
    for (let j = Math.floor((z - reach) / 64); j <= Math.floor((z + reach) / 64); j++) {
      for (let i = Math.floor((x - reach) / 64); i <= Math.floor((x + reach) / 64); i++) {
        for (const a of this.cells.get(`${i},${j}`) ?? []) {
          if (!a.next || Math.hypot(a.x - x, a.z - z) > reach) continue
          let rest = this.sits.get(a)
          if (!rest) this.sits.set(a, (rest = sit(a, a.next)))
          yield rest
        }
      }
    }
  }

  /** Put it all up, a slice at a time. */
  *build(): Work {
    const cells = new Map<string, Threads>()
    const cell = (x: number, z: number) => {
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
      let made = cells.get(key)
      if (!made) cells.set(key, (made = new Threads()))
      return made
    }
    let k = 0
    for (const line of this.file.lines) {
      const n = line.length / 3
      for (let i = 0; i + 1 < n; i++) {
        const [a, b] = [this.poles[k + i], this.poles[k + i + 1]]
        const span = Math.hypot(b.x - a.x, b.z - a.z)
        const threads = cell((a.x + b.x) / 2, (a.z + b.z) / 2)
        for (const [right, down, thick, slack] of HANG) {
          // Long hops over the freeway carry the power alone.
          if (span > 90 && down) continue
          threads.add(on(a, right, a.h - (down * a.h) / TALL, down ? 0 : 0.155), on(b, right, b.h - (down * b.h) / TALL, down ? 0 : 0.155), thick, span * span * SAG * slack, Math.max(4, Math.round(span / 7)), WIRE)
        }
      }
      k += n
    }
    for (const { pole, foot } of this.stays) {
      const top = on(pole, 0, pole.h - 0.7)
      cell(pole.x, pole.z).add(top, foot, 0.008, 0, 1, WIRE)
      // The sleeve that keeps people from walking into it.
      cell(pole.x, pole.z).add(top.clone().lerp(foot, 0.78), foot, 0.028, 0, 1, 0.42)
    }
    yield
    const wire = threadMaterial(0, 420, FAINT)
    for (const threads of cells.values()) {
      const mesh = threads.mesh(wire)
      if (!mesh) continue
      mesh.geometry.computeBoundingSphere()
      this.spans.push(mesh)
      this.root.add(mesh)
      yield
    }
    const long = new Threads()
    const cage = new Threads()
    for (const [i, a] of this.towers.entries()) {
      for (const [p, q, thick] of lattice(a.h)) cage.add(on(a, p.x, p.y, p.z), on(a, q.x, q.y, q.z), thick, 0, 1, STEEL)
      const b = this.towers[i + 1]
      for (const drop of ARMS) for (const side of [-1, 1]) cage.add(on(a, side * REACH, a.h - drop), on(a, side * REACH, a.h - drop - STRING), 0.09, 0, 1, 0.16)
      if (!b) continue
      const span = Math.hypot(b.x - a.x, b.z - a.z)
      const n = Math.max(8, Math.round(span / 14))
      long.add(on(a, 0, a.h), on(b, 0, b.h), 0.008, span * span * 0.0001, n, WIRE)
      for (const drop of ARMS) for (const side of [-1, 1]) long.add(on(a, side * REACH, a.h - drop - STRING), on(b, side * REACH, b.h - drop - STRING), 0.017, span * span * 0.000125, n, WIRE)
      if (i % 4 === 3) yield
    }
    for (const mesh of [long.mesh(threadMaterial(0, 1700, 2900)), cage.mesh(threadMaterial(170, 2400, 4200))]) if (mesh) this.root.add(mesh)
    this.steel = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.15, vertexColors: true })
    for (const tower of this.towers) this.solid.push({ tower, mesh: null })
    yield
    const wood = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, vertexColors: true })
    this.near = new Instances(poleShape(), wood, 160)
    this.cans = new Instances(transformer(), wood, 60)
    this.far = new Instances(plainPole(), wood, this.poles.length)
    this.near.castShadow = this.cans.castShadow = true
    for (const mesh of [this.near, this.cans, this.far]) {
      mesh.name = 'poles'
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      mesh.shown = 0
      mesh.visible = false
      this.root.add(mesh)
    }
  }

  /** Bring the poles round the camera up close, once it has moved enough to matter. */
  update(eye: THREE.Vector3): void {
    const { near, far, cans } = this
    if (!near || !far || !cans || Math.hypot(eye.x - this.at.x, eye.z - this.at.y) < 24) return
    this.at.set(eye.x, eye.z)
    for (const mesh of this.spans) {
      const { center, radius } = mesh.geometry.boundingSphere!
      mesh.visible = center.distanceTo(eye) < radius + FAINT + 30
    }
    const frame = new THREE.Object3D()
    const color = new THREE.Color()
    const n = { near: 0, far: 0, cans: 0 }
    for (const pole of this.poles) {
      const d = Math.hypot(pole.x - eye.x, pole.z - eye.z)
      if (d > FAR) continue
      frame.position.set(pole.x, pole.y, pole.z)
      frame.rotation.y = Math.atan2(-pole.dx, -pole.dz)
      frame.scale.set(1, pole.h / TALL, 1)
      frame.updateMatrix()
      const close = d < NEAR && n.near < near.capacity
      const mesh = close ? near : far
      const i = close ? n.near++ : n.far++
      mesh.setMatrixAt(i, frame.matrix)
      // Fresh ones are brown, old ones gray.
      mesh.setColorAt(i, color.setRGB(1.12 - pole.seed * 0.3, 1.06 - pole.seed * 0.18, 1 - pole.seed * 0.06))
      if (close && (pole.seed * 977) % 1 < 0.24 && n.cans < cans.capacity) cans.setMatrixAt(n.cans++, frame.matrix)
    }
    for (const [mesh, count] of [[near, n.near], [far, n.far], [cans, n.cans]] as const) {
      mesh.shown = count
      mesh.visible = count > 0
      if (count) mesh.touch()
    }
    // Real steel close by, where a ribbon would look flat.
    for (const one of this.solid) {
      const { tower } = one
      const close = Math.hypot(tower.x - eye.x, tower.z - eye.z) < 260
      if (close && !one.mesh) {
        const parts = new Parts()
        const up = new THREE.Vector3(0, 0, 1)
        for (const [p, q, thick] of lattice(tower.h)) {
          const m = new THREE.Matrix4().lookAt(q, p, Math.abs(q.y - p.y) > p.distanceTo(q) * 0.95 ? up : new THREE.Vector3(0, 1, 0)).setPosition(p.clone().lerp(q, 0.5))
          parts.add(new THREE.BoxGeometry(thick * 1.5, thick * 1.5, p.distanceTo(q)), 0x9aa09d, m)
        }
        for (const drop of ARMS) for (const side of [-1, 1]) parts.add(new THREE.CylinderGeometry(0.11, 0.11, STRING, 8).translate(side * REACH, tower.h - drop - STRING / 2, 0), 0x5d4a40)
        for (const i of [-1, 1]) for (const j of [-1, 1]) {
          const r = 0.62 + 1.1 + (tower.h - 10.5) * 0.085
          parts.add(new THREE.CylinderGeometry(0.34, 0.4, 1.3, 10).translate(i * r, -0.3, j * r), 0xa9a69c)
        }
        const mesh = new THREE.Mesh(parts.geometry(), this.steel!)
        mesh.position.set(tower.x, tower.y, tower.z)
        mesh.rotation.y = Math.atan2(-tower.dx, -tower.dz)
        mesh.name = 'tower'
        mesh.castShadow = mesh.receiveShadow = true
        this.root.add(mesh)
        one.mesh = mesh
      }
      if (one.mesh) one.mesh.visible = close
    }
  }
}
