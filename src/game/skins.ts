import * as THREE from 'three'
import { MeshStandardNodeMaterial, type Node as Shade } from 'three/webgpu'
import { float, positionWorld, texture, uv, vec2, vertexColor } from 'three/tsl'
import { hash01 } from './math.ts'
import { makeAgain } from './again.ts'
import { fineNoise, gradeNight } from './materials.ts'
import { WetMaterial, soak } from './wet.ts'

/**
 * Building skins the photo set does not cover: clay tile, wood shingle, standing-seam metal,
 * cut stone and brick paving. Each is drawn once as light and dark plus a height, so the vertex
 * colour still decides the paint. One repeat is 3.2 m, the unit the walls already use.
 */
type Draw = (tone: CanvasRenderingContext2D, bump: CanvasRenderingContext2D, size: number) => void

const grey = (v: number) => `rgb(${Math.round(v)},${Math.round(v)},${Math.round(v)})`

function sheet(size: number, draw: Draw): { map: THREE.CanvasTexture; normal: THREE.DataTexture; mean: number } {
  const make = () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) throw new Error('Canvas unavailable')
    return g
  }
  const tone = make()
  const bump = make()
  draw(tone, bump, size)
  const h = bump.getImageData(0, 0, size, size).data
  const out = new Uint8Array(size * size * 4)
  const at = (x: number, y: number) => h[(((y + size) % size) * size + ((x + size) % size)) * 4]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) / 70
      // Rows run down the canvas and up the wall.
      const dy = (at(x, y + 1) - at(x, y - 1)) / 70
      const inv = 127 / Math.hypot(dx, dy, 1)
      const o = ((size - 1 - y) * size + x) * 4
      out[o] = 128 + dx * inv
      out[o + 1] = 128 + dy * inv
      out[o + 2] = 128 + inv
      out[o + 3] = 255
    }
  }
  // The pattern's own average is divided out later, so a wall ends up the colour it was painted.
  const ink = tone.getImageData(0, 0, size, size).data
  let sum = 0
  for (let i = 0; i < ink.length; i += 64) sum += (ink[i] / 255) ** 2.2 + (ink[i + 1] / 255) ** 2.2 + (ink[i + 2] / 255) ** 2.2
  const mean = sum / ((ink.length / 64) * 3)
  const normal = new THREE.DataTexture(out, size, size)
  normal.generateMipmaps = true
  normal.minFilter = THREE.LinearMipmapLinearFilter
  normal.magFilter = THREE.LinearFilter
  const map = new THREE.CanvasTexture(tone.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  for (const tex of [map, normal]) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    tex.anisotropy = 8
    tex.needsUpdate = true
  }
  return { map, normal, mean }
}

/** Barrel tiles, 12 across and 8 courses high. */
const tile: Draw = (g, b, s) => {
  const w = s / 12
  const h = s / 8
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 12; c++) {
      const k = 196 + hash01(r * 31 + c * 7) * 48
      const warm = hash01(r * 13 + c * 17)
      const grad = g.createLinearGradient(c * w, 0, (c + 1) * w, 0)
      const lit = (v: number) => `rgb(${Math.round(v)},${Math.round(v * (0.93 + warm * 0.07))},${Math.round(v * (0.86 + warm * 0.12))})`
      grad.addColorStop(0, lit(k * 0.44))
      grad.addColorStop(0.3, lit(k * 0.95))
      grad.addColorStop(0.62, lit(k))
      grad.addColorStop(1, lit(k * 0.5))
      g.fillStyle = grad
      g.fillRect(c * w, r * h, w + 1, h + 1)
      const up = b.createLinearGradient(c * w, 0, (c + 1) * w, 0)
      for (let i = 0; i <= 8; i++) up.addColorStop(i / 8, grey(40 + Math.sin((i / 8) * Math.PI) * 170))
      b.fillStyle = up
      b.fillRect(c * w, r * h, w + 1, h + 1)
    }
    g.fillStyle = 'rgba(20,10,6,0.5)'
    g.fillRect(0, (r + 1) * h - s * 0.012, s, s * 0.012)
    b.fillStyle = 'rgba(0,0,0,0.55)'
    b.fillRect(0, (r + 1) * h - s * 0.014, s, s * 0.014)
  }
}

