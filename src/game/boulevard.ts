import * as THREE from 'three'
import { Frame, rect } from './kit.ts'
import { SERIF, frontage, hex, words, write, type Site } from './site.ts'
import { hash01 } from './math.ts'

const BRICK = 0xb87a5e
const SLATE = 0x6d5d52

/**
 * The Garrett Building, 3565 Mt. Diablo Boulevard, now Postino. A 1937 storybook court in brick:
 * a long gabled wing out to the pavement, and a gate tower and two gables at the back of a yard.
 * No map carries its outline. The plan and heights are read off the laser scan, the looks off photographs.
 */
export function garrett(site: Site): void {
  const y = Math.max(site.ground(329, -398), site.ground(320, -396), site.ground(338, -399))
  const f = new Frame(site.skins, 329, -398.4, -0.985, 0.174, y + 0.04)
  const brick = hex(BRICK)
  const slate = hex(SLATE)
  const wood = hex(0x3b2a20)
  const pale = hex(0xc99a80)
  const pane = { cols: 3, rows: 2, upstairs: false, bar: 0.05 }
  // The yard, laid in brick, behind a low wall and a clipped hedge.
  f.face('brick', [[-7.4, 0.02, 0.4], [9.6, 0.02, 0.4], [9.6, 0.02, -27.6], [-7.4, 0.02, -27.6]], hex(0x9c7a66))
  for (const [a, b] of [[-6.6, -1.3], [1, 9.6]]) {
    f.box('brick', a, b, -0.6, 0.72, -3.75, -3.35, brick)
    f.box('trim', a - 0.05, b + 0.05, 0.72, 0.82, -3.82, -3.28, pale)
    for (let s = a + 0.35; s < b; s += 0.7) {
      const [x, y0, z] = f.world([s, 0, -4.2])
      site.bush(x, y0, z, 1.1, 1.3 + hash01((s * 40) | 0) * 0.3)
    }
    site.block(f.plot(a, b, -3.8, -3.3), f.y + 0.8)
  }
  for (let d = -4.6; d > -17; d -= 0.8) {
    const [x, y0, z] = f.world([10, 0, d])
    site.bush(x, y0, z, 1.2, 1.35 + hash01((d * 30) | 0) * 0.3)
  }

  // The long wing, its end wall flared at the foot, and a taller piece behind it.
  const [l0, l1, end] = [-12.1, -7.4, -4.6]
  const mid = (l0 + l1) / 2
  f.box('brick', l0, l1, -1.2, 2.9, -33, end, brick, 'utf')
  f.wall('brick', [[l0, -1.2], [l1, -1.2], [l1, 2.9], [mid, 4.6], [l0, 2.9]], [{ a: mid - 1.05, b: mid + 1.05, y0: 0.55, y1: 2.55, arch: true }], end, brick, 0.4)
  f.slab('brick', [[l0 - 0.55, -1.2], [l0, -1.2], [l0, 2.2]], end - 0.5, end + 0.02, brick)
  f.slab('brick', [[l1, -1.2], [l1 + 0.55, -1.2], [l1, 2.2]], end - 0.5, end + 0.02, brick)
  f.window(mid - 1.05, mid + 1.05, 0.55, 2.55, end - 0.4, 0.22, wood, pane)
  f.gable('shingle', l0, l1, -33, end, 2.9, 1.7, slate, { over: 0.5, trim: wood })
  f.round('brick', mid, end + 0.02, 3.5, 3.55, 0.36, 0.36, hex(0x5a3527), 10)
  f.box('brick', l0, -6.3, -1.2, 3.9, -39, -33, brick, 'ut')
  f.gable('shingle', l0, -6.3, -39, -33, 3.9, 2.2, slate, { over: 0.4, trim: wood, wall: 'brick', wallColor: brick })
  porch(f, l1, -5.4, -20, end, wood, slate)
  site.cover(f.plot(l1, -5.4, -20, end), f.y + 2.8)
  const g = f.at(l1, end, Math.PI / 2)
  for (let i = 0; i < 6; i++) g.window(1.2 + i * 3.6, 3.4 + i * 3.6, 0.7, 2.2, 0, 0.3 + i * 0.11, wood, pane)
  site.block(f.plot(l0, l1, -39, end), f.y + 4)

  // Two gables side by side across the back of the yard, and the hall behind them.
  for (const [a, b, eave, rise, back] of [[-3.5, 3.7, 4.1, 2.9, -39], [4, 9.4, 4, 2.25, -50]]) {
    f.box('brick', a, b, -1.2, eave, back, -27.6, brick, 'ut')
    f.gable('shingle', a, b, back, -27.6, eave, rise, slate, { over: 0.4, trim: wood, wall: 'brick', wallColor: brick })
    f.window(a + 1.1, b - 1.1, 0.4, 3.2, -27.6, 0.4 + a * 0.05, wood, { cols: 4, rows: 3, upstairs: false, bar: 0.05 })
    site.block(f.plot(a, b, back, -27.6), f.y + 5.2)
  }
  f.box('brick', -11.8, 9.4, -1.2, 3.85, -46.2, -39, brick, 'ut')
  f.gable('shingle', -11.8, 9.4, -46.2, -39, 3.85, 2.15, slate, { axis: 's', over: 0.5, trim: wood, wall: 'brick', wallColor: brick })
  f.box('brick', 7.4, 8.5, 4, 7.6, -36.4, -35.4, hex(BRICK, 0.85))
  f.box('trim', 7.25, 8.65, 7.6, 7.8, -36.55, -35.25, pale)
  site.block(f.plot(-11.8, 9.4, -46.2, -39), f.y + 5)

  gateTower(site, f, brick, slate, wood, pale)
  // Ivy on the end wall and the tower foot.
  for (let i = 0; i < 8; i++) {
    const n = hash01(i * 7 + 1)
    const [x, y0, z] = f.world([l0 + 0.1 + n * 0.9, i * 0.36, end - 0.12])
    site.bush(x, y0, z, 0.9 + n * 0.4, 0.8)
  }
  // Two square canopies on posts beside the wing.
  const sail = hex(0xd9cfba)
  for (const [d0, d1] of [[-11, -6], [-19.6, -14.4]]) {
    f.hip('cloth', -5, -2.2, d0, d1, 2.35, 0.6, sail, { over: 0.1, trim: sail, eave: 0.12 })
    site.cover(f.plot(-5.1, -2.1, d0, d1), f.y + 2.6)
    for (const s of [-4.9, -2.3]) for (const d of [d0 + 0.1, d1 - 0.1]) f.box('trim', s - 0.05, s + 0.05, 0, 2.35, d - 0.05, d + 0.05, wood, 'ut')
  }
  // Cafe tables in the yard under dark green umbrellas.
  for (const [s, d] of [[0.6, -7.5], [4.4, -9.4], [1.2, -13], [5.4, -15.6]]) {
    f.round('trim', s, d, 0, 0.72, 0.05, 0.04, wood, 6)
    f.round('trim', s, d, 0.72, 0.76, 0.42, 0.42, sail, 10)
    f.round('trim', s, d, 0.76, 2.4, 0.025, 0.025, wood, 5)
    f.round('cloth', s, d, 2.15, 2.6, 1.25, 0.03, hex(0x24443a), 8)
    site.cover(f.plot(s - 1, s + 1, d - 1, d + 1), f.y + 2.3)
    for (const k of [-0.75, 0.75]) f.box('trim', s + k - 0.2, s + k + 0.2, 0.4, 0.46, d - 0.2, d + 0.2, wood)
  }
  write(site, f, mid - 1.3, mid + 1.3, 2.68, 3.3, end + 0.04, words('postino', { ink: '#f0e2c6', font: SERIF, size: 0.94 }), 0.9, 130)
  site.pave(341, -400.5, 319, -396.6)
}

