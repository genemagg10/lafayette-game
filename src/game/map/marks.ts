import { UI_FONT } from '../pieces.ts'
import { INKS, KINDS, glyph } from './colors.ts'
import type { Spot } from './spots.ts'

/** What a badge needs to know. `to` makes it the end of the blue line. */
type Badge = Pick<Spot, 'kind' | 'icon' | 'done'> & { to?: boolean }

function outline(g: CanvasRenderingContext2D, round: boolean, x: number, y: number, size: number): void {
  g.beginPath()
  if (round) g.arc(x, y, size / 2, 0, Math.PI * 2)
  else g.roundRect(x - size / 2, y - size / 2, size, size, size * 0.28)
}

/** The badge of a place: a square like the signs along the road, round for something to do. */
export function mark(g: CanvasRenderingContext2D, spot: Badge, x: number, y: number, size: number): void {
  const color = spot.to ? INKS.route : KINDS[spot.kind].color
  const round = spot.kind === 'do'
  const hollow = spot.kind === 'find' && !spot.done && !spot.to
  outline(g, round, x, y + size * 0.045, size + 1.5)
  g.fillStyle = 'rgba(18, 35, 29, 0.3)'
  g.fill()
  outline(g, round, x, y, size)
  g.fillStyle = hollow ? '#ffffff' : color
  g.fill()
  g.strokeStyle = hollow ? color : '#ffffff'
  g.lineWidth = Math.max(1.3, size * 0.07)
  outline(g, round, x, y, size - g.lineWidth)
  g.stroke()
  const inner = size * 0.62
  g.save()
  g.translate(x - inner / 2, y - inner / 2)
  g.scale(inner / 24, inner / 24)
  g.strokeStyle = hollow ? color : round && !spot.to ? '#12231d' : '#ffffff'
  g.lineWidth = 2.4
  g.stroke(glyph(spot.icon))
  g.restore()
  if (!round || !spot.done || spot.to) return
  // All its stars are in.
  const [cx, cy, r] = [x + size * 0.38, y - size * 0.38, size * 0.27]
  g.beginPath()
  g.arc(cx, cy, r, 0, Math.PI * 2)
  g.fillStyle = INKS.walked
  g.fill()
  g.strokeStyle = '#ffffff'
  g.lineWidth = 1.2
  g.stroke()
  g.beginPath()
  g.moveTo(cx - r * 0.45, cy + r * 0.02)
  g.lineTo(cx - r * 0.1, cy + r * 0.38)
  g.lineTo(cx + r * 0.48, cy - r * 0.34)
  g.lineWidth = 1.6
  g.stroke()
}

/** Something is here, but there is no room for its badge. */
export function dot(g: CanvasRenderingContext2D, { kind, done }: Spot, x: number, y: number): void {
  const hollow = kind === 'find' && !done
  g.beginPath()
  g.arc(x, y, 3.6, 0, Math.PI * 2)
  g.fillStyle = hollow ? '#ffffff' : KINDS[kind].color
  g.fill()
  g.strokeStyle = hollow ? KINDS[kind].color : '#ffffff'
  g.lineWidth = 1.3
  g.stroke()
}

/** Pictures of the bus board by size. Setting a font takes longer than all the rest of the round map. */
const boards = new Map<number, HTMLCanvasElement>()

/** A bus on its way: a green board with the number of its route. */
export function board(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  let made = boards.get(size)
  const side = Math.ceil(size * 1.18) + 6
  if (!made) {
    made = document.createElement('canvas')
    made.width = made.height = side * 3
    const pen = made.getContext('2d')!
    pen.scale(3, 3)
    drawBoard(pen, side / 2, side / 2, size)
    // Until the font is there the number would stay in another one.
    if (document.fonts.check(pen.font)) boards.set(size, made)
  }
  g.drawImage(made, x - side / 2, y - side / 2, side, side)
}

function drawBoard(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const [w, h] = [size * 1.18, size * 0.86]
  const plate = (grow: number) => {
    g.beginPath()
    g.roundRect(x - w / 2 - grow, y - h / 2 - grow, w + grow * 2, h + grow * 2, h * 0.32 + grow)
  }
  plate(2.4)
  g.fillStyle = 'rgba(18, 35, 29, 0.3)'
  g.fill()
  plate(1.6)
  g.fillStyle = '#ffffff'
  g.fill()
  plate(0)
  g.fillStyle = INKS.bus
  g.fill()
  g.fillStyle = '#ffffff'
  g.textAlign = 'center'
  g.font = `800 ${Math.round(size * 0.78)}px ${UI_FONT}`
  g.fillText('6', x, y + size * 0.275)
}

