import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Heightfield } from './height.ts'
import { F_WATER } from './height.ts'
import { makeSignTexture } from './materials.ts'
import type { WaterFile } from './types.ts'

/**
 * Small things out in the districts. Assumptions, used only where the spec is silent:
 * - Helen Webber column colours are a stand-in for the 1970s enamel.
 * - The second play area sits just east of the mapped playground.
 * - The fish-cleaning roof sits beside the larger east pier.
 */

const WOOD = 0x8a6844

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

function deckBetween(a: THREE.Vector3, b: THREE.Vector3, width: number, mat: THREE.Material, flat = false): THREE.Mesh {
  const from = a.clone()
  const to = b.clone()
  if (flat) {
    const y = Math.max(from.y, to.y)
    from.y = y
    to.y = y
  }
  const length = Math.max(1.2, from.distanceTo(to))
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, flat ? 0.28 : 0.18, length), mat)
  mesh.position.copy(from).lerp(to, 0.5)
  mesh.lookAt(to.x, to.y, to.z)
  return mesh
}

export function dressDistricts(root: THREE.Object3D, height: Heightfield, water: WaterFile): void {
  const group = new THREE.Group()
  group.name = 'districts'
  const wood = lit(WOOD, 0.78)
  const concrete = lit(0xc8c4bc, 0.9)
  const scaffold = lit(0xc45c32, 0.7)
  const waterY = height.waterLevel

  const body = water.bodies.reduce((best, item) => (item.p.length > (best?.p.length ?? 0) ? item : best), water.bodies[0])
  if (body) {
    const shore: { x: number; z: number }[] = []
    const n = body.p.length / 2
    let cx = 0
    let cz = 0
    for (let i = 0; i < n; i++) {
      cx += body.p[i * 2]
      cz += body.p[i * 2 + 1]
    }
    cx /= n
    cz /= n
    let carry = 0
    for (let i = 0; i < n; i++) {
      const ax = body.p[i * 2]
      const az = body.p[i * 2 + 1]
      const bx = body.p[((i + 1) % n) * 2]
      const bz = body.p[((i + 1) % n) * 2 + 1]
      const len = Math.hypot(bx - ax, bz - az)
      let d = 70 - carry
      while (d < len) {
        const t = d / len
        shore.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t })
        d += 78
      }
      carry = Math.max(0, d - len)
    }
    const docks = [
      { x: -1520.8, z: 420.8 },
      { x: -1512, z: 436.4 },
    ]
    const pierAt: { x: number; z: number }[] = []
    const addPier = (x: number, z: number, reach: number, width: number) => {
      const dx = cx - x
      const dz = cz - z
      const span = Math.hypot(dx, dz) || 1
      const land = new THREE.Vector3(x - (dx / span) * 3, waterY + 0.72, z - (dz / span) * 3)
      const tip = new THREE.Vector3(x + (dx / span) * reach, waterY + 0.72, z + (dz / span) * reach)
      group.add(deckBetween(land, tip, width, wood, true))
      pierAt.push({ x, z })
    }
    let placed = 0
    for (const p of shore) {
      if (placed >= 28) break
      if (docks.some((dock) => Math.hypot(dock.x - p.x, dock.z - p.z) < 36)) continue
      // fun/fishing.ts builds this one.
      if (Math.hypot(p.x + 1297, p.z - 719) < 24) continue
      addPier(p.x, p.z, 11, 1.7)
      placed += 1
    }
    // The 78 m walk skips the north-shore inlet. The spec wants many separate piers there.
    let inlet = 0
    for (let i = 0; i < n; i++) {
      const ax = body.p[i * 2]
      const az = body.p[i * 2 + 1]
      const bx = body.p[((i + 1) % n) * 2]
      const bz = body.p[((i + 1) % n) * 2 + 1]
      const len = Math.hypot(bx - ax, bz - az)
      for (let d = 8; d < len; d += 22) {
        const t = d / len
        const x = ax + (bx - ax) * t
        const z = az + (bz - az) * t
        if (z < 350 || z > 520 || x < -1490 || x > -1290) continue
        if (docks.some((dock) => Math.hypot(dock.x - x, dock.z - z) < 24)) continue
        if (pierAt.some((pier) => Math.hypot(pier.x - x, pier.z - z) < 16)) continue
        addPier(x, z, 8, 1.45)
        inlet += 1
        if (inlet >= 10) break
      }
      if (inlet >= 10) break
    }
    const longPier = (x: number, z: number) => {
      const dx = cx - x
      const dz = cz - z
      const span = Math.hypot(dx, dz) || 1
      const land = new THREE.Vector3(x - (dx / span) * 3, waterY + 0.74, z - (dz / span) * 3)
      const tip = new THREE.Vector3(x + (dx / span) * 18, waterY + 0.74, z + (dz / span) * 18)
      group.add(deckBetween(land, tip, 2.4, wood, true))
    }
    longPier(-1087.6, 548.8)
    for (const dock of docks) {
      const dx = cx - dock.x
      const dz = cz - dock.z
      const span = Math.hypot(dx, dz) || 1
      const land = new THREE.Vector3(dock.x - (dx / span) * 2, waterY + 0.78, dock.z - (dz / span) * 2)
      const tip = new THREE.Vector3(dock.x + (dx / span) * 16, waterY + 0.78, dock.z + (dz / span) * 16)
      group.add(deckBetween(land, tip, 4.2, wood, true))
      const sideX = -dz / span
      const sideZ = dx / span
      for (let i = 0; i < 4; i++) {
        const boat = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 2.6), lit(i % 2 === 0 ? 0xf4efe4 : i === 1 ? 0x3d6ea5 : 0xd4564e, 0.55))
        const t = 0.32 + i * 0.16
        boat.position.copy(land).lerp(tip, t)
        const side = i % 2 === 0 ? 2.5 : -2.5
        boat.position.x += sideX * side
        boat.position.z += sideZ * side
        boat.position.y = waterY + 0.62
        boat.lookAt(tip.x, boat.position.y, tip.z)
        group.add(boat)
      }
    }
    const rampLand = new THREE.Vector3(-1066, Math.max(height.sample(-1066, 552), waterY + 0.4), 552)
    const rampWet = new THREE.Vector3(-1052, waterY - 0.05, 540)
    group.add(deckBetween(rampLand, rampWet, 3.2, concrete))
  }

  const tower = new THREE.Group()
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 12, 8), concrete)
  shaft.position.y = 6
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 0.45, 8), concrete)
  rim.position.y = 11.6
  tower.add(shaft, rim)
  for (const [px, pz] of [[3.2, 3.2], [3.2, -3.2], [-3.2, 3.2], [-3.2, -3.2]] as const) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 13.5, 6), scaffold)
    pole.position.set(px, 6.6, pz)
    tower.add(pole)
  }
  for (const yy of [3.4, 6.4, 9.4]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.16, 6, 14), scaffold)
    ring.rotation.x = Math.PI / 2
    ring.position.y = yy
    tower.add(ring)
  }
  tower.position.set(-1376.7, waterY, 444.2)
  group.add(tower)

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

  shelter(group, height, nudgeLand(height, -1087.6, 548.8))
  sign('Boat rental', -1568, 470, height, group)

  gemProps(group, height)
  root.add(mergeStill(group))
}

