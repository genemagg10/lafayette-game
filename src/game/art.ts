import * as THREE from 'three'
import { foot, planter } from './furniture.ts'
import { Frame, type P } from './kit.ts'
import { hash01 } from './math.ts'
import { SERIF, hex, words, write, type Paint, type Site } from './site.ts'

/**
 * The things that tell one downtown corner from the next. All of them are on the city's own public art
 * list, which says where each stands and what it is made of; the drawing on them here is ours.
 */

type Pen = CanvasRenderingContext2D

const SEPIA = '#4a3420'

function hills(g: Pen, w: number, h: number, base: number, color: string, seed: number): void {
  g.fillStyle = color
  g.beginPath()
  g.moveTo(0, h)
  for (let i = 0; i <= 12; i++) g.lineTo((w * i) / 12, h * (base - 0.12 * Math.sin(i * 0.9 + seed) - 0.05 * Math.sin(i * 2.3 + seed * 2)))
  g.lineTo(w, h)
  g.fill()
}

function oak(g: Pen, x: number, y: number, r: number): void {
  g.fillStyle = SEPIA
  g.fillRect(x - r * 0.09, y, r * 0.18, r * 1.1)
  for (const [a, b, c] of [[0, -0.2, 0.62], [-0.6, 0.1, 0.45], [0.6, 0.08, 0.48], [0.25, -0.5, 0.42], [-0.3, -0.42, 0.4]]) {
    g.beginPath()
    g.arc(x + a * r, y + b * r, c * r, 0, 7)
    g.fill()
  }
}

const MOTIFS: Record<string, (g: Pen, w: number, h: number) => void> = {
  oaks: (g, w, h) => {
    oak(g, w * 0.3, h * 0.46, h * 0.24)
    oak(g, w * 0.74, h * 0.52, h * 0.18)
  },
  town: (g, w, h) => {
    g.fillStyle = SEPIA
    let x = w * 0.05
    for (let i = 0; i < 5; i++) {
      const [wide, tall] = [w * (0.13 + hash01(i * 7) * 0.07), h * (0.2 + hash01(i * 5 + 1) * 0.14)]
      g.fillRect(x, h * 0.8 - tall, wide, tall)
      g.fillStyle = '#d9c39a'
      g.fillRect(x + wide * 0.18, h * 0.8 - tall * 0.42, wide * 0.24, tall * 0.42)
      g.fillRect(x + wide * 0.58, h * 0.8 - tall * 0.5, wide * 0.24, tall * 0.24)
      g.fillStyle = SEPIA
      x += wide + w * 0.012
    }
  },
  road: (g, w, h) => {
    g.fillStyle = '#d9c39a'
    g.beginPath()
    g.moveTo(w * 0.46, h * 0.56)
    g.lineTo(w * 0.54, h * 0.56)
    g.lineTo(w * 0.95, h)
    g.lineTo(w * 0.05, h)
    g.fill()
    g.fillStyle = SEPIA
    g.fillRect(w * 0.4, h * 0.66, w * 0.2, h * 0.1)
    g.fillRect(w * 0.44, h * 0.58, w * 0.12, h * 0.09)
    for (const x of [0.43, 0.57]) {
      g.beginPath()
      g.arc(w * x, h * 0.77, h * 0.035, 0, 7)
      g.fill()
    }
    oak(g, w * 0.16, h * 0.5, h * 0.14)
  },
  rails: (g, w, h) => {
    g.fillStyle = SEPIA
    g.fillRect(w * 0.08, h * 0.5, w * 0.6, h * 0.2)
    g.fillRect(w * 0.68, h * 0.42, w * 0.2, h * 0.28)
    g.fillStyle = '#d9c39a'
    for (let i = 0; i < 6; i++) g.fillRect(w * (0.11 + i * 0.094), h * 0.54, w * 0.06, h * 0.08)
    g.fillRect(w * 0.72, h * 0.47, w * 0.12, h * 0.09)
    g.fillStyle = SEPIA
    for (let i = 0; i < 6; i++) {
      g.beginPath()
      g.arc(w * (0.16 + i * 0.135), h * 0.72, h * 0.035, 0, 7)
      g.fill()
    }
    g.fillRect(0, h * 0.76, w, h * 0.02)
  },
  play: (g, w, h) => {
    // A rider going over a rail.
    g.fillStyle = SEPIA
    g.save()
    g.translate(w * 0.5, h * 0.52)
    g.rotate(-0.28)
    g.beginPath()
    g.ellipse(0, 0, h * 0.2, h * 0.08, 0, 0, 7)
    g.fill()
    g.lineWidth = h * 0.035
    g.strokeStyle = SEPIA
    g.beginPath()
    g.moveTo(h * 0.15, -h * 0.02)
    g.lineTo(h * 0.27, -h * 0.15)
    g.lineTo(h * 0.35, -h * 0.11)
    g.moveTo(h * 0.13, h * 0.04)
    g.lineTo(h * 0.27, h * 0.1)
    g.moveTo(-h * 0.14, h * 0.04)
    g.lineTo(-h * 0.29, h * 0.11)
    g.moveTo(-h * 0.02, -h * 0.05)
    g.lineTo(h * 0.03, -h * 0.2)
    g.stroke()
    g.beginPath()
    g.arc(h * 0.05, -h * 0.245, h * 0.035, 0, 7)
    g.fill()
    g.restore()
    g.fillRect(w * 0.3, h * 0.72, w * 0.4, h * 0.02)
    for (const x of [0.3, 0.69]) g.fillRect(w * x, h * 0.66, w * 0.012, h * 0.16)
  },
}

