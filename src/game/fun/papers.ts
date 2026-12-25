import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { makeBeam } from '../beams.ts'
import { forwardFromHeading, headingFromForward } from '../math.ts'
import { follow, type Line } from './line.ts'
import { Book, limb, type Hands, type Host, type Pastime, type Who } from './types.ts'

const HOUSES = 12
const PAPERS = 16
/** Share of the bike's own speed a paper keeps along the street. */
const CARRY = 0.55
const DROP = 14
/** A throw that would land this close to the mat is helped along. */
const HELP = 3.6

interface Stop {
  /** On the mat, a step in front of the door. */
  x: number
  y: number
  z: number
  /** Metres along the street. */
  along: number
  sign: THREE.Object3D
  ring: THREE.Mesh
  glow: THREE.Object3D
  flag: THREE.Object3D
  /** Points, once a paper has landed. */
  got: number
}

interface Paper {
  mesh: THREE.Mesh
  stop: Stop | null
  v: THREE.Vector3
  spin: number
  flying: boolean
}

/** Morning papers for real houses on Bickerstaff Road, thrown from a moving bike. */
export class Papers implements Pastime {
  readonly id = 'papers'
  readonly name = 'Paper Route'
  readonly where = 'Bickerstaff Road'
  readonly pitch = 'Twelve houses, sixteen papers. Throw from the bike and land them on the mat.'
  readonly kind = 'bike' as const
  readonly x: number
  readonly z: number
  busy = false
  private readonly line: Line
  private readonly host: Host
  private readonly book = new Book('papers', { best: 0, routes: 0 })
  private readonly stops: Stop[] = []
  private readonly papers: Paper[] = []
  private readonly heading: number
  private left = 0
  private points = 0
  private mats = 0
  private arm = 0
  private ending = 0
  private pulse = 0
  private aim: { stop: Stop; miss: number } | null = null

  static on(host: Host): Papers | null {
    const line = follow(host.roads, 'Bickerstaff Road', [133, -238], [-201, -160])
    return line && line.length > 300 ? new Papers(host, line) : null
  }

  private constructor(host: Host, line: Line) {
    this.host = host
    this.line = line
    const m = line.mark(6)
    this.heading = headingFromForward(m.dx, m.dz)
    const curb = host.world.blockers.resolve(m.x - m.dz * 2.4, m.z + m.dx * 2.4, 0.8)
    this.x = curb.x
    this.z = curb.z
  }

  get stars(): number {
    const { best } = this.book.data
    return best >= 30 ? 3 : best >= 20 ? 2 : best > 0 ? 1 : 0
  }

  get record(): string {
    return this.book.data.best ? `Best ${this.book.data.best} of ${HOUSES * 3}` : ''
  }

  get next(): string {
    return ['Deliver a route for a star.', '20 points for the next star.', '30 points for the next star.', 'A perfect route is 36.'][this.stars]
  }

