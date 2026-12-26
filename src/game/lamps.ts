import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Halos } from './halos.ts'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import type { Shine } from './lamplight.ts'

export interface Lamp {
  x: number
  z: number
  /** Which way the arm points, out over the road. */
  heading: number
  /** A short black post with a glass lantern, as downtown, rather than an arm over the lanes. */
  acorn?: boolean
  /** On top of a signal pole, which brings its own arm. */
  mast?: boolean
  /** On a wooden pole, among the wires. */
  hung?: boolean
}

/** Height of the lamp on top of a signal pole, and how far it leans out. */
export const MAST_LAMP = { y: 8.95, reach: 2.7 }

/** What each kind of lamp throws. The street lamps are LEDs by now, a little cooler than the lanterns downtown. */
const ROAD = [3.4, 2.72, 1.86] as const
const MAST = [3.8, 3.1, 2.2] as const
const ACORN = [3.9, 2.62, 1.36] as const

const HEIGHT = 7.4
const ARM = 2.2
const RANGE = 430
const CAPACITY = 220

/** A swept arm and a flat head. Local -z is over the road. */
function armGeometry(): THREE.BufferGeometry {
  const arm = new THREE.TubeGeometry(
    new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, HEIGHT - 0.5, 0), new THREE.Vector3(0, HEIGHT + 0.25, -0.35), new THREE.Vector3(0, HEIGHT + 0.22, -ARM + 0.3)),
    7,
    0.035,
    6,
  )
  const head = new THREE.BoxGeometry(0.26, 0.09, 0.66)
  head.translate(0, HEIGHT + 0.22, -ARM)
  return mergeGeometries([arm, head])
}

/** A tapered pole on a cast base, with that arm on it. */
function poleGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.05, 0.095, HEIGHT, 8, 1, true)
  pole.translate(0, HEIGHT / 2, 0)
  const base = new THREE.CylinderGeometry(0.13, 0.19, 0.55, 8)
  base.translate(0, 0.275, 0)
  const collar = new THREE.CylinderGeometry(0.1, 0.13, 0.12, 8)
  collar.translate(0, 0.61, 0)
  return mergeGeometries([pole, base, collar, armGeometry()])
}

const POST = 3.7

/** The pole banners: a gold sun over the hills, and the name of the place. */
function bannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.fillStyle = '#4b2f73'
  g.fillRect(0, 0, 128, 256)
  g.fillStyle = '#f0b43c'
  g.beginPath()
  g.arc(64, 112, 34, Math.PI, 0)
  g.fill()
  g.strokeStyle = '#f0b43c'
  g.lineWidth = 5
  for (let i = 1; i < 8; i++) {
    const t = Math.PI * (1 + i / 8)
    g.beginPath()
    g.moveTo(64 + Math.cos(t) * 42, 112 + Math.sin(t) * 42)
    g.lineTo(64 + Math.cos(t) * 58, 112 + Math.sin(t) * 58)
    g.stroke()
  }
  g.fillStyle = '#7f9a4c'
  g.beginPath()
  g.moveTo(0, 146)
  g.lineTo(0, 118)
  g.quadraticCurveTo(34, 92, 66, 118)
  g.quadraticCurveTo(98, 98, 128, 114)
  g.lineTo(128, 146)
  g.fill()
  g.fillStyle = '#fdf1d2'
  g.textAlign = 'center'
  g.font = '700 27px Outfit, system-ui, sans-serif'
  g.fillText('Lafayette', 64, 186)
  g.font = '600 20px Outfit, system-ui, sans-serif'
  g.fillText('downtown', 64, 214)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Fluted post, four-legged collar and a finial. The banner arm is on the pavement side. */
function acornGeometry(): THREE.BufferGeometry {
  const lathe = (pts: [number, number][], sides = 10) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), sides)
  const post = lathe([[0.24, 0], [0.24, 0.12], [0.17, 0.2], [0.15, 0.62], [0.19, 0.68], [0.1, 0.8], [0.075, POST - 0.35], [0.12, POST - 0.28], [0.07, POST - 0.2], [0.16, POST]])
  const cap = lathe([[0.17, POST + 0.5], [0.12, POST + 0.62], [0.03, POST + 0.7], [0.03, POST + 0.8], [0.001, POST + 0.84]])
  const arm = new THREE.BoxGeometry(0.03, 0.03, 0.62)
  arm.translate(0, 3, 0.34)
  const foot = arm.clone()
  foot.translate(0, -1.18, 0)
  const parts = [post, cap, arm, foot]
  return mergeGeometries(parts) ?? post
}

/** Street lamps near the player, with the pool of light each one leaves on the ground. */
export class StreetLamps {
  private readonly lamps: (Lamp & { y: number })[]
  private readonly poles: Instances
  private readonly arms: Instances
  private readonly lenses: Instances
  private readonly posts: Instances
  private readonly globes: Instances
  private readonly cloths: Instances
  private readonly lit: (Lamp & { y: number })[] = []
  private readonly halos: Halos
  private readonly at = new THREE.Vector2(Infinity, Infinity)

