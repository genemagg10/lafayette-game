import * as THREE from 'three'
import type { World } from './world.ts'
import { clamp, damp, dampAngle, forwardFromHeading, headingFromForward, rightFromHeading, wrapAngle } from './math.ts'
import { KIDS, type Kid, type KidId, type KidRig } from './kids.ts'
import { Manner, type Freedom } from './manner.ts'
import type { Person } from './people.ts'
import type { Pedals } from './vehicles.ts'
import { sampleWind, windTime } from './wind.ts'

export interface FlightInput {
  takeoff: boolean
  settle: boolean
  ascend: number
  steer: number
  boost: boolean
  /** Held to go faster and faster. */
  turbo: boolean
}

const { smoothstep } = THREE.MathUtils

/** Seconds spent in the knees before a jump, a takeoff, and a takeoff that starts in mid-air. */
const WINDUP = { jump: 0.1, fly: 0.26, air: 0.15 }
/** How long the arms stay thrown out ahead after the feet leave. */
const REACH = 0.42
/** Seconds of turbo until it is flat out. */
const BUILD = 2.8

type Joint = readonly [x: number, z: number]
/** Angles are given for the right side. The left mirrors them. */
interface Stance {
  upperarm: Joint
  lowerarm: Joint
  thigh: Joint
  calf: Joint
  foot: Joint
  spine: number
  head: number
}
/** Down in the knees, arms swung back. */
const COIL: Stance = { upperarm: [-1.15, 0.22], lowerarm: [0.12, 0], thigh: [1.25, 0.1], calf: [-1.95, 0], foot: [0.7, 0], spine: -0.62, head: 0.45 }
/** Off the toes, everything straight, arms shot out ahead and up. */
const SPRING: Stance = { upperarm: [2.62, 0.1], lowerarm: [0.08, 0], thigh: [-0.14, 0.03], calf: [-0.06, 0], foot: [-0.85, 0], spine: 0.1, head: 0.2 }
/** Flying flat out, arms straight ahead. */
const SOAR: Stance = { ...SPRING, upperarm: [3, 0.07] }

/** From a kid's feet to a hand's breadth over the head, in metres. */
const HEAD = 1.6

export class Walker {
  readonly group = new THREE.Group()
  kid: Kid
  x = 0
  y = 0
  z = 0
  heading = 0
  vx = 0
  vy = 0
  vz = 0
  onGround = true
  swimming = false
  flying = false
  /** Clearance above the street, the hill, or the roof underfoot. */
  agl = 0
  /** Horizontal speed. */
  speed = 0
  /** Speed through the air, including the dive. */
  airSpeed = 0
  /** Visual roll in radians. The flight camera reads this. */
  bank = 0
  /** Set for the frame a landing completes. */
  landFx: 'soft' | 'pound' | null = null
  /** Seen through the kid's own eyes, so the head keeps still. */
  watching = false
  /** 0 to 1. Builds while the run or the boost is held. */
  turbo = 0
  /** Set for the frame a jump comes down, to how fast. */
  touchdown = 0
  private windup: { kind: keyof typeof WINDUP; t: number } | null = null
  /** Counts down from REACH once airborne. */
  private launch = 0
  private wantJump = 0
  private grace = 0
  private sitting = false
  private pedals: Pedals | null = null
  private phase = 0
  private settling = false
  private rolling = false
  private roll = 0
  private rollDir = 1
  private rollCool = 0
  private pitch = 0
  private bob = 0
  private landT = 0
  private landKind: 'soft' | 'pound' = 'soft'
  private body!: Person
  private cape!: THREE.Bone
  private capeTip!: THREE.Bone
  private squash = 1
  private gait = 0
  private runMix = 0
  private clock = 0
  /** Glances, faces and fidgets. */
  readonly manner: Manner
  /** Where the camera is on the select screen, to look back at. */
  private readonly viewer = new THREE.Vector3()
  private nextGlance = 3 + Math.random() * 4
  private waved = false
  /** The other one has already turned to look at this wave. */
  private greeted = false
  /** How far a wave has come up, and how long it has run. */
  private hello = 0
  private helloT = 0
  private readonly rigs: Record<KidId, KidRig>

  constructor(rigs: Record<KidId, KidRig>, id: KidId = 'milo') {
    this.kid = KIDS[id]
    this.group.rotation.order = 'YXZ'
    this.group.name = id
    this.rigs = rigs
    this.manner = new Manner({ milo: rigs.milo.face, juniper: rigs.juniper.face })
    this.group.add(rigs.milo.body.root, rigs.juniper.body.root, rigs.milo.ring, rigs.juniper.ring)
    this.useRig(id)
  }