  build(stage: THREE.Object3D): void {
    const group = new THREE.Group()
    stage.add(group)
    const paper = new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.85 })
    const roll = mergeGeometries([
      new THREE.CylinderGeometry(0.05, 0.05, 0.36, 10).rotateZ(Math.PI / 2),
      new THREE.CylinderGeometry(0.053, 0.053, 0.03, 10).rotateZ(Math.PI / 2),
    ])
    for (let i = 0; i < PAPERS; i++) {
      const mesh = new THREE.Mesh(roll, paper)
      mesh.castShadow = true
      mesh.visible = false
      group.add(mesh)
      this.papers.push({ mesh, stop: null, v: new THREE.Vector3(), spin: 0, flying: false })
    }
    const wood = new THREE.MeshStandardMaterial({ color: 0xf2ede0, roughness: 0.7 })
    const face = new THREE.MeshStandardMaterial({ map: masthead(), roughness: 0.7 })
    const red = new THREE.MeshStandardMaterial({ color: 0xd33f2c, roughness: 0.5 })
    const post = new THREE.BoxGeometry(0.07, 1.15, 0.07).translate(0, 0.57, 0)
    const board = new THREE.BoxGeometry(0.62, 0.34, 0.05).translate(0, 0.98, 0)
    const flag = mergeGeometries([new THREE.BoxGeometry(0.02, 0.36, 0.02).translate(0, 0.18, 0), new THREE.BoxGeometry(0.02, 0.13, 0.2).translate(0, 0.3, 0.1)])
    const ring = new THREE.RingGeometry(0.72, 0.95, 40).rotateX(-Math.PI / 2)
    for (let i = 0; i < HOUSES; i++) {
      const sign = new THREE.Group()
      const pole = new THREE.Mesh(post, wood)
      pole.castShadow = true
      const tag = new THREE.Mesh(flag, red)
      tag.position.set(0.34, 0.86, 0)
      sign.add(pole, new THREE.Mesh(board, face), tag)
      const mat = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xffb52e, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }))
      // A little column of light, so a door shows from down the street.
      const glow = makeBeam(0xffb52e, 5).children[0]
      glow.scale.set(0.6, 1, 0.6)
      mat.add(glow)
      sign.visible = mat.visible = false
      group.add(sign, mat)
      this.stops.push({ x: 0, y: 0, z: 0, along: 0, sign, ring: mat, glow, flag: tag, got: 0 })
    }
    // The stand where the bundles are dropped off.
    const stand = new THREE.Group()
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.95, 0.5).translate(0, 0.52, 0), new THREE.MeshStandardMaterial({ color: 0x24507a, roughness: 0.45, metalness: 0.2 }))
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.3).translate(0, 0.72, 0.255), face)
    const stack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.24, 0.34).translate(0.62, 0.12, 0), paper)
    const stack2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.32).rotateY(0.2).translate(0.62, 0.34, 0.01), paper)
    crate.castShadow = stack.castShadow = stack2.castShadow = true
    stand.add(crate, front, stack, stack2)
    const m = this.line.mark(6)
    const at = this.host.world.blockers.resolve(m.x - m.dz * 5.6, m.z + m.dx * 5.6, 0.5)
    stand.position.set(at.x, this.host.world.surface(at.x, at.z, null), at.z)
    stand.rotation.y = -this.heading - Math.PI / 2
    group.add(stand)
  }

  get way(): number[] {
    return this.line.pts
  }

  offer(who: Who): string | null {
    if (this.busy) return this.left > 0 ? (this.aim && Math.abs(this.aim.miss) < HELP ? 'Throw now!' : 'Throw') : null
    return Math.hypot(who.x - this.x, who.z - this.z) < 9 && who.agl < 4 ? this.name : null
  }

  use(who: Who): void {
    if (this.busy) this.toss(who)
    else this.begin(who)
  }

  private begin(who: Who): void {
    const { host, line } = this
    const { world } = host
    const doors = world.homes.doorsNear(...middle(line), line.length / 2 + 60).flatMap((door) => {
      const { along, off } = line.near(door.x, door.z)
      if (off < 7 || off > 34 || along < 28 || along > line.length - 4) return []
      const m = line.mark(along)
      // The door has to look at this street, not at a side street or the garden.
      const facing = (door.nx * (m.x - door.x) + door.nz * (m.z - door.z)) / off
      return facing > 0.6 ? [{ ...door, along, off }] : []
    })
    doors.sort((a, b) => a.along - b.along)
    if (doors.length < HOUSES) {
      host.toast('Nobody has ordered a paper today.')
      return
    }
    // One door from each stretch of the street, so there is always time for the next.
    const share = doors.length / HOUSES
    this.stops.forEach((stop, i) => {
      const door = doors[Math.min(doors.length - 1, Math.floor((i + Math.random()) * share))]
      Object.assign(stop, { x: door.x + door.nx * 1.1, z: door.z + door.nz * 1.1, along: door.along, got: 0 })
      stop.y = Math.max(door.y, world.surface(stop.x, stop.z, null))
      stop.ring.position.set(stop.x, stop.y + 0.1, stop.z)
      ;(stop.ring.material as THREE.MeshBasicMaterial).color.set(0xffb52e)
      const m = line.mark(door.along - 4)
      const side = Math.sign((door.x - m.x) * -m.dz + (door.z - m.z) * m.dx)
      const out = Math.min(door.off - 3, 6.4)
      const px = m.x - m.dz * side * out
      const pz = m.z + m.dx * side * out
      stop.sign.position.set(px, world.surface(px, pz, null), pz)
      stop.sign.rotation.y = -this.heading + Math.PI
      stop.flag.rotation.x = 0
      stop.glow.visible = true
      stop.sign.visible = stop.ring.visible = true
    })
    for (const item of this.papers) {
      item.mesh.visible = false
      item.flying = false
    }
    if (who.ride !== 'bike' || Math.hypot(who.x - this.x, who.z - this.z) > 12) host.lend('bike', this.x, this.z, this.heading)
    this.busy = true
    this.left = PAPERS
    this.points = this.mats = 0
    this.ending = 0
    this.aim = null
    host.audio.paper()
    host.toast(host.touch() ? 'Ride up the street. Tap Throw just before each gold ring.' : 'Ride up the street. Press E just before each gold ring.')
  }

  /** Which house a paper would go to from here, and by how much it would land past the door. */
  private sight(who: Who): { stop: Stop; miss: number; time: number; side: THREE.Vector3 } | null {
    const f = forwardFromHeading(who.heading)
    let best: { stop: Stop; miss: number; time: number; side: THREE.Vector3 } | null = null
    for (const stop of this.stops) {
      if (stop.got || this.papers.some((item) => item.flying && item.stop === stop)) continue
      const dx = stop.x - who.x
      const dz = stop.z - who.z
      if (Math.hypot(dx, dz) > 46) continue
      const ahead = dx * f.x + dz * f.z
      const side = new THREE.Vector3(dx - f.x * ahead, 0, dz - f.z * ahead)
      const time = Math.max(0.6, Math.min(1.5, 0.5 + side.length() * 0.036))
      const miss = who.speed * CARRY * time - ahead
      if (Math.abs(miss) < 26 && (!best || Math.abs(miss) < Math.abs(best.miss))) best = { stop, miss, time, side }
    }
    return best
  }

  private toss(who: Who): void {
    const item = this.papers.find((one) => !one.mesh.visible)
    if (!item || this.left <= 0) return
    const shot = this.sight(who)
    if (!shot) {
      this.host.toast('No subscribers just here. Look for the gold rings.')
      return
    }
    const { stop, time, side } = shot
    const miss = Math.abs(shot.miss) < HELP ? shot.miss * 0.3 : shot.miss
    const f = forwardFromHeading(who.heading)
    const y = who.y + 1.3
    const end = side.clone()
    // Where it comes down along the street, seen from the bike.
    const ahead = (stop.x - who.x) * f.x + (stop.z - who.z) * f.z + miss
    end.x += f.x * ahead
    end.z += f.z * ahead
    item.mesh.position.set(who.x, y, who.z)
    item.v.set(end.x / time, (stop.y + 0.06 - y + 0.5 * DROP * time * time) / time, end.z / time)
    item.stop = stop
    item.spin = 14 + Math.random() * 6
    item.flying = true
    item.mesh.visible = true
    this.left--
    this.arm = 0.34
    this.host.audio.whoosh(0.35)
  }

  update(dt: number, who: Who, _hands: Hands): void {
    this.pulse += dt
    this.swing(dt, who)
    for (const item of this.papers) if (item.flying) this.fly(dt, item)
    if (!this.busy) return
    this.aim = this.sight(who)
    for (const stop of this.stops) {
      const hot = !stop.got && this.aim?.stop === stop && Math.abs(this.aim.miss) < HELP
      stop.ring.scale.setScalar(stop.got ? 1 : hot ? 1.35 : 1 + Math.sin(this.pulse * 4) * 0.08)
      if (stop.got) stop.flag.rotation.x = Math.min(1.5, stop.flag.rotation.x + dt * 6)
    }
    const { along, off } = this.line.near(who.x, who.z)
    const last = Math.max(...this.stops.map((stop) => (stop.got ? 0 : stop.along)))
    const over = this.stops.every((stop) => stop.got) || (along > last + 24 && off < 40) || (this.left === 0 && !this.papers.some((item) => item.flying))
    this.ending = over ? this.ending + dt : 0
    if (this.ending > 1.4) this.finish(who)
    else if (off > 260) {
      this.stop()
      this.host.toast('The papers will keep. The stand is on Bickerstaff Road.')
    }
  }

  private fly(dt: number, item: Paper): void {
    const { mesh, v } = item
    const { world } = this.host
    v.y -= DROP * dt
    mesh.position.addScaledVector(v, dt)
    mesh.rotation.y += item.spin * dt
    mesh.rotation.z += item.spin * 0.4 * dt
    const stop = item.stop
    const floor = stop && Math.hypot(mesh.position.x - stop.x, mesh.position.z - stop.z) < 1.4 ? stop.y : world.surface(mesh.position.x, mesh.position.z, null)
    if (mesh.position.y > floor + 0.06 || v.y > 0) return
    mesh.position.y = floor + 0.06
    mesh.rotation.z = 0
    item.flying = false
    if (stop && this.busy) this.landed(item, stop)
  }

  private landed(item: Paper, stop: Stop): void {
    const { host } = this
    const off = Math.hypot(item.mesh.position.x - stop.x, item.mesh.position.z - stop.z)
    host.audio.paper()
    if (off > 9) {
      host.shout('Into the hedge')
      return
    }
    stop.got = off < 1.5 ? 3 : off < 4.5 ? 2 : 1
    this.points += stop.got
    stop.glow.visible = false
    ;(stop.ring.material as THREE.MeshBasicMaterial).color.set(stop.got === 3 ? 0x46c46a : 0xf4efe4)
    host.audio.ding(stop.got * 2)
    if (stop.got === 3) {
      this.mats++
      host.burst.sparkle(stop.x, stop.y + 0.4, stop.z)
      host.shout('On the mat!', 'great')
    } else host.shout(stop.got === 2 ? 'On the path' : 'On the lawn', stop.got === 2 ? 'good' : 'plain')
  }

  /** The throwing arm comes over the top. */
  private swing(dt: number, who: Who): void {
    if (this.arm <= 0) return
    this.arm -= dt
    const t = 1 - Math.max(0, this.arm) / 0.34
    const lift = Math.sin(Math.min(1, t) * Math.PI)
    limb(who.body, 'upperarm_r')?.rotation.set(0.6 + lift * 1.9, 0, 0.5 * lift)
    limb(who.body, 'lowerarm_r')?.rotation.set(1.3 * (1 - t), 0, 0)
  }

  private finish(who: Who): void {
    const { host, points, mats } = this
    const { data } = this.book
    const had = this.stars
    const beat = points > data.best
    data.best = Math.max(data.best, points)
    data.routes++
    this.book.save()
    const stars = points >= 30 ? 3 : points >= 20 ? 2 : 1
    const gems = Math.round(points / 3) + Math.max(0, this.stars - had) * 10
    host.rewards.grant(gems, `+${gems} gems`)
    host.burst.confetti(who.x, who.y + 2, who.z)
    host.audio.cheer()
    this.stop()
    const told = this.stops.filter((stop) => stop.got).length
    host.result({ id: this.id, title: 'Route delivered', stars, best: beat, lines: [`${points} of ${HOUSES * 3} points`, `${told} houses, ${mats} right on the mat`, stars < 3 ? `${stars === 1 ? 20 : 30} points for the next star` : 'Bickerstaff Road thanks you'] })
  }

  label(): string {
    return `${this.points} points · ${this.left} papers left`
  }

  stop(): void {
    this.busy = false
    this.aim = null
    for (const stop of this.stops) stop.sign.visible = stop.ring.visible = false
  }
}

const middle = (line: Line): [number, number] => {
  const m = line.mark(line.length / 2)
  return [m.x, m.z]
}

function masthead(): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 140
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f4efe2'
  g.fillRect(0, 0, 256, 140)
  g.fillStyle = '#1c2430'
  g.textAlign = 'center'
  g.font = '700 42px Georgia, serif'
  g.fillText('Lafayette', 128, 58)
  g.fillText('Days', 128, 100)
  g.fillRect(24, 114, 208, 4)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}
