import type { Doors } from '../numbers.ts'
import { UI_FONT } from '../pieces.ts'
import { shorten } from '../streetname.ts'
import { Rank, boxAround, project, type View, type Way } from './chart.ts'
import { INKS, type Kind } from './colors.ts'
import { PIN, dot, mark, shield } from './marks.ts'
import type { Box } from './plan.ts'
import type { Spot } from './spots.ts'
import type { WaterFile } from '../types.ts'

/** Something on the map that can be tapped, in points from the corner of the canvas. */
export interface Hit {
  x0: number
  y0: number
  x1: number
  y1: number
  spot: Spot
}

/** Points to a metre from which the names of each rank of place show. */
const FROM = [0, 0, 0.3, 0.75, 1.25]
const NUMBERS = 2.6
/** Text on a map can be 12 points for house numbers and nothing else. */
const TEXT = 13
const LINE = 15
const CELL = 4

/** A creek, next to the ranks of streets. */
const CREEK = -1
/** A creek goes on after a pipe this long, in metres. */
const PIPE = 45

/** How the name of a street or a creek is written, and from which scale. */
const STREETS: Record<number, { size: number; weight: number; color: string; from: number; apart: number }> = {
  [CREEK]: { size: TEXT, weight: 600, color: INKS.waterName, from: 0.4, apart: 420 },
  [Rank.Trail]: { size: TEXT, weight: 600, color: '#7a4f28', from: 0.4, apart: 460 },
  [Rank.Lane]: { size: TEXT, weight: 600, color: INKS.name, from: 1.4, apart: 340 },
  [Rank.Street]: { size: TEXT, weight: 600, color: INKS.name, from: 0.5, apart: 340 },
  [Rank.Avenue]: { size: TEXT, weight: 700, color: INKS.name, from: 0.18, apart: 360 },
  [Rank.Main]: { size: 14, weight: 700, color: INKS.mainName, from: 0, apart: 380 },
}

const AREAS: [name: string, x: number, z: number][] = [
  ['Happy Valley', -1500, -1420],
  ['Downtown', 330, -330],
  ['Burton Valley', 2250, 1560],
  ['Springhill', 1500, -1720],
  ['Reliez Valley', 2560, -1500],
]

/** The name of the lake goes on the first of these places with room for it. */
const LAKE = { name: 'Lafayette Reservoir', at: [[-1660, 860], [-1250, 640], [-1560, 700], [-1090, 700]] }

/** Streets of one name, end to end. */
interface Chain {
  name: string
  /** As it is written on the map. */
  text: string
  rank: number
  line: number[]
  /** Metres from the start to each point. */
  at: number[]
  box: Box
}

/** What has been written so far, so that nothing lands on anything else. */
class Board {
  private readonly cells: Uint8Array
  private readonly cols: number
  private readonly rows: number

  constructor(w: number, h: number) {
    this.cols = Math.ceil(w / CELL)
    this.rows = Math.ceil(h / CELL)
    this.cells = new Uint8Array(this.cols * this.rows)
  }

  private span(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
    return [Math.max(0, Math.floor(x0 / CELL)), Math.max(0, Math.floor(y0 / CELL)), Math.min(this.cols, Math.ceil(x1 / CELL)), Math.min(this.rows, Math.ceil(y1 / CELL))]
  }

  /** Whether a box is free. The part of it off the canvas does not matter. */
  free(x0: number, y0: number, x1: number, y1: number): boolean {
    const [a, b, c, d] = this.span(x0, y0, x1, y1)
    if (a >= c || b >= d) return false
    for (let j = b; j < d; j++) for (let i = a; i < c; i++) if (this.cells[j * this.cols + i]) return false
    return true
  }

  take(x0: number, y0: number, x1: number, y1: number): void {
    const [a, b, c, d] = this.span(x0, y0, x1, y1)
    for (let j = b; j < d; j++) this.cells.fill(1, j * this.cols + a, j * this.cols + c)
  }
}

interface Letter {
  text: string
  x: number
  y: number
  turn: number
  half: number
}

const font = (weight: number, size: number) => `${weight} ${size}px ${UI_FONT}`

