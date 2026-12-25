import type { Route, Step, Turn } from '../route.ts'
import { far } from '../units.ts'

/** Close enough to a corner to call it now. */
const NOW = 22

/** Where somebody is along a route. */
export class Progress {
  /** Metres from the start, and metres off the line. */
  along = 0
  off = 0
  /** Seconds spent facing the wrong way. */
  back = 0
  readonly route: Route
  private near = 0

  constructor(route: Route) {
    this.route = route
  }

  get left(): number {
    return Math.max(0, this.route.length - this.along)
  }

  get seconds(): number {
    return this.route.seconds * (this.left / (this.route.length || 1))
  }

  /** The next thing to do, and how far it is. */
  get next(): { step: Step; dist: number } {
    const { steps } = this.route
    const step = steps.find((one) => one.turn !== 'start' && one.at > this.along + 5) ?? steps[steps.length - 1]
    return { step, dist: Math.max(0, step.at - this.along) }
  }

  move(x: number, z: number, heading?: number, dt = 0): void {
    const { points, at } = this.route
    const search = (from: number, to: number): boolean => {
      let best = Infinity
      for (let k = Math.max(1, from); k <= Math.min(at.length - 1, to); k++) {
        const [ax, az, bx, bz] = [points[k * 2 - 2], points[k * 2 - 1], points[k * 2], points[k * 2 + 1]]
        const [dx, dz] = [bx - ax, bz - az]
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z)
        if (d >= best) continue
        best = d
        this.near = k
        this.along = at[k - 1] + (at[k] - at[k - 1]) * t
      }
      this.off = best
      return best < 30
    }
    // Close to where it last was, so that a street used twice does not skip ahead.
    if (!search(this.near - 4, this.near + 24)) search(1, at.length - 1)
    if (heading === undefined) return
    const k = this.near * 2
    const [dx, dz] = [points[k] - points[k - 2], points[k + 1] - points[k - 1]]
    const wrong = Math.sin(heading) * dx - Math.cos(heading) * dz < -0.6 * Math.hypot(dx, dz)
    this.back = wrong ? this.back + dt : 0
  }
}

/** One stroke for each way to turn, on a 24 by 24 grid. Left turns are the same, mirrored. */
const ARROWS: Record<string, string> = {
  ahead: 'M12 21V4M5.5 10.5 12 4l6.5 6.5',
  slight: 'M8 21v-5.2c0-1.8.7-3.5 2-4.8L18.5 4M11 4h7.5v7.5',
  turn: 'M6 21v-8a4 4 0 0 1 4-4h10M14 3l6 6-6 6',
  sharp: 'M6 21V7.5a2.5 2.5 0 0 1 4.3-1.8L19 14.5M19.5 7v8h-8',
  back: 'M6 21V9a5 5 0 0 1 10 0v8M11 12.5l5 5 5-5',
  park: 'M8 21V4h5.5a5 5 0 0 1 0 10H8',
  arrive: 'M12 21s-7-6-7-11.2A7 7 0 0 1 12 3a7 7 0 0 1 7 6.8C19 15 12 21 12 21ZM12 12.2a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8Z',
}

/** The arrow for a turn, for the page. */
export function turnArrow(turn: Turn): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon turn-arrow')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  const shape = turn === 'start' ? 'ahead' : /^slight/.test(turn) ? 'slight' : /^sharp/.test(turn) ? 'sharp' : turn === 'left' || turn === 'right' ? 'turn' : turn
  path.setAttribute('d', ARROWS[shape])
  // People drive on the right here, so a U-turn goes left.
  if (/left$|^back$/.test(turn)) path.setAttribute('transform', 'matrix(-1 0 0 1 24 0)')
  svg.append(path)
  return svg
}

/** "4 min", or "35 sec" for a short hop. */
export function minutes(seconds: number): string {
  // The number and its unit stay on one line.
  return seconds < 57 ? `${Math.max(5, Math.round(seconds / 5) * 5)}\u00a0sec` : `${Math.round(seconds / 60)}\u00a0min`
}

/** The green sign that says what to do next. */
export class TurnSign {
  /** Tapped. */
  onTap = () => {}
  /** A corner is coming up. */
  onNear = () => {}
  private readonly root: HTMLElement
  private readonly arrow = document.createElement('span')
  private readonly dist = document.createElement('strong')
  private readonly onto = document.createElement('span')
  private shown = ''
  private warned: Step | null = null

  constructor(root: HTMLElement) {
    this.root = root
    this.arrow.className = 'turn-mark'
    this.dist.className = 'turn-far numbers'
    this.onto.className = 'turn-onto'
    const words = document.createElement('span')
    words.className = 'turn-words'
    words.append(this.dist, this.onto)
    root.replaceChildren(this.arrow, words)
    root.addEventListener('click', () => this.onTap())
  }

  /** On the ground: the next corner. */
  follow(progress: Progress, speed: number): void {
    const { step, dist } = progress.next
    this.arrow.style.transform = ''
    if (progress.back > 1.2 && progress.left > 25) {
      this.show('back', 'Turn around', step.onto)
      return
    }
    const close = dist < NOW
    this.show(step.turn, close && step.turn !== 'arrive' ? 'Now' : far(dist), step.onto)
    if (step !== this.warned && dist < Math.max(45, speed * 4.5)) {
      this.warned = step
      if (step.turn !== 'arrive') this.onNear()
    }
  }

  /** In the air: straight there, the arrow turned to where it is. */
  point(dist: number, name: string, angle: number): void {
    this.show('ahead', far(dist), name)
    this.arrow.style.transform = `rotate(${Math.round((angle * 180) / Math.PI / 3) * 3}deg)`
  }

  hide(): void {
    if (this.shown === '') return
    this.shown = ''
    this.warned = null
    this.root.hidden = true
    document.body.classList.remove('guided')
  }

  private show(turn: Turn, dist: string, onto: string): void {
    const text = `${turn}|${dist}|${onto}`
    if (text === this.shown) return
    const [before] = this.shown.split('|')
    this.shown = text
    if (this.root.hidden) {
      this.root.hidden = false
      document.body.classList.add('guided')
    }
    if (before !== turn) this.arrow.replaceChildren(turnArrow(turn))
    this.dist.textContent = dist
    this.onto.textContent = onto
  }
}
