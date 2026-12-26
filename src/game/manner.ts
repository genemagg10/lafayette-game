import * as THREE from 'three'
import { CALM, EYES, type Expression, type Face } from './face.ts'
import type { KidId } from './kids.ts'
import { clamp, damp, wrapAngle } from './math.ts'
import type { Person } from './people.ts'

const { smoothstep } = THREE.MathUtils

/** Something to look at. It is read every frame, so whatever moves is followed. */
export interface Sight {
  at: { x: number; y: number; z: number }
  /** How far above `at` to look. */
  lift: number
}

const MOODS = {
  glad: { smile: 0.75, brow: 0.35, lids: 0.12, squint: 0.75 },
  warm: { smile: 0.45, brow: 0.2, lids: 0.12, squint: 0.4 },
  wow: { smile: 0.3, brow: 0.75, lids: -0.08, squint: 0 },
  effort: { smile: 0.1, brow: -0.7, lids: 0.3, squint: 0.7 },
  wince: { smile: 0.2, brow: -0.9, lids: 0.95, squint: 1 },
} satisfies Record<string, Expression>
export type Mood = keyof typeof MOODS

/** Seconds each thing the body does takes, start to end, and how long it takes to come up and go. */
const ACTS = {
  /** Both arms thrown up for something won. */
  hooray: { long: 1.6, up: 0.08, down: 0.2 },
  /** Up on the toes to see farther, twice. */
  toes: { long: 2.7, up: 0.35, down: 0.4 },
  /** A tug at the brim of the hat. */
  brim: { long: 2.3, up: 0.55, down: 0.6 },
  /** Both thumbs under the straps of the bag. */
  straps: { long: 4.6, up: 0.7, down: 0.7 },
  /** Weight on one leg, the other heel tapping. */
  tap: { long: 3, up: 0.4, down: 0.45 },
  /** A hand on a dog's head, back and forth. */
  pat: { long: 2.7, up: 0.4, down: 0.5 },
}
export type Act = keyof typeof ACTS

/** What each kid does with nothing to do. */
const HABITS: Record<KidId, readonly Act[]> = { milo: ['toes', 'brim'], juniper: ['straps', 'tap'] }

const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

/** How much of the body is free: standing about, walking or running, or busy with a ride, the water or the air. */
export type Freedom = 'idle' | 'moving' | 'busy'

/**
 * The small things that make a kid look awake, laid over whatever pose the body is in. The eyes go
 * to something first, the head follows and the shoulders come last, which is the order people do it in.
 */
export class Manner {
  private sight: Sight | null = null
  private sightT = 0
  /** Where the head has turned to, left and up, and how fast it is turning. */
  private yaw = 0
  private pitch = 0
  private yawV = 0
  private pitchV = 0
  private tilt = 0
  private lean = 0
  private wander = { yaw: 0, pitch: 0, t: 0 }
  private mood: Mood | null = null
  private moodT = 0
  private act: Act | null = null
  private actT = 0
  /** Fades an act out early when the kid sets off. */
  private free = 1
  private idleFor = 0
  private nextHabit = 6
  private habit = 0
  private lastHeading: number | null = null
  private swing = 0
  private eyes = { yaw: 0, pitch: 0 }
  private readonly face: Record<KidId, Face>
  private readonly spot = new THREE.Vector3()

  constructor(face: Record<KidId, Face>) {
    this.face = face
  }

  /** Whether there is time to look at something new. */
  get idle(): boolean {
    return this.sightT <= 0
  }

  /** No feeling on the face just now. */
  get calm(): boolean {
    return this.moodT <= 0
  }

  /** Look at something for a while. */
  look(sight: Sight, seconds: number, mood?: Mood): void {
    if (this.sight !== sight && Math.random() < 0.5) for (const id of ['milo', 'juniper'] as const) this.face[id].blink()
    this.sight = sight
    this.sightT = seconds
    if (mood) this.feel(mood, seconds)
  }

  /** Stop looking at anything in particular. */
  away(): void {
    this.sightT = 0
  }

  feel(mood: Mood, seconds: number): void {
    this.mood = mood
    this.moodT = seconds
  }