  /** How many times a foot has come down. */
  get steps(): number {
    return Math.floor(this.phase / Math.PI + 0.5)
  }

  swap(id: KidId): void {
    if (this.kid.id === id) return
    this.useRig(id)
  }

  get hipY(): number {
    return this.body.hipY
  }

  /** Gold ring under a portrait on the select screen. */
  setChosen(on: boolean): void {
    this.rigs.milo.ring.visible = on && this.kid.id === 'milo'
    this.rigs.juniper.ring.visible = on && this.kid.id === 'juniper'
  }

  private useRig(id: KidId): void {
    this.kid = KIDS[id]
    this.group.name = id
    const rig = this.rigs[id]
    this.rigs.milo.body.root.visible = id === 'milo'
    this.rigs.juniper.body.root.visible = id === 'juniper'
    this.body = rig.body
    this.cape = rig.cloth
    this.capeTip = rig.clothTip
  }

  /**
   * Place the portrait in front of the camera so it sits inside a screen card.
   * ndcX/ndcY are the point on the card the body should occupy.
   */
  stand(camera: THREE.PerspectiveCamera, ndcX: number, ndcY: number, dist: number, scale: number): void {
    const ndc = new THREE.Vector3(ndcX, ndcY, 0.5)
    ndc.unproject(camera)
    const dir = ndc.sub(camera.position).normalize()
    this.group.position.copy(camera.position).addScaledVector(dir, dist)
    this.group.quaternion.copy(camera.quaternion)
    this.group.rotateY(Math.PI)
    this.group.scale.setScalar(scale)
    this.group.visible = true
    this.viewer.copy(camera.position)
  }

  /** Idle sway, and a wave while the card is hovered or just after a pick. `friend` is the other one, `friendWaves` when it is their turn. */
  preview(dt: number, wave: boolean, friend: Walker | null = null, friendWaves = false): void {
    this.phase += dt * (this.kid.wave === 'big' ? 2.1 : 1.55)
    this.clock += dt
    this.body.neutral()
    this.body.idle(this.clock * 1.6)
    this.hello = clamp(this.hello + (wave ? dt / 0.38 : -dt / 0.5), 0, 1)
    this.helloT = this.hello > 0 ? this.helloT + dt : 0
    if (this.hello > 0) this.body.wave(this.hello, this.helloT, this.kid.wave)
    this.poseCape(0.06 + Math.sin(this.phase * 1.4) * 0.04)
    this.mingle(dt, wave, friend, friendWaves)
    this.manner.update(dt, this.kid.id, this.body, 'idle', !wave && this.hello === 0)
  }

  /** Mostly they look at you. They turn to each other when one of them waves, and now and then for no reason. */
  private mingle(dt: number, wave: boolean, friend: Walker | null, friendWaves: boolean): void {
    const { manner } = this
    const you = { at: this.viewer, lift: 0 }
    if (wave) {
      if (!this.waved) manner.look(you, 2.4, 'glad')
      this.nextGlance = 4 + Math.random() * 5
    } else if (friend) {
      this.nextGlance -= dt
      const now = friendWaves && !friend.greeted
      if (now || this.nextGlance <= 0) {
        manner.look({ at: friend.group.position, lift: 1.25 * friend.group.scale.y }, now ? 1.5 : 1.1 + Math.random() * 0.8, 'warm')
        this.nextGlance = 6 + Math.random() * 7
      }
      friend.greeted = friendWaves
    }
    this.waved = wave
    if (manner.idle) manner.look(you, 2 + Math.random() * 3)
  }

  /** Slide inward at the map edge without stopping the walk. */
  ease(dx: number, dz: number): void {
    this.x += dx
    this.z += dz
    const len = Math.hypot(dx, dz) || 1
    const nx = dx / len
    const nz = dz / len
    const along = this.vx * nx + this.vz * nz
    if (along < 0) {
      this.vx -= nx * along
      this.vz -= nz * along
    }
    this.group.position.x = this.x
    this.group.position.z = this.z
  }

  place(x: number, y: number, z: number, heading: number): void {
    this.x = x
    this.y = y
    this.z = z
    this.heading = heading
    this.vx = 0
    this.vy = 0
    this.vz = 0
    this.speed = 0
    this.airSpeed = 0
    this.flying = false
    this.settling = false
    this.rolling = false
    this.roll = 0
    this.bank = 0
    this.pitch = 0
    this.bob = 0
    this.landT = 0
    this.turbo = 0
    this.windup = null
    this.launch = 0
    this.wantJump = 0
    this.group.position.set(x, y, z)
    this.group.rotation.set(0, -heading, 0)
    this.group.scale.set(1, 1, 1)
    this.body.root.scale.set(1, 1, 1)
  }

