import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { headingFromForward } from '../math.ts'
import { follow, Line } from './line.ts'
import { Book, type Host, type Pastime, type Who } from './types.ts'

interface Gate {
  x: number
  y: number
  z: number
  heading: number
  /** Half the opening on the ground, or the radius of a ring in the sky. */
  r: number
}

interface Plan {
  id: string
  name: string
  where: string
  pitch: string
  kind: 'bike' | 'car' | 'fly'
  /** Seconds for three stars and for two. Finishing is worth one. */
  par: [number, number]
  /** Raise this when the course or the handling changes, and old times are put away. */
  version: number
  course(host: Host): Course | null
}

interface Course {
  gates: Gate[]
  /** The whole way: x, z, x, z. */
  way: number[]
}

/** One place along a run. Time, then centimetres and hundredths of a radian, so a ghost packs small. */
type Print = [t: number, x: number, y: number, z: number, h: number]

interface Page {
  version: number
  time: number
  splits: number[]
  prints: Print[]
}

const PRINT_EVERY = 0.2
const WAITS = 'Your best run rides with you as a ghost.'

/** Gates across a road or trail, evenly spaced. */
function along(line: Line | null, host: Host, step: number, half: number): Course | null {
  if (!line) return null
  const n = Math.round(line.length / step)
  const gates = Array.from({ length: n + 1 }, (_, i) => {
    const m = line.mark((line.length * i) / n)
    return { x: m.x, z: m.z, y: host.world.surface(m.x, m.z, null), heading: headingFromForward(m.dx, m.dz), r: half }
  })
  return { gates, way: line.pts }
}

/** Over the plaza, round the library, down the boulevard past both towers, across the station and up to the cross. */
const SKY: [x: number, z: number, up: number][] = [
  [604, -442, 13], [700, -446, 20], [800, -478, 27], [846, -560, 32], [760, -632, 30], [620, -600, 24], [500, -500, 24],
  [430, -418, 27], [330, -422, 20], [200, -396, 15], [70, -432, 19], [18, -560, 17], [50, -690, 26], [118, -782, 15],
]

function sky(host: Host): Course {
  const { world } = host
  const curve = new THREE.CatmullRomCurve3(SKY.map(([x, z, up]) => new THREE.Vector3(x, world.surface(x, z, null) + up, z)))
  const n = 17
  const gates = Array.from({ length: n }, (_, i) => {
    const p = curve.getPointAt(i / (n - 1))
    const t = curve.getTangentAt(i / (n - 1))
    // A straight line between two hills can pass through one.
    const y = Math.max(p.y, world.height.sample(p.x, p.z) + 11)
    return { x: p.x, y, z: p.z, heading: headingFromForward(t.x, t.z), r: 6 }
  })
  return { gates, way: gates.flatMap((gate) => [gate.x, gate.z]) }
}

export const PLANS: Plan[] = [
  {
    id: 'trail',
    name: 'Old Railway Sprint',
    where: 'Lafayette-Moraga Trail',
    pitch: 'Pedal flat out where the electric trains once ran.',
    kind: 'bike',
    par: [150, 200],
    version: 1,
    course: (host) => along(follow(host.roads, 'Lafayette-Moraga Trail', [2385, 203], [1056, -14]), host, 85, 2.6),
  },
  {
    id: 'valley',
    name: 'Happy Valley Sweep',
    where: 'Happy Valley Road',
    pitch: 'A country road, downhill all the way to town. Lean into the bends.',
    kind: 'car',
    par: [100, 135],
    version: 1,
    course: (host) => along(follow(host.roads, 'Happy Valley Road', [-1849, -1994], [-159, -803]), host, 120, 4.6),
  },
  {
    id: 'sky',
    name: 'Rings over Downtown',
    where: 'From Plaza Park to the crosses above the station',
    pitch: 'Fly through every ring: the library, both towers, the station.',
    kind: 'fly',
    par: [55, 80],
    version: 1,
    course: sky,
  },
]

let shared: { pole: THREE.BufferGeometry; cloth: THREE.BufferGeometry; ring: THREE.BufferGeometry; next: THREE.Material; later: THREE.Material; wood: THREE.Material; ghost: THREE.Material } | null = null

