import * as THREE from 'three'
import { BUSES_SINCE, type BusFile } from './buses.ts'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { Parts, rgb } from './parts.ts'
import { UI_FONT } from './pieces.ts'
import { shorten } from './streetname.ts'
import { TANKS, type Tank } from './tanks.ts'
import type { Deck, ShoreFile } from './shore.ts'
import type { WiresFile } from './wires.ts'
import type { Work } from './slices.ts'

/** What stands outdoors and is not a building, at its real place. scripts/fixtures makes the file. */
export interface FixturesFile extends WiresFile {
  /** x and z of each. */
  hydrants: number[]
  /** x, z, the way the sign faces the road in degrees, 1 for a shelter or 2 for a bench, 4 more for a slab to wait on, and the name. */
  stops: [x: number, z: number, face: number, kind: number, name: string][]
  bus: BusFile
  shore: ShoreFile
  /** x and z of the trees that wear lights in December. */
  strings: number[]
}

type Street = (x: number, z: number, max: number) => { x: number; z: number; dx: number; dz: number; w: number } | null

const REACH = 240
/** Side of a square of town whose shelters, tanks and huts are drawn together. */
const CELL = 900
const YELLOW = 0xd9a91c
const BRONZE = 0x3c3a35

/** A wet-barrel hydrant: one big outlet towards the street and two small ones. Street at -z. */
function hydrant(): THREE.BufferGeometry {
  const parts = new Parts()
  const lathe = (pts: [number, number][], sides: number) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), sides)
  parts.add(lathe([[0.2, 0], [0.2, 0.05], [0.13, 0.06], [0.115, 0.12], [0.11, 0.56], [0.15, 0.58], [0.15, 0.62], [0.13, 0.64], [0.105, 0.72], [0.05, 0.775], [0.001, 0.78]], 14), YELLOW)
  parts.add(new THREE.CylinderGeometry(0.032, 0.036, 0.07, 5).translate(0, 0.8, 0), 0xb98e16)
  const outlet = (r: number, y: number, long: number, turn: number) => {
    const place = new THREE.Matrix4().makeRotationY(turn)
    parts.add(new THREE.CylinderGeometry(r, r * 1.08, long, 10).rotateX(-Math.PI / 2).translate(0, y, -long / 2 - 0.06), YELLOW, place)
    parts.add(new THREE.CylinderGeometry(r * 1.24, r * 1.24, 0.055, 10).rotateX(-Math.PI / 2).translate(0, y, -long - 0.08), 0xc99c18, place)
    parts.add(new THREE.CylinderGeometry(0.022, 0.026, 0.05, 5).rotateX(-Math.PI / 2).translate(0, y, -long - 0.13), 0xb98e16, place)
  }
  outlet(0.075, 0.42, 0.12, 0)
  outlet(0.045, 0.47, 0.11, Math.PI / 2)
  outlet(0.045, 0.47, 0.11, -Math.PI / 2)
  for (let i = 0; i < 6; i++) parts.add(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 5).translate(0.165, 0.065, 0), 0x7d7b74, new THREE.Matrix4().makeRotationY((i / 6) * Math.PI * 2))
  return parts.geometry()
}

const CELL_W = 192
const CELL_H = 256

