import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { forwardFromHeading, headingFromForward } from '../math.ts'
import { feet, inches } from '../units.ts'
import { Book, limb, type Hands, type Host, type Pastime, type Who } from './types.ts'

interface Kind {
  id: string
  name: string
  /** Shortest and longest, in centimetres. */
  size: [number, number]
  /** How hard it pulls. */
  fight: number
  back: number
  side: number
  belly: number
  /** Height of the body against its length. */
  deep: number
  /** How likely it is to bite, given the hour and the season. */
  luck(hour: number, winter: boolean): number
}

const dark = (hour: number) => hour < 6.5 || hour > 19.5
const low = (hour: number) => (hour > 5 && hour < 9.5) || (hour > 17 && hour < 20.5)

/** What EBMUD says lives here: trout, stocked from November to March, bass, catfish and sunfish. */
const FISH: Kind[] = [
  { id: 'sunfish', name: 'Sunfish', size: [11, 23], fight: 0.7, back: 0x4d5a33, side: 0x8a8f4a, belly: 0xe0902f, deep: 0.46, luck: (hour) => (dark(hour) ? 0.6 : 2.6) },
  { id: 'trout', name: 'Rainbow trout', size: [28, 58], fight: 1.05, back: 0x55663f, side: 0xd98d86, belly: 0xe9e4d8, deep: 0.23, luck: (hour, winter) => (winter ? 3.2 : 1) * (low(hour) ? 1.7 : 1) },
  { id: 'bass', name: 'Largemouth bass', size: [26, 56], fight: 1.2, back: 0x3f5130, side: 0x7e8f4d, belly: 0xe6e2cb, deep: 0.31, luck: (hour, winter) => (winter ? 0.6 : 1.8) * (low(hour) ? 1.5 : 1) },
  { id: 'catfish', name: 'Channel catfish', size: [38, 84], fight: 1.4, back: 0x4a4f55, side: 0x7b8084, belly: 0xdad6cb, deep: 0.22, luck: (hour) => (dark(hour) ? 3 : 0.7) },
]

/** The real pier on the point across from the dam, found on the aerial photograph: a deck out from the shore with a bar across its end. */
const PIER = { x: -1297, shore: 731, end: 716, half: 1.1, bar: 5, deep: 2.6 }
const BITE = 1.25

type Phase = 'idle' | 'cast' | 'wait' | 'bite' | 'fight' | 'show'

export class Fishing implements Pastime {
  readonly id = 'fishing'
  readonly name = 'Pier Fishing'
  readonly where = 'Lafayette Reservoir'
  readonly pitch = 'Cast, wait for the float to go under, and reel it in. Everything goes back.'
  readonly kind = 'foot' as const
  readonly x = PIER.x
  readonly z = PIER.end + 1
  private readonly host: Host
  private readonly book = new Book<{ longest: Record<string, number>; caught: number }>('fish', { longest: {}, caught: 0 })
  private readonly deck: number
  private phase: Phase = 'idle'
  private t = 0
  private wait = 0
  private nibble = 0
  private fish: Kind = FISH[0]
  private length = 0
  /** Line out, in metres, and how close it is to snapping. */
  private out = 0
  private strain = 0
  private running = false
  private turn = 0
  private aim = 0
  private readonly heading = new THREE.Vector2()
  private readonly spot = new THREE.Vector3()
  private readonly float = new THREE.Vector3()
  private readonly tip = new THREE.Vector3()
  private readonly rod: THREE.Group
  private bobber: THREE.Mesh | null = null
  private thread: THREE.Line | null = null
  private readonly models = new Map<string, THREE.Group>()

