import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { positionLocal, sin, vec3 } from 'three/tsl'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'
import { Parts, rgb } from './parts.ts'
import type { Work } from './slices.ts'
import { windTime } from './wind.ts'

/** What stands in and beside Lafayette Reservoir, from the open map. scripts/fixtures makes it. */
export interface ShoreFile {
  /** Walkways on the water: metres across, 1 with a railing, then x and z of each point, starting from the bank. */
  walks: number[][]
  /** Fishing docks: middle x and z, half the length and half the width, and which way the long side runs, in degrees. */
  floors: number[][]
  /** Boats tied up at the rental docks: x, z, the way the bow points, 0 for a rowboat and 1 for a pedal boat. */
  boats: number[][]
  tower: [x: number, z: number]
}

/** A level or sloping floor above the ground or the water, such as a pier. */
export interface Deck {
  x: number
  z: number
  w: number
  d: number
  y: number
  /** Turn of its long side `d` away from north, in radians. */
  turn?: number
  /** How much higher the far end is than the near one, along `d`. */
  rise?: number
  /** Made of planks, which sound like it. */
  boards?: true
  /** There is room to walk underneath. */
  over?: true
  /** High overhead, for whoever comes down on it, since the year it was put up. */
  perch?: number
}

/** How high the deck is under a spot, or -Infinity beside it. */
export function deckTop(deck: Deck, x: number, z: number): number {
  const [dx, dz] = [x - deck.x, z - deck.z]
  if (Math.abs(dx) + Math.abs(dz) > deck.w + deck.d) return -Infinity
  const turn = deck.turn ?? 0
  const along = dx * Math.sin(turn) - dz * Math.cos(turn)
  const across = dx * Math.cos(turn) + dz * Math.sin(turn)
  if (Math.abs(across) > deck.w / 2 || Math.abs(along) > deck.d / 2) return -Infinity
  return deck.y + ((deck.rise ?? 0) * along) / deck.d
}

const FLOAT = 0.46
const GRAY = [0x9d978b, 0xa9a397, 0x928c80].map(rgb)
const RAIL = rgb(0x8a8375)
const FLOATS = rgb(0x3f4447)

type Put = (geo: THREE.BufferGeometry, x: number, y: number, z: number, color: THREE.Color) => void

/** Planks, of which only the tops ever show, a board across each end, and an underside that throws the shadow. */
function boards(put: Put, wide: number, long: number, salt: number): void {
  const n = Math.max(2, Math.round(long / 0.3))
  const each = long / n
  for (let i = 0; i < n; i++) put(new THREE.PlaneGeometry(wide, each - 0.014).rotateX(-Math.PI / 2), 0, 0, (i + 0.5) * each - long / 2, GRAY[Math.floor(hash01(salt + i * 7) * 3)])
  for (const end of [-1, 1]) put(new THREE.BoxGeometry(wide, 0.19, 0.04), 0, -0.11, (end * (long - 0.05)) / 2, RAIL)
  put(new THREE.PlaneGeometry(wide, long).rotateX(Math.PI / 2), 0, -0.05, 0, FLOATS)
}

/** Planks laid across a walkway from one point to the next, on floats where there is water, with a railing if it has one. */
function walkway(pile: Parts, a: THREE.Vector3, b: THREE.Vector3, wide: number, rail: boolean, salt: number, wet: (x: number, z: number) => boolean): void {
  const long = a.distanceTo(b)
  if (long < 0.3) return
  const place = new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0)).setPosition(a.clone().lerp(b, 0.5))
  const put: Put = (geo, x, y, z, color) => pile.add(geo.translate(x, y, z).applyMatrix4(place), color)
  boards(put, wide, long, salt)
  for (const side of [-1, 1]) put(new THREE.BoxGeometry(0.07, 0.2, long), (side * (wide - 0.07)) / 2, -0.12, 0, RAIL)
  const floats = Math.max(1, Math.round(long / 2.6))
  for (let i = 0; i < floats; i++) {
    const t = (i + 0.5) / floats
    if (wet(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) put(new THREE.BoxGeometry(wide - 0.3, 0.42, long / floats - 0.12), 0, -0.4, (t - 0.5) * long, FLOATS)
  }
  if (rail) for (const side of [-1, 1]) railing((geo, x, y, z) => put(geo, x, y, z, RAIL), long, (side * wide) / 2)
}