/** The arched gate: battered brick sides, a skirt roof, then a smaller roof on top and a finial. */
function gateTower(site: Site, f: Frame, brick: THREE.Color, slate: THREE.Color, wood: THREE.Color, pale: THREE.Color): void {
  const [a, b] = [-1.9, 1.5]
  const [back, front] = [-24.2, -21]
  const top = 4.7
  const half = 1.05
  const mid = (a + b) / 2
  const batter = 0.35
  const outline: [number, number][] = [[a - batter, -0.8], [b + batter, -0.8], [b, top], [a, top]]
  const gate = { a: mid - half, b: mid + half, y0: 0, y1: 2.8, arch: true }
  f.wall('brick', outline, [gate], front, brick, 0.8)
  const rear = f.at(b, back, Math.PI)
  rear.wall('brick', [[-batter, -0.8], [b - a + batter, -0.8], [b - a, top], [0, top]], [{ a: (b - a) / 2 - half, b: (b - a) / 2 + half, y0: 0, y1: 2.8, arch: true }], 0, brick, 0.8)
  for (const [s0, s1, flip] of [[a - batter, a, false], [b + batter, b, true]] as const) {
    const side: [number, number, number][] = [[s0, -0.8, back], [s0, -0.8, front], [s1, top, front], [s1, top, back]]
    f.face('brick', flip ? side.reverse() : side, brick)
  }
  // Inside of the gateway.
  f.box('brick', mid - half, mid - half + 0.01, 0, 2.8, back + 0.8, front - 0.8, hex(BRICK, 0.7), 'lfbtu')
  f.box('brick', mid + half - 0.01, mid + half, 0, 2.8, back + 0.8, front - 0.8, hex(BRICK, 0.7), 'rfbtu')
  f.face('trim', [[mid - half, 2.76, back + 0.8], [mid + half, 2.76, back + 0.8], [mid + half, 2.76, front - 0.8], [mid - half, 2.76, front - 0.8]], wood)
  // Voussoirs round the arch.
  const r = half
  for (let i = 0; i < 13; i++) {
    const t0 = Math.PI * (1 - i / 13) - 0.02
    const t1 = Math.PI * (1 - (i + 1) / 13) + 0.02
    const at = (t: number, k: number): [number, number] => [mid + Math.cos(t) * k, 2.8 - half + Math.sin(t) * k]
    f.slab('brick', [at(t0, r), at(t1, r), at(t1, r + 0.36), at(t0, r + 0.36)], front, front + 0.07, i % 2 ? hex(BRICK, 1.25) : hex(BRICK, 0.78))
  }
  f.box('trim', a - 0.05, b + 0.05, top - 0.2, top, back, front + 0.08, pale, 'ub')
  f.hip('shingle', a, b, back, front, top, 1.05, slate, { over: 0.8, inset: 1.5, trim: wood, curl: 0.35 })
  const k = 0.7
  f.box('brick', a + k, b - k, 5.6, 6.45, back + k, front - k, brick)
  for (const s of [mid - 0.62, mid + 0.12]) f.window(s, s + 0.5, 6, 6.35, front - k, 0.3, wood, { rows: 1, bar: 0.05 })
  f.hip('shingle', a + k, b - k, back + k, front - k, 6.45, 1.5, slate, { over: 0.5, trim: wood, curl: 0.35 })
  f.round('trim', mid, (back + front) / 2, 7.9, 8.7, 0.07, 0.02, hex(0x5f8a72), 7)
  f.round('trim', mid, (back + front) / 2, 8.1, 8.3, 0.15, 0.1, hex(0x5f8a72), 8)
  f.round('trim', mid, front - 0.9, 2.1, 2.5, 0.15, 0.2, hex(0x1d2120), 6)
  f.round('neon', mid, front - 0.9, 1.92, 2.1, 0.05, 0.13, new THREE.Color(1, 0.72, 0.36), 6)
  site.block(f.plot(a - 0.3, mid - half, back, front), f.y + 5.5)
  site.block(f.plot(mid + half, b + 0.3, back, front), f.y + 5.5)
}