  /** Where the kid looks out from: just ahead of the face. */
  eyes(out: THREE.Vector3, heading: number): THREE.Vector3 {
    this.body.bone.head.getWorldPosition(out)
    out.x += Math.sin(heading) * 0.2
    out.y += 0.08
    out.z -= Math.cos(heading) * 0.2
    return out
  }

  sit(on: boolean, pedals: Pedals | null = null): void {
    this.sitting = on
    this.pedals = pedals
    this.windup = null
    this.launch = 0
    this.turbo = 0
    if (on) {
      this.flying = false
      this.settling = false
      this.rolling = false
      this.roll = 0
      this.bank = 0
      this.pitch = 0
    }
    else this.pose()
  }

  update(dt: number, wishX: number, wishZ: number, jump: boolean, world: World, flight?: FlightInput): void {
    this.landFx = null
    this.touchdown = 0
    if (this.sitting) return
    this.launch = Math.max(0, this.launch - dt)
    const hurry = flight?.turbo === true && Math.hypot(wishX, wishZ) > 0.4 && !this.swimming
    this.turbo = clamp(this.turbo + (hurry ? dt / BUILD : -dt * 1.3), 0, 1)
    if (flight?.takeoff && !this.flying && this.windup?.kind !== 'fly') this.windup = { kind: this.onGround ? 'fly' : 'air', t: 0 }
    if (this.windup) {
      this.windup.t += dt
      const { kind, t } = this.windup
      if (t >= WINDUP[kind]) {
        this.windup = null
        this.launch = REACH
        if (kind === 'jump') {
          this.vy = 7.3 + Math.min(1.6, this.speed * 0.13)
          this.onGround = false
          this.grace = 0
        } else this.beginFlight(world)
      }
    }
    if (flight?.settle && this.flying) this.settling = true
    if (this.flying) {
      this.flyFrame(dt, wishX, wishZ, flight, world)
      return
    }
    this.walkFrame(dt, wishX, wishZ, jump, world)
  }

  private beginFlight(world: World): void {
    this.flying = true
    this.onGround = false
    this.swimming = false
    this.settling = false
    this.vy = Math.max(this.vy, 13.5)
    const f = forwardFromHeading(this.heading)
    const kick = 3.2 + Math.min(3.5, this.speed)
    this.vx += f.x * kick * 0.45
    this.vz += f.z * kick * 0.45
    if (world.isDeep(this.x, this.z)) this.y = Math.max(this.y, world.waterLevel + 0.35)
  }