/** Posts and two rails along z, at one x. */
function railing(put: (geo: THREE.BufferGeometry, x: number, y: number, z: number) => void, long: number, x: number): void {
  const n = Math.max(1, Math.round(long / 1.9))
  for (let i = 0; i <= n; i++) put(new THREE.BoxGeometry(0.09, 1.06, 0.09), x, 0.53, (i / n - 0.5) * (long - 0.1))
  put(new THREE.BoxGeometry(0.13, 0.05, long), x, 1.07, 0)
  put(new THREE.BoxGeometry(0.05, 0.09, long), x, 0.56, 0)
}

/** A fishing dock: boards, and a railing that leaves the way in open. */
function platform(pile: Parts, x: number, y: number, z: number, long: number, wide: number, turn: number, gate: { x: number; z: number }): void {
  const place = new THREE.Matrix4().makeRotationY(-turn).setPosition(x, y, z)
  const put: Put = (geo, px, py, pz, color) => pile.add(geo.translate(px, py, pz).applyMatrix4(place), color)
  boards(put, wide, long, x)
  put(new THREE.BoxGeometry(wide - 0.2, 0.42, long - 0.2), 0, -0.3, 0, FLOATS)
  const into = new THREE.Vector3(gate.x, y, gate.z).applyMatrix4(place.clone().invert())
  // Four sides, each as if it ran along z. The one with the way in is cut in two.
  for (const [at, length, side] of [[wide / 2, long, 0], [wide / 2, long, 2], [long / 2, wide, 1], [long / 2, wide, 3]] as const) {
    const spin = new THREE.Matrix4().makeRotationY((side * Math.PI) / 2)
    const local = into.clone().applyMatrix4(spin.clone().invert())
    const open = Math.abs(local.x - at) < 1 && Math.abs(local.z) < length / 2
    const runs = open ? [[-length / 2, local.z - 0.85], [local.z + 0.85, length / 2]] : [[-length / 2, length / 2]]
    for (const [from, to] of runs) {
      if (to - from < 0.4) continue
      railing((geo, px, py, pz) => pile.add(geo.translate(px, py, pz + (from + to) / 2).applyMatrix4(spin).applyMatrix4(place), RAIL), to - from, at - 0.05)
    }
  }
}

/**
 * The outlet tower. It was built for a higher dam in 1929 and lost its top 40 feet in the summer of 2026, when a
 * light metal house much like the old one went back on. The shaft, the eaves and the slope of the roof are the
 * laser scan's, brought down by as much.
 */
function outletTower(): THREE.BufferGeometry {
  const pile = new Parts()
  const lathe = (pts: [number, number][], color: number, sides = 28) => pile.add(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), sides), rgb(color))
  // Darker where the water has been.
  lathe([[2.2, -4], [2.16, 0.35]], 0x5f5d52)
  lathe([[2.16, 0.35], [2.13, 1.25]], 0x8d897c)
  lathe([[2.13, 1.25], [1.88, 4.4], [1.86, 5.5]], 0xb4afa3)
  lathe([[1.86, 5.5], [2.1, 5.72], [2.95, 6.12], [3.12, 6.2], [3.12, 6.52], [2.6, 6.52]], 0xbdb8ab)
  lathe([[2.62, 6.52], [2.62, 9.24]], 0xd5d5cd)
  lathe([[2.6, 9.24], [3.4, 9.3]], 0x8f918b)
  lathe([[3.4, 9.3], [3.42, 9.42], [0.55, 10.66], [0.5, 10.95], [0.001, 11.1]], 0xc9ccc6)
  const ring = (parts: number, r: number, geo: () => THREE.BufferGeometry, y: number, color: number, skip = -1) => {
    for (let i = 0; i < parts; i++) if (i !== skip) pile.add(geo().translate(0, y, r).applyMatrix4(new THREE.Matrix4().makeRotationY((i / parts) * Math.PI * 2)), rgb(color))
  }
  // Tall windows all the way round, but for a door that opens onto nothing.
  ring(8, 2.6, () => new THREE.BoxGeometry(0.98, 1.72, 0.09), 8.02, 0xf0efe8, 3)
  ring(8, 2.62, () => new THREE.BoxGeometry(0.8, 1.54, 0.09), 8.02, 0x2a3a40, 3)
  ring(8, 2.64, () => new THREE.BoxGeometry(0.05, 1.54, 0.09), 8.02, 0xf0efe8, 3)
  ring(8, 2.64, () => new THREE.BoxGeometry(0.8, 0.05, 0.09), 8.3, 0xf0efe8, 3)
  const door = new THREE.Matrix4().makeRotationY((3 / 8) * Math.PI * 2)
  pile.add(new THREE.BoxGeometry(1.05, 2.15, 0.09).translate(0, 7.62, 2.6).applyMatrix4(door), rgb(0xf0efe8))
  pile.add(new THREE.BoxGeometry(0.86, 2.04, 0.09).translate(0, 7.58, 2.63).applyMatrix4(door), rgb(0x5d6f66))
  // Seams of the roof, and the ladder up from the water.
  const slope = Math.atan2(10.66 - 9.42, 3.42 - 0.55)
  ring(20, 0, () => new THREE.BoxGeometry(0.035, 0.05, 3.1).rotateX(slope).translate(0, 0, 1.99), 10.06, 0xb4b8b2)
  for (const side of [-0.23, 0.23]) pile.add(new THREE.BoxGeometry(0.05, 6.4, 0.05).translate(side, 3, 2.42), rgb(0x767b78))
  for (let y = 0; y < 6; y += 0.32) pile.add(new THREE.BoxGeometry(0.46, 0.03, 0.03).translate(0, y, 2.42), rgb(0x767b78))
  return pile.geometry()
}

