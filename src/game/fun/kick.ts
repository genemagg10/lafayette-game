import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { forwardFromHeading } from '../math.ts'
import { feet } from '../units.ts'
import { Book, type Hands, type Host, type Pastime, type Who } from './types.ts'

const R = 0.17
/** The mouth of the goal, a youth size. */
const WIDE = 6.4
const TALL = 2.1
const DEEP = 1.7
/** The middle of the grass at Stanley, clear of both baseball diamonds. */
const FIELD = { x: 992, z: 268, heading: Math.PI }

/** A goal and a loose ball on the school field. Run into the ball, or line up and boot it. */
export class Kickabout implements Pastime {
  readonly id = 'kick'
  readonly name = 'Long Shot'
  readonly where = 'Stanley school field'
  readonly pitch = 'One ball, one goal. Score from as far out as you dare. Cars count.'
  readonly kind = 'foot' as const
  readonly x: number
  readonly z: number
  readonly busy = false
  private readonly host: Host
  private readonly book = new Book('kick', { far: 0, goals: 0 })
  private readonly ball = new THREE.Vector3()
  private readonly v = new THREE.Vector3()
  private readonly from = new THREE.Vector2()
  private readonly turn = new THREE.Quaternion()
  private readonly goal: { x: number; y: number; z: number }
  private mesh: THREE.Mesh | null = null
  private net: THREE.Mesh | null = null
  private bulge = 0
  private cool = 0
  private away = 0
  private scored = 0

  constructor(host: Host) {
    this.host = host
    const { world } = host
    // The goal looks north, up the field, and the ball waits on the spot in front of it.
    this.goal = { x: FIELD.x, z: FIELD.z + 44, y: world.height.sample(FIELD.x, FIELD.z + 44) }
    this.x = FIELD.x
    this.z = FIELD.z + 30
    this.reset()
  }

  get stars(): number {
    const { far } = this.book.data
    return far >= 35 ? 3 : far >= 20 ? 2 : far > 0 ? 1 : 0
  }

  get record(): string {
    const { far, goals } = this.book.data
    return goals ? `Longest ${feet(far)} · ${goals} ${goals === 1 ? 'goal' : 'goals'}` : ''
  }

  get next(): string {
    return ['Score for a star.', 'Score from 20 m for the next star.', 'Score from 35 m for the next star.', 'How far can you go?'][this.stars]
  }

