import * as THREE from 'three'
import type { CamKind, CamMode } from './types.ts'
import type { World } from './world.ts'
import { damp, dampAngle, wrapAngle } from './math.ts'
import type { Input } from './input.ts'

const RIG: Record<CamKind, { dist: number; look: number; fov: number }> = {
  foot: { dist: 4.7, look: 1.42, fov: 60 },
  bike: { dist: 5.1, look: 1.35, fov: 64 },
  car: { dist: 7.4, look: 1.5, fov: 60 },
  heli: { dist: 9.8, look: 1.6, fov: 66 },
  fly: { dist: 5.4, look: 1.3, fov: 62 },
}

const calm = matchMedia('(prefers-reduced-motion: reduce)')

/** What the ride is doing, for a camera that feels it. */
export interface Motion {
  /** Where it is really going, which in a slide is not where it points. */
  course: number
  turbo: number
  airborne: boolean
  /** Where the first-person view looks out from. */
  eye?: THREE.Vector3
  /** How much the nose points up, per metre ahead. */
  rise?: number
  /** From bumper to bumper, for a ride the camera has to stand back from. */
  long?: number
}

const STILL: Motion = { course: 0, turbo: 0, airborne: false }

export class ChaseCamera {
  yaw = 0
  pitch = 0.17
  dist = 7
  mode: CamMode = 'chase'
  /** Apple Maps oblique. The player stays put; only the rig climbs. */
  drone = false
  private lastHeading = 0
  private elastic = 0
  private droneArm = 0
  /** Where the view is swinging to on its own, and for how many more seconds. */
  private aim: number | null = null
  private aiming = 0
  /** Seconds since the player last looked around by hand. */
  private sinceLook = 9
  private shake = 0
  private shakeT = 0
  private widen = 0
  /** Who the lens has to keep in sight. Null when it looks out through their eyes. */
  subject: { x: number; y: number; z: number } | null = null
  private readonly pos = new THREE.Vector3()
  private ready = false
  /** From the player to the eyes, first person: metres to the right, up and ahead. */
  private readonly perch = new THREE.Vector3()
  private perched = false
  private rise = 0

  setDrone(on: boolean): void {
    this.drone = on
    if (!on) this.droneArm = 0
  }

  /** A knock, felt by the lens. `power` is in metres per second. */
  kick(power: number): void {
    if (!calm.matches) this.shake = Math.min(1, Math.max(this.shake, power / 15))
  }

  /** A burst of speed: the view springs open for a moment. */
  punch(degrees: number): void {
    if (!calm.matches) this.widen = Math.max(this.widen, degrees)
  }

  snap(heading: number): void {
    this.aim = null
    this.yaw = heading
    this.lastHeading = heading
  }

  /** Swing round to look this way. The player's own hand on the view ends it. */
  turnTo(heading: number): void {
    this.aim = heading
    this.aiming = 1.4
  }

  /** Drop the chase rig on the target. Used when travel skips across town. */
  cut(heading: number): void {
    this.snap(heading)
    this.ready = false
  }