/** Split shingles in 16 courses of uneven widths. */
const shingle: Draw = (g, b, s) => {
  const h = s / 16
  for (let r = 0; r < 16; r++) {
    let x = 0
    let i = 0
    const start = hash01(r * 91) * s * 0.06
    while (x < s) {
      const w = Math.min(s - x, s * (0.03 + hash01(r * 17 + i * 5) * 0.045))
      const k = 178 + hash01(r * 41 + i * 11) * 66
      g.fillStyle = grey(k)
      g.fillRect(start + x, r * h, w, h)
      if (start + x + w > s) g.fillRect(start + x - s, r * h, w, h)
      const up = b.createLinearGradient(0, r * h, 0, (r + 1) * h)
      up.addColorStop(0, grey(70 + hash01(i * 3 + r) * 30))
      up.addColorStop(1, grey(190 + hash01(i * 3 + r) * 40))
      for (const at of [start + x, start + x - s]) {
        b.fillStyle = up
        b.fillRect(at, r * h, w, h)
        b.fillStyle = 'rgba(0,0,0,0.6)'
        b.fillRect(at, r * h, s * 0.004, h)
        g.fillStyle = 'rgba(16,14,12,0.42)'
        g.fillRect(at, r * h, s * 0.004, h)
      }
      x += w
      i++
    }
    g.fillStyle = 'rgba(16,14,12,0.4)'
    g.fillRect(0, (r + 1) * h - s * 0.006, s, s * 0.006)
  }
}

/** Painted lap boards, 20 to the repeat. */
const siding: Draw = (g, b, s) => {
  const h = s / 20
  for (let r = 0; r < 20; r++) {
    const k = 226 + hash01(r * 13) * 22
    const lit = g.createLinearGradient(0, r * h, 0, (r + 1) * h)
    lit.addColorStop(0, grey(k * 0.7))
    lit.addColorStop(0.16, grey(k * 0.94))
    lit.addColorStop(1, grey(k))
    g.fillStyle = lit
    g.fillRect(0, r * h, s, h + 1)
    const up = b.createLinearGradient(0, r * h, 0, (r + 1) * h)
    up.addColorStop(0, grey(80))
    up.addColorStop(1, grey(200))
    b.fillStyle = up
    b.fillRect(0, r * h, s, h + 1)
    g.fillStyle = 'rgba(30,28,24,0.28)'
    g.fillRect(hash01(r * 37) * s, r * h, 2, h)
  }
}

/** Metal pans with a raised seam every 0.4 m. */
const seam: Draw = (g, b, s) => {
  g.fillStyle = grey(222)
  g.fillRect(0, 0, s, s)
  b.fillStyle = grey(90)
  b.fillRect(0, 0, s, s)
  for (let i = 0; i < 8; i++) {
    const x = (i * s) / 8
    g.fillStyle = grey(212 + hash01(i * 7) * 34)
    g.fillRect(x, 0, s / 8, s)
    g.fillStyle = grey(120)
    g.fillRect(x + s * 0.012, 0, s * 0.012, s)
    g.fillStyle = grey(255)
    g.fillRect(x, 0, s * 0.012, s)
    b.fillStyle = grey(240)
    b.fillRect(x, 0, s * 0.016, s)
  }
}