  constructor(host: Host) {
    this.host = host
    const { world } = host
    // Level with the bank, and always clear of the water.
    this.deck = Math.max(world.waterLevel + 0.55, Math.min(world.waterLevel + 1.3, world.height.sample(PIER.x, PIER.shore)))
    const walk = { x: PIER.x, z: (PIER.shore + 2 + PIER.end) / 2, w: PIER.half * 2, d: PIER.shore + 2 - PIER.end, y: this.deck }
    const bar = { x: PIER.x, z: PIER.end, w: PIER.bar * 2, d: PIER.deep, y: this.deck }
    world.decks.push({ ...walk, boards: true }, { ...bar, boards: true })
    this.rod = rod()
  }

  get stars(): number {
    const n = Object.keys(this.book.data.longest).length
    return n >= FISH.length ? 3 : n >= 2 ? 2 : n
  }

  get record(): string {
    const { longest } = this.book.data
    const best = FISH.filter((fish) => longest[fish.id]).sort((a, b) => longest[b.id] - longest[a.id])[0]
    return best ? `${Object.keys(longest).length} of ${FISH.length} kinds · biggest ${inches(longest[best.id])}` : ''
  }

  get next(): string {
    const missing = FISH.filter((fish) => !this.book.data.longest[fish.id])
    if (this.stars === 0) return 'Catch one for a star.'
    if (this.stars === 1) return 'Catch a second kind for the next star.'
    if (!missing.length) return 'All four kinds. Now find a bigger one.'
    const hints: Record<string, string> = { catfish: 'Catfish feed after dark.', trout: 'Trout are stocked in winter.', bass: 'Bass like early and late.', sunfish: 'Sunfish bite at midday.' }
    return hints[missing[0].id]
  }

  get busy(): boolean {
    return this.phase !== 'idle'
  }

