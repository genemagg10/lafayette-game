import './fun.css'
import { KIDS, type KidId } from '../kids.ts'
import { COLORS, type Colors } from './colors.ts'
import { icon } from '../pieces.ts'
import type { Result, Tone } from './types.ts'

export interface Entry {
  id: string
  name: string
  where: string
  pitch: string
  kind: string
  record: string
  next: string
  /** Null when there are no stars to win. */
  stars: number | null
  /** Straight-line metres from here. */
  far: number
  guided: boolean
}

const WAYS: Record<string, [icon: string, text: string]> = { bike: ['bike', 'By bike'], car: ['car', 'By car'], fly: ['bird', 'Flying'], foot: ['footprints', 'On foot'], any: ['map-pin', 'Any ride'] }

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text) el.textContent = text
  return el
}

const stars = (n: number): HTMLElement => {
  const row = make('span', 'fun-stars')
  row.setAttribute('aria-label', `${n} of 3 stars`)
  row.setAttribute('role', 'img')
  for (let i = 0; i < 3; i++) {
    const star = icon('star')
    if (i < n) star.classList.add('won')
    row.append(star)
  }
  return row
}

/** The "Things to do" sheet, and the words that come up while doing them. */
export class Panel {
  open = false
  onOpen = () => {}
  onClose = () => {}
  onGuide = (_id: string) => {}
  onStop = () => {}
  onColor = (_id: string) => {}
  onAgain = () => {}
  private readonly sheet = make('section', 'fun-sheet panel')
  private readonly button = make('button', 'fun-open btn glass')
  private readonly tally = make('span', 'numbers')
  private readonly shoutEl = make('p', 'fun-shout numbers')
  private readonly meterEl = make('div', 'fun-meter')
  private readonly meterBar = make('i', '')
  private readonly meterText = make('span', '')
  private readonly card = make('article', 'fun-result panel')
  private cardFor = 0
  private shoutTimer = 0