  do(act: Act): void {
    if (calm?.matches || (this.act && this.actT < ACTS[this.act].long && this.free > 0.5)) return
    this.act = act
    this.actT = 0
    this.free = 1
  }

  /** What a hand is on, while there is something to pet. */
  friend: { readonly head: THREE.Vector3 } | null = null

  /** Put a hand on somebody's head for a while. */
  pat(friend: { readonly head: THREE.Vector3 }): void {
    this.friend = friend
    this.look({ get at() { return friend.head }, lift: 0 }, ACTS.pat.long, 'glad')
    if (calm?.matches) return
    // Whatever else the kid was doing can wait.
    this.act = 'pat'
    this.actT = 0
    this.free = 1
  }

  get patting(): boolean {
    return this.act === 'pat'
  }

  /** How far an act has taken over, 0 to 1. */
  private get share(): number {
    if (!this.act) return 0
    const { long, up, down } = ACTS[this.act]
    return smoothstep(this.actT, 0, up) * (1 - smoothstep(this.actT, long - down, long)) * smoothstep(this.free, 0, 1)
  }

  /**
   * One frame, on a body that already has its pose. `habits` lets a kid with nothing to do fidget.
   * Call it once a frame: it moves time on as well.
   */
  update(dt: number, id: KidId, body: Person, freedom: Freedom, habits: boolean, base: Expression = CALM): void {
    this.moodT -= dt
    this.sightT -= dt
    this.pass(dt, id, freedom, habits)
    const share = this.share
    if (this.act && share > 0) this.lay(this.act, share, id, body, freedom)
    this.turnHead(dt, body, freedom)
    let want: Expression = this.mood && this.moodT > 0 ? MOODS[this.mood] : base
    // Nobody cheers with a straight face.
    if (this.act === 'hooray' && share > 0.2 && !(this.moodT > 0)) want = MOODS.glad
    this.face[id].update(dt, want, this.eyes.yaw, this.eyes.pitch)
  }

  private pass(dt: number, id: KidId, freedom: Freedom, habits: boolean): void {
    this.idleFor = freedom === 'idle' ? this.idleFor + dt : 0
    if (this.act) {
      this.actT += dt
      // A cheer goes with a walk. Everything else needs both feet.
      const stays = freedom === 'idle' || (this.act === 'hooray' && freedom === 'moving')
      this.free = clamp(this.free + (stays ? dt / 0.25 : -dt / 0.22), 0, 1)
      if (this.actT >= ACTS[this.act].long || this.free <= 0) this.act = null
    } else if (habits && this.idleFor > 3 && !calm?.matches) {
      this.nextHabit -= dt
      if (this.nextHabit <= 0) {
        this.nextHabit = 7 + Math.random() * 8
        const own = HABITS[id]
        this.do(own[this.habit++ % own.length])
      }
    }
  }