  build(stage: THREE.Object3D): void {
    stage.add(this.pier())
    this.rod.visible = false
    stage.add(this.rod)
    const red = new THREE.SphereGeometry(0.075, 14, 10)
    this.bobber = new THREE.Mesh(red, new THREE.MeshStandardMaterial({ color: 0xe23b2a, roughness: 0.3, emissive: 0x5a0f08, emissiveIntensity: 0.6 }))
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 6).translate(0, 0.11, 0), new THREE.MeshStandardMaterial({ color: 0xf6f3ea, roughness: 0.5 }))
    this.bobber.add(cap)
    this.bobber.visible = false
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3))
    this.thread = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xf4f4ee, transparent: true, opacity: 0.75 }))
    this.thread.frustumCulled = false
    this.thread.visible = false
    stage.add(this.bobber, this.thread)
    for (const fish of FISH) {
      const model = body(fish)
      model.visible = false
      this.models.set(fish.id, model)
      stage.add(model)
    }
  }

  private pier(): THREE.Group {
    const { world } = this.host
    const wood = new THREE.MeshStandardMaterial({ color: 0x9a8468, roughness: 0.92 })
    const pale = new THREE.MeshStandardMaterial({ color: 0xb09a7c, roughness: 0.92 })
    const boards: [THREE.BufferGeometry[], THREE.BufferGeometry[]] = [[], []]
    const box = (into: number, x: number, y: number, z: number, w: number, h: number, d: number) => boards[into].push(new THREE.BoxGeometry(w, h, d).translate(x, y, z))
    const y = this.deck
    let i = 0
    for (let z = PIER.shore + 2; z > PIER.end + PIER.deep / 2; z -= 0.21) box(i++ % 3 ? 0 : 1, PIER.x, y - 0.03, z, PIER.half * 2, 0.06, 0.19)
    for (let x = -PIER.bar; x <= PIER.bar; x += 0.21) box(i++ % 3 ? 0 : 1, PIER.x + x, y - 0.03, PIER.end, 0.19, 0.06, PIER.deep)
    const post = (x: number, z: number, top: number) => {
      const foot = Math.min(world.height.sample(x, z), world.waterLevel - 1.6)
      boards[0].push(new THREE.CylinderGeometry(0.09, 0.1, top - foot, 8).translate(x, (top + foot) / 2, z))
    }
    for (let z = PIER.shore; z > PIER.end + 1; z -= 3) for (const side of [-1, 1]) post(PIER.x + side * PIER.half, z, y + 1)
    for (let x = -PIER.bar; x <= PIER.bar; x += 2.5) for (const side of [-1, 1]) if (side < 0 || Math.abs(x) > 1.5) post(PIER.x + x, PIER.end + (side * PIER.deep) / 2, y + (side < 0 ? 0.55 : 1))
    for (const side of [-1, 1]) box(1, PIER.x + side * PIER.half, y + 0.98, (PIER.shore + PIER.end + 1.3) / 2, 0.09, 0.07, PIER.shore - PIER.end - 1.3)
    // Low at the front, so there is room to cast.
    box(1, PIER.x, y + 0.55, PIER.end - PIER.deep / 2, PIER.bar * 2, 0.07, 0.12)
    for (const side of [-1, 1]) box(1, PIER.x + side * PIER.bar, y + 0.75, PIER.end, 0.09, 0.07, PIER.deep)
    // A bench, a tackle box and a bucket.
    box(1, PIER.x + 3.4, y + 0.45, PIER.end + 0.95, 1.7, 0.06, 0.36)
    for (const dx of [-0.7, 0.7]) box(0, PIER.x + 3.4 + dx, y + 0.21, PIER.end + 0.95, 0.08, 0.42, 0.3)
    const group = new THREE.Group()
    boards.forEach((list, k) => {
      const mesh = new THREE.Mesh(mergeGeometries(list.map((geo) => geo.toNonIndexed())), k ? pale : wood)
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    })
    const tackle = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.22).translate(0, 0.1, 0), new THREE.MeshStandardMaterial({ color: 0x2f7a4d, roughness: 0.4 }))
    tackle.position.set(PIER.x - 1.7, y, PIER.end + 0.9)
    tackle.rotation.y = 0.3
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.3, 18, 1, true), new THREE.MeshStandardMaterial({ color: 0xdfe3e4, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide }))
    bucket.position.set(PIER.x - 2.4, y + 0.15, PIER.end + 0.9)
    tackle.castShadow = bucket.castShadow = true
    group.add(tackle, bucket)
    return group
  }

  private onPier(who: Who): boolean {
    return who.ride === 'foot' && !who.flying && Math.abs(who.x - PIER.x) < PIER.bar + 0.4 && Math.abs(who.z - PIER.end) < PIER.deep / 2 + 1.6 && Math.abs(who.y - this.deck) < 0.8
  }

  offer(who: Who): string | null {
    switch (this.phase) {
      case 'idle':
        return this.onPier(who) ? 'Cast a line' : null
      case 'wait':
        return 'Reel in'
      case 'bite':
        return 'Now!'
      case 'fight':
        return 'Hold to reel'
      default:
        return null
    }
  }

  use(who: Who): void {
    const { host } = this
    if (this.phase === 'idle') {
      // Out over the water, whichever way you were looking.
      const f = forwardFromHeading(who.heading)
      const open = f.z < -0.35 ? f : { x: f.x * 0.7, z: -0.75 }
      const len = Math.hypot(open.x, open.z)
      this.heading.set(open.x / len, open.z / len)
      this.out = 9 + Math.random() * 5
      this.spot.set(who.x + this.heading.x * this.out, host.world.waterLevel, who.z + this.heading.y * this.out)
      this.go('cast')
      host.audio.whoosh(0.4)
    } else if (this.phase === 'wait') {
      host.toast('Too soon. Wait until the float goes right under.')
      this.stop()
    } else if (this.phase === 'bite') {
      this.hook()
    }
  }

  private go(phase: Phase): void {
    this.phase = phase
    this.t = 0
    if (phase === 'wait') {
      this.wait = 2.6 + Math.random() * 4.5
      this.nibble = this.wait > 4 ? 1.4 + Math.random() : Infinity
    }
  }

  private hook(): void {
    const { host } = this
    const hour = host.hour()
    const winter = host.season() === 'winter'
    // A kind you have never met is a little more willing.
    const luck = FISH.map((fish) => fish.luck(hour, winter) * (this.book.data.longest[fish.id] ? 1 : 1.5))
    let roll = Math.random() * luck.reduce((a, b) => a + b, 0)
    this.fish = FISH[Math.max(0, luck.findIndex((share) => (roll -= share) < 0))]
    const [lo, hi] = this.fish.size
    this.length = Math.round(lo + (hi - lo) * Math.random() ** 1.6)
    this.strain = 0.25
    this.running = true
    this.turn = 0.7
    this.go('fight')
    host.shout('Fish on!', 'great')
    host.audio.splash()
    host.burst.splash(this.spot.x, this.spot.y, this.spot.z, 1)
    navigator.vibrate?.(40)
  }

  update(dt: number, who: Who, hands: Hands): void {
    if (this.phase === 'idle') return
    const { host } = this
    this.t += dt
    if (!this.onPier(who) || (hands.move > 0.35 && this.phase !== 'show' && this.phase !== 'cast' && this.t > 0.4)) {
      this.stop()
      return
    }
    let bend = 0
    const water = host.world.waterLevel
    if (this.phase === 'cast') {
      const t = Math.min(1, this.t / 0.95)
      // Back over the shoulder, then through.
      this.aim = t < 0.35 ? -0.7 + (t / 0.35) * 1.5 : 0.8 - Math.min(1, (t - 0.35) / 0.2) * 1.9
      const fly = Math.max(0, (t - 0.45) / 0.55)
      this.float.lerpVectors(this.tip, this.spot, fly)
      this.float.y += Math.sin(fly * Math.PI) * 2.2
      if (t >= 1) {
        host.audio.splash(0.35)
        host.burst.splash(this.spot.x, water, this.spot.z, 0.45)
        this.go('wait')
      }
    } else if (this.phase === 'wait') {
      this.aim += (-0.75 - this.aim) * Math.min(1, dt * 6)
      let dip = Math.sin(this.t * 2.1) * 0.018
      if (this.t > this.nibble && this.t < this.nibble + 0.5) dip -= Math.abs(Math.sin((this.t - this.nibble) * 12.5)) * 0.06
      if (this.t > this.nibble && this.t - dt <= this.nibble) host.audio.plip()
      this.float.set(this.spot.x, water + dip, this.spot.z)
      if (this.t > this.wait) {
        this.go('bite')
        host.audio.splash(0.6)
        host.burst.splash(this.spot.x, water, this.spot.z, 0.7)
        host.shout('Now!', 'great')
        navigator.vibrate?.(30)
      }
    } else if (this.phase === 'bite') {
      this.float.set(this.spot.x, water - 0.28 + Math.sin(this.t * 30) * 0.05, this.spot.z)
      bend = 0.25
      if (this.t > BITE) {
        host.toast('It let go. Give it a moment, there are plenty.')
        this.go('wait')
      }
    } else if (this.phase === 'fight') {
      bend = this.fight(dt, who, hands)
    } else if (this.phase === 'show') {
      this.present(who)
    }
    this.pose(who, bend)
  }

  /** Hold to reel. When the fish runs, let it, or the line takes the strain. */
  private fight(dt: number, who: Who, hands: Hands): number {
    const { host, fish } = this
    const might = fish.fight * (0.75 + 0.5 * (this.length / fish.size[1]))
    this.turn -= dt
    if (this.turn <= 0) {
      this.running = !this.running
      this.turn = this.running ? 0.6 + Math.random() * 0.8 * might : 1 + Math.random() * 1.3
      if (this.running) {
        host.audio.splash(0.5)
        host.burst.splash(this.float.x, host.world.waterLevel, this.float.z, 0.6)
      }
    }
    if (hands.held) {
      this.out -= (this.running ? 0.5 : 3.6) * dt
      this.strain += (this.running ? 0.62 * might : -0.1) * dt
      if (Math.floor(this.t * 9) !== Math.floor((this.t - dt) * 9)) host.audio.click()
    } else {
      this.out += (this.running ? 1.7 * might : 0.15) * dt
      this.strain -= 0.85 * dt
    }
    this.strain = Math.max(0, this.strain)
    this.out = Math.min(19, this.out)
    host.meter(Math.min(1, this.strain), this.running ? 'Let it run' : host.touch() ? 'Hold Reel' : 'Hold E to reel')
    if (this.strain >= 1) {
      host.meter(null)
      host.shout('It slipped away')
      host.audio.whoosh(0.3)
      this.stop()
      return 0
    }
    const weave = Math.sin(this.t * 1.7) * 0.16 + Math.sin(this.t * 3.1) * 0.06
    const c = Math.cos(weave)
    const s = Math.sin(weave)
    const dx = this.heading.x * c - this.heading.y * s
    const dz = this.heading.x * s + this.heading.y * c
    this.float.set(who.x + dx * this.out, host.world.waterLevel - 0.12, who.z + dz * this.out)
    if (this.out < 2.6) this.land()
    return 0.3 + this.strain * 0.9 + (this.running ? 0.2 : 0)
  }

  private land(): void {
    const { host, fish } = this
    const { data } = this.book
    host.meter(null)
    const had = this.stars
    const was = data.longest[fish.id] ?? 0
    const beat = this.length > was
    if (beat) data.longest[fish.id] = this.length
    data.caught++
    this.book.save()
    host.burst.splash(this.float.x, host.world.waterLevel, this.float.z, 1.5)
    host.audio.splash()
    host.audio.cheer()
    const gems = 2 + Math.round(this.length / 12) + (this.stars - had) * 10
    host.rewards.grant(gems, `+${gems} gems`)
    host.result({
      id: this.id,
      title: fish.name,
      stars: this.stars,
      best: beat,
      lines: [inches(this.length), was ? (beat ? (this.length - was > 1 ? `Your longest yet, by ${inches(this.length - was)}` : 'Your longest yet, by a whisker') : `Your longest is ${inches(was)}`) : 'A new kind for your list', this.next],
    })
    this.from.copy(this.float)
    this.go('show')
  }

  private readonly from = new THREE.Vector3()

  /** Up out of the water into both hands, a look, and back in. */
  private present(who: Who): void {
    const model = this.models.get(this.fish.id)
    if (!model) return
    const f = forwardFromHeading(who.heading)
    const hold = new THREE.Vector3(who.x + f.x * 0.42, who.y + 0.98, who.z + f.z * 0.42)
    const water = this.host.world.waterLevel
    model.visible = true
    model.scale.setScalar((this.length / 100) * 1.25)
    model.rotation.set(0, -who.heading, 0)
    if (this.t < 0.7) {
      const t = this.t / 0.7
      model.position.lerpVectors(this.from, hold, t)
      model.position.y += Math.sin(t * Math.PI) * 1.1
      model.rotation.z = (1 - t) * 5
    } else if (this.t < 3.6) {
      model.position.copy(hold)
      model.rotation.z = Math.sin(this.t * 16) * 0.07 * Math.max(0, 1 - (this.t % 1.4) * 2)
    } else {
      const t = Math.min(1, (this.t - 3.6) / 0.65)
      model.position.lerpVectors(hold, this.from, t)
      model.position.y += Math.sin(t * Math.PI) * 0.9
      model.rotation.z = -t * 2.4
      if (t >= 1) {
        this.host.burst.splash(this.from.x, water, this.from.z, 1)
        this.host.audio.splash(0.7)
        this.stop()
      }
    }
  }

  /** Arms and rod, laid over whatever the kid was doing. */
  private pose(who: Who, bend: number): void {
    const show = this.phase === 'show'
    const upper = limb(who.body, 'upperarm_r')
    const lower = limb(who.body, 'lowerarm_r')
    const hand = limb(who.body, 'hand_r')
    if (show) {
      for (const side of ['l', 'r']) {
        const out = side === 'l' ? -1 : 1
        limb(who.body, `upperarm_${side}`)?.rotation.set(0.62, 0, out * 0.1)
        limb(who.body, `lowerarm_${side}`)?.rotation.set(0.95, 0, -out * 0.12)
        limb(who.body, `hand_${side}`)?.rotation.set(0, out * -1.4, 0)
      }
    } else {
      const lift = this.phase === 'cast' ? Math.max(0, this.aim + 0.75) * 0.9 : 0
      upper?.rotation.set(0.62 + lift, 0, 0.05)
      lower?.rotation.set(0.85, 0, -0.1)
      hand?.rotation.set(0, 0, 0)
      limb(who.body, 'upperarm_l')?.rotation.set(0.85, 0, 0.22)
      const reel = this.phase === 'fight' ? Math.sin(this.t * 14) * 0.16 : 0
      limb(who.body, 'lowerarm_l')?.rotation.set(1.05 + reel, 0, 0.42)
    }
    this.rod.visible = !show && hand !== null
    if (this.bobber) this.bobber.visible = !show
    if (this.thread) this.thread.visible = !show
    if (show || !hand || !this.bobber || !this.thread) return
    who.body.updateWorldMatrix(true, true)
    hand.getWorldPosition(this.rod.position)
    this.rod.position.y -= 0.03
    const facing = headingFromForward(this.heading.x, this.heading.y)
    this.rod.rotation.set(this.aim, -(this.phase === 'cast' ? who.heading : facing), 0, 'YXZ')
    // Three lengths, each bending a little further than the last.
    for (const part of ['mid', 'top']) this.rod.getObjectByName(part)!.rotation.x = -bend * 0.55
    this.rod.updateWorldMatrix(true, true)
    this.rod.getObjectByName('eye')!.getWorldPosition(this.tip)
    if (this.phase === 'cast' && this.t < 0.43) this.float.copy(this.tip).setY(this.tip.y - 0.35)
    this.bobber.position.copy(this.float)
    const at = this.thread.geometry.getAttribute('position') as THREE.BufferAttribute
    const slack = this.phase === 'fight' || this.phase === 'bite' ? 0.03 : 0.5
    for (let i = 0; i < at.count; i++) {
      const u = i / (at.count - 1)
      at.setXYZ(i, this.tip.x + (this.float.x - this.tip.x) * u, this.tip.y + (this.float.y - this.tip.y) * u - Math.sin(u * Math.PI) * slack, this.tip.z + (this.float.z - this.tip.z) * u)
    }
    at.needsUpdate = true
  }

  label(): string {
    return this.phase === 'fight' ? `${feet(Math.max(0, this.out - 2.6))} of line` : this.phase === 'wait' ? 'Watch the float' : ''
  }

  stop(): void {
    this.phase = 'idle'
    this.host.meter(null)
    this.rod.visible = false
    if (this.bobber) this.bobber.visible = false
    if (this.thread) this.thread.visible = false
    for (const model of this.models.values()) model.visible = false
  }
}