function parts() {
  if (shared) return shared
  // Bunting: a row of pennants one metre across, stretched to the gate.
  const flags: THREE.BufferGeometry[] = []
  for (let i = 0; i < 9; i++) {
    const shape = new THREE.BufferGeometry()
    const [a, b] = [-0.5 + i / 9 + 0.006, -0.5 + (i + 1) / 9 - 0.006]
    shape.setAttribute('position', new THREE.Float32BufferAttribute([a, 0, 0, (a + b) / 2, -0.62, 0, b, 0, 0], 3))
    shape.computeVertexNormals()
    flags.push(shape)
  }
  shared = {
    pole: new THREE.CylinderGeometry(0.05, 0.065, 3.7, 10).translate(0, 1.85, 0),
    cloth: mergeGeometries(flags).translate(0, 3.6, 0),
    ring: new THREE.TorusGeometry(1, 0.045, 10, 56),
    next: new THREE.MeshStandardMaterial({ color: 0xffb52e, emissive: 0xff9500, emissiveIntensity: 0.9, roughness: 0.5, side: THREE.DoubleSide }),
    later: new THREE.MeshStandardMaterial({ color: 0xf4efe4, emissive: 0xcfc6b2, emissiveIntensity: 0.25, roughness: 0.6, side: THREE.DoubleSide }),
    wood: new THREE.MeshStandardMaterial({ color: 0xf2ede0, roughness: 0.6 }),
    ghost: new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.32, depthWrite: false }),
  }
  return shared
}

/** One gate that can be put anywhere: bunting between two poles, or a ring in the sky. */
class Arch {
  readonly group = new THREE.Group()
  private readonly lit: THREE.Mesh
  private readonly poles: THREE.Mesh[] = []
  private readonly air: boolean

  constructor(air: boolean) {
    const p = parts()
    this.air = air
    this.lit = new THREE.Mesh(air ? p.ring : p.cloth, p.later)
    this.group.add(this.lit)
    if (!air) {
      for (const side of [-1, 1]) {
        const pole = new THREE.Mesh(p.pole, p.wood)
        pole.castShadow = true
        pole.userData.side = side
        this.poles.push(pole)
        this.group.add(pole)
      }
    }
    this.group.visible = false
  }

  stand(gate: Gate | undefined, next: boolean, pulse: number): void {
    this.group.visible = gate !== undefined
    if (!gate) return
    const p = parts()
    this.group.position.set(gate.x, gate.y, gate.z)
    this.group.rotation.y = -gate.heading
    this.lit.material = next ? p.next : p.later
    if (this.air) this.lit.scale.setScalar(gate.r * (next ? 1 + Math.sin(pulse * 5) * 0.03 : 0.9))
    else {
      this.lit.scale.set(gate.r * 2, 1, 1)
      this.lit.rotation.x = Math.sin(pulse * 3) * 0.1
      this.lit.position.y = 0
      for (const pole of this.poles) pole.position.x = pole.userData.side * gate.r
    }
  }
}

/** A timed run through gates, against your own best as a ghost. Nothing ends it early but you. */
export class Run implements Pastime {
  readonly id: string
  readonly name: string
  readonly where: string
  readonly pitch: string
  readonly kind: 'bike' | 'car' | 'fly'
  x = 0
  z = 0
  private readonly plan: Plan
  private readonly host: Host
  readonly way: number[]
  private readonly gates: Gate[]
  private readonly book: Book<Page>
  private readonly arches: Arch[] = []
  private readonly start: Gate
  private stage: THREE.Object3D | null = null
  /** Which gate comes next. -1 when nobody is running. */
  private at = -1
  private time = 0
  private pulse = 0
  private splits: number[] = []
  private prints: Print[] = []
  private last = { x: 0, y: 0, z: 0 }
  private lost = 0
  private ghost: THREE.Object3D | null = null

  static all(host: Host): Run[] {
    return PLANS.flatMap((plan) => {
      const course = plan.course(host)
      return course ? [new Run(plan, course, host)] : []
    })
  }

