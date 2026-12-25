import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { uv } from 'three/tsl'
import type { Discover } from './discover.ts'
import type { World } from './world.ts'

export interface ActivityNote {
  text: string
  gems: number
}

interface Pin {
  x: number
  z: number
}

/** Small surprises around town, and the tour's cream column over the nearest place not found yet. */
export class Activities {
  tour = false
  private plazaNoted = false
  private duskNoted = false
  private readonly plaza: Pin
  private readonly greeted = new Set<string>()
  private readonly tourBeam: THREE.Group
  private readonly light: THREE.PointLight
  private pulse = 0

  constructor(scene: THREE.Scene, world: World, plaza: Pin) {
    this.plaza = stand(world, plaza.x, plaza.z)
    this.tourBeam = makeBeam(0xfff6df, 8)
    this.tourBeam.visible = false
    this.light = new THREE.PointLight(0xfff6df, 0, 22, 1.6)
    this.light.position.y = 6
    scene.add(this.tourBeam, this.light)
  }

  toggleTour(): boolean {
    this.tour = !this.tour
    if (!this.tour) this.tourBeam.visible = false
    return this.tour
  }

  label(): string {
    return this.tour ? 'Tour' : ''
  }

  update(dt: number, x: number, y: number, z: number, world: World, discover: Discover, dusk = false): ActivityNote | null {
    this.pulse += dt
    let note: ActivityNote | null = null
    if (!this.plazaNoted && close(world, x, y, z, this.plaza)) {
      this.plazaNoted = true
      note = { text: 'Plaza lawn. Stay as long as you like.', gems: 2 }
    } else if (!this.duskNoted && dusk && Math.hypot(x - 118.6, z + 795.9) < 48) {
      this.duskNoted = true
      note = { text: 'Geese over the overlook.', gems: 3 }
    }

    const open = this.tour ? discover.openPlaces().filter((spot) => !spot.found) : []
    open.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
    const spot = open.find((item) => Math.hypot(item.x - x, item.z - z) > 28) ?? open[0]
    this.tourBeam.visible = spot !== undefined
    // The light stays in the scene and only dims, because a changed light count rebuilds every shader.
    this.light.intensity = spot ? 6 : 0
    if (spot) {
      this.tourBeam.position.set(spot.x, world.surface(spot.x, spot.z, null), spot.z)
      this.tourBeam.scale.set(1, 1 + Math.sin(this.pulse * 2.2) * 0.04, 1)
      this.light.position.x = spot.x
      this.light.position.z = spot.z
      if (!this.greeted.has(spot.id) && close(world, x, y, z, spot)) {
        this.greeted.add(spot.id)
        note = { text: `${spot.name}. +2 gems`, gems: 2 }
      }
    }
    return note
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

/** One node for every column, so they also share a shader. */
const beamFade = uv().y.oneMinus().pow(2.4).mul(0.42)

/** A ring on the ground under a soft column of light that fades out as it rises. */
export function makeBeam(color: number, height: number): THREE.Group {
  const group = new THREE.Group()
  const light = new MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  light.opacityNode = beamFade
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, height, 28, 1, true), light)
  shaft.position.y = height * 0.5
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.4, 1.62, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.14
  group.add(shaft, ring)
  return group
}
