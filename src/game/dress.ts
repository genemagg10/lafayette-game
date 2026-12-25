import * as THREE from 'three'
import type { Heightfield } from './height.ts'
import type { PostsFile } from './posts.ts'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { foliageMaterial } from './materials.ts'

/** A clipped shrub: a ball with its leaves standing off it. */
function shrub(): THREE.BufferGeometry {
  const geo = mergeVertices(new THREE.IcosahedronGeometry(0.42, 3).deleteAttribute('uv').deleteAttribute('normal'))
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const push = 0.86 + hash01(i * 7) * 0.24
    pos.setXYZ(i, pos.getX(i) * push, pos.getY(i) * push * 0.9 + 0.82, pos.getZ(i) * push)
  }
  geo.computeVertexNormals()
  return geo
}

/** Seat and back of a street bench, one slat at a time. Local z runs along the bench. */
function slats(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) parts.push(new THREE.BoxGeometry(0.095, 0.035, 1.7).translate(-0.17 + i * 0.112, 0.45, 0))
  for (let i = 0; i < 3; i++) parts.push(new THREE.BoxGeometry(0.03, 0.095, 1.7).rotateZ(-0.2).translate(0.235 + i * 0.024, 0.57 + i * 0.118, 0))
  return mergeGeometries(parts) ?? parts[0]
}

function ironwork(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (const z of [-0.72, 0.72]) {
    parts.push(new THREE.BoxGeometry(0.045, 0.43, 0.05).translate(-0.17, 0.215, z))
    parts.push(new THREE.BoxGeometry(0.045, 0.9, 0.05).rotateZ(-0.16).translate(0.245, 0.44, z))
    parts.push(new THREE.BoxGeometry(0.42, 0.035, 0.05).translate(0.01, 0.42, z))
    parts.push(new THREE.BoxGeometry(0.4, 0.03, 0.05).translate(0.02, 0.66, z))
    parts.push(new THREE.BoxGeometry(0.03, 0.23, 0.05).translate(-0.16, 0.54, z))
  }
  return mergeGeometries(parts) ?? parts[0]
}

/** Planters and benches along Mt. Diablo Boulevard. */
export function dressTown(root: THREE.Object3D, posts: PostsFile, height: Heightfield): void {
  const put = (mesh: Instances, i: number, x: number, z: number, turn: number) => {
    dummy.position.set(x, height.sample(x, z) + 0.12, z)
    dummy.rotation.set(0, turn, 0)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
  }
  const dummy = new THREE.Object3D()
  const potGeo = new THREE.LatheGeometry(
    [[0, 0.44], [0.33, 0.44], [0.35, 0.52], [0.4, 0.52], [0.41, 0.47], [0.36, 0.2], [0.29, 0.02], [0.29, 0]].reverse().map(([x, y]) => new THREE.Vector2(x, y)),
    12,
  )
  const pots = new Instances(potGeo, new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.85 }), posts.pots.length)
  const shrubs = new Instances(shrub(), foliageMaterial(0x4a6b36, 0.9, 0.08), posts.pots.length)
  for (const mesh of [pots, shrubs]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  for (const [i, [x, z]] of posts.pots.entries()) for (const mesh of [pots, shrubs]) put(mesh, i, x, z, i * 2.4)
  root.add(pots, shrubs)

  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.75 })
  const iron = new THREE.MeshStandardMaterial({ color: 0x1f2526, roughness: 0.5, metalness: 0.4 })
  const seats = new Instances(slats(), wood, posts.seats.length)
  const legs = new Instances(ironwork(), iron, posts.seats.length)
  // The back is toward the shops, and the seat looks at the road.
  for (const [i, [x, z, h]] of posts.seats.entries()) for (const mesh of [seats, legs]) put(mesh, i, x, z, Math.PI / 2 - (h * Math.PI) / 180)
  for (const mesh of [seats, legs]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  root.add(seats, legs)
}
