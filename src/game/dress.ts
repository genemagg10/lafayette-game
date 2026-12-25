import * as THREE from 'three'
import type { Heightfield } from './height.ts'
import type { PostsFile } from './posts.ts'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { plantClumps, type Bush } from './downtown.ts'

/** The city's bench: six feet of black steel with upright slats in its back. Local z runs along it, and it faces -x. */
function steelBench(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const add = (w: number, h: number, l: number, x: number, y: number, z: number) => parts.push(new THREE.BoxGeometry(w, h, l).translate(x, y, z))
  for (let i = 0; i < 5; i++) add(0.066, 0.03, 1.8, -0.19 + i * 0.09, 0.44, 0)
  add(0.04, 0.05, 1.8, 0.26, 0.85, 0)
  add(0.04, 0.04, 1.8, 0.24, 0.5, 0)
  for (let i = 0; i <= 14; i++) add(0.018, 0.33, 0.045, 0.25, 0.68, -0.8 + (i * 1.6) / 14)
  for (const z of [-0.84, 0.84]) {
    add(0.055, 0.66, 0.06, -0.2, 0.33, z)
    add(0.055, 0.86, 0.06, 0.25, 0.43, z)
    add(0.5, 0.04, 0.06, 0.02, 0.66, z)
    add(0.42, 0.04, 0.05, 0.02, 0.41, z)
  }
  return mergeGeometries(parts) ?? parts[0]
}

const BLOOMS = [0xc94f7c, 0xe9e2d0, 0xb03a3a, 0x8a5fb0]

/** Planters and benches along Mt. Diablo Boulevard. */
export function dressTown(root: THREE.Group, posts: PostsFile, height: Heightfield, leaves: THREE.Material): void {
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
  pots.castShadow = true
  pots.receiveShadow = true
  root.add(pots)
  const plants: Bush[] = []
  for (const [i, [x, z]] of posts.pots.entries()) {
    put(pots, i, x, z, i * 2.4)
    const y = height.sample(x, z) + 0.5
    plants.push({ x, y, z, wide: 0.86, tall: 0.62 + hash01(i * 3) * 0.3 })
    for (let k = 0; k < 3; k++) {
      const a = k * 2.09 + i
      plants.push({ x: x + Math.cos(a) * 0.24, y, z: z + Math.sin(a) * 0.24, wide: 0.42, tall: 0.26, tint: BLOOMS[i % BLOOMS.length] })
    }
  }
  plantClumps(root, plants, leaves)

  const steel = new THREE.MeshStandardMaterial({ color: 0x24282a, roughness: 0.5, metalness: 0.35 })
  const seats = new Instances(steelBench(), steel, posts.seats.length)
  // The back is toward the shops, and the seat looks at the road.
  for (const [i, [x, z, h]] of posts.seats.entries()) put(seats, i, x, z, Math.PI / 2 - (h * Math.PI) / 180)
  seats.castShadow = true
  seats.receiveShadow = true
  root.add(seats)
}
