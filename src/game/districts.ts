import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Heightfield } from './height.ts'

/**
 * Small things out in the districts. Assumptions, used only where the spec is silent:
 * - Helen Webber column colours are a stand-in for the 1970s enamel.
 * - The second play area sits just east of the mapped playground.
 */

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

  gemProps(group, height)
  root.add(mergeStill(group))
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
