import * as THREE from 'three'
import { Frame, rect } from './kit.ts'
import { SERIF, frontage, hex, words, write, type Site } from './site.ts'
import { hash01 } from './math.ts'

const BRICK = 0xb87a5e
const SLATE = 0x6d5d52

/**
 * The Garrett Building, 3565 Mt. Diablo Boulevard, now Postino. A 1937 storybook court in brick:
 * a gate tower under a two-tier roof, and gabled wings either side of a paved yard.
 * No map carries its outline, so the plan is laid out on the empty lot from photographs.
 */
export function garrett(site: Site): void {
  const y = Math.max(site.ground(329, -398), site.ground(320, -396), site.ground(338, -399))
  const f = new Frame(site.skins, 329, -398.4, -0.985, 0.174, y + 0.04)
  const brick = hex(BRICK)
  const slate = hex(SLATE)
  const wood = hex(0x3b2a20)
  const pale = hex(0xc99a80)
  // The yard, laid in brick, with a low wall and planting along the pavement.
  f.face('brick', [[-10.4, 0.02, 0.4], [10.4, 0.02, 0.4], [10.4, 0.02, -36], [-10.4, 0.02, -36]], hex(0x9c7a66))
  for (const [a, b] of [[-3.9, -1.7], [1.9, 5.2]]) {
    f.box('brick', a, b, -0.6, 0.72, -0.35, 0.05, brick)
    f.box('trim', a - 0.05, b + 0.05, 0.72, 0.82, -0.42, 0.12, pale)
    for (let s = a + 0.35; s < b; s += 0.7) {
      const [x, y0, z] = f.world([s, 0, -0.8])
      site.bush(x, y0, z, 1.1, 1.15 + hash01((s * 40) | 0) * 0.35)
    }
    site.block(f.plot(a, b, -0.4, 0.1), f.y + 0.8)
  }

  // Left wing: a long gable running out to the pavement, its end wall flared at the foot.
  const eave = 3.15
  f.box('brick', -10.4, -4.6, -1.2, eave, -30, 0, brick, 'utf')
  f.wall('brick', [[-10.4, -1.2], [-4.6, -1.2], [-4.6, eave], [-7.5, 6.7], [-10.4, eave]], [{ a: -8.7, b: -6.3, y0: 0.55, y1: 2.95, arch: true }], 0, brick, 0.4)
  f.slab('brick', [[-11, -1.2], [-10.4, -1.2], [-10.4, 2.4]], -0.5, 0.02, brick)
  f.slab('brick', [[-4.6, -1.2], [-4, -1.2], [-4.6, 2.4]], -0.5, 0.02, brick)
  f.window(-8.7, -6.3, 0.55, 2.95, -0.4, 0.22, wood, { cols: 3, rows: 2, upstairs: false, bar: 0.05 })
  f.gable('shingle', -10.4, -4.6, -30, 0, eave, 3.5, slate, { over: 0.5, trim: wood })
  f.round('brick', -7.5, 0.02, 4.4, 4.45, 0.5, 0.5, hex(0x5a3527), 10)
  porch(f, -4.6, -2.5, -28, -3, wood, slate)
  const g = f.at(-4.6, -3, Math.PI / 2)
  for (let i = 0; i < 6; i++) g.window(1.2 + i * 4, 3.4 + i * 4, 0.7, 2.3, 0, 0.3 + i * 0.11, wood, { cols: 3, rows: 2, upstairs: false, bar: 0.05 })
  site.block(f.plot(-10.4, -4.6, -30, 0), f.y + 5)

  // Right wing: lower, set back, with its own gable.
  f.box('brick', 5.2, 10.4, -1.2, 2.8, -30, -5, brick, 'ut')
  f.gable('shingle', 5.2, 10.4, -30, -5, 2.8, 2.7, slate, { over: 0.5, trim: wood, wall: 'brick', wallColor: brick })
  f.window(6.6, 9, 0.7, 2.2, -5, 0.41, wood, { cols: 3, rows: 2, upstairs: false, bar: 0.05 })
  const h = f.at(5.2, -30, -Math.PI / 2)
  for (let i = 0; i < 5; i++) h.window(1.6 + i * 4.6, 3.8 + i * 4.6, 0.7, 2.1, 0, 0.5 + i * 0.13, wood, { cols: 3, rows: 2, upstairs: false, bar: 0.05 })
  site.block(f.plot(5.2, 10.4, -30, -5), f.y + 4.4)

  // The hall across the back, and its chimney.
  f.box('brick', -10.4, 10.4, -1.2, 4.4, -44, -30, brick, 'ut')
  f.gable('shingle', -10.4, 10.4, -44, -30, 4.4, 4.3, slate, { axis: 's', over: 0.6, trim: wood, wall: 'brick', wallColor: brick })
  f.window(-3.4, 3.8, 0.4, 3.1, -30, 0.6, wood, { cols: 6, rows: 3, upstairs: false, bar: 0.05 })
  f.box('brick', 7.2, 8.6, 4, 10.2, -36.4, -35.2, hex(BRICK, 0.85))
  f.box('trim', 7.05, 8.75, 10.2, 10.42, -36.55, -35.05, pale)
  site.block(f.plot(-10.4, 10.4, -44, -30), f.y + 7)

  gateTower(site, f, brick, slate, wood, pale)
  // Ivy on the end wall and the tower foot.
  for (let i = 0; i < 9; i++) {
    const n = hash01(i * 7 + 1)
    const [x, y0, z] = f.world([-10.5 + n * 1.1, i * 0.42, -0.12])
    site.bush(x, y0, z, 0.95 + n * 0.4, 0.8)
  }
  // Cafe tables in the yard under dark green umbrellas.
  for (const [s, d] of [[-0.6, -4.5], [2.7, -6.8], [-0.9, -9.4], [2.9, -12]]) {
    f.round('trim', s, d, 0, 0.72, 0.05, 0.04, wood, 6)
    f.round('trim', s, d, 0.72, 0.76, 0.42, 0.42, hex(0xd9cfba), 10)
    f.round('trim', s, d, 0.76, 2.4, 0.025, 0.025, wood, 5)
    f.round('cloth', s, d, 2.15, 2.6, 1.25, 0.03, hex(0x24443a), 8)
    for (const k of [-0.75, 0.75]) f.box('trim', s + k - 0.2, s + k + 0.2, 0.4, 0.46, d - 0.2, d + 0.2, wood)
  }
  write(site, f, -8.9, -6.1, 3.35, 4.05, 0.04, words('postino', { ink: '#f0e2c6', font: SERIF, size: 0.94 }), 0.9, 130)
  site.pave(339, -400.2, 319, -396.6)
}

