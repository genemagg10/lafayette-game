import * as THREE from 'three'
import { Instances } from '../instances.ts'

const COUNT = 90
const PAPER = [0xe8553a, 0xf2b33d, 0x2f9c95, 0xf4efe4, 0x4d7fc4, 0xe48fb0].map((hex) => new THREE.Color(hex))
const WATER = [0xe9f6f7, 0xbfe0e4, 0xffffff].map((hex) => new THREE.Color(hex))
const GOLD = [0xffd76a, 0xfff1c4, 0xf2b33d].map((hex) => new THREE.Color(hex))

interface Bit {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  size: number
  turn: number
  drag: number
}

/** Confetti, splashes and sparkles: one pool, one draw. */
export class Burst {
  private readonly bits: Bit[] = []
  private readonly mesh: Instances
  private readonly dummy = new THREE.Object3D()
  private next = 0
  private live = 0

  constructor(stage: THREE.Object3D) {
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
    this.mesh = new Instances(new THREE.PlaneGeometry(1, 0.7), material, COUNT)
    this.mesh.frustumCulled = false
    for (let i = 0; i < COUNT; i++) this.bits.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 0, turn: 0, drag: 0 })
    this.mesh.visible = false
    stage.add(this.mesh)
    this.draw()
  }

  confetti(x: number, y: number, z: number, n = 60): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const out = Math.random() * 3.4
      this.add(PAPER, x, y, z, Math.cos(a) * out, 4 + Math.random() * 4.5, Math.sin(a) * out, 2.2 + Math.random(), 0.085, 1.7)
    }
  }

  splash(x: number, y: number, z: number, size = 1): void {
    for (let i = 0; i < 12 + size * 12; i++) {
      const a = Math.random() * Math.PI * 2
      const out = (0.4 + Math.random() * 1.1) * size
      this.add(WATER, x, y, z, Math.cos(a) * out, (1.8 + Math.random() * 2.4) * size, Math.sin(a) * out, 0.9, 0.05 + 0.03 * size, 0.2)
    }
  }

  sparkle(x: number, y: number, z: number): void {
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2
      this.add(GOLD, x, y, z, Math.cos(a) * 1.8, 1 + Math.random() * 2.4, Math.sin(a) * 1.8, 0.45, 0.07, 1.2)
    }
  }

  private add(colors: THREE.Color[], x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, drag: number): void {
    const i = this.next
    this.next = (i + 1) % COUNT
    Object.assign(this.bits[i], { x, y, z, vx, vy, vz, life, size, drag, turn: Math.random() * 6 })
    this.mesh.setColorAt(i, colors[Math.floor(Math.random() * colors.length)])
    this.live = Math.max(this.live, life)
  }

  update(dt: number): void {
    if (this.live <= 0) return
    this.live -= dt
    this.mesh.visible = this.live > 0
    for (const bit of this.bits) {
      if (bit.life <= 0) continue
      bit.life -= dt
      const keep = Math.exp(-bit.drag * dt)
      bit.vx *= keep
      bit.vz *= keep
      bit.vy = bit.vy * keep - (bit.drag > 1.5 ? 5.5 : 9.8) * dt
      bit.x += bit.vx * dt
      bit.y += bit.vy * dt
      bit.z += bit.vz * dt
      bit.turn += dt * 9
    }
    this.draw()
  }

  private draw(): void {
    this.bits.forEach((bit, i) => {
      this.dummy.position.set(bit.x, bit.y, bit.z)
      this.dummy.rotation.set(bit.turn, bit.turn * 0.7, i)
      this.dummy.scale.setScalar(bit.life > 0 ? bit.size * Math.min(1, bit.life * 4) : 0)
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    })
    this.mesh.touch()
  }
}