function wrap(title: string[], motif: string): Paint {
  return (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, '#cdb488')
    sky.addColorStop(1, '#ead9b4')
    g.fillStyle = sky
    g.fillRect(0, 0, w, h)
    hills(g, w, h, 0.62, '#b79a6c', title[0].length)
    hills(g, w, h, 0.74, '#9a7b50', title[0].length + 2)
    MOTIFS[motif](g, w, h)
    g.fillStyle = '#3a2817'
    g.fillRect(0, 0, w, h * 0.055 + title.length * h * 0.095)
    g.fillStyle = '#f0e2bd'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    title.forEach((line, i) => {
      g.font = `700 ${Math.round(h * 0.082)}px ${SERIF}`
      g.fillText(line, w / 2, h * (0.08 + i * 0.095), w * 0.92)
    })
  }
}

/** The signal cabinets on the boulevard, wrapped in old photographs for the city's 175th year. Each corner has its own chapter. */
const BOXES: { x: number; z: number; toward: [number, number]; title: string[]; motif: string }[] = [
  { x: 738.2, z: -498.4, toward: [752, -484], title: ['LEISURE', 'PASTIMES'], motif: 'play' },
  { x: 540.4, z: -427.2, toward: [553, -446], title: ['EARLY', 'DOWNTOWN'], motif: 'town' },
  { x: 396.4, z: -408, toward: [412, -424], title: ['MT. DIABLO', 'BOULEVARD'], motif: 'road' },
  { x: 191.4, z: -403.6, toward: [208, -390], title: ['SAKLAN', 'PEOPLE'], motif: 'oaks' },
  { x: 123.6, z: -365.2, toward: [112, -382], title: ['TUNNELS,', 'ROADS & RAILS'], motif: 'rails' },
]

function historyBox(site: Site, box: (typeof BOXES)[number]): void {
  const [dx, dz] = [box.toward[0] - box.x, box.toward[1] - box.z]
  const len = Math.hypot(dx, dz)
  // Facing the middle of its crossing.
  const f = new Frame(site.skins, box.x, box.z, dz / len, -dx / len, site.ground(box.x, box.z))
  const [half, deep, tall] = [0.62, 0.36, 1.62]
  f.box('stone', -half - 0.1, half + 0.1, -0.3, 0.14, -deep - 0.1, deep + 0.1, hex(0xb0aba0), 'u')
  f.box('trim', -half, half, 0.14, tall, -deep, deep, hex(0x9a7b50), 'u')
  f.box('trim', -half - 0.03, half + 0.03, tall, tall + 0.05, -deep - 0.03, deep + 0.03, hex(0x3a2817), 'u')
  const front = site.text.panel(168, 196, wrap(box.title, box.motif))
  const end = site.text.panel(96, 196, wrap(box.title, box.motif))
  for (const [turn, k, panel, wide] of [[0, deep, front, half], [Math.PI, deep, front, half], [Math.PI / 2, half, end, deep], [-Math.PI / 2, half, end, deep]] as const) {
    const g = f.at(0, 0, turn)
    write(site, g, -wide, wide, 0.16, tall - 0.01, k + 0.012, panel, 0.12)
  }
  site.block(f.plot(-half, half, -deep, deep), f.y + tall)
}