/** The arched gate: battered brick sides, a skirt roof, then a smaller roof on top and a finial. */
function gateTower(site: Site, f: Frame, brick: THREE.Color, slate: THREE.Color, wood: THREE.Color, pale: THREE.Color): void {
  const [a, b] = [-1.9, 3.1]
  const [back, front] = [-24, -19]
  const mid = (a + b) / 2
  const batter = 0.45
  const outline: [number, number][] = [[a - batter, -0.8], [b + batter, -0.8], [b, 5.3], [a, 5.3]]
  const gate = { a: mid - 1.35, b: mid + 1.35, y0: 0, y1: 3.3, arch: true }
  f.wall('brick', outline, [gate], front, brick, 0.8)
  const rear = f.at(b, back, Math.PI)
  rear.wall('brick', [[-batter, -0.8], [b - a + batter, -0.8], [b - a, 5.3], [0, 5.3]], [{ a: (b - a) / 2 - 1.35, b: (b - a) / 2 + 1.35, y0: 0, y1: 3.3, arch: true }], 0, brick, 0.8)
  for (const [s0, s1, flip] of [[a - batter, a, false], [b + batter, b, true]] as const) {
    const side: [number, number, number][] = [[s0, -0.8, back], [s0, -0.8, front], [s1, 5.3, front], [s1, 5.3, back]]
    f.face('brick', flip ? side.reverse() : side, brick)
  }
  // Inside of the gateway.
  f.box('brick', mid - 1.35, mid - 1.34, 0, 3.3, back + 0.8, front - 0.8, hex(BRICK, 0.7), 'lfbtu')
  f.box('brick', mid + 1.34, mid + 1.35, 0, 3.3, back + 0.8, front - 0.8, hex(BRICK, 0.7), 'rfbtu')
  f.face('trim', [[mid - 1.35, 3.25, back + 0.8], [mid + 1.35, 3.25, back + 0.8], [mid + 1.35, 3.25, front - 0.8], [mid - 1.35, 3.25, front - 0.8]], wood)
  // Voussoirs round the arch.
  const r = 1.35
  for (let i = 0; i < 13; i++) {
    const t0 = Math.PI * (1 - i / 13) - 0.02
    const t1 = Math.PI * (1 - (i + 1) / 13) + 0.02
    const at = (t: number, k: number): [number, number] => [mid + Math.cos(t) * k, 1.95 + Math.sin(t) * k]
    f.slab('brick', [at(t0, r), at(t1, r), at(t1, r + 0.42), at(t0, r + 0.42)], front, front + 0.07, i % 2 ? hex(BRICK, 1.25) : hex(BRICK, 0.78))
  }
  f.box('trim', a - 0.05, b + 0.05, 5.1, 5.3, back, front + 0.08, pale, 'ub')
  f.hip('shingle', a, b, back, front, 5.3, 2.1, slate, { over: 1, inset: 2.35, trim: wood, curl: 0.35 })
  const k = 1.2
  f.box('brick', a + k, b - k, 7, 8.3, back + k, front - k, brick)
  for (const s of [mid - 0.72, mid + 0.12]) f.window(s, s + 0.6, 7.65, 8.2, front - k, 0.3, wood, { rows: 1, bar: 0.05 })
  f.hip('shingle', a + k, b - k, back + k, front - k, 8.3, 2.3, slate, { over: 0.75, trim: wood, curl: 0.35 })
  f.round('trim', mid, (back + front) / 2, 10.5, 11.6, 0.09, 0.02, hex(0x5f8a72), 7)
  f.round('trim', mid, (back + front) / 2, 10.75, 11, 0.18, 0.1, hex(0x5f8a72), 8)
  f.round('trim', mid, front - 0.9, 2.5, 2.95, 0.16, 0.2, hex(0x1d2120), 6)
  f.round('neon', mid, front - 0.9, 2.3, 2.5, 0.05, 0.13, new THREE.Color(1, 0.72, 0.36), 6)
  site.block(f.plot(a - 0.4, mid - 1.3, back, front), f.y + 7)
  site.block(f.plot(mid + 1.3, b + 0.4, back, front), f.y + 7)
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

/** The flat tower that carries the clock above the Clocktower shops, 3569 to 3581 Mt. Diablo Boulevard. */
export function clocktower(site: Site, top: number): void {
  const { f, w } = frontage(site, 283.9, -390, 278.8, -389.15)
  site.pave(299.8, -391.2, 267.9, -385.8)
  const wall = hex(0xb7ab98)
  const white = hex(0xf4f0e6)
  const dark = hex(0x3a3732)
  const peak = top - f.y + 5.4
  f.box('shingle', 0, w, 3.4, peak, -3, 0.5, wall, '')
  for (const s of [0, w]) f.box('trim', s - 0.16, s + 0.16, 3.3, peak, 0.3, 0.62, white, 'b')
  f.box('trim', -0.2, w + 0.2, 3.2, 3.55, -0.2, 0.7, white, '')
  f.box('trim', -0.35, w + 0.35, peak, peak + 0.3, -3.3, 0.85, white, '')
  f.box('trim', -0.55, w + 0.55, peak + 0.3, peak + 0.5, -3.5, 1.05, dark, '')
  f.hip('shingle', 0, w, -3, 0.5, peak + 0.5, 1.2, dark, { over: 0.4, trim: white, eave: 0.1 })
  const size = 3.7
  const mid = w / 2
  const low = peak - size - 0.55
  f.box('trim', mid - size / 2 - 0.2, mid + size / 2 + 0.2, low - 0.2, low + size + 0.2, 0.5, 0.62, white, 'b')
  write(site, f, mid - size / 2, mid + size / 2, low, low + size, 0.64, dial, 1.1, 72)
  write(site, f, mid - 2.1, mid + 2.1, low - 1.35, low - 0.45, 0.54, words('CLOCKTOWER', { paper: '#2c2a27', ink: '#e8c883', font: SERIF, rim: '#c9a35a', size: 0.62 }), 0.9)
  f.window(mid - 0.95, mid + 0.95, 4.1, Math.max(5.4, low - 1.7), 0.5, 0.36, white, { cols: 2, rows: 2, sill: true, floor: 3.3 })
  site.block(f.plot(0, w, -3, 0.5), f.y + peak)
}

/** The square lookout on the corner of La Fiesta Square, at Lafayette Circle. */
export function fiestaTower(site: Site, top: number): void {
  const { f } = frontage(site, 445.4, -416.1, 433.2, -414)
  const ochre = hex(0xdfb676)
  const light = hex(0xf2e4c4)
  const w = 5
  const g = f.at(7.2, -0.2)
  const y = top - g.y
  g.box('stucco', 0, w, y - 0.6, y + 3.3, -w, 0, ochre, 'u')
  for (const [s, d, turn] of [[0, 0, 0], [w, 0, Math.PI / 2], [w, -w, Math.PI], [0, -w, -Math.PI / 2]] as const) {
    const h = g.at(s, d, turn)
    for (let i = 0; i < 3; i++) h.window(0.65 + i * 1.4, 1.75 + i * 1.4, y + 1, y + 2.6, 0, 0.2 + i * 0.3, light, { cols: 1, rows: 2, bar: 0.09, floor: y })
    h.box('trim', -0.12, w + 0.12, y + 0.45, y + 0.68, 0, 0.14, light, 'b')
    h.box('trim', 0.3, w - 0.3, y + 2.85, y + 3.05, 0, 0.1, light, 'b')
  }
  g.hip('tile', 0, w, -w, 0, y + 3.3, 1.9, hex(0x96573f), { over: 0.8, trim: hex(0x6b4a34) })
  g.round('trim', w / 2, -w / 2, y + 5.3, y + 6.3, 0.07, 0.02, hex(0x3a3732), 6)
}

/** Pillar, 3515 Mt. Diablo Boulevard: white brick with one tall glazed arch and square bays beside it. */
export function pillar(site: Site): void {
  const { f, w } = frontage(site, 689.8, -448.2, 659, -448.5)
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
  f.wall('brick', rect(0, w, -1.6, top), [arch, ...bays], 0.12, white, 0.75)
  f.pane(arch.a, arch.b, 0, 5.4, -0.62, 0.3)
  const mid = (arch.a + arch.b) / 2
  for (const s of [mid - 1.2, mid, mid + 1.2]) f.box('trim', s - 0.05, s + 0.05, 0, 5.3, -0.62, -0.52, dark, 'ub')
  for (const y of [2.5, 3]) f.box('trim', arch.a, arch.b, y - 0.05, y + 0.05, -0.62, -0.52, dark, 'b')
  // Raised rings of brick follow the arch.
  for (let i = 0; i < 18; i++) {
    const at = (t: number, k: number): [number, number] => [mid + Math.cos(t) * k, 3 + Math.sin(t) * k]
    const [t0, t1] = [Math.PI * (1 - i / 18), Math.PI * (1 - (i + 1) / 18)]
    f.slab('brick', [at(t0, 2.4), at(t1, 2.4), at(t1, 2.95), at(t0, 2.95)], 0.1, 0.24, hex(0xf0eadd))
  }
  for (const bay of bays) f.window(bay.a, bay.b, bay.y0, bay.y1, -0.62, 0.2 + bay.a * 0.03, dark, { cols: 2, rows: 3, upstairs: false })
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