/** Sawn blocks in even courses, 0.4 m high and 0.8 m long. */
const stone: Draw = (g, b, s) => {
  const h = s / 8
  const w = s / 4
  g.fillStyle = grey(150)
  g.fillRect(0, 0, s, s)
  b.fillStyle = grey(60)
  b.fillRect(0, 0, s, s)
  for (let r = 0; r < 8; r++) {
    for (let c = -1; c < 4; c++) {
      const x = c * w + (r % 2 ? w / 2 : 0)
      const n = hash01(r * 23 + ((c + 4) % 4) * 7)
      g.fillStyle = `rgb(${Math.round(196 + n * 54)},${Math.round(190 + n * 52)},${Math.round(176 + n * 48)})`
      g.fillRect(x + 1.5, r * h + 1.5, w - 3, h - 3)
      b.fillStyle = grey(170 + n * 60)
      b.fillRect(x + 1.5, r * h + 1.5, w - 3, h - 3)
    }
  }
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(90,74,52,${0.05 + hash01(i * 3) * 0.12})`
    g.fillRect(hash01(i * 5) * s, hash01(i * 11) * s, 2 + hash01(i) * 5, 1.5)
  }
}

/** Interlocking clay pavers, 10 by 20 cm, laid herringbone. One repeat is 1.6 m. */
const paver: Draw = (g, b, s) => {
  const u = s / 16
  g.fillStyle = '#5a463a'
  g.fillRect(0, 0, s, s)
  b.fillStyle = grey(60)
  b.fillRect(0, 0, s, s)
  const put = (x: number, y: number, w: number, h: number, n: number) => {
    const c = new THREE.Color().setHSL(0.03 + n * 0.025, 0.3 + n * 0.12, 0.36 + hash01(n * 1000) * 0.13)
    for (const ox of [0, -s]) {
      for (const oy of [0, -s]) {
        g.fillStyle = `#${c.getHexString(THREE.SRGBColorSpace)}`
        g.fillRect(x + ox + 1, y + oy + 1, w - 2, h - 2)
        b.fillStyle = grey(170 + n * 50)
        b.fillRect(x + ox + 1, y + oy + 1, w - 2, h - 2)
      }
    }
  }
  for (let j = 0; j < 16; j++) {
    for (let i = 0; i < 16; i++) {
      const k = (((i - j) % 4) + 4) % 4
      const n = hash01(i * 37 + j * 101)
      if (k === 0) put(i * u, j * u, u * 2, u, n)
      else if (k === 3) put(i * u, j * u, u, u * 2, n)
    }
  }
}

function skin(size: number, draw: Draw, roughness: number, metalness: number, bump: number): MeshStandardNodeMaterial {
  const { map, normal, mean } = sheet(size, draw)
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness, metalness, vertexColors: true, normalMap: normal })
  material.normalScale = new THREE.Vector2(bump, bump)
  const worn = fineNoise(vec2(positionWorld.x.add(positionWorld.y), positionWorld.z.sub(positionWorld.y)).mul(0.09))
  material.colorNode = texture(map, uv()).rgb.div(mean).mul(worn.mul(0.3).add(0.86)) as never
  return material
}

export const tileMaterial = () => skin(512, tile, 0.86, 0, 0.9)
export const shingleMaterial = () => skin(512, shingle, 0.92, 0, 0.7)
export const sidingMaterial = () => skin(512, siding, 0.8, 0, 0.6)
export const seamMaterial = () => skin(256, seam, 0.48, 0.35, 0.7)
export const stoneMaterial = () => skin(512, stone, 0.9, 0, 0.6)

/** Laid by world position, so the pattern runs on round corners and between ribbons. */
export function paverMaterial(): MeshStandardNodeMaterial {
  const { map } = sheet(512, paver)
  const material = new WetMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0, vertexColors: true })
  const at = vec2(positionWorld.x, positionWorld.z)
  const worn = fineNoise(at.mul(0.07))
  soak(material, { color: texture(map, at.div(1.6)).rgb.mul(worn.mul(0.5).add(0.72)) as Shade<'vec3'>, roughness: float(0.93), drink: 0.36, film: 0.17, pools: 0.7 })
  return material
}

/** Painted tube by day, light after dark. */
export function neonMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0, vertexColors: true })
  material.emissiveNode = vertexColor().rgb.mul(gradeNight.mul(3.4).add(0.35)) as never
  return material
}