/** The color a place is written in: that of its badge, dark enough to read. */
const WORDS: Record<Kind, string> = {
  eat: '#a3361f',
  shop: '#80500a',
  go: '#1d5590',
  town: '#3d4b72',
  faith: '#574f5e',
  stage: '#73377d',
  out: '#6a4320',
  find: '#00543c',
  do: '#5c4300',
  street: INKS.mainName,
  home: INKS.mainName,
}

/** Writes every name on the map: places with their badges, streets along their curves, house numbers. */
export class Names {
  doors: Doors[] = []
  /** Every street and trail with a name, at the middle of its longest piece. */
  readonly streets: Spot[]
  /** The same for creeks. */
  readonly creeks: Spot[]
  private readonly chains: Chain[]
  private readonly shields: Chain[]
  private readonly widths = new Map<string, number>()

  constructor(ways: Way[], creeks: WaterFile['creeks']) {
    const streets = chain(ways.filter((way) => way.road.n && way.rank <= Rank.Main && STREETS[way.rank]).map(piece))
    const brooks = chain(creeks.filter(({ n }) => n).map(({ n, p }) => ({ name: n, rank: CREEK, line: p.filter((_, k) => k % 4 < 2) })), PIPE)
    this.chains = [...streets, ...brooks]
    this.shields = chain(ways.filter((way) => way.rank === Rank.Freeway).map(piece)).slice(0, 1)
    this.streets = longest(streets).map((one) => {
      const [x, z] = midway(one)
      return { key: `street ${one.name}`, kind: one.rank === Rank.Trail ? 'out' : 'street', icon: one.rank === Rank.Trail ? 'footprints' : 'signpost', rank: 3, name: one.text, x, z }
    })
    this.creeks = longest(brooks).map((one) => {
      const [x, z] = midway(one)
      return { key: `creek ${one.name}`, kind: 'out', icon: 'droplets', rank: 4, name: one.text, word: 'Creek', x, z }
    })
  }