function rod(): THREE.Group {
  const blank = new THREE.MeshStandardMaterial({ color: 0x23303a, roughness: 0.35 })
  const cork = new THREE.MeshStandardMaterial({ color: 0xc49a66, roughness: 0.9 })
  const steel = new THREE.MeshStandardMaterial({ color: 0xc3c8cc, roughness: 0.3, metalness: 0.7 })
  const root = new THREE.Group()
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.02, 0.42, 10).translate(0, 0, 0), cork)
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 16).rotateZ(Math.PI / 2).translate(0, 0.12, 0.07), steel)
  const stick = (long: number, a: number, b: number) => new THREE.Mesh(new THREE.CylinderGeometry(b, a, long, 8).translate(0, long / 2, 0), blank)
  const low = stick(0.6, 0.011, 0.009)
  low.position.y = 0.2
  const mid = new THREE.Group()
  mid.name = 'mid'
  mid.position.y = 0.8
  mid.add(stick(0.55, 0.009, 0.006))
  const top = new THREE.Group()
  top.name = 'top'
  top.position.y = 0.55
  top.add(stick(0.5, 0.006, 0.003))
  const eye = new THREE.Object3D()
  eye.name = 'eye'
  eye.position.y = 0.5
  top.add(eye)
  mid.add(top)
  root.add(handle, reel, low, mid)
  root.traverse((obj) => {
    obj.castShadow = true
  })
  return root
}