export const historyBoxes = BOXES.map((box) => ({ x: box.x, z: box.z, build: (site: Site) => historyBox(site, box) }))

const WILD = ['#e4572e', '#f3a712', '#e23e72', '#f7f0e3', '#a23b8f', '#ff8c61']

function flower(g: Pen, x: number, y: number, r: number, color: string, petals: number, turn: number): void {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  for (let i = 0; i < petals; i++) {
    g.rotate((Math.PI * 2) / petals)
    g.fillStyle = color
    g.beginPath()
    g.ellipse(0, -r * 0.58, r * 0.27, r * 0.46, 0, 0, 7)
    g.fill()
    g.fillStyle = 'rgba(255,255,255,0.22)'
    g.beginPath()
    g.ellipse(0, -r * 0.64, r * 0.09, r * 0.3, 0, 0, 7)
    g.fill()
  }
  g.fillStyle = '#ffd45e'
  g.beginPath()
  g.arc(0, 0, r * 0.2, 0, 7)
  g.fill()
  g.restore()
}

function leaf(g: Pen, x: number, y: number, r: number, turn: number, color: string): void {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.fillStyle = color
  g.beginPath()
  g.moveTo(0, 0)
  g.quadraticCurveTo(r * 0.42, -r * 0.5, 0, -r)
  g.quadraticCurveTo(-r * 0.42, -r * 0.5, 0, 0)
  g.fill()
  g.strokeStyle = 'rgba(255,255,255,0.25)'
  g.lineWidth = r * 0.03
  g.beginPath()
  g.moveTo(0, 0)
  g.lineTo(0, -r * 0.9)
  g.stroke()
  g.restore()
}

function monarch(g: Pen, x: number, y: number, r: number, turn: number): void {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  for (const k of [-1, 1]) {
    for (const [px, py, a, b, t] of [[0.52, -0.3, 0.55, 0.34, -0.5], [0.4, 0.32, 0.38, 0.27, 0.6]]) {
      g.fillStyle = '#1c1410'
      g.beginPath()
      g.ellipse(k * px * r, py * r, a * r, b * r, k * t, 0, 7)
      g.fill()
      g.fillStyle = '#f07f1b'
      g.beginPath()
      g.ellipse(k * px * r * 0.95, py * r, a * r * 0.74, b * r * 0.68, k * t, 0, 7)
      g.fill()
    }
    g.strokeStyle = '#1c1410'
    g.lineWidth = r * 0.05
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(k * r * 0.95, -r * 0.55)
    g.moveTo(0, 0)
    g.lineTo(k * r * 0.68, r * 0.5)
    g.stroke()
  }
  g.fillStyle = '#1c1410'
  g.beginPath()
  g.ellipse(0, 0, r * 0.07, r * 0.42, 0, 0, 7)
  g.fill()
  g.restore()
}