/** The blade of every bus stop on one sheet: the word, the line that calls there, and the name of the stop. */
function blades(names: string[]): { map: THREE.CanvasTexture; cols: number; rows: number } {
  const cols = 5
  const rows = Math.ceil(names.length / cols)
  const canvas = document.createElement('canvas')
  canvas.width = cols * CELL_W
  canvas.height = rows * CELL_H
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  names.forEach((name, i) => {
    g.save()
    g.translate((i % cols) * CELL_W, Math.floor(i / cols) * CELL_H)
    g.fillStyle = '#f4f5f1'
    g.fillRect(0, 0, CELL_W, CELL_H)
    g.fillStyle = '#0b6e4f'
    g.fillRect(0, 0, CELL_W, 122)
    g.fillRect(0, CELL_H - 14, CELL_W, 14)
    // A bus, head on.
    g.fillStyle = '#ffffff'
    g.beginPath()
    g.roundRect(66, 12, 60, 62, 9)
    g.fill()
    g.fillRect(58, 30, 6, 18)
    g.fillRect(128, 30, 6, 18)
    g.fillRect(72, 72, 11, 9)
    g.fillRect(109, 72, 11, 9)
    g.fillStyle = '#0b6e4f'
    g.fillRect(72, 24, 48, 27)
    g.beginPath()
    g.arc(77, 62, 4.5, 0, 7)
    g.arc(115, 62, 4.5, 0, 7)
    g.fill()
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.font = `700 25px ${UI_FONT}`
    g.fillText('BUS STOP', CELL_W / 2, 110)
    g.fillStyle = '#14201b'
    const lines = name.split(' & ').map(shorten)
    for (const [k, line] of lines.entries()) {
      let size = 25
      do g.font = `600 ${size}px ${UI_FONT}`
      while (g.measureText(line).width > CELL_W - 18 && --size > 13)
      g.fillText(line, CELL_W / 2, 150 + k * 27)
    }
    g.fillStyle = '#0b6e4f'
    g.beginPath()
    g.roundRect(CELL_W / 2 - 24, 186, 48, 44, 9)
    g.fill()
    g.fillStyle = '#ffffff'
    g.font = `700 34px ${UI_FONT}`
    g.fillText('6', CELL_W / 2, 220)
    g.restore()
  })
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  return { map, cols, rows }
}

/** A roof on four posts with glass at the back and sides, and somewhere to sit. Street at -z. */
function shelter(parts: Parts, glass: THREE.BufferGeometry[], place: THREE.Matrix4): void {
  const [w, d] = [3.7, 1.45]
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, color = BRONZE) => parts.add(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), color, place)
  for (const x of [-w / 2, w / 2]) for (const z of [0, d]) box(0.075, 2.45, 0.075, x, 1.2, z)
  box(w + 0.5, 0.09, d + 0.55, 0, 2.47, d / 2 - 0.1)
  box(w + 0.42, 0.05, d + 0.45, 0, 2.54, d / 2 - 0.1, 0x59564e)
  for (const y of [0.24, 2.22]) box(w, 0.05, 0.05, 0, y, d)
  box(0.05, 2, 0.05, 0, 1.23, d)
  for (const x of [-w / 2, w / 2]) for (const y of [0.24, 2.22]) box(0.05, 0.05, d, x, y, d / 2)
  const pane = (sx: number, x: number, z: number, turn: number) => glass.push(new THREE.BoxGeometry(sx, 1.94, 0.012).rotateY(turn).translate(x, 1.23, z).applyMatrix4(place))
  pane(w / 2 - 0.06, -w / 4, d, 0)
  pane(w / 2 - 0.06, w / 4, d, 0)
  for (const x of [-w / 2, w / 2]) pane(d - 0.1, x, d / 2, Math.PI / 2)
  // The bench, and a map of the line.
  for (const z of [0.98, 1.12, 1.26]) box(2.1, 0.035, 0.11, -0.5, 0.46, z, 0x8a8f8c)
  for (const x of [-1.4, 0.4]) box(0.06, 0.44, 0.34, x, 0.22, 1.12)
  box(0.68, 0.95, 0.03, 1.32, 1.42, d - 0.04, 0xe9ebe6)
}

function bench(parts: Parts, place: THREE.Matrix4): void {
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, color: number) => parts.add(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), color, place)
  for (const z of [0.5, 0.63, 0.76]) box(1.75, 0.04, 0.11, 0, 0.45, z, 0x7c5b3d)
  for (const y of [0.64, 0.8]) box(1.75, 0.11, 0.035, 0, y, 0.87 + (y - 0.64) * 0.2, 0x7c5b3d)
  for (const x of [-0.7, 0.7]) {
    box(0.06, 0.44, 0.4, x, 0.22, 0.63, 0x26292a)
    box(0.05, 0.5, 0.05, x, 0.66, 0.9, 0x26292a)
  }
}