  private turnHead(dt: number, body: Person, freedom: Freedom): void {
    const b = body.bone
    const { root } = body
    root.updateWorldMatrix(true, false)
    const m = root.matrixWorld.elements
    const heading = Math.atan2(-m[8], m[10])
    const rate = this.lastHeading == null || dt <= 0 ? 0 : wrapAngle(heading - this.lastHeading) / dt
    this.lastHeading = heading
    // Into a turn, the head goes first. A sudden jump is a cut, not a turn.
    this.swing = damp(this.swing, Math.abs(rate) < 12 ? clamp(-rate * 0.16, -0.5, 0.5) : 0, 9, dt)

    // Which way the pose has the head facing already.
    const posedYaw = b.pelvis.rotation.y + b.spine_01.rotation.y + b.spine_02.rotation.y + b.spine_03.rotation.y + b.neck_01.rotation.y + b.head.rotation.y
    const posedPitch = b.pelvis.rotation.x + b.spine_01.rotation.x + b.spine_02.rotation.x + b.spine_03.rotation.x + b.neck_01.rotation.x + b.head.rotation.x

    let yaw = this.swing
    let pitch = 0
    let sees = false
    if (this.sight && this.sightT > 0) {
      const { at, lift } = this.sight
      const p = root.worldToLocal(this.spot.set(at.x, at.y + lift, at.z))
      p.y -= b.pelvis.position.y + b.spine_01.position.y + b.spine_02.position.y + b.spine_03.position.y + b.neck_01.position.y + b.head.position.y + 0.1
      const side = Math.atan2(-p.x, -p.z)
      // Not over the shoulder: past there a head should let go, not twist.
      if (Math.abs(side) < 1.5) {
        sees = true
        yaw = side
        pitch = clamp(Math.atan2(p.y, Math.hypot(p.x, p.z)), -0.7, 0.8)
      } else this.sightT = 0
    }
    // Eyes are never quite still.
    this.wander.t -= dt
    if (this.wander.t <= 0) {
      const far = sees ? 0.035 : freedom === 'idle' ? 0.32 : 0.12
      this.wander = { yaw: (Math.random() * 2 - 1) * far, pitch: (Math.random() * 2 - 1) * far * 0.35, t: (sees ? 0.5 : 0.9) + Math.random() * (sees ? 1.1 : 2.2) }
    }
    const aimYaw = clamp(yaw + this.wander.yaw, -1.4, 1.4)
    const aimPitch = pitch + this.wander.pitch

    // The head stops short of where the eyes are, and small glances are left to them alone.
    const most = freedom === 'idle' ? 1.05 : freedom === 'moving' ? 0.75 : 0.85
    const toYaw = clamp(Math.sign(aimYaw) * Math.max(0, Math.abs(aimYaw) - 0.09) * 0.86, -most, most)
    const toPitch = clamp(aimPitch * 0.72, -0.36, 0.5)
    ;[this.yaw, this.yawV] = spring(this.yaw, this.yawV, toYaw, 8.5, dt)
    ;[this.pitch, this.pitchV] = spring(this.pitch, this.pitchV, toPitch, 8.5, dt)
    // A tipped head for what is worth a second look.
    this.tilt = damp(this.tilt, sees && this.moodT > 0 && this.mood !== 'effort' ? 0.075 * (Math.sign(toYaw) || 1) : 0, 3.5, dt)
    this.lean = damp(this.lean, freedom === 'idle' ? 1 : 0, 5, dt)

    // While something has their eye, the drift of the pose is taken out of the head.
    const hold = sees ? 0.8 : 0
    const upper = this.lean * 0.2
    const turnY = this.yaw - posedYaw * hold
    b.spine_03.rotation.y += this.yaw * upper
    b.neck_01.rotation.y += turnY * 0.3
    b.head.rotation.y += turnY * 0.7 - this.yaw * upper
    const nod = this.pitch - (sees ? posedPitch * hold : 0)
    b.neck_01.rotation.x += nod * 0.3
    b.head.rotation.x += nod * 0.7
    b.head.rotation.z += this.tilt - this.yaw * 0.06

    const headYaw = posedYaw * (1 - hold) + this.yaw
    const headPitch = posedPitch * (1 - hold) + this.pitch
    // Eyes jump. They do not glide unless they follow something.
    const snap = 1 - Math.exp(-38 * dt)
    this.eyes.yaw += (clamp(aimYaw - headYaw, -EYES.side, EYES.side) - this.eyes.yaw) * snap
    this.eyes.pitch += (clamp(aimPitch - (sees ? headPitch : this.pitch), -EYES.up, EYES.up) - this.eyes.pitch) * snap
  }