/** A lean-to on timber posts along the yard side of a wing. */
function porch(f: Frame, s0: number, s1: number, d0: number, d1: number, wood: THREE.Color, slate: THREE.Color): void {
  f.face('shingle', [[s1, 2.35, d1], [s1, 2.35, d0], [s0, 3.2, d0], [s0, 3.2, d1]], slate)
  f.face('trim', [[s0, 3.1, d1], [s0, 3.1, d0], [s1, 2.25, d0], [s1, 2.25, d1]], wood.clone().multiplyScalar(0.7))
  f.box('trim', s1 - 0.1, s1 + 0.04, 2.12, 2.36, d0, d1, wood, '')
  const n = Math.round((d1 - d0) / 3.2)
  for (let i = 0; i <= n; i++) {
    const d = d0 + 0.1 + ((d1 - d0 - 0.2) * i) / n
    f.box('trim', s1 - 0.16, s1, -0.2, 2.15, d - 0.08, d + 0.08, wood, 'ut')
  }
}

/** A Roman clock at ten past ten. */
function dial(g: CanvasRenderingContext2D, w: number, h: number): void {
  const r = Math.min(w, h) / 2
  g.translate(w / 2, h / 2)
  g.fillStyle = '#b98a3a'
  g.beginPath()
  g.arc(0, 0, r * 0.98, 0, Math.PI * 2)
  g.fill()
  const face = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 0.9)
  face.addColorStop(0, '#fbf3da')
  face.addColorStop(1, '#ecdcae')
  g.fillStyle = face
  g.beginPath()
  g.arc(0, 0, r * 0.9, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#231d14'
  g.strokeStyle = '#231d14'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `700 ${Math.round(r * 0.21)}px ${SERIF}`
  'XII I II III IIII V VI VII VIII IX X XI'.split(' ').forEach((n, i) => {
    g.save()
    g.rotate((i / 12) * Math.PI * 2)
    g.translate(0, -r * 0.7)
    g.fillText(n, 0, 0)
    g.restore()
  })
  for (let i = 0; i < 60; i++) {
    g.save()
    g.rotate((i / 60) * Math.PI * 2)
    g.fillRect(-r * 0.008, -r * 0.87, r * (i % 5 ? 0.016 : 0.032), r * 0.05)
    g.restore()
  }
  for (const [turn, long, wide] of [[10 / 12 + 1 / 72, 0.42, 0.055], [1 / 6, 0.64, 0.036]]) {
    g.save()
    g.rotate(turn * Math.PI * 2)
    g.beginPath()
    g.moveTo(-r * wide, r * 0.1)
    g.lineTo(-r * wide * 0.6, -r * long)
    g.lineTo(0, -r * (long + 0.07))
    g.lineTo(r * wide * 0.6, -r * long)
    g.lineTo(r * wide, r * 0.1)
    g.fill()
    g.restore()
  }
  g.beginPath()
  g.arc(0, 0, r * 0.06, 0, Math.PI * 2)
  g.fill()
}