  private constructor(plan: Plan, { gates, way }: Course, host: Host) {
    this.plan = plan
    this.id = plan.id
    this.name = plan.name
    this.where = plan.where
    this.pitch = plan.pitch
    this.kind = plan.kind
    this.host = host
    this.gates = gates
    this.way = way
    this.book = new Book<Page>(`run-${plan.id}`, { version: plan.version, time: 0, splits: [], prints: [] })
    if (this.book.data.version !== plan.version) Object.assign(this.book.data, { version: plan.version, time: 0, splits: [], prints: [] })
    // Set off a few metres before the first gate, so the clock starts at a roll.
    const [g] = gates
    const back = plan.kind === 'fly' ? 24 : 14
    this.x = g.x - Math.sin(g.heading) * back
    this.z = g.z + Math.cos(g.heading) * back
    const clear = host.world.blockers.resolve(this.x, this.z, 1.2)
    this.x = clear.x
    this.z = clear.z
    this.start = { ...g, x: this.x, z: this.z, y: host.world.surface(this.x, this.z, null) }
  }

  get stars(): number {
    const { time } = this.book.data
    return !time ? 0 : time <= this.plan.par[0] ? 3 : time <= this.plan.par[1] ? 2 : 1
  }

  get record(): string {
    return this.book.data.time ? `Best ${clock(this.book.data.time)}` : ''
  }

  get next(): string {
    const { stars } = this
    return stars === 3 ? WAITS : stars === 0 ? 'Finish it for a star.' : `${clock(this.plan.par[2 - stars])} for the next star.`
  }

  get busy(): boolean {
    return this.at >= 0
  }

  build(stage: THREE.Object3D): void {
    this.stage = stage
    const n = this.kind === 'fly' ? 3 : 2
    for (let i = 0; i < n; i++) {
      const arch = new Arch(this.kind === 'fly')
      this.arches.push(arch)
      stage.add(arch.group)
    }
  }

  offer(who: Who): string | null {
    if (this.busy) return null
    return Math.hypot(who.x - this.x, who.z - this.z) < 9 && Math.abs(who.y - this.start.y) < 6 ? this.name : null
  }

  use(who: Who): void {
    const { start, host } = this
    const near = Math.hypot(who.x - start.x, who.z - start.z) < 12
    const ready = near && (this.kind === 'fly' ? who.flying : who.ride === this.kind && Math.abs(Math.atan2(Math.sin(who.heading - start.heading), Math.cos(who.heading - start.heading))) < 0.5)
    if (!ready) host.lend(this.kind, start.x, start.z, start.heading)
    this.at = 0
    this.time = 0
    // The start may still be a journey away.
    this.lost = -30
    this.splits = []
    this.prints = []
    this.last = { x: who.x, y: who.y, z: who.z }
    host.shout('Go!', 'great')
    host.audio.ding(4)
    host.toast(this.kind === 'fly' ? 'Fly through the gold ring. The clock starts there.' : 'Ride through the gold flags. The clock starts there.')
  }

  stop(): void {
    this.at = -1
    this.dropGhost()
  }

  update(dt: number, who: Who): void {
    this.pulse += dt
    if (!this.busy) {
      // Between runs the first gate marks the start.
      this.arches.forEach((arch, i) => arch.stand(i === 0 ? this.gates[0] : undefined, true, this.pulse))
      return
    }
    if (this.at > 0) {
      this.time += dt
      if (this.time >= this.prints.length * PRINT_EVERY) this.prints.push([round(this.time), Math.round(who.x * 100), Math.round(who.y * 100), Math.round(who.z * 100), Math.round(who.heading * 100)])
      this.haunt()
    }
    if (this.crossed(who)) this.pass(who)
    if (this.busy) {
      this.arches.forEach((arch, i) => arch.stand(this.gates[this.at + i], i === 0, this.pulse))
      const gate = this.gates[this.at]
      this.lost = Math.hypot(gate.x - who.x, gate.z - who.z) > 420 ? this.lost + dt : Math.min(0, this.lost)
      if (this.lost > 5) {
        this.stop()
        this.host.toast('That run can wait. It starts again any time.')
      }
    }
    this.last = { x: who.x, y: who.y, z: who.z }
  }

