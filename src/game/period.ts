import * as THREE from 'three'
import { F_WATER } from './height.ts'
import type { World } from './world.ts'

/**
 * 1955 dressing that is not in the baked map: a remnant orchard, which is a [Placeholder] look.
 * The group is hidden in every other year.
 */
export function dressFifties(world: World, stage: THREE.Object3D): void {
  const group = new THREE.Group()
  group.name = 'fifties-orchard'
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6a4a32, roughness: 0.9 })
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x6e8f3a, roughness: 0.8 })
  const row0x = 520
  const row0z = -250
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 7; col++) {
      const x = row0x + col * 4.4
      const z = row0z + row * 5.2
      if (!world.height.inBounds(x, z, 30)) continue
      if ((world.height.flag(x, z) & F_WATER) !== 0) continue
      const y = world.height.sample(x, z)
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.3, 5), trunkMat)
      trunk.position.set(x, y + 0.65, z)
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 6), leafMat)
      crown.position.set(x, y + 1.7, z)
      crown.castShadow = true
      group.add(trunk, crown)
    }
  }
  stage.add(group)
  world.tagSpan(group, 1941, 1956)
}

/** A brass town clock. It is a game object, so it stays in every year. */
export function createTownClock(): THREE.Group {
  const group = new THREE.Group()
  group.name = 'town-clock'
  const brass = new THREE.MeshStandardMaterial({ color: 0xd7a441, roughness: 0.35, metalness: 0.72 })
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xfff6e4,
    emissive: 0xffc56b,
    emissiveIntensity: 0.55,
    roughness: 0.4,
  })
  const dark = new THREE.MeshStandardMaterial({ color: 0x241c14, roughness: 0.5, metalness: 0.4 })
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.35, 8), dark)
  post.position.y = 0.68
  const watch = new THREE.Group()
  watch.name = 'watch'
  watch.position.y = 1.55
  const caseMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.12, 16), brass)
  caseMesh.rotation.x = Math.PI / 2
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.26, 16), faceMat)
  face.position.z = 0.07
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.02), dark)
  hand.position.set(0, 0.06, 0.09)
  watch.add(caseMesh, face, hand)
  group.add(post, watch)
  return group
}