  private lay(act: Act, k: number, id: KidId, body: Person, freedom: Freedom): void {
    const b = body.bone
    const t = this.actT
    if (act === 'hooray') {
      // A little give in the knees first, then both arms swing up in front.
      const gather = smoothstep(t, 0, 0.16) * (1 - smoothstep(t, 0.16, 0.34))
      const up = smoothstep(t, 0.14, 0.44) * (1 - smoothstep(t, 1.02, 1.5))
      // Milo throws his arms right up. Juniper keeps her elbows down and shakes her hands beside her face.
      const [lift, wide, fold] = id === 'milo' ? [2.62, 0.42, 0.38] : [0.72, 0.34, 2.05]
      const beat = Math.sin((t - 0.44) * 15) * smoothstep(t, 0.4, 0.55) * (1 - smoothstep(t, 0.8, 1.05))
      for (const [side, out] of SIDES) {
        const upper = b[`upperarm_${side}`]
        upper.quaternion.slerp(euler(lift + beat * 0.08, 0, out * wide), up * k)
        upper.rotation.x -= 0.32 * gather * k
        b[`lowerarm_${side}`].quaternion.slerp(euler(fold - beat * 0.16, 0, 0), up * k)
        b[`clavicle_${side}`].rotation.z += out * 0.06 * lift * up * k
      }
      b.spine_02.rotation.x += 0.07 * up * k
      if (freedom === 'idle') {
        dip(body, 0.24 * gather * k)
        tiptoe(body, up * 0.75 * k)
      }
    } else if (act === 'toes') {
      const rise = (smoothstep(t, 0.15, 0.55) * (1 - smoothstep(t, 0.95, 1.25)) + smoothstep(t, 1.35, 1.7) * (1 - smoothstep(t, 2.15, 2.5))) * k
      tiptoe(body, rise)
      for (const [side, out] of SIDES) {
        b[`upperarm_${side}`].rotation.x -= 0.16 * rise
        b[`upperarm_${side}`].rotation.z += out * 0.1 * rise
      }
      b.head.rotation.x += 0.08 * rise
    } else if (act === 'brim') {
      const tug = smoothstep(t, 0.75, 0.95) * (1 - smoothstep(t, 1.15, 1.5))
      b.head.rotation.x -= (0.1 + 0.1 * tug) * k
      const grip = within(body, BRIM, tug * -0.008)
      reach(body, 'r', grip, { elbow: v(1, -0.8, -0.35), fingers: v(-0.12, 1, -0.05), palm: v(-1, 0, 0.35) }, k)
    } else if (act === 'straps') {
      const sway = Math.sin(t * 2.1) * 0.012
      for (const [side, out] of SIDES) reach(body, side, v(out * 0.115, 0.03 + sway * 0.3, -0.14), { elbow: v(out * 0.6, -1, 0.25), fingers: v(out * -0.3, 1, 0.12), palm: v(out * -0.2, 0, 1) }, k)
      b.pelvis.rotation.z += sway * k
    } else if (act === 'pat') {
      if (!this.friend) return
      b.spine_01.rotation.x -= 0.22 * k
      b.spine_02.rotation.x -= 0.2 * k
      b.spine_03.updateWorldMatrix(true, false)
      // The wrist is a little above the head and nearer than the fingers.
      const to = b.spine_03.worldToLocal(this.friend.head.clone()).add(v(0, 0.05, 0.09 + Math.sin(t * 9) * 0.045))
      reach(body, 'r', to, { elbow: v(0.7, 0.1, 1), fingers: v(-0.15, -0.35, -1), palm: v(0, -1, 0.35) }, k)
    } else {
      // The right heel stays put and the toes tap.
      const beat = Math.max(0, Math.sin((t - 0.4) * 8.5)) * smoothstep(t, 0.4, 0.6) * (1 - smoothstep(t, 2.3, 2.6))
      b.thigh_r.rotation.x += 0.13 * k
      b.calf_r.rotation.x -= 0.13 * k
      b.thigh_r.rotation.z += 0.05 * k
      b.foot_r.rotation.x += 0.24 * beat * k
      body.bone.pelvis.position.x -= 0.014 * k
      b.pelvis.rotation.z -= 0.025 * k
      b.thigh_l.rotation.z += 0.03 * k
      b.spine_01.rotation.z += 0.02 * k
    }
  }
}

const SIDES = [['l', -1], ['r', 1]] as const
/** A hand's length under the edge of the straw hat, to the right and a little ahead, from where the head turns. */
const BRIM = new THREE.Vector3(0.195, -0.01, -0.105)

/** A spring that settles without swinging past, however long the frame. */
function spring(at: number, v: number, to: number, w: number, dt: number): [number, number] {
  const e = Math.exp(-w * dt)
  const off = at - to
  const c = (v + w * off) * dt
  return [to + (off + c) * e, (v - w * c) * e]
}

function v(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

function euler(x: number, y: number, z: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))
}

