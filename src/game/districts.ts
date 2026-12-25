import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshBuilder } from './geom.ts'
import type { Heightfield } from './height.ts'
import { makeSignTexture } from './materials.ts'

/**
 * Facade colours and street-tree species are not in the spec.
 * Assumptions, used only where the spec is silent:
 * - Visitor Center: cedar walls, pale roof.
 * - Stanley's streets are ordinary house lots, not one campus slab.
 * - Springhill: warm-gray stucco; the largest wing is the brick multipurpose room kept from 1955.
 * - Acalanes rows: off-white stucco, dark window band, shallow roof.
 * - Helen Webber column colours are a stand-in for the 1970s enamel.
 * - The second play area sits just east of the mapped playground.
 */

const WARM_GRAY = 0xd5cfc3
const BRICK = 0x8c4e3b
const CEDAR = 0x8d5e3c
const OFFWHITE = 0xddd4c4
const ROOF = 0xb7b2a8

export interface Footprint {
  w: number
  d: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export function footprintSize(poly: number[]): Footprint {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < poly.length; i += 2) {
    minX = Math.min(minX, poly[i])
    maxX = Math.max(maxX, poly[i])
    minZ = Math.min(minZ, poly[i + 1])
    maxZ = Math.max(maxZ, poly[i + 1])
  }
  return { w: maxX - minX, d: maxZ - minZ, minX, maxX, minZ, maxZ }
}

export interface SchoolDress {
  height: number
  wall: number
  roof: number
  rows: boolean
}

/** Campus overrides. Null leaves the ordinary tile building alone. */
export function schoolDress(name: string, sx: number, sz: number, box: Footprint, height: number): SchoolDress | null {
  if (/visitor center/i.test(name)) return { height, wall: CEDAR, roof: 0xd9d3c6, rows: false }
  const thin = Math.min(box.w, box.d)
  const thick = Math.max(box.w, box.d)
  if (sx > 2140 && sx < 2340 && sz < -1980 && sz > -2220) {
    const hall = thick > 26
    return { height: hall ? 6.4 : 4.5, wall: hall ? BRICK : WARM_GRAY, roof: hall ? 0x6e6258 : ROOF, rows: false }
  }
  if (sx > 2280 && sx < 2520 && sz < -1650 && sz > -1960) {
    if (/cafeteria|drama|gym/i.test(name)) return { height: Math.min(height, 8), wall: OFFWHITE, roof: ROOF, rows: false }
    if (box.w * box.d > 3600) return { height: 7.4, wall: 0xe7e0d4, roof: ROOF, rows: false }
    if (thin > 26 && thick > 45) return { height: 4.2, wall: OFFWHITE, roof: ROOF, rows: true }
    return { height: 4.3, wall: OFFWHITE, roof: ROOF, rows: false }
  }
  return null
}

const rowWall = new THREE.Color(OFFWHITE)
const rowRoof = new THREE.Color(ROOF)
const rowGlass = new THREE.Color(0x243038)

/** A box with the same winding as the roof penthouses, so the outside face is the one the camera sees. */
function addBox(builder: MeshBuilder, x: number, y: number, z: number, w: number, h: number, d: number, color: THREE.Color): void {
  const x0 = x - w / 2
  const x1 = x + w / 2
  const y0 = y
  const y1 = y + h
  const z0 = z - d / 2
  const z1 = z + d / 2
  builder.tri(x0, y1, z0, x1, y1, z0, x0, y1, z1, color)
  builder.tri(x1, y1, z0, x1, y1, z1, x0, y1, z1, color)
  builder.tri(x0, y0, z0, x1, y0, z0, x0, y1, z0, color)
  builder.tri(x1, y0, z0, x1, y1, z0, x0, y1, z0, color)
  builder.tri(x0, y0, z1, x0, y1, z1, x1, y0, z1, color)
  builder.tri(x1, y0, z1, x0, y1, z1, x1, y1, z1, color)
  builder.tri(x0, y0, z0, x0, y1, z0, x0, y0, z1, color)
  builder.tri(x0, y1, z0, x0, y1, z1, x0, y0, z1, color)
  builder.tri(x1, y0, z0, x1, y0, z1, x1, y1, z0, color)
  builder.tri(x1, y0, z1, x1, y1, z1, x1, y1, z0, color)
}

/** Parallel single-story bars inside a fat footprint, the 1939 classroom plan. */
export function addClassroomRows(walls: MeshBuilder, roofs: MeshBuilder, poly: number[], sample: (x: number, z: number) => number): void {
  const box = footprintSize(poly)
  const alongX = box.w >= box.d
  const long = (alongX ? box.w : box.d) - 3
  const short = alongX ? box.d : box.w
  const rows = 3
  const bar = 4.6
  const inset = 1.6
  const usable = Math.max(bar * rows, short - inset * 2)
  const cx = (box.minX + box.maxX) / 2
  const cz = (box.minZ + box.maxZ) / 2
  const y = sample(cx, cz)
  for (let i = 0; i < rows; i++) {
    const t = (i + 0.5) / rows
    const ox = alongX ? 0 : box.minX + inset + t * usable - cx
    const oz = alongX ? box.minZ + inset + t * usable - cz : 0
    const px = cx + ox
    const pz = cz + oz
    const bw = alongX ? long : bar
    const bd = alongX ? bar : long
    addBox(walls, px, y, pz, bw, 4.2, bd, rowWall)
    addBox(roofs, px, y + 4.2, pz, bw + 0.6, 0.28, bd + 0.8, rowRoof)
    addBox(walls, px, y + 1.7, pz, alongX ? long - 2 : bar + 0.16, 1.05, alongX ? bar + 0.16 : long - 2, rowGlass)
  }
}

