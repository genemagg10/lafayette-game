import * as THREE from 'three'
import { Frame, rect, type P } from './kit.ts'
import { SANS, SERIF, frontage, hex, words, write, type Paint, type Site } from './site.ts'

/** An invented film, so the poster cases by the doors are not empty. */
function poster(title: string[], sky: string, land: string, ink: string): Paint {
  return (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, sky)
    grad.addColorStop(0.7, '#f3c98b')
    g.fillStyle = grad
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#fff1c8'
    g.beginPath()
    g.arc(w * 0.66, h * 0.38, w * 0.15, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = land
    g.beginPath()
    g.moveTo(0, h * 0.72)
    g.lineTo(w * 0.3, h * 0.46)
    g.lineTo(w * 0.52, h * 0.6)
    g.lineTo(w * 0.72, h * 0.5)
    g.lineTo(w, h * 0.68)
    g.lineTo(w, h)
    g.lineTo(0, h)
    g.fill()
    g.fillStyle = ink
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    title.forEach((line, i) => {
      g.font = `700 ${Math.round(h * 0.11)}px ${SANS}`
      g.fillText(line, w / 2, h * (0.78 + i * 0.12), w * 0.9)
    })
  }
}

const CREAM = 0xe8dabc
const RED = 0xa81a22
const WHITE = 0xf4efe2
const NEON = new THREE.Color(1, 0.16, 0.14)
const GOLD = new THREE.Color(1, 0.62, 0.16)

/**
 * The Park, 3519 Golden Gate Way, beside the plaza. Cream walls stepping up to the red
 * fin with its stacked letters, over an angled marquee. Read from photographs; the sizes are estimates.
 */
export function parkTheater(site: Site): void {
  const { f, w } = frontage(site, 647.5, -398.3, 630.7, -396.3)
  site.pave(647.5, -398.3, 630.7, -396.3)
  const deep = -30.6
  const cream = hex(CREAM)
  const red = hex(RED)
  const white = hex(WHITE)
  f.mass('stucco', 0, w, deep, -5, 8.6, hex(CREAM, 0.93), { cap: hex(CREAM, 0.8) })
  // The small shop on the left, under its red dome.
  f.box('stucco', 0, 5, -1.6, 4.9, -5, 0, cream, 'ubf')
  f.wall('stucco', rect(0, 5, -1.6, 4.9), [{ a: 0.8, b: 4.2, y0: 0.45, y1: 2.65 }], 0, cream)
  f.window(0.8, 4.2, 0.45, 2.65, -0.28, 0.31, hex(0x33261f), { cols: 3, upstairs: false })
  f.dome(0.5, 4.5, 2.7, 1.05, 1.25, 0, red)
  f.box('trim', -0.1, 5, 4.8, 5.1, -5, 0.14, red)
  // Three steps up to the fin.
  const steps: [number, number, number, number][] = [
    [5, 14.2, 7.9, 0],
    [8.7, 14.2, 9.7, 0.3],
    [10.2, 13.4, 11.4, 0.62],
  ]
  for (const [a, b, top, d] of steps) {
    f.box('stucco', a, b, 5, top, -5, d, cream, 'u')
    f.box('trim', a - 0.08, b + 0.08, top, top + 0.2, -5, d + 0.1, red)
    f.box('neon', a, b, top + 0.2, top + 0.29, d, d + 0.09, NEON, 'ub')
    for (const s of [a, b]) f.box('neon', s - 0.04, s + 0.04, 5.4, top, d, d + 0.08, NEON, 'ub')
  }
  // Fluting between the marquee and the parapet.
  for (let i = 0; i < 5; i++) f.box('trim', 5.5 + i * 0.62, 5.8 + i * 0.62, 5.5, 7.5, 0, 0.12, white, 'ub')
  for (const s of [9.1, 9.7, 13.75]) f.box('trim', s, s + 0.22, 5.5, 9.3, 0.3, 0.42, red, 'ub')
  f.box('stucco', 14.2, w, -1.6, 5.9, -5, 0, cream, 'ub')
  f.box('trim', 14.2, w + 0.1, 5.8, 6.1, -5, 0.14, red)
  lobby(site, f, cream, white)
  marquee(site, f, red, white)
  fin(site, f, red, white)
  site.block(f.plot(0, 5.6, deep, 0), f.y + 8.6)
  site.block(f.plot(5.6, 14, deep, -3.1), f.y + 8.6)
  site.block(f.plot(14, w, deep, 0), f.y + 8.6)
}

function lobby(site: Site, f: Frame, cream: THREE.Color, white: THREE.Color): void {
  f.wall('stucco', rect(5, 14.2, -1.6, 5), [{ a: 5.8, b: 13.8, y0: 0, y1: 3.5 }], 0, cream, 3.2)
  const pink = hex(0xb98476)
  f.box('trim', 5, 5.8, -0.6, 0.95, 0, 0.1, pink, 'ub')
  f.box('trim', 13.8, 14.2, -0.6, 0.95, 0, 0.1, pink, 'ub')
  f.face('trim', [[5.8, 0.03, 0], [13.8, 0.03, 0], [13.8, 0.03, -3.2], [5.8, 0.03, -3.2]], hex(0xa8695c))
  f.box('stucco', 5.8, 13.8, 0, 3.5, -3.4, -3.2, hex(0xc9a58f), 'bultr')
  for (let i = 0; i < 3; i++) {
    const a = 7.5 + i * 1.65
    f.window(a, a + 1.4, 0.06, 2.35, -3.2, 0.2 + i * 0.27, hex(0x6b1a1c), { cols: 2, upstairs: false })
  }
  f.box('trim', 7.3, 12.4, 2.5, 3.2, -3.2, -3.05, white, 'ub')
  write(site, f, 7.4, 12.3, 2.55, 3.15, -3.03, words('PARK THEATER', { ink: '#8f1a20', font: SERIF, size: 0.72 }), 0.9)
  const films: [number, Paint][] = [
    [5.98, poster(['DIABLO', 'SUNRISE'], '#36558a', '#2b2a3a', '#ffe9bd')],
    [12.62, poster(['RESERVOIR', 'RUN'], '#8a3f3a', '#273b33', '#ffe9bd')],
  ]
  for (const [s, paint] of films) {
    f.box('trim', s - 0.08, s + 1.12, 0.72, 2.42, -3.2, -3.1, hex(0x6b1a1c), 'ub')
    write(site, f, s, s + 1.04, 0.8, 2.34, -3.08, paint, 0.9)
  }
  f.box('trim', 14.75, 16.05, 0.9, 2.75, 0, 0.1, hex(0x6b1a1c), 'ub')
  write(site, f, 14.83, 15.97, 0.98, 2.67, 0.12, poster(['RIM TRAIL', 'RAMBLERS'], '#417a86', '#3d4a2c', '#fff4d6'), 0.9)
}

