import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { float, mix, uv } from 'three/tsl'
import { gradeNight } from './materials.ts'
import type { World } from './world.ts'

export interface ActivityNote {
  text: string
  gems: number
}

interface Pin {
  x: number
  z: number
}

/** Small surprises around town. */
export class Activities {
  private plazaNoted = false
  private duskNoted = false
  private readonly plaza: Pin

  constructor(world: World, plaza: Pin) {
    this.plaza = stand(world, plaza.x, plaza.z)
  }

  update(x: number, y: number, z: number, world: World, dusk = false): ActivityNote | null {
    if (!this.plazaNoted && close(world, x, y, z, this.plaza)) {
      this.plazaNoted = true
      return { text: 'Plaza lawn. Stay as long as you like.', gems: 2 }
    }
    if (!this.duskNoted && dusk && Math.hypot(x - 118.6, z + 795.9) < 48) {
      this.duskNoted = true
      return { text: 'Geese over the overlook.', gems: 3 }
    }
    return null
  }
}

function stand(world: World, x: number, z: number): Pin {
  const cleared = world.blockers.resolve(x, z, 0.8)
  if (world.isDeep(cleared.x, cleared.z)) return shore(world, cleared.x, cleared.z)
  return cleared
}

function shore(world: World, x: number, z: number): Pin {
  if (!world.isDeep(x, z)) return { x, z }
  for (let i = 1; i <= 40; i++) {
    const nx = x + i * 12
    if (!world.isDeep(nx, z)) return world.blockers.resolve(nx, z, 0.8)
  }
  return { x, z }
}

function close(world: World, x: number, y: number, z: number, pin: Pin): boolean {
  if (Math.hypot(x - pin.x, z - pin.z) > 7.6) return false
  return Math.abs(y - world.surface(pin.x, pin.z, null)) < 5
}

/** One node for every column, so they also share a shader. The eye opens after dark, so the same light has to be weaker. */
const beamFade = uv().y.oneMinus().pow(2.4).mul(mix(float(0.42), float(0.13), gradeNight))
const ringFade = mix(float(0.85), float(0.5), gradeNight)

/** A ring on the ground under a soft column of light that fades out as it rises. */
export function makeBeam(color: number, height: number): THREE.Group {
  const group = new THREE.Group()
  const light = new MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  light.opacityNode = beamFade
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, height, 28, 1, true), light)
  shaft.position.y = height * 0.5
  const rim = new MeshBasicNodeMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false })
  rim.opacityNode = ringFade
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.62, 40), rim)
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.14
  group.add(shaft, ring)
  return group
}
