import type { Front } from './facades.ts'
import { hash01 } from './math.ts'
import type { Lettering, Panel } from './skins.ts'

const STYLES: [paper: string, ink: string][] = [
  ['#1f2a2c', '#f4efe2'],
  ['#f3eee0', '#23282b'],
  ['#24443a', '#f1e7c9'],
  ['#6a2622', '#f6ecd9'],
  ['#22344f', '#f2f0ea'],
  ['#efe6d2', '#6a2a20'],
  ['#3a332c', '#e9c77c'],
]
const FACES = ['700 1px Outfit, system-ui, sans-serif', '700 1px Fraunces, Georgia, serif', '600 1px Outfit, system-ui, sans-serif']
/** Pixels to the metre. */
const RES = 84
const TALL = 0.66

/** Shop names, hung on the closest shopfront: a board over the window and a smaller sign out over the pavement. */
export class SignBoard {
  private readonly text: Lettering

  constructor(text: Lettering) {
    this.text = text
  }

  /** A place with no shopfront gets a low sign by its door. */
  add(name: string, x: number, z: number, fronts: Front[], ground: number, toward: { x: number; z: number } | null): void {
    const title = short(name)
    const wide = reach(title)
    let best: Front | null = null
    let bestD = 26
    let at = 0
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
    const pick = title.length * 31 + title.charCodeAt(0) * 7 + title.charCodeAt(title.length - 1)
    const board = this.board(title, wide, pick)
    if (!best) {
      let nx = toward ? toward.x - x : 0
      let nz = toward ? toward.z - z : 1
      const len = Math.hypot(nx, nz) || 1
      nx /= len
      nz /= len
      this.hang(board, x, ground + 1.15, z, nz, -nx, wide, TALL)
      this.hang(board, x - nx * 0.03, ground + 1.15, z - nz * 0.03, -nz, nx, wide, TALL)
      return
    }
    const len = Math.hypot(best.x2 - best.x1, best.z2 - best.z1)
    const ux = (best.x2 - best.x1) / len
    const uz = (best.z2 - best.z1) / len
    best.taken.push([at - wide / 2, at + wide / 2])
    const spot = (s: number, d: number) => [best.x1 + ux * s + best.nx * d, best.z1 + uz * s + best.nz * d]
    const [bx, bz] = spot(at, 0.17)
    this.hang(board, bx, best.signY, bz, ux, uz, wide, TALL)
    if (!best.up || wide > 4.4) return
    // The hanging sign faces along the street, so it reads as you walk.
    const [w, h] = [1.25, 0.8]
    const side = at + wide / 2 + 0.35 < len - 0.1 ? 1 : -1
    const [cx, cz] = spot(at + side * (wide / 2 + 0.3), 0.3 + w / 2)
    const small = this.blade(title, w, h, pick)
    this.hang(small, cx + ux * 0.03, best.signY + 0.95, cz + uz * 0.03, -best.nx, -best.nz, w, h)
    this.hang(small, cx - ux * 0.03, best.signY + 0.95, cz - uz * 0.03, best.nx, best.nz, w, h)
  }

  /** `u` runs left to right for whoever is reading. */
  private hang(panel: Panel, x: number, y: number, z: number, ux: number, uz: number, w: number, h: number): void {
    const c = (s: number, up: number) => [x + ux * s, y + up, z + uz * s]
    this.text.hang(panel, [c(-w / 2, -h / 2), c(w / 2, -h / 2), c(w / 2, h / 2), c(-w / 2, h / 2)])
  }

  private board(title: string, wide: number, pick: number): Panel {
    const [paper, ink] = STYLES[Math.floor(hash01(pick) * STYLES.length) % STYLES.length]
    const face = FACES[pick % FACES.length]
    return this.text.panel(wide * RES, TALL * RES, (g, w, h) => {
      g.fillStyle = paper
      g.fillRect(0, 0, w, h)
      g.strokeStyle = ink
      g.globalAlpha = 0.5
      g.lineWidth = 2
      g.strokeRect(4, 4, w - 8, h - 8)
      g.globalAlpha = 1
      g.fillStyle = ink
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = face.replace('1px', `${Math.round(h * 0.64)}px`)
      g.fillText(title, w / 2, h * 0.54, w - 22)
    })
  }

  private blade(title: string, wide: number, tall: number, pick: number): Panel {
    const [paper, ink] = STYLES[Math.floor(hash01(pick) * STYLES.length) % STYLES.length]
    const face = FACES[pick % FACES.length]
    return this.text.panel(wide * RES, tall * RES, (g, w, h) => {
      g.fillStyle = '#1d2120'
      g.fillRect(0, 0, w, 4)
      const oval = pick % 2 === 0
      g.beginPath()
      if (oval) g.ellipse(w / 2, h / 2 + 3, w / 2 - 2, h / 2 - 5, 0, 0, Math.PI * 2)
      else g.rect(2, 9, w - 4, h - 12)
      g.fillStyle = paper
      g.fill()
      g.strokeStyle = ink
      g.lineWidth = 3
      g.stroke()
      g.fillStyle = ink
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      const words = title.split(' ')
      const lines = words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : words
      const size = lines.length > 1 ? h * 0.27 : h * 0.34
      g.font = face.replace('1px', `${Math.round(size)}px`)
      lines.forEach((line, i) => g.fillText(line, w / 2, h / 2 + 4 + (i - (lines.length - 1) / 2) * size * 1.1, w * 0.78))
    })
  }
}

/** The map gives some places their full legal name. A sign would not. */
function short(name: string): string {
  const head = name.split(/[:(]/)[0].trim()
  if (head.length <= 28) return head
  return head.slice(0, 28).replace(/\s+\S*$/, '')
}

/** Board width in metres. */
function reach(text: string): number {
  return Math.min(6.4, 0.8 + text.length * 0.27)
}

/** Slide along the wall until the board does not cover one that is already up. */
function free(front: Front, s: number, wide: number, len: number): number | null {
  const lo = wide / 2 + 0.2
  const hi = len - wide / 2 - 0.2
  for (let step = 0; step < 16; step++) {
    const at = s + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 1.4
    if (at < lo || at > hi) continue
    if (front.taken.every(([a, b]) => at + wide / 2 < a - 0.15 || at - wide / 2 > b + 0.15)) return at
  }
  return null
}