/** One metre of fish, nose to the right hand, painted by height: back, flank, belly. */
function body(kind: Kind): THREE.Group {
  const geo = new THREE.SphereGeometry(0.5, 30, 18)
  const at = geo.getAttribute('position')
  const paint = new Float32Array(at.count * 3)
  const [back, side, belly] = [kind.back, kind.side, kind.belly].map((hex) => new THREE.Color(hex))
  const c = new THREE.Color()
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i)
    const y = at.getY(i) * 2
    const z = at.getZ(i) * 2
    // Blunt at the nose, thin at the wrist of the tail.
    const u = x + 0.5
    const taper = u < 0.55 ? 0.16 + 0.84 * Math.sin((u / 0.55) * (Math.PI / 2)) ** 1.3 : 1
    at.setXYZ(i, x * 0.86, y * 0.5 * kind.deep * taper, z * 0.5 * kind.deep * 0.52 * taper)
    if (y > 0.15) c.copy(side).lerp(back, Math.min(1, (y - 0.15) * 2.2))
    else c.copy(side).lerp(belly, Math.min(1, (0.15 - y) * 2))
    // Spots on a trout, a dark band on a bass.
    if (kind.id === 'trout' && y > 0.05 && (i * 7919) % 5 === 0) c.multiplyScalar(0.5)
    if (kind.id === 'bass' && Math.abs(y) < 0.16) c.multiplyScalar(0.55)
    paint.set([c.r, c.g, c.b], i * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(paint, 3))
  geo.computeVertexNormals()
  const fin = (pts: number[], tint: THREE.Color): THREE.BufferGeometry => {
    const flat = new THREE.BufferGeometry()
    flat.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    const n = pts.length / 3
    flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [tint.r, tint.g, tint.b]).flat(), 3))
    flat.computeVertexNormals()
    return flat
  }
  const h = kind.deep * 0.5
  const edge = back.clone().lerp(side, 0.4)
  const fins = mergeGeometries([
    // Tail, then the back fin, then one below.
    fin([-0.4, 0, 0, -0.62, h * 0.95, 0, -0.54, 0, 0, -0.4, 0, 0, -0.54, 0, 0, -0.62, -h * 0.95, 0], edge),
    fin([0.12, h * 0.85, 0, -0.06, h * 1.55, 0, -0.2, h * 0.55, 0], edge),
    fin([-0.08, -h * 0.8, 0, -0.2, -h * 1.35, 0, -0.24, -h * 0.42, 0], edge),
  ])
  const group = new THREE.Group()
  const skin = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.12 }))
  const rays = new THREE.Mesh(fins, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide }))
  const eyes = new THREE.Mesh(
    mergeGeometries([1, -1].map((s) => new THREE.SphereGeometry(0.018, 10, 8).translate(0.33, h * 0.24, s * h * 0.36))),
    new THREE.MeshStandardMaterial({ color: 0x101214, roughness: 0.1 }),
  )
  group.add(skin, rays, eyes)
  if (kind.id === 'catfish') {
    const lines: THREE.BufferGeometry[] = []
    for (const s of [1, -1]) for (const down of [0.02, 0.07]) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.4, -0.01, s * 0.03), new THREE.Vector3(0.44, -down, s * 0.12), new THREE.Vector3(0.36, -down * 2, s * 0.17))
      lines.push(new THREE.TubeGeometry(curve, 8, 0.004, 5))
    }
    group.add(new THREE.Mesh(mergeGeometries(lines), new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6 })))
  }
  skin.castShadow = true
  return group
}