  private flyFrame(dt: number, wishX: number, wishZ: number, flight: FlightInput | undefined, world: World): void {
    const ascend = flight?.ascend ?? 0
    const steer = flight?.steer ?? 0
    const boost = flight?.boost ?? false
    if (ascend > 0.2) this.settling = false

    const wish = Math.hypot(wishX, wishZ)
    const max = boost ? 34 + 41 * this.turbo : 27
    if (wish > 0.08) {
      const scale = Math.min(1, wish)
      const tx = (wishX / wish) * scale * max
      const tz = (wishZ / wish) * scale * max
      // The faster, the wider the turn.
      const rate = (boost ? 2.2 : 1.7) / (1 + this.speed / 55)
      this.vx += (tx - this.vx) * (1 - Math.exp(-rate * dt))
      this.vz += (tz - this.vz) * (1 - Math.exp(-rate * dt))
    } else {
      const drag = this.settling ? 1.35 : 0.34
      this.vx *= Math.exp(-drag * dt)
      this.vz *= Math.exp(-drag * dt)
    }

    let targetVy = 0
    if (ascend > 0.12) targetVy = 12 * ascend
    else if (ascend < -0.12) targetVy = 20 * ascend
    if (this.settling) targetVy = Math.min(targetVy, -6.5)
    const vRate = Math.abs(ascend) > 0.12 || this.settling ? 2.8 : 1.6
    this.vy += (targetVy - this.vy) * (1 - Math.exp(-vRate * dt))

    if (this.vy < -3) {
      const f = forwardFromHeading(this.heading)
      const add = Math.min(18, -this.vy) * dt * 1.7
      this.vx += f.x * add
      this.vz += f.z * add
    }
    if (ascend > 0.2 && this.vy < -4) {
      const f = forwardFromHeading(this.heading)
      const pull = Math.min(-this.vy, 16) * dt * 1.35
      this.vx += f.x * pull
      this.vz += f.z * pull
      this.vy += pull * 0.7
    }
    if (!this.settling && Math.abs(ascend) < 0.15 && Math.hypot(this.vx, this.vz) < 6) {
      this.vy += Math.sin(this.phase * 1.7) * 1.6 * dt
    }

    this.speed = Math.hypot(this.vx, this.vz)
    // A dive buys speed that takes a while to spend.
    const cap = 36 + 40 * this.turbo + Math.max(0, -this.vy) * 0.7
    if (this.speed > cap) {
      const keep = damp(this.speed, cap, 1.1, dt) / this.speed
      this.vx *= keep
      this.vz *= keep
      this.speed *= keep
    }
    this.airSpeed = Math.hypot(this.speed, this.vy)

    let nx = this.x + this.vx * dt
    let nz = this.z + this.vz * dt
    let ny = this.y + this.vy * dt

    if (world.isDeep(nx, nz) && ny <= world.waterLevel + 0.08) {
      this.x = nx
      this.z = nz
      this.y = world.waterLevel - 0.2
      this.vx *= 0.25
      this.vz *= 0.25
      this.swimming = true
      this.endFlight('soft')
      this.measure(world)
      this.sync(dt)
      this.animate(dt)
      return
    }

    const roofAhead = world.blockers.roofAt(nx, nz)
    const clearOfRoofs = roofAhead != null && this.y >= roofAhead - 0.15
    const resolved = clearOfRoofs ? { x: nx, z: nz, hit: false } : world.blockers.resolve(nx, nz, 0.4, ny)
    if (resolved.hit) {
      const ox = resolved.x - nx
      const oz = resolved.z - nz
      const olen = Math.hypot(ox, oz) || 1
      const onx = ox / olen
      const onz = oz / olen
      const into = this.vx * onx + this.vz * onz
      if (into < 0) {
        this.vx -= onx * into
        this.vz -= onz * into
      }
      this.speed = Math.hypot(this.vx, this.vz)
    }
    nx = resolved.x
    nz = resolved.z

    ny = this.duck(world, nx, ny, nz, dt)

    const ground = world.surface(nx, nz, this.y)
    const roof = world.blockers.roofAt(nx, nz)
    let floor = ground
    if (roof != null && roof > ground + 0.45 && this.y >= roof - 0.35) floor = roof

    if (ny <= floor) {
      const impact = this.vy
      const skim = this.speed > 11 && impact > -9 && !this.settling && ascend > -0.35
      this.x = nx
      this.z = nz
      if (skim) {
        this.y = floor + 0.2
        this.vy = Math.max(4.5, 5 + Math.min(7, this.speed * 0.18))
        this.onGround = false
        this.turn(dt, wishX, wishZ, steer)
      } else {
        this.y = floor
        const pound = impact < -11 || (ascend < -0.45 && impact < -6)
        this.endFlight(pound ? 'pound' : 'soft')
      }
    } else {
      this.x = nx
      this.z = nz
      this.y = ny
      this.onGround = false
      this.turn(dt, wishX, wishZ, steer)
    }

    this.measure(world)
    this.sync(dt)
    this.animate(dt)
  }

  private turn(dt: number, wishX: number, wishZ: number, steer: number): void {
    const prev = this.heading
    if (this.speed > 1.4) this.heading = dampAngle(this.heading, headingFromForward(this.vx, this.vz), 5.2, dt)
    else if (Math.hypot(wishX, wishZ) > 0.2) this.heading = dampAngle(this.heading, headingFromForward(wishX, wishZ), 7, dt)
    const yawRate = wrapAngle(this.heading - prev) / Math.max(dt, 0.001)
    const targetBank = clamp(-steer * 0.95 - yawRate * 0.04, -1.05, 1.05)
    this.rollCool = Math.max(0, this.rollCool - dt)
    if (!this.rolling && this.rollCool <= 0 && Math.abs(steer) > 0.9 && this.speed > 15) {
      this.rolling = true
      this.rollDir = steer > 0 ? -1 : 1
      this.roll = 0
      const side = rightFromHeading(this.heading)
      const kick = steer > 0 ? 1 : -1
      this.vx += side.x * kick * 5
      this.vz += side.z * kick * 5
    }
    if (this.rolling) {
      const remaining = Math.PI * 2 - Math.abs(this.roll)
      this.roll += this.rollDir * Math.min(remaining, dt * (Math.PI * 2 / 0.48))
      if (Math.abs(this.roll) >= Math.PI * 2 - 0.04) {
        this.rolling = false
        this.roll = 0
        this.rollCool = 0.7
        this.bank = targetBank
      } else {
        this.bank = this.roll + targetBank * 0.15
      }
    } else {
      if (Math.abs(this.bank) > 2.4) this.bank = targetBank
      else this.bank = damp(this.bank, targetBank, 6, dt)
    }
    const glide = clamp(this.speed / 14, 0, 1)
    const nose = clamp(-0.2 * (1 - glide) + 0.14 * glide + Math.max(0, -this.vy) * 0.05, -0.45, 0.95)
    this.pitch = damp(this.pitch, nose, 4.5, dt)
  }