/** Boats rock a little, each in its own time. */
function afloat(rough: number, side: THREE.Side = THREE.FrontSide): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: rough, vertexColors: true, side, shadowSide: side === THREE.DoubleSide ? THREE.BackSide : null })
  const p = positionLocal
  const swell = sin(windTime.mul(1.3).add(p.x.mul(0.9)).add(p.z.mul(0.7))).mul(0.018).add(sin(windTime.mul(0.83).add(p.x.mul(0.31)).sub(p.z.mul(0.47))).mul(0.014))
  mat.positionNode = p.add(vec3(0, swell, 0)) as never
  return mat
}

/** Bow at -z, floor of the hull at the water. Seen inside and out. */
function rowboat(): { hull: THREE.BufferGeometry; fittings: THREE.BufferGeometry } {
  const [rings, ribs] = [12, 9]
  const pos: number[] = []
  const at = (i: number, j: number): [number, number, number] => {
    const t = i / rings
    const s = (j / (ribs - 1)) * 2 - 1
    const wide = 0.68 * (1 - Math.pow(t, 3.2)) * (0.86 + 0.14 * Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5)) + 0.012
    const top = 0.42 + 0.2 * t * t
    const keel = -0.13 + 0.34 * Math.pow(t, 5)
    const bend = Math.pow(Math.abs(s), 2.6)
    return [Math.sign(s) * wide * Math.pow(Math.abs(s), 0.62) * (0.84 + 0.16 * bend), keel + (top - keel) * bend, 1.72 - 3.5 * t - 0.1 * bend * t]
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < ribs - 1; j++) for (const [k, l] of [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]]) pos.push(...at(k, l))
  // The flat stern.
  for (let j = 1; j < ribs - 1; j++) pos.push(...at(0, 0), ...at(0, j + 1), ...at(0, j))
  const hull = new THREE.BufferGeometry()
  hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  hull.computeVertexNormals()
  hull.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3))
  const pile = new Parts()
  const wood = rgb(0x9c7a4e)
  for (const [z, w] of [[1.2, 1.12], [0.25, 1.24], [-0.75, 1.02]]) pile.add(new THREE.BoxGeometry(w, 0.045, 0.27).translate(0, 0.27, z), wood)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const [a, b] = [at(i * 2, side < 0 ? 0 : ribs - 1), at(i * 2 + 2, side < 0 ? 0 : ribs - 1)].map((p) => new THREE.Vector3(...p))
      const m = new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0)).setPosition(a.clone().lerp(b, 0.5))
      pile.add(new THREE.BoxGeometry(0.06, 0.055, a.distanceTo(b) + 0.03).applyMatrix4(m), rgb(0x5f6a6e))
    }
    // Oars, shipped along the seats.
    pile.add(new THREE.CylinderGeometry(0.02, 0.02, 2, 5).rotateX(Math.PI / 2).translate(side * 0.3, 0.33, 0.15), rgb(0xc9a774))
    pile.add(new THREE.BoxGeometry(0.13, 0.02, 0.5).translate(side * 0.3, 0.33, -1.05), rgb(0xc9a774))
  }
  return { hull, fittings: pile.geometry() }
}