/**
 * The flat tower that carries the clock above the Clocktower shops, 3569 to 3581 Mt. Diablo Boulevard.
 * The scan puts its cap at 9.3 m, a little over a metre above the parapet either side.
 */
export function clocktower(site: Site): void {
  const { f } = frontage(site, 283.9, -390, 278.8, -389.15)
  site.pave(299.8, -391.2, 267.9, -385.8)
  const wall = hex(0xb7ab98)
  const white = hex(0xf4f0e6)
  const dark = hex(0x3a3732)
  const [a, b] = [-1.15, 3.05]
  const [back, front] = [-5, -1]
  const peak = 8.75
  f.box('shingle', a, b, 3.4, peak, back, front, wall, '')
  for (const s of [a, b]) f.box('trim', s - 0.14, s + 0.14, 3.3, peak, front - 0.2, front + 0.12, white, 'b')
  f.box('trim', a - 0.2, b + 0.2, 3.2, 3.5, back, front + 0.2, white, '')
  f.box('trim', a - 0.3, b + 0.3, peak, peak + 0.24, back - 0.3, front + 0.35, white, '')
  f.box('trim', a - 0.45, b + 0.45, peak + 0.24, peak + 0.4, back - 0.45, front + 0.5, dark, '')
  f.hip('shingle', a, b, back, front, peak + 0.4, 0.45, dark, { over: 0.3, trim: white, eave: 0.06 })
  const size = 2.75
  const mid = (a + b) / 2
  const low = peak - size - 0.2
  f.box('trim', mid - size / 2 - 0.14, mid + size / 2 + 0.14, low - 0.14, low + size + 0.12, front, front + 0.1, white, 'b')
  write(site, f, mid - size / 2, mid + size / 2, low, low + size, front + 0.12, dial, 1.1, 90)
  write(site, f, mid - 1.75, mid + 1.75, low - 0.98, low - 0.26, front + 0.04, words('CLOCKTOWER', { paper: '#2c2a27', ink: '#e8c883', font: SERIF, rim: '#c9a35a', size: 0.62 }), 0.9)
  f.window(mid - 0.85, mid + 0.85, 3.62, low - 1.12, front, 0.36, white, { cols: 2, rows: 1, floor: 3.3 })
  site.block(f.plot(a, b, back, front), f.y + peak)
}

/** The lookout on the Lafayette Circle corner of La Fiesta Square, set across the corner. Its cap is at 12.1 m in the scan. */
export function fiestaTower(site: Site, top: number): void {
  const w = 3.7
  const { f: g } = frontage(site, 435.9, -383.95, 438.52, -381.33)
  const ochre = hex(0xdfb676)
  const light = hex(0xf2e4c4)
  const y = top - g.y
  const eave = y + 3.75
  g.box('stucco', 0, w, 0, eave, -w, 0, ochre, 'u')
  for (const [s, d, turn] of [[0, 0, 0], [w, 0, Math.PI / 2], [w, -w, Math.PI], [0, -w, -Math.PI / 2]] as const) {
    const h = g.at(s, d, turn)
    for (let i = 0; i < 2; i++) h.window(0.5 + i * 1.45, 1.75 + i * 1.45, y + 1.1, y + 3, 0, 0.2 + i * 0.3, light, { cols: 1, rows: 2, bar: 0.09, floor: y })
    h.box('trim', -0.12, w + 0.12, y + 0.5, y + 0.72, 0, 0.14, light, 'b')
    h.box('trim', 0.2, w - 0.2, y + 3.25, y + 3.45, 0, 0.1, light, 'b')
  }
  g.hip('tile', 0, w, -w, 0, eave, 1.15, hex(0xad7159), { over: 0.55, trim: hex(0x6b4a34) })
  g.round('trim', w / 2, -w / 2, eave + 1.2, eave + 1.9, 0.06, 0.02, hex(0x3a3732), 6)
}