/** A long body along a curve, thick in the middle, with a ridge of scales. */
function dragon(g: Pen, x: number, y: number, long: number): void {
  const at = (t: number): [number, number] => [x + long * t, y + Math.sin(t * 8.4 + 0.6) * long * 0.085 * (1 - t * 0.25)]
  const thick = (t: number) => long * (0.012 + 0.052 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.62))
  for (let i = 0; i <= 90; i++) {
    const [a, b] = at(i / 90)
    if (i % 4 === 0 && i > 5) {
      g.fillStyle = '#ffcf4a'
      g.beginPath()
      g.moveTo(a - long * 0.016, b - thick(i / 90) * 0.7)
      g.lineTo(a + long * 0.004, b - thick(i / 90) - long * 0.032)
      g.lineTo(a + long * 0.02, b - thick(i / 90) * 0.7)
      g.fill()
    }
    g.fillStyle = i % 3 ? '#1f9d73' : '#17805e'
    g.beginPath()
    g.arc(a, b, thick(i / 90), 0, 7)
    g.fill()
  }
  for (let i = 8; i <= 88; i += 2) {
    const [a, b] = at(i / 90)
    g.fillStyle = '#f0e08c'
    g.beginPath()
    g.ellipse(a, b + thick(i / 90) * 0.62, long * 0.012, thick(i / 90) * 0.3, 0, 0, 7)
    g.fill()
  }
  const [hx, hy] = at(1.02)
  const r = long * 0.06
  g.fillStyle = '#1f9d73'
  g.beginPath()
  g.ellipse(hx + r * 0.7, hy - r * 0.3, r * 1.25, r * 0.82, 0.12, 0, 7)
  g.ellipse(hx + r * 1.9, hy, r * 0.8, r * 0.5, 0.1, 0, 7)
  g.fill()
  g.fillStyle = '#e4572e'
  for (let i = 0; i < 5; i++) leaf(g, hx - r * 0.1, hy - r * 0.2, r * (1.5 - i * 0.1), -1.9 + i * 0.52, i % 2 ? '#f3a712' : '#e4572e')
  g.fillStyle = '#fff7de'
  g.beginPath()
  g.arc(hx + r, hy - r * 0.55, r * 0.24, 0, 7)
  g.fill()
  g.fillStyle = '#1c1410'
  g.beginPath()
  g.arc(hx + r * 1.06, hy - r * 0.55, r * 0.12, 0, 7)
  g.arc(hx + r * 2.35, hy - r * 0.18, r * 0.08, 0, 7)
  g.fill()
}

function panther(g: Pen, x: number, y: number, r: number): void {
  g.save()
  g.translate(x, y)
  g.fillStyle = '#17141f'
  // Shoulders and back, low in the leaves.
  g.beginPath()
  g.moveTo(-r * 3.4, r * 1.3)
  g.bezierCurveTo(-r * 3, -r * 0.7, -r * 1.7, -r * 0.5, -r * 0.8, -r * 0.35)
  g.lineTo(r * 1.2, r * 1.3)
  g.fill()
  g.beginPath()
  g.arc(0, 0, r, 0, 7)
  g.fill()
  for (const k of [-1, 1]) {
    g.beginPath()
    g.arc(k * r * 0.72, -r * 0.78, r * 0.32, 0, 7)
    g.fill()
  }
  g.fillStyle = '#2b2536'
  g.beginPath()
  g.ellipse(0, r * 0.42, r * 0.5, r * 0.38, 0, 0, 7)
  g.fill()
  for (const k of [-1, 1]) {
    g.fillStyle = '#ffd23f'
    g.beginPath()
    g.ellipse(k * r * 0.4, -r * 0.1, r * 0.2, r * 0.14, k * 0.35, 0, 7)
    g.fill()
    g.fillStyle = '#17141f'
    g.beginPath()
    g.ellipse(k * r * 0.4, -r * 0.1, r * 0.05, r * 0.13, 0, 0, 7)
    g.fill()
  }
  g.fillStyle = '#c96f86'
  g.beginPath()
  g.ellipse(0, r * 0.24, r * 0.15, r * 0.1, 0, 0, 7)
  g.fill()
  g.restore()
}

/** The mural at Oak Hill Road: a panther and a dragon among flowers and monarchs. `from` is where this piece of wall starts. */
function unity(from: number, of: number): Paint {
  return (g, w, h) => {
    const long = w * of
    g.translate(-from * long, 0)
    const sky = g.createLinearGradient(0, 0, long, h)
    for (const [t, c] of [[0, '#2a1b57'], [0.35, '#1c4f86'], [0.7, '#157a86'], [1, '#3b2467']] as const) sky.addColorStop(t, c)
    g.fillStyle = sky
    g.fillRect(0, 0, long, h)
    for (let i = 0; i < 70; i++) {
      const [n, m] = [hash01(i * 7), hash01(i * 11 + 4)]
      leaf(g, long * (i / 70), h * (1.02 - m * 0.12), h * (0.36 + n * 0.4), (n - 0.5) * 1.5, ['#1f7a4a', '#2fa060', '#125c4c', '#57b45a'][i % 4])
    }
    dragon(g, long * 0.44, h * 0.42, long * 0.44)
    panther(g, long * 0.24, h * 0.5, h * 0.26)
    for (let i = 0; i < 26; i++) {
      const [n, m, k] = [hash01(i * 13 + 1), hash01(i * 5 + 8), hash01(i * 3 + 2)]
      flower(g, long * ((i + 0.3 + n * 0.4) / 26), h * (0.98 - m * 0.3), h * (0.13 + k * 0.15), WILD[i % WILD.length], 5 + (i % 4), n * 3)
    }
    for (let i = 0; i < 13; i++) {
      const [n, m] = [hash01(i * 17 + 3), hash01(i * 23 + 6)]
      monarch(g, long * ((i + 0.2 + n * 0.6) / 13), h * (0.12 + m * 0.24), h * (0.07 + n * 0.05), (m - 0.5) * 1.4)
    }
  }
}