  update(
    dt: number,
    input: Input,
    camera: THREE.PerspectiveCamera,
    world: World,
    target: { x: number; y: number; z: number },
    heading: number,
    kind: CamKind,
    speed = 0,
    roll = 0,
    motion: Motion = STILL,
  ): void {
    if (input.camEdge) {
      this.mode = this.mode === 'chase' ? 'first' : this.mode === 'first' ? 'cine' : 'chase'
    }
    const sens = input.usingTouch ? 0.0042 : 0.0024
    this.yaw += input.lookX * sens
    if (this.aim !== null) {
      this.yaw = dampAngle(this.yaw, this.aim, 4.5, dt)
      this.aiming -= dt
      if (Math.abs(input.lookX) > 0.4 || this.aiming < 0) this.aim = null
    }
    // Low enough to look up at a marquee. The floor test keeps the lens out of the road.
    const pitchMin = kind === 'fly' ? -0.5 : -0.32
    this.pitch = Math.max(pitchMin, Math.min(1.2, this.pitch - input.lookY * sens * 0.75))
    const distMin = kind === 'heli' ? 8 : kind === 'fly' ? 5.5 : 3.2
    const distMax = kind === 'heli' ? 42 : kind === 'fly' ? 30 : 22
    if (input.travel === 'drone') this.drone = true
    else if (input.travel) this.drone = false
    if (!this.drone && input.zoom > 0 && this.dist >= distMax - 0.4) {
      this.droneArm += input.zoom
      if (this.droneArm > 70) this.drone = true
    } else if (input.zoom < 0) {
      this.droneArm = 0
      if (this.drone) this.drone = false
    }
    this.dist = Math.max(distMin, Math.min(distMax, this.dist + input.zoom * 0.008))
    if (this.drone) {
      this.frameDrone(dt, camera, world, target)
      return
    }

    const pace = Math.abs(speed)
    const reduce = calm.matches
    const full = kind === 'fly' || kind === 'heli' ? 34 : kind === 'car' ? 26 : 16
    const elasticTarget = reduce ? 0 : Math.min(1, pace / full) + motion.turbo * 0.45
    this.elastic = damp(this.elastic, elasticTarget, 2.4, dt)
    this.sinceLook = Math.abs(input.lookX) > 0.4 ? 0 : this.sinceLook + dt
    if (kind !== 'foot') {
      // The ride turns first and the view swings round after it, looking where it is going.
      const stiff = this.mode === 'first' ? 1 : kind === 'heli' ? 0.5 : 0.3
      this.yaw += wrapAngle(heading - this.lastHeading) * stiff
      if (this.mode === 'chase' && this.sinceLook > (input.usingTouch ? 0.7 : 1.1) && pace > 0.6) {
        const slip = kind === 'car' ? wrapAngle(motion.course - heading) * 0.45 : 0
        const follow = (kind === 'heli' ? 1.6 : kind === 'fly' ? 3.1 : 3.4) * Math.min(1, 0.35 + pace / 10)
        this.yaw = dampAngle(this.yaw, heading + slip, follow, dt)
      }
    }
    this.lastHeading = heading

    const rig = RIG[kind]
    const cine = this.mode === 'cine'
    const first = this.mode === 'first'
    // Speed shows in the wider view. Backing off as well soon leaves a flying kid too small to see.
    const aloft = kind === 'fly' || kind === 'heli'
    const pull = 1 + this.elastic * (aloft ? 0.12 : 0.28)
    // A bus is no car: from farther back, over its roof.
    const more = Math.max(0, (motion.long ?? 0) - 5.4)
    const tall = rig.look + more * 0.16
    const dist = (this.dist * (rig.dist / 7) + more * 0.85) * pull * (cine ? 1.45 : 1)
    const dx = -Math.sin(this.yaw) * Math.cos(this.pitch) * dist
    // Orbit the shoulders, not the feet. Aiming at the shoulders from an arm that
    // hung off the feet tipped the view at the sky whenever a wall pulled it in.
    const dy = tall + Math.sin(this.pitch) * dist + (cine ? 0.6 : 0)
    const dz = Math.cos(this.yaw) * Math.cos(this.pitch) * dist
    let tx = target.x + dx
    let ty = target.y + dy
    let tz = target.z + dz
    if (!first) {
      const clip = Math.min(
        world.blockers.clipCamera(target.x, target.z, tx, tz, target.y + 1.3, ty),
        world.clipTrees(target.x, target.z, tx, tz),
      )
      if (clip < 1) {
        const t = Math.max(0.12, clip - 0.04)
        tx = target.x + dx * t
        tz = target.z + dz * t
        ty = target.y + tall + (dy - tall) * t
      }
    }
    // On a bridge with whoever it follows, or under it with them.
    ty = Math.min(ty, world.soffit(target.x, target.z, target.y) - 0.35, world.soffit(tx, tz, target.y) - 0.35)
    ty = Math.max(ty, world.surface(tx, tz, target.y + 0.5) + 0.4)

    // Going faster must not leave the ride behind.
    const lambda = cine ? 2.1 : 8.5 + pace * (aloft ? 0.6 : 0.3)
    if (!this.ready) {
      this.pos.set(tx, ty, tz)
      this.ready = true
    }
    if (first) this.look(dt, target, heading, motion)
    else {
      this.perched = false
      this.pos.x = damp(this.pos.x, tx, lambda, dt)
      // A jump lifts the ride out of the frame before the lens goes after it.
      this.pos.y = damp(this.pos.y, ty, motion.airborne && kind !== 'heli' ? 4 : lambda, dt)
      this.pos.z = damp(this.pos.z, tz, lambda, dt)
    }
    const parked = world.escapeRig(this.pos.x, this.pos.y, this.pos.z)
    this.pos.set(parked.x, parked.y, parked.z)
    camera.position.copy(this.pos)
    this.shake *= Math.exp(-6.5 * dt)
    this.shakeT += dt
    // High speed hums a little.
    const jolt = this.shake * 0.24 + (reduce || kind === 'heli' ? 0 : Math.max(0, motion.turbo - 0.5) * 0.016)
    if (jolt > 0.002) {
      camera.position.x += Math.sin(this.shakeT * 71) * jolt
      camera.position.y += Math.sin(this.shakeT * 83 + 1) * jolt
      camera.position.z += Math.sin(this.shakeT * 77 + 2) * jolt
    }
    const tip = kind === 'fly' ? Math.sin(roll) * 0.62 : 0
    camera.up.set(Math.sin(tip), Math.cos(tip), 0)
    if (first) {
      const { x, y, z } = camera.position
      const up = this.rise * Math.cos(this.yaw - heading) * 4 - Math.sin(this.pitch - 0.17) * 3
      camera.lookAt(x + Math.sin(this.yaw) * 4, y + up, z - Math.cos(this.yaw) * 4)
    } else camera.lookAt(target.x, target.y + tall, target.z)
    const widen = this.elastic * (aloft ? 18 : 16)
    this.widen *= Math.exp(-2.6 * dt)
    const fov = Math.min(104, cine ? 42 : first ? 74 + widen * 0.6 + this.widen : rig.fov + widen + this.widen)
    camera.fov = damp(camera.fov, fov, kind === 'fly' ? 8 : 6, dt)
    camera.updateProjectionMatrix()
    this.subject = first ? null : target
  }