/** Pillar, 3515 Mt. Diablo Boulevard: white brick with one tall glazed arch and square bays beside it. */
export function pillar(site: Site): void {
  const { f, w } = frontage(site, 689.8, -448.75, 659, -448.95)
  const white = hex(0xe4ddcf)
  const dark = hex(0x24211f)
  const top = 7.2
  const arch = { a: w - 14.6, b: w - 9.8, y0: 0, y1: 5.4, arch: true }
  const bays = [
    { a: w - 9.2, b: w - 6.4, y0: 0.3, y1: 3.6 },
    { a: w - 5.9, b: w - 3.1, y0: 0.3, y1: 3.6 },
    { a: w - 17.9, b: w - 15.1, y0: 0.3, y1: 3.6 },
    { a: w - 21.2, b: w - 18.4, y0: 0.3, y1: 3.6 },
    { a: w - 24.5, b: w - 21.7, y0: 0.3, y1: 3.6 },
  ]
  f.wall('brick', rect(0, w, -1.6, top), [arch, ...bays], 0.12, white, 0.42)
  // The front stands taller than the roofs behind it, so its back shows from the plaza.
  f.box('brick', 0, w, 3.6, top, -0.28, 0.12, white, 'fut')
  f.pane(arch.a, arch.b, 0, 5.4, -0.3, 0.3)
  const mid = (arch.a + arch.b) / 2
  for (const s of [mid - 1.2, mid, mid + 1.2]) f.box('trim', s - 0.05, s + 0.05, 0, 5.3, -0.3, -0.2, dark, 'ub')
  for (const y of [2.5, 3]) f.box('trim', arch.a, arch.b, y - 0.05, y + 0.05, -0.3, -0.2, dark, 'b')
  // Raised rings of brick follow the arch.
  for (let i = 0; i < 18; i++) {
    const at = (t: number, k: number): [number, number] => [mid + Math.cos(t) * k, 3 + Math.sin(t) * k]
    const [t0, t1] = [Math.PI * (1 - i / 18), Math.PI * (1 - (i + 1) / 18)]
    f.slab('brick', [at(t0, 2.4), at(t1, 2.4), at(t1, 2.95), at(t0, 2.95)], 0.1, 0.24, hex(0xf0eadd))
  }
  for (const bay of bays) f.window(bay.a, bay.b, bay.y0, bay.y1, -0.3, 0.2 + bay.a * 0.03, dark, { cols: 2, rows: 3, upstairs: false })
  f.box('trim', -0.1, w + 0.1, top - 0.1, top + 0.14, -0.3, 0.3, white)
  f.box('brick', 0, w, top - 0.62, top - 0.3, 0.12, 0.2, hex(0xf0eadd), 'b')
  write(site, f, w - 9, w - 3.6, 4.5, 5.5, 0.15, words('PILLAR', { ink: '#23211f', size: 0.95 }), 0.4)
}

/** Safeway, 3540 Mt. Diablo Boulevard: a tiled entrance tower on the long arcade, seen across its car park. */
export function safeway(site: Site): void {
  const { f, w } = frontage(site, 467.4, -516.5, 477.7, -518.3)
  const cream = hex(0xefe5cd)
  const red = '#c8242b'
  // Corner piers and a deep opening: the way in.
  for (const [a, b] of [[0, 1.5], [w - 1.5, w]]) f.box('stucco', a, b, 0, 5.1, 0, 0.45, cream, 'b')
  f.box('trim', -0.1, w + 0.1, 5.1, 5.4, 0, 0.55, hex(0xf6efdd), 'b')
  f.box('trim', -0.1, w + 0.1, 8.35, 8.55, 0, 0.2, hex(0xf6efdd), 'b')
  write(site, f, 0.7, w - 0.7, 5.95, 7.85, 0.12, words('SAFEWAY', { ink: red, size: 0.86 }), 0.9, 60)
}