/** On the wall toward Oak Hill Road of the building at the corner. */
export function unityMural(site: Site, top: number): void {
  // South end of that wall, looking at it from the street.
  const [ax, az, bx, bz] = [372.95, -437.35, 367.55, -463.75]
  const w = Math.hypot(bx - ax, bz - az)
  const f = new Frame(site.skins, ax, az, (bx - ax) / w, (bz - az) / w, site.ground(ax + 1, (az + bz) / 2))
  const tall = Math.min(3.5, top - f.y - 0.35)
  const parts = 3
  for (let i = 0; i < parts; i++) {
    const [s0, s1] = [0.4 + ((w - 0.8) * i) / parts, 0.4 + ((w - 0.8) * (i + 1)) / parts]
    write(site, f, s0, s1, 0.25, tall, 0.06, unity(i / parts, parts), 0.12, 100)
  }
}

/** The court between the two halves of Lafayette Mercantile, brick from the boulevard back to the parking. */
export function mercantileCourt(site: Site): void {
  site.lay('paver', [[146.2, -370.4], [146.2, -362.2], [147.1, -361.6], [150.9, -338.8], [159.2, -338.8], [155.6, -362.4], [174, -365.4], [174, -375.2]], new THREE.Color(1.02, 0.98, 0.95), { lift: 0.03 })
  const f = new Frame(site.skins, 155, -370.6, -0.9866, 0.163, site.ground(152, -368))
  for (const s of [0.9, 5.7]) planter(site, f, s, 0.05, 0.8, 0xcdbf9f, 0xb8517a)
  for (const [x, z] of [[157.3, -366.9], [166.3, -366.9], [168.8, -370.7]]) planter(site, new Frame(site.skins, x, z, -0.9866, 0.163, site.ground(x, z)), 0, 0, 1.05, 0xcdbf9f)
  fountain(site)
  for (const [x, z] of [[149.9, -355.6], [151.4, -347]]) cafeTable(site, x, z)
}

function cafeTable(site: Site, x: number, z: number): void {
  const f = new Frame(site.skins, x, z, -0.9866, 0.163, site.ground(x, z) + 0.03)
  const steel = hex(0x2a2e30)
  f.round('trim', 0, 0, 0, 0.72, 0.05, 0.05, steel, 6)
  f.round('trim', 0, 0, 0.72, 0.76, 0.4, 0.4, steel, 10)
  f.round('trim', 0, 0, 0.76, 2.35, 0.025, 0.025, steel, 5)
  f.round('cloth', 0, 0, 1.95, 2.42, 0.98, 0.04, hex(0x3b4560), 8)
  for (const k of [-0.72, 0.72]) {
    f.box('trim', k - 0.2, k + 0.2, 0.42, 0.46, -0.2, 0.2, steel, '')
    f.box('trim', k + Math.sign(k) * 0.18 - 0.02, k + Math.sign(k) * 0.18 + 0.02, 0, 0.86, -0.2, 0.2, steel, 'u')
  }
  site.block(f.plot(-0.9, 0.9, -0.4, 0.4), f.y + 0.76)
}

