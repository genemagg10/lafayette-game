import * as THREE from 'three'
import type { Heightfield } from './height.ts'
import { F_WATER } from './height.ts'
import type { Road } from './types.ts'
import { Instances } from './instances.ts'
import { hash01, headingFromForward } from './math.ts'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { foliageMaterial } from './materials.ts'
import { parkedCar, type CarState } from './cars.ts'
import { START } from './start.ts'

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

/** Planters and benches along Mt. Diablo Boulevard. Returns the cars parked at its curbs. */
export function dressTown(
  root: THREE.Object3D,
  roads: Road[],
  height: Heightfield,
  spawn: { x: number; z: number },
  sibling: (x: number, z: number, dx: number, dz: number, name: string) => number,
  nearJunction: (x: number, z: number, name: string, slack: number) => boolean,
): CarState[] {
  const cars: CarState[] = []
  const spots: { x: number; z: number; h: number; side: number; salt: number }[] = []
  for (const road of roads) {
    if (!/diablo boulevard/i.test(road.n) || road.d) continue
    const n = road.p.length / 3
    let carry = 8
    for (let i = 0; i < n - 1 && spots.length < 150; i++) {
      const ax = road.p[i * 3]
      const az = road.p[i * 3 + 1]
      const bx = road.p[(i + 1) * 3]
      const bz = road.p[(i + 1) * 3 + 1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 4) continue
      const dx = (bx - ax) / len
      const dz = (bz - az) / len
      let d = carry
      while (d < len && spots.length < 150) {
        const x = ax + dx * d
        const z = az + dz * d
        const along = (x - spawn.x) ** 2 + (z - spawn.z) ** 2
        if (along < 680 * 680 && along > 16 * 16 && hash01((x * 3) | 0) > 0.28) {
          const gap = sibling(x, z, dx, dz, road.n)
          const side = gap ? -Math.sign(gap) : hash01((z * 5) | 0) > 0.5 ? 1 : -1
          const at = (off: number) => ({ x: x - dz * off * side, z: z + dx * off * side })
          const salt = spots.length * 17 + ((x * 10) | 0)
          // Street furniture stands back from the curb. The car sits in the bay beside it.
          const walk = at(road.w * 0.5 + 1.5)
          if ((height.flag(walk.x, walk.z) & F_WATER) === 0) {
            spots.push({ ...walk, h: Math.atan2(dx, -dz), side, salt })
            // Leave the corners clear, so nobody parks on a crosswalk.
            if (gap && hash01(salt + 3) > 0.25 && !nearJunction(x, z, road.n, 11)) {
              const bay = at(road.w * 0.5 - 1.15)
              // The player's own cars wait at the park.
              if (Math.min(Math.hypot(bay.x - START.car.x, bay.z - START.car.z), Math.hypot(bay.x - START.vintage.x, bay.z - START.vintage.z)) < 7) {
                d += 11
                continue
              }
              // Parked with the traffic, so the other carriageway is on the left.
              const way = gap < 0 ? 1 : -1
              cars.push(parkedCar(bay.x, height.sample(bay.x, bay.z) + 0.1, bay.z, headingFromForward(dx * way, dz * way), salt))
            }
          }
        }
        d += 11
      }
      carry = d - len
    }
  }
  if (!spots.length) return cars

  const dummy = new THREE.Object3D()
  const potGeo = new THREE.LatheGeometry(
    [[0, 0.44], [0.33, 0.44], [0.35, 0.52], [0.4, 0.52], [0.41, 0.47], [0.36, 0.2], [0.29, 0.02], [0.29, 0]].reverse().map(([x, y]) => new THREE.Vector2(x, y)),
    12,
  )
  const pots = new Instances(potGeo, new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.85 }), spots.length)
  const shrubs = new Instances(shrub(), foliageMaterial(0x4a6b36, 0.9, 0.08), spots.length)
  for (const mesh of [pots, shrubs]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i]
    const side = hash01(s.salt + 3) > 0.5 ? 1 : -1
    dummy.position.set(s.x + Math.sin(s.h) * 1.8 * side, height.sample(s.x, s.z) + 0.1, s.z - Math.cos(s.h) * 1.8 * side)
    dummy.rotation.set(0, s.salt, 0)
    dummy.updateMatrix()
    pots.setMatrixAt(i, dummy.matrix)
    shrubs.setMatrixAt(i, dummy.matrix)
  }
  root.add(pots, shrubs)

  const count = Math.min(24, spots.length)
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.75 })
  const iron = new THREE.MeshStandardMaterial({ color: 0x1f2526, roughness: 0.5, metalness: 0.4 })
  const seats = new Instances(slats(), wood, count)
  const legs = new Instances(ironwork(), iron, count)
  for (let i = 0; i < count; i++) {
    const s = spots[i * 2] ?? spots[i]
    dummy.position.set(s.x, height.sample(s.x, s.z) + 0.1, s.z)
    // The back is toward the shops, and the seat looks at the road.
    dummy.rotation.set(0, -s.h + (s.side > 0 ? 0 : Math.PI), 0)
    dummy.updateMatrix()
    seats.setMatrixAt(i, dummy.matrix)
    legs.setMatrixAt(i, dummy.matrix)
  }
  for (const mesh of [seats, legs]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  root.add(seats, legs)
  return cars
}