  /** Write on a map that has been painted. Returns what can be tapped. The spots in `pinned` get a name but no badge. */
  write(g: CanvasRenderingContext2D, view: View, spots: Spot[], year: number, pinned: (string | undefined)[] = []): Hit[] {
    const { ratio } = view
    const k = view.scale / ratio
    const [w, h] = [view.w / ratio, view.h / ratio]
    const board = new Board(w, h)
    const box = boxAround(view)
    const hits: Hit[] = []
    const sight = (x: number, z: number): [number, number] => {
      const [sx, sy] = project(view, x, z)
      return [sx / ratio, sy / ratio]
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    g.globalAlpha = 1
    g.setLineDash([])
    g.lineJoin = 'round'
    g.lineCap = 'round'
    g.textBaseline = 'alphabetic'
    const seen = spots.filter(({ x, z }) => x > box.x0 && x < box.x1 && z > box.z0 && z < box.z1).sort((a, b) => a.rank - b.rank || weight(b) - weight(a))
    const some = (wanted: (spot: Spot) => boolean) => {
      for (const spot of seen) if (wanted(spot)) this.spot(g, board, spot, sight(spot.x, spot.z), k, hits, pinned.includes(spot.key))
    }
    const rest = (from: number, to: number) => some(({ key, kind, rank }) => kind !== 'do' && rank >= from && rank <= to && !pinned.includes(key))
    some(({ key }) => pinned.includes(key))
    // The badges of what there is to do go next, whatever the scale.
    some(({ key, kind }) => kind === 'do' && !pinned.includes(key))
    rest(1, 2)
    if (k > 0.1) LAKE.at.some(([x, z]) => this.calm(g, board, LAKE.name, sight(x, z), INKS.waterName, 16))
    if (k < 0.62) for (const [name, x, z] of AREAS) this.calm(g, board, name, sight(x, z), INKS.areaName, 17)
    if (year >= 1957) for (const line of this.shields) this.route(g, board, line, view, box)
    this.along(g, board, view, box, (rank) => rank >= Rank.Avenue)
    rest(3, 3)
    this.along(g, board, view, box, (rank) => rank === CREEK)
    this.along(g, board, view, box, (rank) => rank !== CREEK && rank < Rank.Avenue)
    rest(4, 4)
    if (k > NUMBERS) this.numbers(g, board, box, sight)
    return hits
  }

  private width(g: CanvasRenderingContext2D, text: string, style: string): number {
    const key = `${style}|${text}`
    let width = this.widths.get(key)
    if (width === undefined) {
      g.font = style
      this.widths.set(key, (width = g.measureText(text).width))
    }
    return width
  }

  /** A name over several lines, about as wide as they are many. */
  private wrap(g: CanvasRenderingContext2D, name: string, style: string): { lines: string[]; width: number } {
    const all = this.width(g, name, style)
    const rows = Math.ceil(all / 122)
    if (rows < 2 || !name.includes(' ')) return { lines: [name], width: all }
    const lines: string[] = ['']
    const goal = all / rows
    for (const word of name.split(' ')) {
      const last = lines[lines.length - 1]
      const next = last ? `${last} ${word}` : word
      const over = this.width(g, next, style) - goal
      // Break where it leaves the line closest to its share.
      if (last && lines.length < rows && over > goal - this.width(g, last, style)) lines.push(word)
      else lines[lines.length - 1] = next
    }
    return { lines, width: Math.max(...lines.map((line) => this.width(g, line, style))) }
  }

  private spot(g: CanvasRenderingContext2D, board: Board, spot: Spot, [x, y]: [number, number], k: number, hits: Hit[], pinned: boolean): void {
    const { kind, rank, name } = spot
    const own = kind === 'find' || kind === 'do'
    const named = k >= FROM[rank] || pinned
    if (!named && !own) return
    const size = pinned ? 10 : kind === 'do' ? 24 : rank < 3 ? 21 : 18
    const half = size / 2
    // The pin that stands here is drawn later, on top of everything.
    if (pinned) board.take(x - PIN / 2, y - PIN * 1.4, x + PIN / 2, y)
    else if (!board.free(x - half, y - half, x + half, y + half)) {
      // No room for a badge: a dot says that there is more here.
      if (!board.free(x - 3, y - 3, x + 3, y + 3)) return
      board.take(x - 4, y - 4, x + 4, y + 4)
      dot(g, spot, x, y)
      hits.push({ x0: x - 12, y0: y - 12, x1: x + 12, y1: y + 12, spot })
      return
    }
    board.take(x - half - 1, y - half - 1, x + half + 1, y + half + 1)
    const hit = { x0: x - half - 4, y0: y - half - 4, x1: x + half + 4, y1: y + half + 4, spot }
    hits.push(hit)
    if (named) {
      const style = font(rank < 3 ? 700 : 600, rank < 2 ? 14 : TEXT)
      const { lines, width } = this.wrap(g, name, style)
      const tall = lines.length * LINE
      const gap = 4
      const at: [x: number, y: number, align: CanvasTextAlign][] = [
        [x + half + gap, y - tall / 2, 'left'],
        [x - half - gap - width, y - tall / 2, 'right'],
        [x - width / 2, y + half + 2, 'center'],
        [x - width / 2, y - half - 2 - tall, 'center'],
      ]
      const fit = at.find(([left, top]) => board.free(left, top, left + width, top + tall)) ?? (pinned ? at[2] : undefined)
      if (fit) {
        const [left, top, align] = fit
        board.take(left - 2, top - 1, left + width + 2, top + tall + 1)
        const from = align === 'left' ? left : align === 'right' ? left + width : left + width / 2
        g.font = style
        g.textAlign = align
        this.lines(g, lines, from, top, WORDS[kind])
        hit.x0 = Math.min(hit.x0, left)
        hit.y0 = Math.min(hit.y0, top)
        hit.x1 = Math.max(hit.x1, left + width)
        hit.y1 = Math.max(hit.y1, top + tall)
      }
    }
    if (!pinned) mark(g, spot, x, y, size)
  }

  private lines(g: CanvasRenderingContext2D, lines: string[], x: number, top: number, color: string): void {
    g.strokeStyle = INKS.halo
    g.lineWidth = 3
    lines.forEach((line, i) => g.strokeText(line, x, top + i * LINE + 11.5))
    g.fillStyle = color
    lines.forEach((line, i) => g.fillText(line, x, top + i * LINE + 11.5))
  }

  /** The name of a lake or a part of town. */
  private calm(g: CanvasRenderingContext2D, board: Board, name: string, [x, y]: [number, number], color: string, size: number): boolean {
    const style = font(700, size)
    const { lines, width } = this.wrap(g, name, style)
    const tall = lines.length * LINE * 1.15
    if (!board.free(x - width / 2, y - tall / 2, x + width / 2, y + tall / 2)) return false
    board.take(x - width / 2 - 6, y - tall / 2 - 4, x + width / 2 + 6, y + tall / 2 + 4)
    g.font = style
    g.textAlign = 'center'
    g.strokeStyle = 'rgba(255, 255, 255, 0.6)'
    g.lineWidth = 3
    lines.forEach((line, i) => g.strokeText(line, x, y - tall / 2 + (i + 0.78) * LINE * 1.15))
    g.fillStyle = color
    lines.forEach((line, i) => g.fillText(line, x, y - tall / 2 + (i + 0.78) * LINE * 1.15))
    return true
  }

  private along(g: CanvasRenderingContext2D, board: Board, view: View, box: Box, wanted: (rank: number) => boolean): void {
    const k = view.scale / view.ratio
    const [w, h] = [view.w / view.ratio, view.h / view.ratio]
    const written = new Map<string, [number, number][]>()
    for (const line of this.chains) {
      const { size, weight, color, from, apart } = STREETS[line.rank]
      if (!wanted(line.rank) || k < from || line.box.x0 > box.x1 || line.box.x1 < box.x0 || line.box.z0 > box.z1 || line.box.z1 < box.z0) continue
      const style = font(weight, size)
      const wide = this.width(g, line.text, style)
      const length = line.at[line.at.length - 1]
      // It may stick out a little at the ends.
      const room = length + 26 / k
      if (wide / k > room) continue
      let before = written.get(line.name)
      if (!before) written.set(line.name, (before = []))
      const step = 44 / k
      const tries = Math.floor((room - wide / k) / 2 / step)
      for (let n = 0; n <= tries * 2; n++) {
        const s = length / 2 + (n % 2 ? (n + 1) / 2 : -n / 2) * step
        const [x, y] = spotOn(line, s, view)
        if (x < 0 || y < 0 || x > w || y > h || before.some(([a, b]) => Math.hypot(a - x, b - y) < apart)) continue
        const letters = this.bend(g, line, s, view, style, wide)
        const pad = size * 0.42
        if (!letters || !letters.every((it) => free(board, it, pad))) continue
        for (const it of letters) board.take(it.x - Math.max(it.half, pad) - 1, it.y - pad - 2, it.x + Math.max(it.half, pad) + 1, it.y + pad + 2)
        before.push([x, y])
        g.font = style
        g.textAlign = 'center'
        write(g, letters, line.text, color, size)
      }
    }
  }

  /** Lay the letters of a name along a street, or say that it bends too much there. */
  private bend(g: CanvasRenderingContext2D, line: Chain, s: number, view: View, style: string, wide: number): Letter[] | null {
    const k = view.scale / view.ratio
    const soft = 8 / k
    const [ax, ay] = spotOn(line, s - wide / 2 / k, view)
    const [bx, by] = spotOn(line, s + wide / 2 / k, view)
    // Never upside down; straight up reads from below.
    const back = Math.abs(bx - ax) < 1 ? by > ay : bx < ax
    const letters: Letter[] = []
    let sum = 0
    let last = 0
    let [least, most] = [Infinity, -Infinity]
    for (const text of line.text) {
      const width = this.width(g, text, style)
      const along = (sum + width / 2 - wide / 2) / k
      const at = back ? s - along : s + along
      const [p, q, r] = [spotOn(line, at - soft, view), spotOn(line, at, view), spotOn(line, at + soft, view)]
      let turn = Math.atan2(r[1] - p[1], r[0] - p[0])
      if (back) turn += Math.PI
      if (letters.length) while (Math.abs(turn - last) > Math.PI) turn += turn < last ? Math.PI * 2 : -Math.PI * 2
      if (letters.length && Math.abs(turn - last) > 0.42) return null
      least = Math.min(least, turn)
      most = Math.max(most, turn)
      if (most - least > 1.75) return null
      last = turn
      letters.push({ text, turn, x: (p[0] + 2 * q[0] + r[0]) / 4, y: (p[1] + 2 * q[1] + r[1]) / 4, half: width / 2 })
      sum += width
    }
    return letters
  }

  /** The sign of Highway 24, every so often along it. */
  private route(g: CanvasRenderingContext2D, board: Board, line: Chain, view: View, box: Box): void {
    const k = view.scale / view.ratio
    const [w, h] = [view.w / view.ratio, view.h / view.ratio]
    const length = line.at[line.at.length - 1]
    const step = 60 / k
    const before: [number, number][] = []
    for (let n = 0; n <= Math.floor(length / step); n++) {
      const s = length / 2 + (n % 2 ? (n + 1) / 2 : -n / 2) * step
      const [x, y] = spotOn(line, s, view)
      if (x < 16 || y < 16 || x > w - 16 || y > h - 16 || before.some(([a, b]) => Math.hypot(a - x, b - y) < 480)) continue
      if (box.x0 > line.box.x1 || !board.free(x - 14, y - 14, x + 14, y + 14)) continue
      board.take(x - 16, y - 16, x + 16, y + 16)
      before.push([x, y])
      shield(g, x, y, 27)
    }
  }

  private numbers(g: CanvasRenderingContext2D, board: Board, box: Box, sight: (x: number, z: number) => [number, number]): void {
    const style = font(600, 12)
    g.textAlign = 'center'
    for (const { at } of this.doors) {
      for (let i = 0; i < at.length; i += 3) {
        if (at[i + 1] < box.x0 || at[i + 1] > box.x1 || at[i + 2] < box.z0 || at[i + 2] > box.z1) continue
        const [x, y] = sight(at[i + 1], at[i + 2])
        const text = String(at[i])
        const half = this.width(g, text, style) / 2
        if (!board.free(x - half - 1, y - 6, x + half + 1, y + 6)) continue
        board.take(x - half - 4, y - 7, x + half + 4, y + 7)
        g.font = style
        g.strokeStyle = 'rgba(255, 255, 255, 0.8)'
        g.lineWidth = 2.5
        g.strokeText(text, x, y + 4)
        g.fillStyle = INKS.number
        g.fillText(text, x, y + 4)
      }
    }
  }
}

const weight = (spot: Spot) => (spot.kind === 'do' ? 2 : spot.kind === 'find' ? 1 : 0)

function free(board: Board, { x, y, half }: Letter, pad: number): boolean {
  const reach = Math.max(half, pad)
  return board.free(x - reach, y - pad, x + reach, y + pad)
}

function write(g: CanvasRenderingContext2D, letters: Letter[], name: string, color: string, size: number): void {
  const [first, last] = [letters[0], letters[letters.length - 1]]
  const drop = size * 0.34
  const turn = Math.atan2(last.y - first.y, last.x - first.x)
  // How far the letters stray from a straight line.
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  const stray = letters.length < 3 ? 0 : Math.max(...letters.map(({ x, y }) => Math.abs(-s * (x - first.x) + c * (y - first.y))))
  const pass = (draw: (text: string, x: number, y: number) => void) => {
    g.save()
    if (stray < 1.1) {
      g.translate((first.x + last.x) / 2, (first.y + last.y) / 2)
      g.rotate(turn)
      // The first and last letter are not equally wide.
      draw(name, (first.half - last.half) / -2, drop)
    } else {
      for (const it of letters) {
        g.save()
        g.translate(it.x, it.y)
        g.rotate(it.turn)
        draw(it.text, 0, drop)
        g.restore()
      }
    }
    g.restore()
  }
  g.strokeStyle = INKS.halo
  g.lineWidth = 3
  pass((text, x, y) => g.strokeText(text, x, y))
  g.fillStyle = color
  pass((text, x, y) => g.fillText(text, x, y))
}

/** A place so many metres along a chain, in points on the canvas. Beyond the ends it goes straight on. */
function spotOn({ line, at }: Chain, s: number, view: View): [number, number] {
  let [lo, hi] = [0, at.length - 1]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (at[mid] > s) hi = mid
    else lo = mid
  }
  const t = (s - at[lo]) / Math.max(1e-6, at[hi] - at[lo])
  const [x, y] = project(view, line[lo * 2] + (line[hi * 2] - line[lo * 2]) * t, line[lo * 2 + 1] + (line[hi * 2 + 1] - line[lo * 2 + 1]) * t)
  return [x / view.ratio, y / view.ratio]
}