  constructor() {
    this.button.type = 'button'
    this.button.id = 'fun-btn'
    this.button.append(icon('star'), make('span', 'fun-name', 'Things to do'), this.tally)
    this.button.addEventListener('click', () => this.toggle())
    document.getElementById('menu-btn')?.before(this.button)
    this.sheet.hidden = true
    this.sheet.setAttribute('role', 'dialog')
    this.sheet.setAttribute('aria-label', 'Things to do')
    this.meterEl.append(this.meterText, make('b', ''))
    this.meterEl.querySelector('b')!.append(this.meterBar)
    this.meterEl.hidden = this.card.hidden = true
    document.body.append(this.sheet, this.shoutEl, this.meterEl, this.card)
    this.card.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('button')) return
      this.hideResult()
    })
  }

  /** The button says what it is until it has been opened once, where there is room, then keeps score. */
  score(won: number, of: number, fresh: boolean): void {
    const text = `${won}/${of}`
    if (this.tally.textContent !== text) this.tally.textContent = text
    this.button.classList.toggle('primary', fresh)
    this.button.classList.toggle('glass', !fresh)
    this.button.setAttribute('aria-label', `Things to do, ${won} of ${of} stars`)
  }

  toggle(force = !this.open): void {
    if (force === this.open) return
    this.open = force
    this.sheet.hidden = !force
    if (force) this.onOpen()
    else this.onClose()
  }

  fill(entries: Entry[], gems: number, kid: KidId, colors: Colors, busy: string | null): void {
    const scroll = this.sheet.scrollTop
    const head = make('header', 'fun-head')
    const title = make('div', '')
    title.append(make('h2', 'heading', 'Things to do'), make('p', 'numbers', `${entries.reduce((sum, item) => sum + (item.stars ?? 0), 0)} of ${entries.filter((item) => item.stars !== null).length * 3} stars · ${gems} gems`))
    const close = make('button', 'btn only-icon')
    close.append(icon('x'))
    close.type = 'button'
    close.setAttribute('aria-label', 'Close')
    close.addEventListener('click', () => this.toggle(false))
    head.append(title, close)
    const list = make('ul', 'fun-list')
    if (busy) {
      const row = make('li', 'fun-now')
      const stop = make('button', 'btn', 'Stop')
      stop.type = 'button'
      stop.addEventListener('click', () => this.onStop())
      row.append(make('strong', '', `${busy} is under way`), stop)
      list.append(row)
    }
    for (const item of entries) {
      const row = make('li', item.guided ? 'guided' : '')
      const top = make('div', 'fun-row')
      top.append(make('h3', '', item.name))
      if (item.stars !== null) top.append(stars(item.stars))
      const far = item.far > 950 ? `${(item.far / 1000).toFixed(1)} km` : `${Math.round(item.far / 10) * 10} m`
      const [sign, how] = WAYS[item.kind]
      const where = make('p', 'fun-where')
      where.append(icon(sign), make('span', '', `${how} · ${item.where} · ${far} away`))
      row.append(top, where, make('p', 'fun-pitch', item.pitch))
      const foot = make('div', 'fun-row')
      const note = [item.record, item.next].filter(Boolean).join('. ').replace(/\.\. /g, '. ')
      const go = make('button', item.guided ? 'btn on' : 'btn', item.guided ? 'Stop guiding' : 'Show me the way')
      go.type = 'button'
      go.addEventListener('click', () => this.onGuide(item.id))
      foot.append(make('p', 'fun-note numbers', note), go)
      row.append(foot)
      list.append(row)
    }
    const shop = make('section', 'fun-colors')
    shop.append(make('h3', '', kid === 'milo' ? 'Milo’s cape' : 'Juniper’s scarf'), make('p', 'fun-pitch', 'Spend gems on a new color.'))
    const row = make('div', 'fun-swatches')
    for (const color of COLORS) {
      const owned = colors.owns(color.id)
      const button = make('button', colors.worn(kid) === color.id ? 'btn on' : 'btn')
      button.type = 'button'
      button.disabled = !owned && gems < color.price
      const dot = make('i', '')
      dot.style.background = `#${(color.hex ?? KIDS[kid].cloth).toString(16).padStart(6, '0')}`
      button.append(dot, make('span', '', color.name), make('small', '', owned ? (colors.worn(kid) === color.id ? 'On' : 'Yours') : `${color.price} gems`))
      button.addEventListener('click', () => this.onColor(color.id))
      row.append(button)
    }
    shop.append(row)
    this.sheet.replaceChildren(head, list, shop)
    this.sheet.scrollTop = scroll
  }

  shout(text: string, tone: Tone): void {
    const el = this.shoutEl
    el.textContent = text
    el.className = 'fun-shout numbers'
    void el.offsetWidth
    el.classList.add(tone, 'show')
    window.clearTimeout(this.shoutTimer)
    this.shoutTimer = window.setTimeout(() => el.classList.remove('show'), 1500)
  }

  meter(value: number | null, label = ''): void {
    this.meterEl.hidden = value === null
    if (value === null) return
    if (this.meterText.textContent !== label) this.meterText.textContent = label
    this.meterBar.style.transform = `scaleX(${value.toFixed(3)})`
    this.meterEl.classList.toggle('hot', value > 0.68)
  }

  /** Something of its own is up and says what to press. */
  get speaking(): boolean {
    return !this.meterEl.hidden || (this.showing && this.card.querySelector('button') !== null)
  }

  result(result: Result, again: string | null): void {
    const { card } = this
    const row = make('div', 'fun-row')
    row.append(make('h3', '', result.title), stars(result.stars))
    const [first, ...rest] = result.lines
    const top = make('p', 'fun-big numbers', first)
    if (result.best) top.append(make('em', '', 'Best yet'))
    card.replaceChildren(row, top, ...rest.map((line) => make('p', 'fun-note numbers', line)))
    if (again) {
      const button = make('button', 'btn primary wide', again)
      button.type = 'button'
      button.addEventListener('click', () => this.onAgain())
      card.append(button)
    }
    card.hidden = false
    this.cardFor = again ? 11 : 6
  }

  get showing(): boolean {
    return !this.card.hidden
  }

  hideResult(): void {
    this.card.hidden = true
    this.cardFor = 0
  }

  update(dt: number): void {
    if (this.cardFor <= 0) return
    this.cardFor -= dt
    if (this.cardFor <= 0) this.hideResult()
  }
}