/**
 * Fold the plain solid props of a group into one mesh per finish. There are about eighty
 * of them, each its own draw, and none of them moves.
 */
function mergeStill(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true)
  const piles = new Map<number, { parts: THREE.BufferGeometry[]; from: THREE.Mesh[] }>()
  const color = new THREE.Color()
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    const mat = mesh.material as THREE.MeshStandardMaterial
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !mat.isMeshStandardMaterial || mat.map || mat.transparent || mat.vertexColors) return
    if ((mat as { isNodeMaterial?: boolean }).isNodeMaterial || mesh.children.length || !mesh.visible) return
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name)
    geo.applyMatrix4(mesh.matrixWorld)
    const count = geo.getAttribute('position').count
    const tint = new Float32Array(count * 3)
    color.copy(mat.color)
    for (let i = 0; i < count; i++) color.toArray(tint, i * 3)
    geo.setAttribute('color', new THREE.BufferAttribute(tint, 3))
    const finish = Math.round(mat.roughness * 5) / 5
    const pile = piles.get(finish) ?? { parts: [], from: [] }
    pile.parts.push(geo)
    pile.from.push(mesh)
    piles.set(finish, pile)
  })
  for (const [roughness, { parts, from }] of piles) {
    const merged = mergeGeometries(parts)
    if (!merged) continue
    for (const mesh of from) mesh.removeFromParent()
    const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ roughness, vertexColors: true }))
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}

function lit(color: number, rough = 0.82): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, emissive: color, emissiveIntensity: 0.16 })
}

function sign(title: string, x: number, z: number, height: Heightfield, parent: THREE.Object3D): void {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), new THREE.MeshBasicMaterial({ map: makeSignTexture(title), transparent: true }))
  mesh.position.set(x, height.sample(x, z) + 2.2, z)
  parent.add(mesh)
}

export function dressDistricts(root: THREE.Object3D, height: Heightfield): void {
  const group = new THREE.Group()
  group.name = 'districts'
  const play = (x: number, z: number, scale: number) => {
    const y = height.sample(x, z)
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.2 * scale, 0.12, 0.12), lit(0xc4553a, 0.6))
    frame.position.set(x, y + 2.2 * scale, z)
    const legA = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2 * scale, 5), lit(0x355f8a, 0.6))
    legA.position.set(x - 1.4 * scale, y + 1.1 * scale, z)
    const legB = legA.clone()
    legB.position.x = x + 1.4 * scale
    group.add(frame, legA, legB)
  }
  play(-910.2, 549.9, 1)
  play(-868, 546, 0.72)

  beacons(group, height)
  gemProps(group, height)
  root.add(mergeStill(group))
}

function beacons(group: THREE.Group, height: Heightfield): void {
  const pole = lit(0x22262b, 0.6)
  const lamp = lit(0xe6c15a, 0.4)
  for (const [x, z] of [[1124, 130], [1140, 118]] as const) {
    const y = height.sample(x, z)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 3.2, 5), pole)
    post.position.set(x, y + 1.6, z)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), lamp)
    head.position.set(x, y + 3.3, z)
    group.add(post, head)
  }
  sign('Stanley', 960, 70, height, group)
  sign('Springhill', 2168, -2072, height, group)
  sign('Acalanes', 2290, -1760, height, group)
  sign('Lafayette', 48, -560, height, group)
}

function gemProps(group: THREE.Group, height: Heightfield): void {
  const plots = lit(0x6f8f45, 0.9)
  const soil = lit(0x6b4a32, 0.95)
  for (let i = 0; i < 6; i++) {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.25, 4.2), i % 2 ? plots : soil)
    bed.position.set(-1476 + (i % 3) * 2.8, height.sample(-1476, -156) + 0.15, -156 + Math.floor(i / 3) * 4.8)
    group.add(bed)
  }
  const stepMat = lit(0xc8c2b6, 0.9)
  for (let i = 0; i < 8; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.7), stepMat)
    const x = 832
    const z = -2159 - i * 0.7
    step.position.set(x, height.sample(x, z) + 0.1 + i * 0.16, z)
    group.add(step)
  }
  const bridge = (x: number, z: number, rot: number) => {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 7), lit(0x6e5844, 0.8))
    const y = height.sample(x, z) + 0.6
    deck.position.set(x, y, z)
    deck.rotation.y = rot
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 7), lit(0x4a3a30, 0.8))
    rail.position.set(x + Math.cos(rot) * 0.9, y + 0.45, z + Math.sin(rot) * 0.9)
    rail.rotation.y = rot
    group.add(deck, rail)
  }
  bridge(728.3, -1463.9, 0.4)
  bridge(1062.2, 7.8, 0.2)
  const lawn = new THREE.Mesh(new THREE.CircleGeometry(7, 16), lit(0x6fbf4a, 0.95))
  lawn.rotation.x = -Math.PI / 2
  lawn.position.set(1169, height.sample(1169, -354) + 0.05, -354)
  group.add(lawn)
  const enamel = [0xc4553a, 0x2f6b4f, 0xe6c15a, 0x355f8a]
  enamel.forEach((color, i) => {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.4, 0.08), lit(color, 0.55))
    panel.position.set(29 + i * 1.3, height.sample(29, -583) + 2.2, -583)
    group.add(panel)
  })
}