/** Knees give by `k` radians and the feet stay flat. */
function dip(body: Person, k: number): void {
  const b = body.bone
  for (const [side] of SIDES) {
    b[`thigh_${side}`].rotation.x += k
    b[`calf_${side}`].rotation.x -= k * 2
    b[`foot_${side}`].rotation.x += k
  }
  b.pelvis.position.y -= (Math.abs(b.calf_l.position.y) + Math.abs(b.foot_l.position.y)) * (1 - Math.cos(k))
}

/** Heels up, on the balls of the feet. */
function tiptoe(body: Person, k: number): void {
  const b = body.bone
  const angle = 0.5 * k
  for (const [side] of SIDES) b[`foot_${side}`].rotation.x -= angle
  // From the ball of the foot, the ankle goes up and forward.
  const [ahead, high] = [0.095, 0.05]
  b.pelvis.position.y += ahead * Math.sin(angle) - high * (1 - Math.cos(angle))
  b.pelvis.position.z -= ahead * (1 - Math.cos(angle)) + high * Math.sin(angle)
}

/** A spot fixed to the head, as the chest sees it. */
function within(body: Person, at: THREE.Vector3, lift: number): THREE.Vector3 {
  const { head, neck_01: neck } = body.bone
  const out = at.clone()
  out.y += lift
  return out.applyQuaternion(head.quaternion).add(head.position).applyQuaternion(neck.quaternion).add(neck.position)
}

const [arm, elbow, aim, side] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)

/** Which way the elbow, the fingers and the palm point, as the chest sees it. */
interface Hold {
  elbow: THREE.Vector3
  fingers: THREE.Vector3
  palm: THREE.Vector3
}

/**
 * Bring a wrist to `to`, which is measured from the top bone of the back, `share` of the way. The elbow
 * only hinges and rolls, and the shoulder does the rest, turned so that the elbow points where it should.
 */
function reach(body: Person, which: 'l' | 'r', to: THREE.Vector3, hold: Hold, share: number): void {
  const b = body.bone
  const [collar, upper, fore, hand] = [b[`clavicle_${which}`], b[`upperarm_${which}`], b[`lowerarm_${which}`], b[`hand_${which}`]]
  aim.copy(to).sub(collar.position).sub(upper.position)
  const far = aim.length()
  // The more it bends, the closer the wrist comes.
  let [low, high] = [0, 2.45]
  for (let i = 0; i < 14; i++) {
    const mid = (low + high) / 2
    arm.copy(hand.position).applyAxisAngle(X, mid).add(fore.position)
    if (arm.length() > far) low = mid
    else high = mid
  }
  arm.copy(hand.position).applyAxisAngle(X, low).add(fore.position).normalize()
  aim.normalize()
  const turn = new THREE.Quaternion().setFromUnitVectors(arm, aim)
  // Roll about the line from shoulder to wrist until the elbow is where it should be.
  elbow.copy(fore.position).applyQuaternion(turn).projectOnPlane(aim)
  side.copy(hold.elbow).projectOnPlane(aim)
  const roll = Math.atan2(arm.crossVectors(elbow, side).dot(aim), elbow.dot(side))
  turn.premultiply(new THREE.Quaternion().setFromAxisAngle(aim, roll))
  const bend = new THREE.Quaternion().setFromAxisAngle(X, low)

  // At rest the fingers hang down and the palm faces the thigh.
  const up = hold.fingers.clone().normalize().negate()
  const out = hold.palm.clone().projectOnPlane(up).normalize().multiplyScalar(which === 'r' ? -1 : 1)
  const palm = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(out, up, new THREE.Vector3().crossVectors(out, up)))
  palm.premultiply(turn.clone().multiply(bend).invert())
  // Turning the palm over is done by the whole forearm, not by the wrist alone.
  const over = 2 * Math.atan2(palm.y, palm.w)
  const twist = new THREE.Quaternion().setFromAxisAngle(Y, wrapAngle(over) * 0.5)
  palm.premultiply(twist.clone().invert())

  upper.quaternion.slerp(turn, share)
  fore.quaternion.slerp(bend.multiply(twist), smoothstep(share, 0, 0.85))
  hand.quaternion.slerp(palm, share)
}
