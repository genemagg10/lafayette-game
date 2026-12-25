import * as THREE from 'three'
import type { Front } from './facades.ts'
import { hash01 } from './math.ts'

const ROW = 64
const WIDE = 512
const STYLES: [string, string][] = [
  ['#1f2a2c', '#f4efe2'],
  ['#f3eee0', '#23282b'],
  ['#24443a', '#f1e7c9'],
  ['#6a2622', '#f6ecd9'],
  ['#22344f', '#f2f0ea'],
  ['#efe6d2', '#6a2a20'],
  ['#3a332c', '#e9c77c'],
]

interface Placed {
  text: string
  x: number
  y: number
  z: number
  ux: number
  uz: number
  nx: number
  nz: number
  both: boolean
}

/** Every shop name in a tile painted into one texture, so a whole block of signs is one draw. */
export class SignBoard {
  private readonly rows: Placed[] = []

  /** Centre a name on the closest shopfront. A place with no shopfront gets a low sign by its door. */
  add(text: string, x: number, z: number, fronts: Front[], ground: number, toward: { x: number; z: number } | null): void {
    let best: Front | null = null
    let bestD = 26
    let at = 0
    const wide = reach(text)
    for (const front of fronts) {
      const dx = front.x2 - front.x1
      const dz = front.z2 - front.z1
      const len = Math.hypot(dx, dz)
      if (len < wide + 0.4) continue
      const s = Math.max(wide / 2 + 0.2, Math.min(len - wide / 2 - 0.2, ((x - front.x1) * dx + (z - front.z1) * dz) / len))
      const spot = free(front, s, wide, len)
      if (spot == null) continue
      const d = Math.hypot(x - front.x1 - (dx / len) * spot, z - front.z1 - (dz / len) * spot)
      if (d < bestD) {
        bestD = d
        best = front
        at = spot
      }
    }
    if (best) {
      const len = Math.hypot(best.x2 - best.x1, best.z2 - best.z1)
      const ux = (best.x2 - best.x1) / len
      const uz = (best.z2 - best.z1) / len
      best.taken.push([at - wide / 2, at + wide / 2])
      this.rows.push({ text, x: best.x1 + ux * at + best.nx * 0.17, y: best.signY, z: best.z1 + uz * at + best.nz * 0.17, ux, uz, nx: best.nx, nz: best.nz, both: false })
      return
    }
    let nx = toward ? toward.x - x : 0
    let nz = toward ? toward.z - z : 1
    const len = Math.hypot(nx, nz) || 1
    nx /= len
    nz /= len
    this.rows.push({ text, x, y: ground + 1.15, z, ux: nz, uz: -nx, nx, nz, both: true })
  }

  mesh(): THREE.Mesh | null {
    if (!this.rows.length) return null
    const cols = this.rows.length > 16 ? 2 : 1
    const lines = Math.ceil(this.rows.length / cols)
    const canvas = document.createElement('canvas')
    canvas.width = WIDE * cols
    canvas.height = THREE.MathUtils.ceilPowerOfTwo(lines * ROW)
    const g = canvas.getContext('2d')
    if (!g) return null
    const pos: number[] = []
    const nor: number[] = []
    const uvs: number[] = []
    this.rows.forEach((row, i) => {
      const [paper, ink] = STYLES[Math.floor(hash01(row.text.length * 31 + row.text.charCodeAt(0) * 7) * STYLES.length) % STYLES.length]
      const cx = (i % cols) * WIDE
      const cy = Math.floor(i / cols) * ROW
      const w = (reach(row.text) / 4) * WIDE
      g.fillStyle = paper
      g.fillRect(cx, cy, w, ROW)
      g.strokeStyle = ink
      g.globalAlpha = 0.55
      g.lineWidth = 2
      g.strokeRect(cx + 5, cy + 5, w - 10, ROW - 10)
      g.globalAlpha = 1
      g.fillStyle = ink
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = '600 34px Outfit, system-ui, sans-serif'
      g.fillText(row.text, cx + w / 2, cy + ROW / 2 + 2, w - 26)
      const hw = reach(row.text) / 2
      const u0 = (cx + 0.5) / canvas.width
      const u1 = (cx + w - 0.5) / canvas.width
      const v1 = 1 - (cy + 0.5) / canvas.height
      const v0 = 1 - (cy + ROW - 0.5) / canvas.height
      const face = (dir: number, off: number) => {
        const corner = (s: number, h: number) => [row.x + row.ux * s * dir + row.nx * off, row.y + h, row.z + row.uz * s * dir + row.nz * off]
        const c = [corner(-hw, -0.25), corner(hw, -0.25), corner(hw, 0.25), corner(-hw, 0.25)]
        const t = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
        for (const k of [0, 1, 2, 0, 2, 3]) {
          pos.push(...c[k])
          nor.push(row.nx * dir, 0, row.nz * dir)
          uvs.push(...t[k])
        }
      }
      face(1, 0)
      if (row.both) face(-1, -0.03)
    })
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.55 }))
    mesh.name = 'shop-signs'
    mesh.receiveShadow = true
    mesh.userData.unique = true
    mesh.userData.label = 'sign'
    return mesh
  }
}

/** Board width in metres. */
function reach(text: string): number {
  return Math.min(4, 0.7 + text.length * 0.17)
}

/** Slide along the wall until the board does not cover one that is already up. */
function free(front: Front, s: number, wide: number, len: number): number | null {
  const lo = wide / 2 + 0.2
  const hi = len - wide / 2 - 0.2
  for (let step = 0; step < 14; step++) {
    const at = s + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 1.4
    if (at < lo || at > hi) continue
    if (front.taken.every(([a, b]) => at + wide / 2 < a - 0.15 || at - wide / 2 > b + 0.15)) return at
  }
  return null
}