  private endFlight(kind: 'soft' | 'pound'): void {
    this.flying = false
    this.settling = false
    this.rolling = false
    this.roll = 0
    this.onGround = true
    this.vy = 0
    this.landFx = kind
    this.landKind = kind
    this.landT = kind === 'pound' ? 0.36 : 0.18
    const s = Math.hypot(this.vx, this.vz)
    const keep = kind === 'pound' ? 1.1 : 9
    if (s > keep) {
      this.vx *= keep / s
      this.vz *= keep / s
    }
    this.speed = Math.hypot(this.vx, this.vz)
    this.airSpeed = this.speed
    this.pitch = damp(this.pitch, 0, 1, 0.2)
  }

  private walkFrame(dt: number, wishX: number, wishZ: number, jump: boolean, world: World): void {
    const deep = world.isDeep(this.x, this.z)
    this.swimming = deep
    const target = deep ? 0.45 : this.windup?.kind === 'fly' ? 0.5 : 1
    const tx = wishX * target
    const tz = wishZ * target
    // Quick off the mark, slower to turn or stop at a full run, and mostly committed in the air.
    const pushing = Math.hypot(tx, tz) > 0.1
    const hold = !this.onGround && !deep ? 2.4 : (pushing ? 11 : 9) / (1 + Math.max(0, this.speed - 3) * 0.16)
    this.vx += (tx - this.vx) * (1 - Math.exp(-hold * dt))
    this.vz += (tz - this.vz) * (1 - Math.exp(-hold * dt))
    this.speed = Math.hypot(this.vx, this.vz)
    this.airSpeed = this.speed

    if (deep) {
      this.vy += (0 - this.vy) * (1 - Math.exp(-4 * dt))
      this.y = world.waterLevel - 0.2
      this.onGround = true
    } else {
      this.vy -= 22 * dt
      // A press just before landing or just after a curb still counts.
      this.wantJump = jump ? 0.14 : Math.max(0, this.wantJump - dt)
      this.grace = this.onGround ? 0.1 : Math.max(0, this.grace - dt)
      if (this.wantJump > 0 && this.grace > 0 && !this.windup) {
        this.wantJump = 0
        this.windup = { kind: 'jump', t: 0 }
      }
    }

    const { friend, patting } = this.manner
    // Face whoever is being petted.
    if (friend && patting && this.speed < 0.3) this.heading += clamp(wrapAngle(headingFromForward(friend.head.x - this.x, friend.head.z - this.z) - this.heading), -1, 1) * Math.min(1, dt * 7)

    let nx = this.x + this.vx * dt
    let nz = this.z + this.vz * dt
    const resolved = world.blockers.resolve(nx, nz, 0.34, this.y)
    if (resolved.hit) {
      // Slide along the wall.
      const ox = resolved.x - nx
      const oz = resolved.z - nz
      const olen = Math.hypot(ox, oz) || 1
      const into = (this.vx * ox + this.vz * oz) / olen
      if (into < 0) {
        this.vx -= (ox / olen) * into
        this.vz -= (oz / olen) * into
      }
      if (into < -4) this.turbo *= 0.5
    }
    nx = resolved.x
    nz = resolved.z
    if (!deep) {
      const ground = world.surface(nx, nz, this.y)
      const roof = world.blockers.roofAt(nx, nz)
      let floor = ground
      if (roof != null && roof > ground + 0.45 && this.y >= roof - 0.35) floor = roof
      const nextY = this.duck(world, nx, this.y + this.vy * dt, nz, dt)
      if (nextY <= floor) {
        if (!this.onGround && this.vy < -4) {
          this.touchdown = -this.vy
          this.landT = 0.2
          this.landKind = 'soft'
        }
        this.y = floor
        this.vy = 0
        this.onGround = true
      } else {
        this.y = nextY
        this.onGround = false
      }
    }
    this.x = nx
    this.z = nz
    if (this.speed > 0.25) {
      const face = headingFromForward(this.vx, this.vz)
      this.heading = dampAngle(this.heading, face, 10, dt)
    }
    this.bank = damp(this.bank, 0, 8, dt)
    this.pitch = damp(this.pitch, 0, 8, dt)
    this.measure(world)
    this.sync(dt)
    this.animate(dt)
  }