/** The room that crosses above the court and joins the two halves. You walk through under it. */
export function mercantileArch(site: Site): void {
  const f = new Frame(site.skins, 156.3, -354.2, -0.9866, 0.163, site.ground(152.5, -353))
  const [w, deep, eave] = [8.1, 4.7, 6.75]
  const [wall, trim] = [hex(0xf0e8d6), hex(0xf7f1e2)]
  const gate = { a: 1.6, b: 6.7, y0: -1, y1: 3.9, arch: true }
  const shape: [number, number][] = [[0, -1], [w, -1], [w, eave], [0, eave]]
  f.wall('stucco', shape, [gate], 0, wall, deep)
  const back = f.at(w, -deep, Math.PI)
  back.wall('stucco', shape, [{ ...gate, a: w - gate.b, b: w - gate.a }], 0, wall, 0)
  f.gable('tile', 0, w, -deep, 0, eave, 0.85, hex(0xa97a61), { axis: 's', over: 0.35, trim, wall: 'stucco', wallColor: wall })
  for (const g of [f, back]) {
    g.box('trim', 0, w, 4.15, 4.3, 0, 0.08, trim, 'b')
    for (let i = 0; i < 3; i++) g.window(1.25 + i * 2.1, 2.65 + i * 2.1, 4.8, 6.2, 0, 0.2 + i * 0.21, hex(0x666b7e), { cols: 2, rows: 2, sill: true, floor: 4 })
  }
  for (const [s0, s1] of [[0, gate.a], [gate.b, w]]) site.block(f.plot(s0, s1, -deep, 0), f.y + eave)
}

/** The fountain in the court: a tiled basin and bowl under a ball, all sea colors. */
function fountain(site: Site): void {
  const f = new Frame(site.skins, 149.9, -361.5, 0.985, -0.17, site.ground(149.9, -361.5))
  const tiles = [0x1d2f63, 0x24539a, 0x2f8fa8, 0x3fb0a0, 0xe7d9b0, 0xd98a3d, 0x1b2550]
  const pick = (i: number) => hex(tiles[Math.floor(hash01(i * 13 + 5) * tiles.length)])
  const n = 24
  const at = (i: number, r: number, y: number): P => [Math.sin((i / n) * Math.PI * 2) * r, y, Math.cos((i / n) * Math.PI * 2) * r]
  const ring = (r0: number, y0: number, r1: number, y1: number, seed: number) => {
    for (let i = 0; i < n; i++) f.face('trim', [at(i, r0, y0), at(i + 1, r0, y0), at(i + 1, r1, y1), at(i, r1, y1)], pick(i + seed))
  }
  const disc = (r: number, y: number, color: number) => f.face('glass', Array.from({ length: n }, (_, i) => at(i, r, y)), hex(color))
  for (let k = 0; k < 3; k++) ring(1.2, -0.12 + k * 0.18, 1.2, 0.06 + k * 0.18, k * 31)
  ring(1.2, 0.42, 1.25, 0.48, 7)
  ring(1.25, 0.48, 0.96, 0.48, 200)
  ring(0.96, 0.48, 0.96, 0.25, 90)
  disc(0.97, 0.37, 0x6fb7c4)
  ring(0.27, 0.25, 0.2, 1.05, 17)
  ring(0.2, 1.05, 0.72, 1.4, 41)
  ring(0.72, 1.4, 0.63, 1.42, 73)
  disc(0.65, 1.38, 0x6fb7c4)
  for (let j = 0; j < 7; j++) {
    const [a, b] = [(j / 7 - 0.5) * Math.PI, ((j + 1) / 7 - 0.5) * Math.PI]
    ring(Math.cos(a) * 0.38 + 0.001, 1.86 + Math.sin(a) * 0.38, Math.cos(b) * 0.38 + 0.001, 1.86 + Math.sin(b) * 0.38, j * 19 + 3)
  }
  site.block(f.plot(-1.1, 1.1, -1.1, 1.1), f.y + 0.5)
}