function marquee(site: Site, f: Frame, red: THREE.Color, white: THREE.Color): void {
  const plan: [number, number][] = [
    [4.7, 0.05],
    [6.1, 2.7],
    [13.3, 2.7],
    [14.7, 0.05],
  ]
  const [y0, y1] = [3.5, 5.25]
  const boards = [['OPEN', 'TONIGHT'], ['NOW PLAYING', 'LAFAYETTE DAYS'], ['ONE TOWN', 'ALL DAY']]
  for (let i = 0; i < 3; i++) {
    const [s0, d0] = plan[i]
    const [s1, d1] = plan[i + 1]
    const len = Math.hypot(s1 - s0, d1 - d0)
    const g = f.at(s0, d0, -Math.atan2(d1 - d0, s1 - s0))
    g.box('trim', 0, len, y0, y1, -0.1, 0, white, 'blrtu')
    g.box('trim', 0, len, y0, y0 + 0.28, 0, 0.08, red, 'b')
    g.box('trim', 0, len, y1 - 0.28, y1, 0, 0.08, red, 'b')
    for (const [y, tube] of [[y0 + 0.06, NEON], [y0 + 0.18, GOLD], [y1 - 0.24, GOLD], [y1 - 0.12, NEON]] as const) g.box('neon', 0.02, len - 0.02, y, y + 0.06, 0.08, 0.14, tube, 'b')
    write(site, g, 0.12, len - 0.12, y0 + 0.32, y1 - 0.32, 0.03, words(boards[i], { ink: i === 1 ? '#17181a' : '#8f1a20', paper: '#fbf6e8', size: 0.78 }), 1)
  }
  const flat = (y: number) => plan.map(([s, d]) => [s, y, d] as P)
  f.face('trim', flat(y1), red)
  f.face('neon', flat(y0).reverse(), new THREE.Color(0.85, 0.62, 0.36))
}

function fin(site: Site, f: Frame, red: THREE.Color, white: THREE.Color): void {
  const [left, right] = [11.35, 12.25]
  const [y0, y1] = [5.3, 14.4]
  const reach = 2.75
  // The top sweeps back to the wall in a quarter circle.
  const g = f.at(right, 0, Math.PI / 2)
  const r = 1.5
  const outline: [number, number][] = [[-reach, y0], [0, y0], [0, y1 - 1.1]]
  for (let i = 0; i <= 6; i++) {
    const t = (Math.PI / 2) * (i / 6)
    outline.push([-reach + r - Math.sin(t) * r + (1 - i / 6) * 0.1, y1 - r + Math.cos(t) * r])
  }
  g.slab('stucco', outline, left - right, 0, red)
  const cells = 4
  const cell = 1.72
  const top = y1 - 1.55
  const faces = [
    { h: g, s0: -reach + 0.28, s1: -0.75 },
    { h: f.at(left, 0, -Math.PI / 2), s0: 0.75, s1: reach - 0.28 },
  ]
  const art = 'PARK'.split('').map((letter) => site.text.panel(150, 140, words(letter, { ink: '#a81a22', paper: '#f7e8c4', font: SERIF, size: 0.92 })))
  for (const { h, s0, s1 } of faces) {
    for (let i = 0; i < cells; i++) {
      const y = top - cell * (i + 1)
      write(site, h, s0, s1, y + 0.1, y + cell - 0.08, 0.05, art[i], 1.2)
      h.box('neon', s0 - 0.04, s1 + 0.04, y + 0.02, y + 0.06, 0.04, 0.09, GOLD, 'b')
    }
    h.box('neon', s0 - 0.17, s0 - 0.08, top - cell * 4 - 0.2, top + 0.2, 0.03, 0.1, NEON, 'b')
    h.box('neon', s1 + 0.08, s1 + 0.17, top - cell * 4 - 0.2, top + 0.2, 0.03, 0.1, NEON, 'b')
  }
  // Tubes up both edges of the fin and round its curved top.
  for (const s of [left + 0.03, right - 0.03]) f.box('neon', s - 0.045, s + 0.045, y0, y1 - r, reach, reach + 0.08, NEON, 'b')
  for (let i = 3; i < outline.length - 1; i++) {
    const [p, q] = [outline[i], outline[i + 1]]
    for (const s of [left + 0.03, right - 0.03]) f.bar('neon', [s, p[1] + 0.03, -p[0]], [s, q[1] + 0.03, -q[0]], 0.09, NEON)
  }
  for (let i = 0; i < 9; i++) f.box('trim', left + 0.08, right - 0.08, y0 + 0.4 + i * 0.8, y0 + 0.75 + i * 0.8, reach, reach + 0.07, i % 2 ? white : red, 'b')
}