/** Two seats, two sets of pedals and a paddle wheel under a hump at the back. Bow at -z. */
function pedalBoat(): { hull: THREE.BufferGeometry; fittings: THREE.BufferGeometry } {
  const hull = new Parts()
  const white = rgb(0xffffff)
  const shape = new RoundedBoxGeometry(1.62, 0.46, 2.55, 2, 0.17)
  const p = shape.getAttribute('position')
  // The nose lifts and narrows.
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, -p.getZ(i) - 0.45)
    p.setX(i, p.getX(i) * (1 - t * 0.24))
    p.setY(i, p.getY(i) + t * t * (p.getY(i) < 0 ? 0.32 : 0.1))
  }
  shape.computeVertexNormals()
  hull.add(shape.translate(0, 0.16, 0), white)
  hull.add(new THREE.CylinderGeometry(0.36, 0.36, 0.72, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(0, 0.34, 0.92), white)
  const pile = new Parts()
  const seat = rgb(0xe9e7df)
  for (const side of [-0.39, 0.39]) {
    pile.add(new RoundedBoxGeometry(0.62, 0.16, 0.5, 1, 0.06).translate(side, 0.44, 0.22), seat)
    pile.add(new RoundedBoxGeometry(0.62, 0.56, 0.13, 1, 0.06).rotateX(0.22).translate(side, 0.7, 0.52), seat)
    pile.add(new THREE.BoxGeometry(0.46, 0.02, 0.66).translate(side, 0.405, -0.46), rgb(0x23282b))
    for (const [k, lift] of [[-0.1, 0.06], [0.1, -0.06]]) pile.add(new THREE.BoxGeometry(0.1, 0.03, 0.16).translate(side + k, 0.52 + lift, -0.5), rgb(0x15181a))
  }
  pile.add(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 5).translate(0, 0.54, 0.02), rgb(0x2a2f32))
  pile.add(new THREE.SphereGeometry(0.045, 8, 6).translate(0, 0.72, 0.02), rgb(0x15181a))
  return { hull: hull.geometry(), fittings: pile.geometry() }
}

const ROW = [0xe6e6df, 0xd9dcd9, 0xcfd6d6, 0xe9e4d4]
const PEDAL = [0xd8382c, 0x2f74c0, 0xf1bd2e, 0xe8e8e2, 0x2a9a8f, 0xd8382c, 0x2f74c0]

/** How far a mapped outline of water may be from where the ground comes out of it, in metres. */
const ASTRAY = 16

/**
 * Move the outline of a sheet of water, given as x and z in turn, to where the ground comes out of it. The map
 * draws long straight sides. Terrain gives way to whatever lies on it, so the outline is what everyone sees.
 */
export function toBank(outline: number[], level: number, height: Heightfield): [number, number][] {
  const n = outline.length / 2
  const at = (i: number): [number, number] => [outline[(i % n) * 2], outline[(i % n) * 2 + 1]]
  let area = 0
  for (let i = 0; i < n; i++) area += at(i)[0] * at(i + 1)[1] - at(i + 1)[0] * at(i)[1]
  const out = Math.sign(area)
  const rim: [number, number][] = []
  let along = 0
  for (let i = 0; i < n; i++) {
    const [[ax, az], [bx, bz]] = [at(i), at(i + 1)]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.01) continue
    const [nx, nz] = [((bz - az) / len) * out, (-(bx - ax) / len) * out]
    const steps = Math.ceil(len / 1.5)
    for (let k = 0; k < steps; k++) {
      const [x, z] = [ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]
      // Little bays and tongues of mud: the water reaches higher in some places than in others.
      const lap = level + 0.02 + 0.2 * ripple((along + (len * k) / steps) / 5) + 0.07 * ripple((along + (len * k) / steps) / 1.9 + 900)
      const under = (d: number) => height.sample(x + nx * d, z + nz * d) < lap
      const way = under(0) ? 1 : -1
      let d = 0
      while (Math.abs(d) < ASTRAY && under(d) === way > 0) d += way * 0.5
      // Where the ground stays low there is no bank to reach, as behind a dam.
      if (Math.abs(d) >= ASTRAY) d = 0
      rim.push([x + nx * d, z + nz * d])
    }
    along += len
  }
  return rim
}

/** Smooth chance from 0 to 1 along a line. */
function ripple(at: number): number {
  const i = Math.floor(at)
  const t = at - i
  const [a, b] = [hash01(i * 37 + 5), hash01(i * 37 + 42)]
  return a + (b - a) * t * t * (3 - 2 * t)
}