/** The spot halfway along a chain. */
function midway({ line, at }: Chain): [number, number] {
  const half = at[at.length - 1] / 2
  const k = Math.max(1, at.findIndex((v) => v >= half))
  const t = (half - at[k - 1]) / (at[k] - at[k - 1] || 1)
  return [line[k * 2 - 2] + (line[k * 2] - line[k * 2 - 2]) * t, line[k * 2 - 1] + (line[k * 2 + 1] - line[k * 2 - 1]) * t]
}

/** The longest chain of every name. */
function longest(chains: Chain[]): Chain[] {
  const size = (one: Chain) => one.at[one.at.length - 1]
  const best = new Map<string, Chain>()
  for (const one of chains) if (size(one) > size(best.get(one.name) ?? { ...one, at: [0] })) best.set(one.name, one)
  return [...best.values()]
}

interface Piece {
  name: string
  rank: number
  line: ArrayLike<number>
}

const piece = ({ road, rank, line }: Way): Piece => ({ name: road.n, rank, line })

/** Join pieces of the same name end to end, straight on where there is a choice, over gaps up to so many metres. Long ones first. */
function chain(pieces: Piece[], gap = 1.5): Chain[] {
  const groups = new Map<string, Piece[]>()
  for (const one of pieces) {
    const key = `${one.rank === Rank.Trail ? 'trail ' : ''}${one.name}`
    groups.set(key, [...(groups.get(key) ?? []), one])
  }
  const out: Chain[] = []
  for (const group of groups.values()) {
    const rank = Math.max(...group.map((one) => one.rank))
    const left = group.map((one) => Array.from(one.line)).sort((a, b) => b.length - a.length)
    while (left.length) {
      let line = left.shift()!
      for (let grown = true; grown; ) {
        grown = false
        for (const end of [true, false]) {
          const [x, z] = end ? line.slice(-2) : line
          const [px, pz] = end ? line.slice(-4) : line.slice(2, 4)
          let best = -1
          let fit = -0.2
          left.forEach((other, i) => {
            const n = other.length
            const from = Math.hypot(other[0] - x, other[1] - z) < gap
            if (!from && Math.hypot(other[n - 2] - x, other[n - 1] - z) >= gap) return
            const [qx, qz] = from ? [other[2], other[3]] : [other[n - 4], other[n - 3]]
            const dot = ((x - px) * (qx - x) + (z - pz) * (qz - z)) / (Math.hypot(x - px, z - pz) * Math.hypot(qx - x, qz - z) || 1)
            if (dot > fit) [best, fit] = [i, dot]
          })
          if (best < 0) continue
          let next = left.splice(best, 1)[0]
          const from = Math.hypot(next[0] - x, next[1] - z) < gap
          if (from !== end) next = flip(next)
          line = end ? [...line, ...next.slice(2)] : [...next.slice(0, -2), ...line]
          grown = true
        }
      }
      const at = [0]
      const box = { x0: line[0], z0: line[1], x1: line[0], z1: line[1] }
      for (let k = 2; k < line.length; k += 2) {
        at.push(at[at.length - 1] + Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]))
        box.x0 = Math.min(box.x0, line[k])
        box.x1 = Math.max(box.x1, line[k])
        box.z0 = Math.min(box.z0, line[k + 1])
        box.z1 = Math.max(box.z1, line[k + 1])
      }
      out.push({ name: group[0].name, text: shorten(group[0].name), rank, line, at, box })
    }
  }
  return out.sort((a, b) => b.rank - a.rank || b.at[b.at.length - 1] - a.at[a.at.length - 1])
}

function flip(line: number[]): number[] {
  const out: number[] = []
  for (let k = line.length - 2; k >= 0; k -= 2) out.push(line[k], line[k + 1])
  return out
}