/** A steel tank with a shallow roof, a ladder and a railing by the hatch. */
function tank(parts: Parts, { x, z, r, h, color }: Tank, y: number): void {
  const place = new THREE.Matrix4().makeTranslation(x, y, z)
  const lathe = (pts: [number, number][], tone: number) => parts.add(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 48), rgb(color).multiplyScalar(tone), place)
  lathe([[r + 0.9, -1.4], [r + 0.9, 0.12], [r, 0.12]], 0.9)
  lathe([[r, 0.1], [r, h]], 1)
  // Its rings of plates.
  for (let k = 1; k * 2.4 < h - 0.6; k++) lathe([[r + 0.012, k * 2.4 - 0.05], [r + 0.012, k * 2.4 + 0.05]], 0.93)
  lathe([[r + 0.16, h - 0.1], [r + 0.16, h + 0.02], [r * 0.12, h + r * 0.085], [0.001, h + r * 0.085]], 1.06)
  const turn = new THREE.Matrix4().makeRotationY(hashTurn(x, z)).premultiply(place)
  const steel = 0x8d928f
  for (const side of [-0.22, 0.22]) parts.add(new THREE.BoxGeometry(0.05, h + 1, 0.05).translate(r + 0.22, (h + 1) / 2, side), steel, turn)
  for (let k = 0.3; k < h; k += 0.34) parts.add(new THREE.BoxGeometry(0.03, 0.03, 0.44).translate(r + 0.22, k, 0), steel, turn)
  for (const t of [-0.5, 0, 0.5]) for (const up of [0.55, 1.05]) parts.add(new THREE.BoxGeometry(1.1, 0.04, 0.04).translate(r - 0.62, h + up, t * 2.2), steel, turn)
  parts.add(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 10).translate(0, h + r * 0.085 + 0.2, 0), rgb(color).multiplyScalar(0.95), place)
}

const hashTurn = (x: number, z: number) => (Math.abs(x * 0.37 + z * 0.73) % 1) * Math.PI * 2

/** A small hut with a hipped roof, its door towards -z. */
function hut(parts: Parts, x: number, y: number, z: number, turn: number, w: number, d: number, h: number, wall: number, roof: number, door: number, window = false): void {
  const place = new THREE.Matrix4().makeRotationY(-turn).setPosition(x, y, z)
  const box = (sx: number, sy: number, sz: number, px: number, py: number, pz: number, color: number) => parts.add(new THREE.BoxGeometry(sx, sy, sz).translate(px, py, pz), color, place)
  box(w + 0.7, 0.8, d + 0.7, 0, -0.32, 0, 0xb7b2a6)
  box(w, h, d, 0, h / 2, 0, wall)
  const cone = new THREE.CylinderGeometry(0.42, Math.SQRT1_2, 0.24 * w, 4, 1).rotateY(Math.PI / 4).scale(w + 0.7, 1, d + 0.7).translate(0, h + 0.12 * w, 0)
  parts.add(cone, roof, place)
  if (window) {
    // Glass on every side at the height of a car window.
    for (const [sx, sz, px, pz] of [[w * 0.72, 0.05, 0, d / 2], [w * 0.72, 0.05, 0, -d / 2], [0.05, d * 0.66, w / 2, 0], [0.05, d * 0.66, -w / 2, 0]]) box(sx, 0.95, sz, px, 1.55, pz, 0x27343a)
  } else {
    box(0.95, 2.05, 0.06, 0, 1.03, -d / 2, door)
    box(0.5, 0.5, 0.05, w * 0.32, 1.7, -d / 2, 0x2b5b86)
    box(w * 0.7, 0.24, 0.05, 0, h - 0.3, d / 2, 0x3a4044)
  }
}