  /** First person. The eyes go exactly where the player goes, and only the bobbing of the head is smoothed. */
  private look(dt: number, target: { x: number; y: number; z: number }, heading: number, motion: Motion): void {
    const s = Math.sin(heading)
    const c = Math.cos(heading)
    const ex = (motion.eye?.x ?? target.x) - target.x
    const ez = (motion.eye?.z ?? target.z) - target.z
    const ey = motion.eye ? motion.eye.y - target.y : 1.5
    const { perch, perched } = this
    const settle = (from: number, to: number, rate: number) => (perched ? damp(from, to, rate, dt) : to)
    const rate = calm.matches ? 4 : 14
    perch.set(settle(perch.x, ex * c + ez * s, rate), settle(perch.y, ey, rate), settle(perch.z, ex * s - ez * c, rate))
    this.rise = settle(this.rise, motion.rise ?? 0, 7)
    this.perched = true
    this.pos.set(target.x + perch.x * c + perch.z * s, target.y + perch.y, target.z + perch.x * s - perch.z * c)
  }

  /** High oblique, about 50° down, the way the Maps overview sits over a block. */
  private frameDrone(dt: number, camera: THREE.PerspectiveCamera, world: World, target: { x: number; y: number; z: number }): void {
    const back = 74
    const rise = 98
    const tx = target.x - Math.sin(this.yaw) * back
    const tz = target.z + Math.cos(this.yaw) * back
    const ty = target.y + rise
    if (!this.ready) {
      this.pos.set(tx, ty, tz)
      this.ready = true
    }
    this.pos.x = damp(this.pos.x, tx, 2.4, dt)
    this.pos.y = damp(this.pos.y, ty, 2.2, dt)
    this.pos.z = damp(this.pos.z, tz, 2.4, dt)
    const parked = world.escapeRig(this.pos.x, this.pos.y, this.pos.z)
    this.pos.set(parked.x, parked.y, parked.z)
    camera.position.copy(this.pos)
    camera.up.set(0, 1, 0)
    camera.lookAt(target.x, target.y + 1.2, target.z)
    camera.fov = damp(camera.fov, 42, 4, dt)
    camera.updateProjectionMatrix()
    this.subject = target
  }
}