/** The tower, the boat docks and the fishing docks, with floors to stand on. */
export function* buildShore(stage: THREE.Object3D, file: ShoreFile, height: Heightfield, decks: Deck[]): Work {
  const top = height.waterLevel + FLOAT
  const pile = new Parts()
  const floor = (from: THREE.Vector3, to: THREE.Vector3, w: number) => {
    decks.push({ x: (from.x + to.x) / 2, z: (from.z + to.z) / 2, w, d: Math.hypot(to.x - from.x, to.z - from.z) + 0.1, y: (from.y + to.y) / 2, turn: Math.atan2(to.x - from.x, from.z - to.z), rise: to.y - from.y, boards: true })
  }
  const wet = (x: number, z: number) => height.sample(x, z) < height.waterLevel - 0.12
  for (const [wide, rail, ...at] of file.walks) {
    for (let i = 0; i + 3 < at.length; i += 2) {
      const bank = height.sample(at[i], at[i + 1])
      const a = new THREE.Vector3(at[i], i ? top : Math.max(top, Math.min(top + 2.2, bank + 0.06)), at[i + 1])
      const b = new THREE.Vector3(at[i + 2], top, at[i + 3])
      const long = a.distanceTo(b)
      // A ramp down from the bank, then level.
      if (a.y - top > 0.08 && long > 7) {
        const knee = a.clone().lerp(b, 6 / long).setY(top)
        walkway(pile, a, knee, wide, rail === 1, at[i], wet)
        floor(a, knee, wide)
        a.copy(knee)
      } else if (!i && a.y - bank > 0.1 && !wet(a.x, a.z)) {
        // Or up to it, where the bank is low.
        const back = a.clone().addScaledVector(b.clone().sub(a).normalize(), -Math.max(1.6, (a.y - bank) * 5))
        back.y = height.sample(back.x, back.z) + 0.03
        if (back.y < a.y) {
          walkway(pile, back, a, wide, false, at[i] + 5, wet)
          floor(back, a, wide)
        }
      }
      walkway(pile, a, b, wide, rail === 1, at[i] + 3, wet)
      floor(a, b, wide)
    }
  }
  for (const [x, z, half, side, degrees] of file.floors) {
    const turn = (degrees * Math.PI) / 180
    // Whichever walkway ends here is the way in.
    let gate = { x, z }
    let best = 9
    for (const [, , ...at] of file.walks) {
      const [ex, ez] = at.slice(-2)
      const d = Math.hypot(ex - x, ez - z)
      if (d < best) [best, gate] = [d, { x: ex, z: ez }]
    }
    platform(pile, x, top + 0.02, z, half * 2, side * 2, turn, gate)
    decks.push({ x, z, w: side * 2, d: half * 2, y: top + 0.02, turn, boards: true })
  }
  yield
  const add = (geo: THREE.BufferGeometry, roughness: number, name: string) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, vertexColors: true }))
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    stage.add(mesh)
    return mesh
  }
  add(pile.geometry(), 0.9, 'docks')
  yield
  add(outletTower(), 0.82, 'outlet-tower').position.set(file.tower[0], height.waterLevel, file.tower[1])

  yield
  const frame = new THREE.Object3D()
  const color = new THREE.Color()
  for (const [kind, model, colors] of [[0, rowboat(), ROW], [1, pedalBoat(), PEDAL]] as const) {
    const boats = file.boats.filter((boat) => boat[3] === kind)
    if (!boats.length) continue
    const hulls = new Instances(model.hull, afloat(kind ? 0.32 : 0.5, kind ? THREE.FrontSide : THREE.DoubleSide), boats.length)
    const fittings = new Instances(model.fittings, afloat(0.6), boats.length)
    boats.forEach(([x, z, heading], i) => {
      frame.position.set(x, height.waterLevel, z)
      frame.rotation.y = (-heading * Math.PI) / 180
      frame.updateMatrix()
      hulls.setMatrixAt(i, frame.matrix)
      hulls.setColorAt(i, color.set(colors[Math.floor(hash01(x * 3.1 + z) * colors.length)]))
      fittings.setMatrixAt(i, frame.matrix)
    })
    for (const mesh of [hulls, fittings]) {
      mesh.name = 'boats'
      mesh.castShadow = mesh.receiveShadow = true
      stage.add(mesh)
    }
  }
}