/** The green spade of a California state route. */
export function shield(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const spade = (s: number) => {
    g.beginPath()
    g.moveTo(x, y - 0.5 * s)
    g.quadraticCurveTo(x + 0.2 * s, y - 0.5 * s, x + 0.33 * s, y - 0.4 * s)
    g.quadraticCurveTo(x + 0.34 * s, y - 0.22 * s, x + 0.46 * s, y - 0.03 * s)
    g.quadraticCurveTo(x + 0.58 * s, y + 0.24 * s, x + 0.32 * s, y + 0.37 * s)
    g.quadraticCurveTo(x + 0.1 * s, y + 0.42 * s, x, y + 0.52 * s)
    g.quadraticCurveTo(x - 0.1 * s, y + 0.42 * s, x - 0.32 * s, y + 0.37 * s)
    g.quadraticCurveTo(x - 0.58 * s, y + 0.24 * s, x - 0.46 * s, y - 0.03 * s)
    g.quadraticCurveTo(x - 0.34 * s, y - 0.22 * s, x - 0.33 * s, y - 0.4 * s)
    g.quadraticCurveTo(x - 0.2 * s, y - 0.5 * s, x, y - 0.5 * s)
    g.closePath()
  }
  spade(size + 2.6)
  g.fillStyle = INKS.walked
  g.fill()
  spade(size)
  g.fillStyle = '#ffffff'
  g.fill()
  spade(size - 2.4)
  g.fillStyle = INKS.walked
  g.fill()
  g.fillStyle = '#ffffff'
  g.textAlign = 'center'
  g.font = `800 ${Math.round(size * 0.5)}px ${UI_FONT}`
  g.fillText('24', x, y + size * 0.22)
}

/** The way to go: blue with a white edge. `pt` is one point of the screen in metres. */
export function line(g: CanvasRenderingContext2D, route: number[], pt: number, width: number, dotted = false): void {
  g.beginPath()
  for (let k = 0; k < route.length; k += 2) g.lineTo(route[k], route[k + 1])
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.setLineDash(dotted ? [0, width * 1.7 * pt] : [])
  g.strokeStyle = INKS.routeCasing
  g.lineWidth = (width + 3) * pt
  g.stroke()
  g.strokeStyle = INKS.route
  g.lineWidth = width * pt
  g.stroke()
  g.setLineDash([])
}

/** You are here, and this is the way you face. */
export function arrow(g: CanvasRenderingContext2D, x: number, y: number, turn: number, size: number): void {
  const s = size / 24
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.beginPath()
  g.moveTo(0, -11 * s)
  g.lineTo(8.4 * s, 9 * s)
  g.lineTo(0, 5 * s)
  g.lineTo(-8.4 * s, 9 * s)
  g.closePath()
  g.lineJoin = 'round'
  g.strokeStyle = 'rgba(12, 26, 21, 0.28)'
  g.lineWidth = 7 * s
  g.stroke()
  g.strokeStyle = '#ffffff'
  g.lineWidth = 5 * s
  g.stroke()
  g.fillStyle = INKS.walked
  g.fill()
  g.restore()
}

/** How large a pin is on the big map. */
export const PIN = 36

/** A place somebody chose or is headed for: its badge on a stalk, the tip on the spot. */
export function pin(g: CanvasRenderingContext2D, spot: Badge, x: number, y: number, size: number): void {
  const up = size * 0.86
  g.beginPath()
  g.ellipse(x, y, size * 0.2, size * 0.09, 0, 0, Math.PI * 2)
  g.fillStyle = 'rgba(12, 26, 21, 0.35)'
  g.fill()
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(x - size * 0.2, y - up + size * 0.42)
  g.lineTo(x + size * 0.2, y - up + size * 0.42)
  g.closePath()
  g.lineJoin = 'round'
  g.strokeStyle = g.fillStyle = '#ffffff'
  g.lineWidth = 2
  g.stroke()
  g.fill()
  mark(g, spot, x, y - up, size)
}