  /** How high to go, no farther than the underside of a bridge. Whoever comes at it from the side ducks under. */
  private duck(world: World, x: number, y: number, z: number, dt: number): number {
    const lid = world.soffit(x, z, this.y) - HEAD
    if (y <= lid) return y
    this.vy = Math.min(this.vy, 0)
    return Math.max(lid, Math.min(y, this.y - 7 * dt))
  }

  private measure(world: World): void {
    const terrain = world.surface(this.x, this.z, this.y)
    const roof = world.blockers.roofAt(this.x, this.z)
    let ground = terrain
    if (roof != null && this.y >= roof - 0.3 && roof > terrain) ground = roof
    this.agl = Math.max(0, this.y - ground)
  }

  private sync(dt: number): void {
    const hover = this.flying && this.speed < 7 && Math.abs(this.vy) < 2.4 ? 0.11 : 0
    this.bob = damp(this.bob, Math.sin(this.phase * 1.8) * hover, 6, dt)
    this.group.position.set(this.x, this.y + this.bob, this.z)
    this.group.rotation.y = -this.heading
    this.group.rotation.x = this.pitch
    this.group.rotation.z = this.flying ? this.bank : damp(this.group.rotation.z, 0, 8, dt)
  }

  animate(dt: number): void {
    const running = this.speed > 4.2 && this.onGround && !this.flying
    // Feet keep pace with the ground: one step covers more of it at a run.
    const reach = (running ? 1.5 + this.turbo * 0.9 : 0.72) / this.kid.stride
    this.phase += this.flying ? dt * 5.6 : this.swimming ? dt * 4 : (dt * Math.PI * this.speed) / reach
    this.clock += dt
    let squash = 1
    if (this.landT > 0) {
      this.landT = Math.max(0, this.landT - dt)
      const k = clamp(this.landT / (this.landKind === 'pound' ? 0.36 : 0.18), 0, 1)
      squash = k * (this.landKind === 'pound' ? 1 : 0.45)
    }
    this.squash = squash === 1 ? damp(this.squash, 0, 12, dt) : squash
    this.runMix = damp(this.runMix, running ? 1 : 0, 7, dt)
    if (this.windup) this.gait = damp(this.gait, 0, 14, dt)
    else this.gait = damp(this.gait, this.onGround ? Math.min(1, this.speed / 1.6) : 0, 10, dt)
    this.pose()
    const still = this.onGround && !this.windup && this.landT <= 0
    const free: Freedom = this.sitting || this.flying || this.swimming || !still ? 'busy' : this.speed < 0.3 ? 'idle' : 'moving'
    if (!this.sitting && this.manner.calm) {
      if (this.launch > 0) this.manner.feel('glad', 0.7)
      else if (this.turbo > 0.55) this.manner.feel('effort', 0.3)
    }
    this.manner.update(dt, this.kid.id, this.body, free, !this.watching)
  }