  /** Went through the opening since the last frame. A near miss counts. */
  private crossed(who: Who): boolean {
    const gate = this.gates[this.at]
    const fx = Math.sin(gate.heading)
    const fz = -Math.cos(gate.heading)
    const before = (this.last.x - gate.x) * fx + (this.last.z - gate.z) * fz
    const after = (who.x - gate.x) * fx + (who.z - gate.z) * fz
    if (before > 0 || after <= 0 || after - before > 40) return false
    const t = before / (before - after || 1)
    const side = Math.abs((this.last.x + (who.x - this.last.x) * t - gate.x) * -fz + (this.last.z + (who.z - this.last.z) * t - gate.z) * fx)
    if (this.kind !== 'fly') return side < gate.r + 3.5
    return Math.hypot(side, this.last.y + (who.y - this.last.y) * t + 0.8 - gate.y) < gate.r + 2.2
  }

  private pass(who: Who): void {
    const { host } = this
    const best = this.book.data
    const gate = this.gates[this.at]
    if (this.at === 0) {
      this.time = 0
      this.raiseGhost(who)
    } else {
      this.splits.push(round(this.time))
      const was = best.splits[this.at - 1]
      if (was) {
        const gap = this.time - was
        host.shout(`${gap < 0 ? '−' : '+'}${Math.abs(gap).toFixed(1)}`, gap < 0 ? 'good' : 'plain')
      }
    }
    host.audio.ding(this.at)
    host.burst.sparkle(gate.x, who.y + 1.2, gate.z)
    this.at++
    if (this.at === this.gates.length) this.finish(who)
  }

  private finish(who: Who): void {
    const { host, plan } = this
    const { data } = this.book
    const time = round(this.time)
    const beat = !data.time || time < data.time
    const old = data.time
    const had = this.stars
    if (beat) {
      Object.assign(data, { version: plan.version, time, splits: this.splits, prints: this.prints })
      this.book.save()
    }
    const stars = time <= plan.par[0] ? 3 : time <= plan.par[1] ? 2 : 1
    const gems = 4 + stars * 3 + Math.max(0, stars - had) * 10
    host.rewards.grant(gems, `+${gems} gems`)
    host.burst.confetti(who.x, who.y + 2, who.z)
    host.audio.cheer()
    this.stop()
    const line = beat && old ? `${(old - time).toFixed(1)} s faster than before` : beat ? 'Next time your ghost comes along' : `${(time - old).toFixed(1)} s behind your best`
    host.result({ id: this.id, title: this.name, stars, best: beat, lines: [clock(time), line, stars < 3 ? `${clock(plan.par[2 - stars])} for the next star` : 'Every star on this one is yours'] })
  }

  label(): string {
    return this.at === 0 ? `${this.name} · to the start` : `${clock(this.time)} · ${this.at} of ${this.gates.length - 1}`
  }

  private raiseGhost(who: Who): void {
    this.dropGhost()
    if (!this.book.data.prints.length || !this.stage) return
    const ghost = clone(who.rig)
    ghost.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.material = parts().ghost
      mesh.castShadow = false
      mesh.receiveShadow = false
    })
    ghost.rotation.set(0, 0, 0)
    this.stage.add(ghost)
    this.ghost = ghost
  }

  private haunt(): void {
    const { ghost } = this
    if (!ghost) return
    const { prints } = this.book.data
    const i = Math.min(prints.length - 1, Math.floor(this.time / PRINT_EVERY))
    const a = prints[i]
    const b = prints[Math.min(prints.length - 1, i + 1)]
    const t = Math.max(0, Math.min(1, (this.time - a[0]) / (b[0] - a[0] || 1)))
    ghost.position.set((a[1] + (b[1] - a[1]) * t) / 100, (a[2] + (b[2] - a[2]) * t) / 100, (a[3] + (b[3] - a[3]) * t) / 100)
    const turn = (b[4] - a[4]) / 100
    ghost.rotation.y = -(a[4] / 100 + Math.atan2(Math.sin(turn), Math.cos(turn)) * t)
    ghost.visible = i < prints.length - 1
  }

  private dropGhost(): void {
    this.ghost?.removeFromParent()
    this.ghost = null
  }
}

const round = (t: number) => Math.round(t * 100) / 100

export function clock(t: number): string {
  const m = Math.floor(t / 60)
  const s = (t - m * 60).toFixed(1)
  return m ? `${m}:${s.padStart(4, '0')}` : `${s} s`
}