/** Restrooms along the reservoir's trails: x, z and which way the door faces, in degrees. */
const RESTROOMS = [[-2077, 1149, 60], [-1720, 520, 120], [-1287, 830, 340], [-764, 591, 250]] as const
/** Where cars pay on the way in to the reservoir. */
const KIOSK = { x: -1266, z: 343 }

/** Hydrants, bus stops, water tanks and huts. */
export class Fixtures {
  readonly root = new THREE.Group()
  /** Slabs to wait on at stops that have no sidewalk. */
  readonly slabs: Deck[] = []
  /** The signs, shelters and benches of the bus, which came late. */
  readonly stops = new THREE.Group()
  private readonly posts: { x: number; z: number; y: number; r: number; bus: boolean }[] = []
  private readonly file: FixturesFile
  private readonly height: Heightfield
  private readonly street: Street
  private readonly faces = new Map<number, { turn: number; dot: { x: number; y: number; z: number } | null }>()
  private readonly at = new THREE.Vector2(Infinity, Infinity)
  private hydrants: Instances | null = null
  private dots: Instances | null = null

  constructor(file: FixturesFile, height: Heightfield, street: Street) {
    this.file = file
    this.height = height
    this.street = street
    this.root.name = 'fixtures'
    this.root.add(this.stops)
    for (let i = 0; i < file.hydrants.length; i += 2) this.stand(file.hydrants[i], file.hydrants[i + 1], 0.17)
    for (const [x, z] of file.stops) this.stand(x, z, 0.06, true)
  }

  private stand(x: number, z: number, r: number, bus = false): void {
    this.posts.push({ x, z, y: this.height.sample(x, z), r, bus })
  }

  *around(x: number, z: number, reach: number): Iterable<{ x: number; z: number; y: number; r: number }> {
    const far = reach + 0.2
    for (const post of this.posts) if (Math.abs(post.x - x) < far && Math.abs(post.z - z) < far && (this.stops.visible || !post.bus)) yield post
  }