/** Four posts, a shallow gable and a counter: the fish-cleaning roof by the pier. */
function shelter(group: THREE.Group, height: Heightfield, at: { x: number; z: number }): void {
  const timber = lit(0x5c4636, 0.85)
  const shingle = lit(0x6f675c, 0.95)
  const top = Math.max(...[-1.7, 1.7].flatMap((dx) => [-1.2, 1.2].map((dz) => height.sample(at.x + dx, at.z + dz)))) + 2.35
  for (const dx of [-1.7, 1.7]) {
    for (const dz of [-1.2, 1.2]) {
      const foot = height.sample(at.x + dx, at.z + dz) - 0.2
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, top - foot, 0.16), timber)
      post.position.set(at.x + dx, (top + foot) / 2, at.z + dz)
      group.add(post)
    }
  }
  for (const side of [-1, 1]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.18, 0.12), timber)
    beam.position.set(at.x, top, at.z + side * 1.2)
    const slope = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.09, 1.95), shingle)
    slope.position.set(at.x, top + 0.4, at.z + side * 0.88)
    slope.rotation.x = side * 0.34
    group.add(beam, slope)
  }
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.8), lit(0xc9ccca, 0.45))
  counter.position.set(at.x, height.sample(at.x, at.z) + 0.92, at.z)
  const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 0.5), lit(0x9b9488, 0.9))
  base.position.set(at.x, height.sample(at.x, at.z) + 0.34, at.z)
  group.add(counter, base)
}

function nudgeLand(height: Heightfield, x: number, z: number): { x: number; z: number } {
  if ((height.flag(x, z) & F_WATER) === 0) return { x, z }
  for (let r = 6; r <= 40; r += 6) {
    for (let a = 0; a < 8; a++) {
      const nx = x + Math.cos(a) * r
      const nz = z + Math.sin(a) * r
      if ((height.flag(nx, nz) & F_WATER) === 0) return { x: nx, z: nz }
    }
  }
  return { x, z }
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
