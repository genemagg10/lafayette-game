import * as THREE from 'three'
import type { Heightfield } from './height.ts'
import { shopSignTexture } from './downtown.ts'

function ground(height: Heightfield, x: number, z: number): number {
  return height.sample(x, z)
}

/** Plaza, library porch, Town Hall Theatre, and a readable Park Theatre blade. */
export function dressLandmarks(scene: THREE.Scene, height: Heightfield): THREE.Group {
  const root = new THREE.Group()
  root.name = 'landmarks'
  root.add(plaza(height))
  root.add(library(height))
  root.add(townHall(height))
  root.add(theaterBlade(height))
  scene.add(root)
  return root
}

function plaza(height: Heightfield): THREE.Group {
  const g = new THREE.Group()
  g.name = 'plaza-dress'
  const x = 536
  const z = -428
  const y = ground(height, x, z)
  g.position.set(x, y, z)

  const lawn = new THREE.Mesh(
    new THREE.CircleGeometry(11.2, 28),
    new THREE.MeshStandardMaterial({ color: 0x6aa348, roughness: 0.94 }),
  )
  lawn.rotation.x = -Math.PI / 2
  lawn.position.y = 0.06
  lawn.receiveShadow = true
  g.add(lawn)

  const cedar = new THREE.MeshStandardMaterial({ color: 0x8a5a38, roughness: 0.78 })
  const posts: [number, number][] = [
    [-6.4, -3.2],
    [-3.2, -4.4],
    [0.2, -4.6],
    [3.6, -3.8],
    [6.2, -2.2],
    [-5.8, 3.4],
    [5.4, 3.1],
  ]
  for (const [px, pz] of posts) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 3.1, 7), cedar)
    post.position.set(px, 1.55, pz)
    post.castShadow = true
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 0.16), cedar)
    cap.position.set(px, 3.05, pz)
    cap.rotation.y = px * 0.08
    g.add(post, cap)
  }

  const stone = new THREE.MeshStandardMaterial({ color: 0xcfc6b6, roughness: 0.7 })
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.13, 8, 18), stone)
  wheel.position.set(-7.4, 1.35, 0.4)
  wheel.rotation.y = 0.7
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.28, 8), stone)
  hub.rotation.z = Math.PI / 2
  hub.position.copy(wheel.position)
  g.add(wheel, hub)

  const bronze = new THREE.MeshStandardMaterial({ color: 0x6d5a3a, roughness: 0.42, metalness: 0.35 })
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), stone)
  plinth.position.set(4.8, 0.35, 1.6)
  const figure = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.85, 4, 8), bronze)
  figure.position.set(4.8, 1.35, 1.6)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), bronze)
  head.position.set(4.8, 2.05, 1.6)
  g.add(plinth, figure, head)

  const benchWood = new THREE.MeshStandardMaterial({ color: 0x7a5134, roughness: 0.8 })
  for (const [bx, bz, yaw] of [
    [-2.4, 5.2, 0.2],
    [2.8, 5.0, -0.15],
    [0.2, -6.4, 3.2],
  ] as [number, number, number][]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.42), benchWood)
    seat.position.set(bx, 0.46, bz)
    seat.rotation.y = yaw
    g.add(seat)
  }
  return g
}

function library(height: Heightfield): THREE.Group {
  const g = new THREE.Group()
  g.name = 'library-dress'
  const x = 818
  const z = -436
  g.position.set(x, ground(height, x, z), z)
  const stone = new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.82 })
  const wood = new THREE.MeshStandardMaterial({ color: 0x8d623c, roughness: 0.7 })
  const glass = new THREE.MeshStandardMaterial({ color: 0x9eb4c4, roughness: 0.18, metalness: 0.2, emissive: 0xffd7a0, emissiveIntensity: 0.15 })
  const base = new THREE.Mesh(new THREE.BoxGeometry(16, 1.1, 7.2), stone)
  base.position.set(0, 0.55, 4.6)
  const step = new THREE.Mesh(new THREE.BoxGeometry(18, 0.28, 2.2), stone)
  step.position.set(0, 0.14, 8.4)
  const beam = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.28, 1.4), wood)
  beam.position.set(0, 3.5, 7.4)
  const glassWall = new THREE.Mesh(new THREE.BoxGeometry(12, 2.4, 0.12), glass)
  glassWall.position.set(0, 2.1, 7.9)
  g.add(base, step, beam, glassWall)
  for (const px of [-6.2, -2.1, 2.1, 6.2]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.3, 0.38), wood)
    col.position.set(px, 1.75, 7.5)
    col.castShadow = true
    g.add(col)
  }
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 0.7),
    new THREE.MeshBasicMaterial({ map: shopSignTexture('LAFAYETTE LIBRARY'), toneMapped: false }),
  )
  sign.position.set(0, 3.15, 8.15)
  g.add(sign)
  return g
}

function townHall(height: Heightfield): THREE.Group {
  const g = new THREE.Group()
  g.name = 'town-hall-theatre'
  // School St and Moraga Rd. OSM node for Town Hall Theatre.
  const x = 548
  const z = -8
  g.position.set(x, ground(height, x, z), z)
  const wall = new THREE.MeshStandardMaterial({ color: 0x6d4a38, roughness: 0.84 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(11, 7.2, 8), wall)
  body.position.y = 3.6
  body.castShadow = true
  const roof = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.35, 8.6), new THREE.MeshStandardMaterial({ color: 0x3f3832, roughness: 0.7 }))
  roof.position.y = 7.3
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 1.15),
    new THREE.MeshBasicMaterial({ map: shopSignTexture('TOWN HALL THEATRE'), toneMapped: false }),
  )
  sign.position.set(0, 5.4, 4.08)
  g.add(body, roof, sign)
  return g
}

function theaterBlade(height: Heightfield): THREE.Group {
  const g = new THREE.Group()
  g.name = 'park-theatre-blade'
  const x = 368.8
  const z = -418
  g.position.set(x, ground(height, x, z), z)
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 4.6, 1.5),
    new THREE.MeshStandardMaterial({ color: 0xf4efe4, emissive: 0xffb24a, emissiveIntensity: 0.7, roughness: 0.4 }),
  )
  board.position.set(4.6, 6.6, 0)
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(1.35, 4.2),
    new THREE.MeshBasicMaterial({ map: shopSignTexture('PARK'), toneMapped: false, side: THREE.DoubleSide }),
  )
  face.position.set(4.76, 6.6, 0)
  face.rotation.y = Math.PI / 2
  g.add(board, face)
  return g
}