/** Six wavy bronze exclamation marks rising from a long curved pool, at Second Street. */
export function waterSculpture(site: Site): void {
  const [x, z] = [1011.2, -545.8]
  const f = new Frame(site.skins, x, z, 0.69, 0.724, site.ground(x, z))
  const stone = hex(0xcfc6b4)
  const n = 14
  const bend = (t: number) => 0.55 * (1 - (2 * t - 1) ** 2)
  const at = (t: number, side: number, y: number): P => [-3.5 + t * 7, y, bend(t) + side * 0.92]
  for (let i = 0; i < n; i++) {
    const [a, b] = [i / n, (i + 1) / n]
    f.face('stone', [at(a, 1, -0.3), at(b, 1, -0.3), at(b, 1, 0.46), at(a, 1, 0.46)], stone)
    f.face('stone', [at(b, -1, -0.3), at(a, -1, -0.3), at(a, -1, 0.46), at(b, -1, 0.46)], stone)
    for (const k of [-1, 1]) {
      const rim: P[] = [at(a, k * 1.04, 0.46), at(b, k * 1.04, 0.46), at(b, k * 0.8, 0.46), at(a, k * 0.8, 0.46)]
      f.face('stone', k > 0 ? rim : rim.reverse(), hex(0xe0d8c8))
    }
    f.face('glass', [at(a, 0.8, 0.36), at(b, 0.8, 0.36), at(b, -0.8, 0.36), at(a, -0.8, 0.36)], hex(0x7fb3b8))
  }
  for (const [t, turn] of [[0, -Math.PI / 2], [1, Math.PI / 2]]) f.at(-3.5 + t * 7, 0, turn).box('stone', -1, 1, -0.3, 0.46, -0.24, 0, hex(0xd6cdbb), 'u')
  const bronze = [0xa97c3f, 0x9c7a48, 0xb58645]
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.7) / 6.4
    const tall = [2.05, 2.6, 2.9, 2.35, 2.75, 1.98][i]
    const [s, , d] = at(t, i % 2 ? 0.2 : -0.2, 0)
    const color = hex(bronze[i % 3])
    f.round('trim', s, d, 0.34, 0.46, 0.08, 0.17, color, 10)
    f.round('trim', s, d, 0.46, 0.58, 0.17, 0.17, color, 10)
    f.round('trim', s, d, 0.58, 0.7, 0.17, 0.06, color, 10)
    // The stroke of the mark: thin at the foot, wide at the head, with a sway in it.
    const parts = 11
    const mid = (k: number) => Math.sin(k * 0.8 + i * 1.3) * 0.1
    const half = (k: number) => 0.06 + 0.17 * (k / parts)
    const up = (k: number) => 0.78 + ((tall - 0.78) * k) / parts
    for (let k = 0; k < parts; k++) {
      const [y0, y1] = [up(k), up(k + 1)]
      const [m0, m1, h0, h1] = [mid(k), mid(k + 1), half(k), half(k + 1)]
      const q = (m: number, h: number, y: number, e: number): P => [s + m + h * e, y, d]
      for (const [e, g] of [[1, 0.05], [-1, -0.05]]) {
        const quad: P[] = [q(m0, h0, y0, -1), q(m0, h0, y0, 1), q(m1, h1, y1, 1), q(m1, h1, y1, -1)].map(([a, b, c]) => [a, b, c + g])
        f.face('trim', e > 0 ? quad : quad.reverse(), color)
        const edge: P[] = [[s + m0 + h0 * e, y0, d + 0.05], [s + m0 + h0 * e, y0, d - 0.05], [s + m1 + h1 * e, y1, d - 0.05], [s + m1 + h1 * e, y1, d + 0.05]]
        f.face('trim', e > 0 ? edge : edge.reverse(), color)
      }
    }
    f.bar('trim', [s, 0.66, d], [s + mid(0), 0.82, d], 0.05, color)
  }
  site.block(f.plot(-3.7, 3.7, -1, 1.5), f.y + 0.5)
}

/** Where the town hangs word of its next event, at the corner across from the plaza. */
export function bannerBoard(site: Site): void {
  const [x, z] = [534, -463.6]
  const f = new Frame(site.skins, x, z, 0.78, -0.626, site.ground(x, z))
  const post = hex(0x2f4a3a)
  for (const s of [-2.2, 2.2]) {
    const y = foot(site, f, s, 0)
    f.box('trim', s - 0.08, s + 0.08, y - 0.2, 2.45, -0.08, 0.08, post, 'u')
    f.round('trim', s, 0, 2.45, 2.62, 0.11, 0.02, post, 8)
  }
  for (const y of [0.78, 2.26]) f.box('trim', -2.2, 2.2, y, y + 0.07, -0.05, 0.05, post, '')
  const cloth = words(['TASTE OF LAFAYETTE', 'ROCK THE PLAZA'], { paper: '#f4efe0', ink: '#7a2f4e', font: SERIF, size: 0.66, rim: '#c9973f' })
  const panel = write(site, f, -2.08, 2.08, 0.88, 2.22, 0.03, cloth, 0.15)
  write(site, f.at(0, 0, Math.PI), -2.08, 2.08, 0.88, 2.22, 0.03, panel, 0.15)
  site.block(f.plot(-2.3, 2.3, -0.1, 0.1), f.y + 2.5)
}