/** A rectangle set aside in the shared lettering sheet. */
export interface Panel {
  x: number
  y: number
  w: number
  h: number
}

type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void
const SHEET = 1024

/**
 * Everything written on the buildings of one tile, painted into a single sheet and drawn at once.
 * Paint on a clear ground for letters fixed straight to a wall.
 */
export class Lettering {
  private readonly jobs: { panel: Panel; paint: Paint }[] = []
  private readonly quads: { panel: Panel; corners: number[][]; n: number[]; glow: number }[] = []
  /** Rows across the sheet, each as tall as the first panel in it. */
  private readonly shelves: { x: number; y: number; h: number }[] = []
  private tall = 0

  /** Reserve and paint a panel. Sizes are pixels; about 90 to the metre reads well from across the street. */
  panel(w: number, h: number, paint: Paint): Panel {
    const pw = Math.min(SHEET, Math.ceil(w) + 4)
    const ph = Math.ceil(h) + 4
    // The row with the least height to waste. A panel much lower than every row starts its own.
    let shelf: (typeof this.shelves)[number] | null = null
    for (const row of this.shelves) if (row.x + pw <= SHEET && row.h >= ph && row.h <= ph * 1.2 + 4 && (!shelf || row.h < shelf.h)) shelf = row
    if (!shelf) {
      shelf = { x: 0, y: this.tall, h: ph }
      this.shelves.push(shelf)
      this.tall += ph
    }
    const panel = { x: shelf.x + 2, y: shelf.y + 2, w: pw - 4, h: ph - 4 }
    shelf.x += pw
    this.jobs.push({ panel, paint })
    return panel
  }

  /** Hang a panel. Corners run anticlockwise from the bottom left as you read it. `glow` is how brightly it is lit at night. */
  hang(panel: Panel, corners: number[][], glow = 0.7): void {
    const [a, b, , d] = corners
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
    const len = Math.hypot(n[0], n[1], n[2]) || 1
    this.quads.push({ panel, corners, n: n.map((v) => v / len), glow })
  }

  mesh(): THREE.Mesh | null {
    if (!this.quads.length) return null
    const canvas = document.createElement('canvas')
    const height = Math.max(64, Math.ceil(this.tall / 64) * 64)
    const { jobs } = this
    const draw = () => {
      canvas.width = SHEET
      canvas.height = height
      const g = canvas.getContext('2d')
      if (!g) return
      for (const { panel, paint } of jobs) {
        g.save()
        g.beginPath()
        g.rect(panel.x, panel.y, panel.w, panel.h)
        g.clip()
        g.translate(panel.x, panel.y)
        paint(g, panel.w, panel.h)
        g.restore()
      }
    }
    draw()
    const pos: number[] = []
    const nor: number[] = []
    const uvs: number[] = []
    const col: number[] = []
    for (const { panel, corners, n, glow } of this.quads) {
      const u0 = (panel.x + 0.5) / SHEET
      const u1 = (panel.x + panel.w - 0.5) / SHEET
      const v1 = 1 - (panel.y + 0.5) / height
      const v0 = 1 - (panel.y + panel.h - 0.5) / height
      const t = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...corners[k])
        nor.push(...n)
        uvs.push(...t[k])
        col.push(glow, 0, 0)
      }
    }
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    // The graphics card has its own copy from here on. Safari allows a page only so much canvas, and closes it past that.
    map.onUpdate = () => {
      canvas.width = canvas.height = 1
    }
    map.addEventListener('dispose', makeAgain(draw))
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    const material = new MeshStandardNodeMaterial({ map, roughness: 0.6, metalness: 0, alphaTest: 0.45 })
    material.emissiveNode = texture(map, uv()).rgb.mul(vertexColor().r).mul(gradeNight.mul(0.32).add(0.08)) as never
    const mesh = new THREE.Mesh(geo, material)
    mesh.name = 'shop-signs'
    mesh.receiveShadow = true
    mesh.userData.unique = true
    mesh.userData.label = 'sign'
    return mesh
  }
}