  build(stage: THREE.Object3D): void {
    const { goal } = this
    const frame = new THREE.Group()
    const bar = (a: [number, number, number], b: [number, number, number], r = 0.055) => {
      const from = new THREE.Vector3(...a)
      const along = new THREE.Vector3(...b).sub(from)
      const geo = new THREE.CylinderGeometry(r, r, along.length() + r, 10)
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()))
      return geo.translate(from.x + along.x / 2, from.y + along.y / 2, from.z + along.z / 2)
    }
    const w = WIDE / 2
    const posts = new THREE.Mesh(
      mergeGeometries([
        bar([-w, 0, 0], [-w, TALL, 0]), bar([w, 0, 0], [w, TALL, 0]), bar([-w, TALL, 0], [w, TALL, 0]),
        ...[-w, w].flatMap((x) => [bar([x, TALL, 0], [x, 0.05, DEEP], 0.03), bar([x, 0.04, 0], [x, 0.04, DEEP], 0.03)]),
        bar([-w, 0.04, DEEP], [w, 0.04, DEEP], 0.03),
      ]),
      new THREE.MeshStandardMaterial({ color: 0xf6f5f1, roughness: 0.35 }),
    )
    posts.castShadow = true
    const mesh = new THREE.MeshStandardMaterial({ map: netting(), transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.9 })
    const back = new THREE.PlaneGeometry(WIDE, Math.hypot(TALL, DEEP), 16, 8)
    back.rotateX(-Math.atan2(DEEP, TALL)).translate(0, TALL / 2, DEEP / 2)
    const uv = back.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * WIDE * 2, uv.getY(i) * 5.4)
    this.net = new THREE.Mesh(back, mesh)
    frame.add(posts, this.net)
    frame.position.set(goal.x, goal.y, goal.z)
    stage.add(frame)
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(R, 4), new THREE.MeshStandardMaterial({ map: panels(), roughness: 0.42 }))
    ball.castShadow = true
    this.mesh = ball
    stage.add(ball)
  }

  private reset(): void {
    this.ball.set(this.x, this.host.world.surface(this.x, this.z, null) + R, this.z)
    this.v.set(0, 0, 0)
    this.from.set(this.x, this.z)
    this.scored = 0
    this.away = 0
  }

  offer(who: Who): string | null {
    return who.ride === 'foot' && !who.flying && this.gap(who) < 1.7 && !this.scored ? 'Kick' : null
  }

  private gap(who: Who): number {
    return Math.abs(who.y + 0.2 - this.ball.y) > 1.6 ? Infinity : Math.hypot(who.x - this.ball.x, who.z - this.ball.z)
  }

  use(who: Who): void {
    // Straight ahead, bent a little towards the goal when that is roughly where you are looking.
    let { x, z } = forwardFromHeading(who.heading)
    const gx = this.goal.x - this.ball.x
    const gz = this.goal.z + 0.4 - this.ball.z
    const far = Math.hypot(gx, gz) || 1
    if ((x * gx + z * gz) / far > 0.9) {
      x = x * 0.35 + (gx / far) * 0.65
      z = z * 0.35 + (gz / far) * 0.65
    }
    const power = 15 + Math.min(9, who.speed * 1.1)
    this.strike(x * power, 4.2 + Math.min(3, far * 0.06), z * power)
    this.host.audio.thump()
  }

  private strike(vx: number, vy: number, vz: number): void {
    this.v.set(vx, vy, vz)
    this.from.set(this.ball.x, this.ball.z)
    this.cool = 0.3
  }

  update(dt: number, who: Who, _hands: Hands): void {
    if (Math.hypot(who.x - this.ball.x, who.z - this.ball.z) > 160) {
      if (this.ball.x !== this.x || this.ball.z !== this.z) this.reset()
      return
    }
    this.cool -= dt
    this.dribble(who)
    this.roll(dt)
    this.score(dt, who)
    if (this.bulge > 0 && this.net) {
      this.bulge = Math.max(0, this.bulge - dt * 1.6)
      this.net.scale.z = 1 + Math.sin(this.bulge * 9) * this.bulge * 0.5
    }
  }

  /** Feet nudge it along. A bike or a car sends it flying. */
  private dribble(who: Who): void {
    const reach = who.ride === 'car' ? 2.3 : who.ride === 'heli' ? 1.8 : who.ride === 'bike' ? 0.95 : 0.55
    if (this.cool > 0 || this.gap(who) > reach) return
    const away = new THREE.Vector2(this.ball.x - who.x, this.ball.z - who.z).normalize()
    const f = forwardFromHeading(who.heading)
    const foot = who.ride === 'foot'
    const pace = who.speed * (foot ? 1.35 : 1.5) + (foot ? 0.6 : 2)
    if (who.speed < 0.3 && this.v.length() < 1) return
    const mix = foot ? 0.75 : 0.6
    this.strike((f.x * mix + away.x * (1 - mix)) * pace, foot ? 0.7 + who.speed * 0.12 : 2 + who.speed * 0.34, (f.z * mix + away.y * (1 - mix)) * pace)
    this.cool = foot ? 0.16 : 0.5
    if (!foot || who.speed > 4) this.host.audio.thump()
  }

  private roll(dt: number): void {
    const { world } = this.host
    const { ball, v } = this
    const was = ball.clone()
    v.y -= 9.8 * dt
    ball.addScaledVector(v, dt)
    const floor = world.surface(ball.x, ball.z, ball.y) + R
    if (ball.y <= floor) {
      ball.y = floor
      if (v.y < -1.4) v.y *= -0.56
      else v.y = 0
      const drag = Math.exp(-0.75 * dt)
      v.x *= drag
      v.z *= drag
      // Grass holds a slow ball on a slope.
      const sx = world.height.sample(ball.x + 0.5, ball.z) - world.height.sample(ball.x - 0.5, ball.z)
      const sz = world.height.sample(ball.x, ball.z + 0.5) - world.height.sample(ball.x, ball.z - 0.5)
      if (Math.hypot(sx, sz) > 0.12 || Math.hypot(v.x, v.z) > 1.2) {
        v.x -= sx * 6 * dt
        v.z -= sz * 6 * dt
      } else if (Math.hypot(v.x, v.z) < 0.25) v.set(0, v.y, 0)
    }
    const wall = world.blockers.resolve(ball.x, ball.z, R, ball.y)
    if (wall.hit) {
      const n = new THREE.Vector2(wall.x - ball.x, wall.z - ball.z)
      if (n.length() > 0.0001) {
        n.normalize()
        const into = v.x * n.x + v.z * n.y
        if (into < 0) {
          v.x -= n.x * into * 1.6
          v.z -= n.y * into * 1.6
        }
      }
      ball.x = wall.x
      ball.z = wall.z
    }
    if (!this.scored) this.woodwork(was)
    else if (ball.z > this.goal.z + DEEP * 0.7) {
      ball.z = this.goal.z + DEEP * 0.7
      v.set(v.x * 0.2, v.y * 0.4, 0)
    }
    if (!this.mesh) return
    const step = new THREE.Vector3(ball.x - was.x, 0, ball.z - was.z)
    const len = step.length()
    if (len > 0.0005) {
      this.turn.setFromAxisAngle(new THREE.Vector3(step.z / len, 0, -step.x / len), len / R)
      this.mesh.quaternion.premultiply(this.turn)
    }
    this.mesh.position.copy(ball)
  }

  /** In, off the post, or wide. */
  private woodwork(was: THREE.Vector3): void {
    const { ball, goal, v } = this
    if (was.z >= goal.z || ball.z < goal.z) return
    const t = (goal.z - was.z) / (ball.z - was.z || 1)
    const x = was.x + (ball.x - was.x) * t - goal.x
    const y = was.y + (ball.y - was.y) * t - goal.y
    const w = WIDE / 2
    if (Math.abs(x) < w - 0.12 && y < TALL - 0.12) {
      this.scored = 0.001
      this.bulge = 1
      return
    }
    if (Math.abs(x) > w + 0.2 || y > TALL + 0.2) return
    ball.copy(was)
    v.set(v.x * 0.7, v.y * 0.6, -v.z * 0.6)
    this.host.audio.clank()
    this.host.shout('Off the post!')
  }

  private score(dt: number, who: Who): void {
    const { host, goal } = this
    if (!this.scored) {
      // A ball that rolls off and is left alone finds its own way back.
      const lost = Math.hypot(this.ball.x - this.x, this.ball.z - this.z) > 90 || (this.v.length() < 0.2 && this.gap(who) > 25)
      this.away = lost ? this.away + dt : 0
      if (this.away > 6) this.reset()
      return
    }
    if (this.scored < 0.01) {
      const far = Math.hypot(this.from.x - goal.x, this.from.y - goal.z)
      const { data } = this.book
      const had = this.stars
      const beat = far > data.far + 0.5
      data.goals++
      data.far = Math.max(data.far, far)
      this.book.save()
      host.shout(`Goal! ${feet(far)}`, 'great')
      host.audio.cheer()
      host.burst.confetti(this.ball.x, this.ball.y + 1.4, this.ball.z)
      const gems = 1 + Math.floor(far / 12) + (this.stars - had) * 10
      host.rewards.grant(gems, beat ? `Longest yet · +${gems} gems` : `+${gems} gems`)
    }
    this.scored += dt
    if (this.scored > 3) this.reset()
  }

  label(): string {
    return ''
  }

  stop(): void {}
}

function netting(): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')!
  g.strokeStyle = '#ffffff'
  g.lineWidth = 5
  g.strokeRect(0, 0, 64, 64)
  const map = new THREE.CanvasTexture(canvas)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return map
}

/** White, with the dark patches of an old ball. */
function panels(): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f5f3ee'
  g.fillRect(0, 0, 256, 128)
  g.fillStyle = '#20242b'
  const patch = (x: number, y: number, wide: number) => {
    g.beginPath()
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2
      g.lineTo(x + Math.cos(a) * 13 * wide, y + Math.sin(a) * 13)
    }
    g.fill()
  }
  for (let i = 0; i < 5; i++) {
    patch(i * 51.2 + 12, 44, 1.15)
    patch(i * 51.2 + 38, 84, 1.15)
  }
  g.fillRect(0, 0, 256, 9)
  g.fillRect(0, 119, 256, 9)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}