  /** A strip of concrete along the curb. */
  private slab(parts: Parts, x: number, z: number, turn: number): void {
    const [long, deep, up] = [9.4, 1.9, 0.13]
    const [ax, az] = [(Math.cos(turn) * long) / 2, (Math.sin(turn) * long) / 2]
    const [from, to] = [this.height.sample(x - ax, z - az), this.height.sample(x + ax, z + az)]
    const y = (from + to) / 2 + up
    const place = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, -turn, Math.atan2(to - from, long), 'YXZ')).setPosition(x, y, z)
    parts.add(new THREE.BoxGeometry(long, 0.4, deep).translate(0, -0.2, 0), 0xb4afa3, place)
    this.slabs.push({ x, z, w: deep, d: long, y, turn: turn + Math.PI / 2, rise: to - from })
  }

  /** `solid` hears about everything too wide to be a post: an outline, the height of its top, and the year it came. */
  *build(solid: (poly: number[], top: number, since?: number) => void, cover: (poly: number[], top: number, since?: number) => void): Work {
    const { file, height } = this
    const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, vertexColors: true })
    this.hydrants = new Instances(hydrant(), paint, 80)
    this.hydrants.castShadow = true
    this.dots = new Instances(new Parts().add(new THREE.BoxGeometry(0.1, 0.02, 0.1), 0x1f62c4).geometry(), paint, 80)
    for (const mesh of [this.hydrants, this.dots]) {
      mesh.name = 'hydrants'
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      mesh.shown = 0
      mesh.visible = false
      this.root.add(mesh)
    }
    yield
    const { map, cols, rows } = blades(file.stops.map((stop) => stop[4]))
    yield
    // One piece for each part of town, so that what is out of sight costs nothing.
    const cells = new Map<string, Parts>()
    const at = (x: number, z: number, all = cells) => {
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
      const made = all.get(key) ?? new Parts()
      all.set(key, made)
      return made
    }
    const stops = new Map<string, Parts>()
    const glass: THREE.BufferGeometry[] = []
    const sheet: { pos: number[]; nor: number[]; uv: number[]; index: number[] } = { pos: [], nor: [], uv: [], index: [] }
    for (const [i, [x, z, degrees, kind]] of file.stops.entries()) {
      const y = height.sample(x, z)
      const turn = (degrees * Math.PI) / 180
      const place = new THREE.Matrix4().makeRotationY(-turn).setPosition(x, y, z)
      const parts = at(x, z, stops)
      parts.add(new THREE.BoxGeometry(0.05, 2.95, 0.05).translate(0, 1.4, 0), 0x7f8583, place)
      // The blade stands across the road, so whoever comes along it can read it.
      const [u, v] = [(i % cols) / cols, 1 - Math.floor(i / cols) / rows]
      for (const side of [1, -1]) {
        const first = sheet.pos.length / 3
        for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const p = new THREE.Vector3(side * 0.034, 2.22 + b * 0.68, side * (0.255 - a * 0.51) - 0.02).applyMatrix4(place)
          sheet.pos.push(p.x, p.y, p.z)
          sheet.nor.push(Math.cos(turn) * side, 0, Math.sin(turn) * side)
          sheet.uv.push(u + (a * 0.99 + 0.005) / cols, v - (1 - b) / rows)
        }
        sheet.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
      }
      const [ox, oz] = [Math.cos(turn), Math.sin(turn)]
      if (kind & 4) this.slab(at(x, z), x - ox * 3.2 - Math.sin(turn) * 0.42, z - oz * 3.2 + Math.cos(turn) * 0.42, turn)
      if (kind & 1) {
        // Behind the sign as the bus comes, its back to the shops. The front door opens at the sign.
        const spot = new THREE.Matrix4().makeRotationY(-turn).setPosition(x - ox * 3.1 - Math.sin(turn) * 0.7, y, z - oz * 3.1 + Math.cos(turn) * 0.7)
        shelter(parts, glass, spot)
        const plot = ([ax, az, bx, bz]: number[]) => [[ax, az], [bx, az], [bx, bz], [ax, bz]].flatMap(([p, q]) => {
          const c = new THREE.Vector3(p, 0, q).applyMatrix4(spot)
          return [c.x, c.z]
        })
        for (const wall of [[-1.9, 1.42, 1.9, 1.5], [-1.9, 0, -1.8, 1.5], [1.8, 0, 1.9, 1.5]]) solid(plot(wall), y + 2.5, BUSES_SINCE)
        cover(plot([-2.1, -0.37, 2.1, 1.62]), y + 2.56, BUSES_SINCE)
      } else if (kind & 2) bench(parts, new THREE.Matrix4().makeRotationY(-turn).setPosition(x - ox * 1.7, y, z - oz * 1.7))
      if (i % 6 === 5) yield
    }
    for (const spot of TANKS) {
      const y = height.sample(spot.x, spot.z)
      tank(at(spot.x, spot.z), spot, y)
      solid(Array.from({ length: 16 }, (_, i) => [spot.x + Math.cos((i / 8) * Math.PI) * spot.r, spot.z + Math.sin((i / 8) * Math.PI) * spot.r]).flat(), y + spot.h)
      yield
    }
    const block = (x: number, z: number, turn: number, w: number, d: number, top: number) => {
      const [c, s] = [Math.cos(turn), Math.sin(turn)]
      solid([[-w, -d], [w, -d], [w, d], [-w, d]].flatMap(([a, b]) => [x + (a * c) / 2 - (b * s) / 2, z + (a * s) / 2 + (b * c) / 2]), top)
    }
    for (const [x, z, degrees] of RESTROOMS) {
      const y = height.sample(x, z)
      const turn = (degrees * Math.PI) / 180
      hut(at(x, z), x, y, z, turn, 2.7, 3.4, 2.6, 0xb9a98c, 0x6a4a36, 0x5c4634)
      block(x, z, turn, 2.7, 3.4, y + 3)
    }
    const y = height.sample(KIOSK.x, KIOSK.z)
    hut(at(KIOSK.x, KIOSK.z), KIOSK.x, y, KIOSK.z, 0.2, 2.2, 2.6, 2.45, 0x7b5a3e, 0x57605a, 0, true)
    block(KIOSK.x, KIOSK.z, 0.2, 2.2, 2.6, y + 3)
    yield
    const matte = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, vertexColors: true })
    for (const [all, group] of [[cells, this.root], [stops, this.stops]] as const) {
      for (const parts of all.values()) {
        const still = new THREE.Mesh(parts.geometry(), matte)
        still.name = 'fixtures'
        still.castShadow = still.receiveShadow = true
        group.add(still)
      }
    }
    const faces = new THREE.BufferGeometry()
    faces.setAttribute('position', new THREE.Float32BufferAttribute(sheet.pos, 3))
    faces.setAttribute('normal', new THREE.Float32BufferAttribute(sheet.nor, 3))
    faces.setAttribute('uv', new THREE.Float32BufferAttribute(sheet.uv, 2))
    faces.setIndex(sheet.index)
    const signs = new THREE.Mesh(faces, new THREE.MeshStandardMaterial({ map, roughness: 0.55 }))
    signs.name = 'bus-stops'
    this.stops.add(signs)
    if (glass.length) {
      const all = new Parts()
      for (const pane of glass) all.add(pane, 0xffffff)
      const panes = new THREE.Mesh(all.geometry(), new THREE.MeshStandardMaterial({ color: 0x9fb4b8, roughness: 0.08, transparent: true, opacity: 0.22, depthWrite: false }))
      panes.name = 'bus-shelters'
      this.stops.add(panes)
    }
  }

  /** Hydrants near the camera, once it has moved enough to matter. */
  update(eye: THREE.Vector3): void {
    const { hydrants, dots, file, height } = this
    if (!hydrants || !dots || Math.hypot(eye.x - this.at.x, eye.z - this.at.y) < 20) return
    this.at.set(eye.x, eye.z)
    const frame = new THREE.Object3D()
    let n = 0
    let m = 0
    for (let i = 0; i < file.hydrants.length && n < hydrants.capacity; i += 2) {
      const [x, z] = [file.hydrants[i], file.hydrants[i + 1]]
      if (Math.abs(x - eye.x) > REACH || Math.abs(z - eye.z) > REACH) continue
      let face = this.faces.get(i)
      if (!face) {
        const road = this.street(x, z, 14)
        const turn = road ? Math.atan2(x - road.x, z - road.z) : 0
        // A blue dot by the middle of the road shows the fire crew where it is.
        const far = road ? Math.hypot(x - road.x, z - road.z) : 0
        const dot = road && far > 2 ? { x: road.x + ((x - road.x) / far) * 0.28, y: 0, z: road.z + ((z - road.z) / far) * 0.28 } : null
        if (dot) dot.y = height.sample(dot.x, dot.z)
        this.faces.set(i, (face = { turn, dot }))
      }
      frame.position.set(x, height.sample(x, z) - 0.02, z)
      frame.rotation.y = face.turn
      frame.updateMatrix()
      hydrants.setMatrixAt(n++, frame.matrix)
      if (!face.dot) continue
      frame.position.set(face.dot.x, face.dot.y + 0.012, face.dot.z)
      frame.updateMatrix()
      dots.setMatrixAt(m++, frame.matrix)
    }
    for (const [mesh, count] of [[hydrants, n], [dots, m]] as const) {
      mesh.shown = count
      mesh.visible = count > 0
      if (count) mesh.touch()
    }
  }
}