  private pose(): void {
    const body = this.body
    const b = body.bone
    body.neutral()
    this.cape.visible = !this.sitting
    if (this.sitting) {
      body.hips(0, 0)
      for (const side of ['l', 'r'] as const) {
        const out = side === 'l' ? -1 : 1
        b[`thigh_${side}`].rotation.set(1.42, 0, out * 0.1)
        b[`calf_${side}`].rotation.set(-1.25, 0, 0)
        b[`foot_${side}`].rotation.set(0.1, 0, 0)
        b[`upperarm_${side}`].rotation.set(0.95, 0, -out * 0.05)
        b[`lowerarm_${side}`].rotation.set(0.55, 0, -out * 0.12)
      }
      b.spine_01.rotation.x = -this.kid.runLean
      if (this.pedals) this.pedal(this.pedals)
      return
    }
    if (this.flying) {
      const flutter = Math.sin(this.phase * 1.4) * 0.05
      // Level out with speed: chest down, legs trailing.
      const level = clamp(this.speed / 16, 0, 1)
      b.pelvis.rotation.x = -1.15 * level
      b.spine_02.rotation.x = 0.16 * level
      b.head.rotation.x = 0.75 * level
      if (this.kid.flight === 'wide') {
        b.upperarm_l.rotation.set(-0.12 + flutter, 0, -1.35)
        b.upperarm_r.rotation.set(-0.12 - flutter, 0, 1.35)
        b.lowerarm_l.rotation.set(0.1, 0, -0.08)
        b.lowerarm_r.rotation.set(0.1, 0, 0.08)
      } else {
        b.upperarm_l.rotation.set(2.75 * level + 0.3 + flutter, 0, 0.08)
        b.upperarm_r.rotation.set(-0.2 - flutter, 0, 0.12)
        b.lowerarm_r.rotation.set(0.12, 0, 0)
      }
      b.thigh_l.rotation.set(0.12 + flutter, 0, -0.06)
      b.thigh_r.rotation.set((this.kid.flight === 'dart' ? 0.7 : 0.02) - flutter, 0, 0.06)
      b.calf_l.rotation.x = -0.25
      b.calf_r.rotation.x = this.kid.flight === 'dart' ? -1.2 : -0.38
      b.foot_l.rotation.x = b.foot_r.rotation.x = -0.6
      // Fast, or just off the ground: arms out ahead.
      this.lay(SOAR, this.turbo * level * 0.95, true)
      if (this.reaching > 0) this.lay(SPRING, this.reaching * (1 - level * 0.6))
      // Lying level, it trails along the back.
      this.poseCape(clamp(0.5 + this.airSpeed / 16, 0.5, 1.25) * (1 - 0.8 * level))
      return
    }
    if (!this.onGround) {
      const cheer = this.kid.jump === 'cheer'
      const up = clamp(this.vy / 7, -0.4, 1)
      for (const side of ['l', 'r'] as const) {
        const out = side === 'l' ? -1 : 1
        const lead = (side === 'l') === cheer
        b[`upperarm_${side}`].rotation.set(cheer ? 2.2 + up * 0.5 : 0.9, 0, out * (cheer ? 0.4 : 0.55))
        b[`lowerarm_${side}`].rotation.set(cheer ? 0.35 : 0.95, 0, 0)
        b[`thigh_${side}`].rotation.set(lead ? 0.95 : cheer ? -0.15 : 0.75, 0, out * 0.06)
        b[`calf_${side}`].rotation.set(lead ? -1.25 : -0.7, 0, 0)
        b[`foot_${side}`].rotation.set(-0.35, 0, 0)
      }
      b.spine_01.rotation.x = -0.12
      // Coming down, the legs reach for the ground.
      const drop = clamp(-this.vy / 9, 0, 1)
      for (const side of ['l', 'r'] as const) {
        const out = side === 'l' ? -1 : 1
        b[`thigh_${side}`].rotation.x += (0.3 - b[`thigh_${side}`].rotation.x) * drop
        b[`calf_${side}`].rotation.x += (-0.35 - b[`calf_${side}`].rotation.x) * drop
        b[`upperarm_${side}`].rotation.x += (0.5 - b[`upperarm_${side}`].rotation.x) * drop
        b[`upperarm_${side}`].rotation.z += (out * 0.95 - b[`upperarm_${side}`].rotation.z) * drop
      }
      this.lay(SPRING, this.reaching)
      if (this.windup) this.lay(COIL, this.coiled)
      this.poseCape(0.4 + drop * 0.5)
      return
    }
    if (this.gait > 0.04) body.stride(this.phase, this.gait * (this.swimming ? 0.5 : 1), this.runMix, 0.9 + (this.kid.swing - 1) * 0.5)
    else body.idle(this.clock)
    if (this.squash > 0.01) {
      // Take a landing in the knees.
      const k = this.squash
      for (const side of ['l', 'r'] as const) {
        b[`thigh_${side}`].rotation.x += k * 1.05
        b[`calf_${side}`].rotation.x -= k * 1.75
        b[`foot_${side}`].rotation.x += k * 0.65
        b[`upperarm_${side}`].rotation.x += k * 0.5
      }
      b.spine_01.rotation.x -= k * 0.5
      b.pelvis.position.y -= k * body.hipY * 0.27
    }
    if (this.windup) {
      this.lay(COIL, this.coiled)
      b.pelvis.position.y -= this.coiled * body.hipY * 0.33
    }
    this.poseCape(0.08 + this.gait * (0.1 + this.runMix * 0.16))
  }

  /** How far down into the knees. */
  private get coiled(): number {
    return this.windup ? smoothstep(this.windup.t / WINDUP[this.windup.kind], 0, 0.85) : 0
  }

  /** How far the arms are shot out after a launch. They get there fast and let go slowly. */
  private get reaching(): number {
    const gone = 1 - this.launch / REACH
    return this.launch > 0 ? smoothstep(gone, 0, 0.18) * (1 - smoothstep(gone, 0.5, 1)) : 0
  }