  constructor(root: THREE.Object3D, lamps: Lamp[], height: Heightfield, glowMat: THREE.MeshStandardMaterial) {
    this.lamps = lamps.map((lamp) => ({ ...lamp, y: height.sample(lamp.x, lamp.z) }))
    const iron = new THREE.MeshStandardMaterial({ color: 0x23292a, roughness: 0.55, metalness: 0.35 })
    this.poles = new Instances(poleGeometry(), iron, CAPACITY)
    this.arms = new Instances(armGeometry(), iron, 60)
    this.posts = new Instances(acornGeometry(), new THREE.MeshStandardMaterial({ color: 0x191c1c, roughness: 0.5, metalness: 0.3 }), CAPACITY)
    const globe = new THREE.LatheGeometry([[0.1, 0], [0.18, 0.1], [0.215, 0.24], [0.19, 0.4], [0.13, 0.52]].map(([x, y]) => new THREE.Vector2(x, y + POST)), 10)
    this.globes = new Instances(globe, glowMat, CAPACITY)
    // Two faces back to back, so the name reads from both sides.
    const cloth = mergeGeometries([1, -1].map((side) => new THREE.PlaneGeometry(0.56, 1.14).rotateY((side * Math.PI) / 2).translate(side * 0.006, 2.41, 0.36)))
    this.cloths = new Instances(cloth, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, map: bannerTexture() }), CAPACITY)
    const lens = new THREE.BoxGeometry(0.2, 0.03, 0.5)
    lens.translate(0, HEIGHT + 0.165, -ARM)
    this.lenses = new Instances(lens, glowMat, CAPACITY)
    this.poles.castShadow = true
    this.arms.castShadow = this.posts.castShadow = true
    for (const mesh of this.meshes()) {
      mesh.name = 'street-lamps'
      mesh.frustumCulled = false
      mesh.receiveShadow = false
      mesh.shown = 0
      root.add(mesh)
    }
    this.halos = new Halos(this.lamps.length)
    for (const { x, y, z, color, kind } of this.shines()) this.halos.put(x, y, z, kind === 'globe' ? 0.95 : 0.8, color[0] * 0.3, color[1] * 0.3, color[2] * 0.3)
    this.halos.send()
    root.add(this.halos.mesh)
  }

  /** Every lamp on, or off. */
  light(power: number): void {
    this.halos.light(power)
  }

  private meshes(): Instances[] {
    return [this.poles, this.arms, this.lenses, this.posts, this.globes, this.cloths]
  }

  /** Redraw the list once you have walked far enough for it to matter. */
  update(eye: THREE.Vector3): void {
    if (Math.hypot(eye.x - this.at.x, eye.z - this.at.y) < 30) return
    this.at.set(eye.x, eye.z)
    this.lit.length = 0
    const frame = new THREE.Object3D()
    const count = { pole: 0, arm: 0, lens: 0, post: 0 }
    for (const lamp of this.lamps) {
      const d = Math.hypot(lamp.x - eye.x, lamp.z - eye.z)
      if (d > RANGE || this.lit.length >= CAPACITY) continue
      frame.position.set(lamp.x, lamp.y, lamp.z)
      frame.rotation.y = -lamp.heading
      frame.updateMatrix()
      if (lamp.acorn) {
        this.posts.setMatrixAt(count.post, frame.matrix)
        this.globes.setMatrixAt(count.post, frame.matrix)
        this.cloths.setMatrixAt(count.post++, frame.matrix)
      } else {
        if (lamp.mast) {
          // The same glass, further up and further out.
          const out = MAST_LAMP.reach - ARM
          frame.position.set(lamp.x + Math.sin(lamp.heading) * out, lamp.y + MAST_LAMP.y - HEIGHT - 0.22, lamp.z - Math.cos(lamp.heading) * out)
          frame.updateMatrix()
        } else if (!lamp.hung) this.poles.setMatrixAt(count.pole++, frame.matrix)
        else if (count.arm < this.arms.capacity) this.arms.setMatrixAt(count.arm++, frame.matrix)
        this.lenses.setMatrixAt(count.lens++, frame.matrix)
      }
      this.lit.push(lamp)
    }
    for (const mesh of this.meshes()) {
      mesh.shown = mesh === this.poles ? count.pole : mesh === this.arms ? count.arm : mesh === this.lenses ? count.lens : count.post
      mesh.visible = mesh.shown > 0
      mesh.touch()
    }
  }

  /** Where every light in town is, and what it throws. */
  *shines(): Iterable<Shine> {
    for (const { x, y, z, heading, acorn, mast } of this.lamps) {
      if (acorn) {
        yield { x, y: y + POST + 0.27, z, color: ACORN, reach: 17, kind: 'globe' }
        continue
      }
      const [out, up] = mast ? [MAST_LAMP.reach, MAST_LAMP.y] : [ARM, HEIGHT + 0.15]
      yield { x: x + Math.sin(heading) * out, y: y + up, z: z - Math.cos(heading) * out, color: mast ? MAST : ROAD, reach: mast ? 31 : 28, kind: 'road', heading }
    }
  }
}