  /** Bring the pose on the bones part of the way to a stance. */
  private lay(to: Stance, share: number, armsOnly = false): void {
    if (share <= 0.001) return
    const b = this.body.bone
    const k = Math.min(1, share)
    for (const side of ['l', 'r'] as const) {
      const out = side === 'l' ? -1 : 1
      for (const part of ['upperarm', 'lowerarm', 'thigh', 'calf', 'foot'] as const) {
        if (armsOnly && part !== 'upperarm' && part !== 'lowerarm') continue
        const { rotation } = b[`${part}_${side}`]
        rotation.x += (to[part][0] - rotation.x) * k
        rotation.z += (out * to[part][1] - rotation.z) * k
      }
    }
    if (armsOnly) return
    b.spine_01.rotation.x += (to.spine - b.spine_01.rotation.x) * k
    b.head.rotation.x += (to.head - b.head.rotation.x) * k
  }

  /** Bend each leg so its foot stays flat on a turning pedal, and each arm to hold the bars. */
  private pedal({ y, z, arm, turn, grip }: Pedals): void {
    const b = this.body.bone
    b.spine_01.rotation.x -= 0.16
    const lean = b.spine_01.rotation.x
    for (const side of ['l', 'r'] as const) {
      const out = side === 'l' ? -1 : 1
      const thigh = b[`thigh_${side}`]
      const at = side === 'r' ? turn : turn + Math.PI
      // The ankle is above and a little behind the pedal.
      const leg = bend(b[`calf_${side}`].position, b[`foot_${side}`].position, y + arm * Math.cos(at) + 0.075 - thigh.position.y, z - arm * Math.sin(at) + 0.045 - thigh.position.z, 1)
      thigh.rotation.set(leg.root, 0, 0)
      b[`calf_${side}`].rotation.set(leg.joint, 0, 0)
      b[`foot_${side}`].rotation.set(-leg.root - leg.joint, 0, 0)

      const upper = b[`upperarm_${side}`]
      const shoulder = b[`clavicle_${side}`].position.clone().add(upper.position).add(b.spine_02.position).add(b.spine_03.position)
      const up = shoulder.y * Math.cos(lean) - shoulder.z * Math.sin(lean) + b.spine_01.position.y
      const behind = shoulder.y * Math.sin(lean) + shoulder.z * Math.cos(lean) + b.spine_01.position.z
      const reach = bend(b[`lowerarm_${side}`].position, b[`hand_${side}`].position, grip.y + 0.03 - up, grip.z + 0.055 - behind, -1)
      upper.rotation.set(reach.root - lean, 0, out * 0.16)
      b[`lowerarm_${side}`].rotation.set(reach.joint, 0, 0)
      // Palms down, fingers over the grips.
      b[`hand_${side}`].rotation.set(-0.55, out * 1.25, 0)
    }
  }

  private poseCape(stream: number): void {
    const flutter = Math.sin(this.phase * 8.5) * (0.04 + stream * 0.12)
    const gust = sampleWind(this.x, this.z, windTime.value)
    const side = gust.x * Math.cos(this.heading) + gust.z * Math.sin(this.heading)
    const back = -gust.x * Math.sin(this.heading) + gust.z * Math.cos(this.heading)
    this.cape.rotation.x = -0.12 - stream * 1.05 + flutter + back * 0.9
    this.cape.rotation.z = Math.sin(this.phase * 5.5) * (0.04 + stream * 0.08) + side * 1.35
    this.capeTip.rotation.x = -stream * 0.42 + Math.sin(this.phase * 11 + 0.7) * (0.06 + stream * 0.18) + back * 0.4
    this.capeTip.rotation.z = Math.sin(this.phase * 7 + 0.4) * stream * 0.08 + side * 0.45
  }
}

/**
 * Turn a limb of two bones about x so that its end lands `y` up and `z` back from its root. Knees
 * point forward with `way` at 1, elbows point back with it at -1.
 */
function bend(first: THREE.Vector3, second: THREE.Vector3, y: number, z: number, way: 1 | -1): { root: number; joint: number } {
  const [a, b] = [first.length(), second.length()]
  const far = Math.min(Math.hypot(y, z), (a + b) * 0.995)
  const corner = (p: number, q: number, opposite: number) => Math.acos(clamp((p * p + q * q - opposite * opposite) / (2 * p * q), -1, 1))
  const ahead = ({ y, z }: { y: number; z: number }) => Math.atan2(-z, -y)
  // Neither bone hangs quite straight at rest.
  const root = ahead({ y, z }) + way * corner(a, far, b) - ahead(first)
  return { root, joint: -way * (Math.PI - corner(a, b, far)) - ahead(second) + ahead(first) }
}
