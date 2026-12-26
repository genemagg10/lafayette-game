import { icon } from './pieces.ts'

/** What the player is doing, so the part of the guide they need comes first. */
export type Doing = 'foot' | 'fly' | 'bike' | 'car' | 'heli' | 'bus'
export type Device = 'phone' | 'tablet' | 'desktop' | 'pad'

/**
 * What to press, then what it does. In what to press, `[Space]` is drawn as a key or a button,
 * `[#bike]` as a button with that icon, and the rest as plain words.
 * Keep these true to input.ts, and to Game.simulate and Game.hands.
 */
type Row = [press: string, does: string]
type Guide = Record<Doing | 'always', Row[]>

const PARTS: [Doing | 'always', title: string, icon: string][] = [
  ['foot', 'On foot', 'footprints'],
  ['fly', 'Flying', 'bird'],
  ['bike', 'Bike', 'bike'],
  ['car', 'Car', 'car'],
  ['heli', 'Helicopter', 'helicopter'],
  ['bus', 'Bus', 'map-pin'],
  ['always', 'Any time', 'compass'],
]

const KEYS: Guide = {
  foot: [
    ['[W] [A] [S] [D]', 'Walk. The arrow keys work too.'],
    ['[Shift]', 'Run. Keep holding for turbo.'],
    ['[Space]', 'Jump'],
    ['Hold [Space] or press [F]', 'Take off and fly'],
    ['[E]', 'Hop on or in whatever is beside you'],
  ],
  fly: [
    ['[F]', '**Land.** You glide down and touch down softly, on the ground or a roof.'],
    ['[W] [A] [S] [D]', 'Fly the way you are looking, or bank. Let go to hover.'],
    ['[Space]', 'Climb. This also calls off a landing.'],
    ['[Q] or [Ctrl]', 'Dive. Hit the ground hard for a ground pound.'],
    ['[Shift]', 'Go faster. Keep holding for turbo.'],
  ],
  bike: [
    ['[W] [S]', 'Pedal, brake'],
    ['[A] [D]', 'Steer'],
    ['[Space]', 'Hold, then let go to hop. Steer as you leave the ground to spin.'],
    ['[Shift]', 'Turbo'],
    ['[H]', 'Ring the bell'],
    ['[E]', 'Hop off'],
  ],
  car: [
    ['[W] [S]', 'Go, then brake and reverse'],
    ['[A] [D]', 'Steer'],
    ['[Space]', 'Hold in a bend to drift, then let go for a boost'],
    ['[Shift]', 'Turbo'],
    ['[H]', 'Honk'],
    ['[E]', 'Pull up and hop out'],
  ],
  heli: [
    ['Hold [Q] or [Ctrl]', '**Land.** Come down until you read 0 ft up, on the ground or a roof. Then [E] to hop out.'],
    ['Hold [Space]', 'Take off and climb. Let go to hover.'],
    ['[W] [S]', 'Forward, back'],
    ['[A] [D]', 'Turn'],
    ['[Shift]', 'Turbo'],
  ],
  bus: [
    ['[E]', 'Get on at a stop, ring the bell for the next stop, get off'],
    ['[Shift]', 'Hurry the driver'],
  ],
  always: [
    ['Mouse', 'Look around. Click the town first. The wheel zooms.'],
    ['[Tab] or [1] to [6]', 'Choose how to get around'],
    ['[E]', 'Do what the words on the screen say'],
    ['[C]', 'Change the view'],
    ['[M]', 'Map and directions'],
    ['[G]', 'Things to do'],
    ['[V]', 'Keep the view at a viewpoint'],
    ['[P]', 'Hide everything on the screen, or bring it back'],
    ['[K]', 'These controls'],
    ['[F3]', 'Settings, also in the menu'],
    ['[Esc]', 'Free the mouse, or pause'],
  ],
}

const TOUCH: Guide = {
  foot: [
    ['Left thumb', 'Walk. Push all the way to run.'],
    ['[Jump]', 'Tap to jump'],
    ['Hold [Jump]', 'Take off and fly'],
    ['[#zap Turbo]', 'Tap for a dash while you run. Tap again to stop.'],
    ['[!Hop on]', 'Ride whatever is beside you. The words change with what is there.'],
  ],
  fly: [
    ['Hold [Down]', '**Land.** Keep holding until your feet touch, on the ground or a roof.'],
    ['[#bike] then [Walk]', '**Land softly,** without holding anything'],
    ['Left thumb', 'Fly the way you push. Let go to hover.'],
    ['Hold [Up]', 'Climb'],
    ['[#zap Turbo]', 'Tap to go faster. [Down] ends it.'],
  ],
  bike: [
    ['[Go] [Brake]', 'Pedal, brake'],
    ['Left thumb', 'Steer'],
    ['[Hop]', 'Hold, then let go to hop. Steer as you leave the ground to spin.'],
    ['[#zap Turbo]', 'Tap once and it stays on until you brake'],
    ['[Beep]', 'Ring the bell'],
    ['[!Hop out]', 'Get off'],
  ],
  car: [
    ['[Go] [Brake]', 'Go, then brake and reverse'],
    ['Left thumb', 'Steer'],
    ['[Drift]', 'Hold in a bend, then let go for a boost'],
    ['[#zap Turbo]', 'Tap once and it stays on until you brake'],
    ['[Beep]', 'Honk'],
    ['[!Hop out]', 'Pull up and get out'],
  ],
  heli: [
    ['Hold [Down]', '**Land.** Come down until you read 0 ft up, on the ground or a roof. Then tap [!Hop out].'],
    ['Hold [Up]', 'Take off and climb. Let go to hover.'],
    ['Left thumb', 'Forward, back and turn'],
    ['[#zap Turbo]', 'Tap to fly forward fast. [Down] ends it.'],
  ],
  bus: [
    ['[!Ride the bus]', 'Get on at a stop'],
    ['[!Ring the bell]', 'Get off at the next stop'],
    ['[#zap Turbo]', 'Hurry the driver'],
  ],
  always: [
    ['Right side', 'Drag to look around. Pinch there with two fingers to zoom.'],
    ['[#bike]', 'Choose how to get around'],
    ['Orange button', 'Do what it says'],
    ['Small map', 'Tap for the big map and directions'],
    ['[#star]', 'Things to do'],
    ['[#menu]', 'Pause, settings, sound, and Photo at a viewpoint'],
  ],
}

const PAD: Guide = {
  foot: [
    ['Left stick', 'Walk'],
    ['[RT]', 'Run'],
    ['[LB]', 'Turbo'],
    ['[A]', 'Jump. Hold it to take off and fly.'],
    ['[X]', 'Hop on or in whatever is beside you'],
  ],
  fly: [
    ['Hold [LT]', '**Land.** Keep holding until your feet touch, on the ground or a roof.'],
    ['Left stick', 'Fly the way you push. Let go to hover.'],
    ['Hold [A]', 'Climb'],
    ['[RT]', 'Go faster'],
    ['[LB]', 'Turbo'],
  ],
  bike: [
    ['[RT] [LT]', 'Pedal, brake'],
    ['Left stick', 'Steer'],
    ['[A]', 'Hold, then let go to hop'],
    ['[LB]', 'Turbo'],
    ['[B]', 'Ring the bell'],
    ['[X]', 'Hop off'],
  ],
  car: [
    ['[RT] [LT]', 'Go, then brake and reverse'],
    ['Left stick', 'Steer'],
    ['[A]', 'Hold in a bend to drift, then let go for a boost'],
    ['[LB]', 'Turbo'],
    ['[B]', 'Honk'],
    ['[X]', 'Pull up and hop out'],
  ],
  heli: [
    ['Hold [LT]', '**Land.** Come down until you read 0 ft up, on the ground or a roof. Then [X] to hop out.'],
    ['Hold [A]', 'Take off and climb. Let go to hover.'],
    ['Left stick', 'Forward, back and turn'],
    ['[LB]', 'Turbo'],
  ],
  bus: [
    ['[X]', 'Get on at a stop, ring the bell for the next stop, get off'],
    ['[LB]', 'Hurry the driver'],
  ],
  always: [
    ['Right stick', 'Look around'],
    ['[X]', 'Do what the words on the screen say'],
    ['[Y]', 'Map'],
    ['[RB]', 'Change the view'],
  ],
}

const DEVICES: Record<Device, { name: string; guide: Guide; note: string }> = {
  phone: { name: 'Phone', guide: TOUCH, note: 'Works upright or sideways.' },
  tablet: { name: 'Tablet', guide: TOUCH, note: 'With a keyboard attached, everything under Computer works too.' },
  desktop: { name: 'Computer', guide: KEYS, note: '' },
  pad: { name: 'Gamepad', guide: PAD, note: 'Buttons are named as on an Xbox controller. The menus still need a mouse, keys or a finger.' },
}

const make = (tag: string, className = '', text = ''): HTMLElement => {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text) el.textContent = text
  return el
}

/** Turns `Hold [Space]` into words and drawn keys. */
function spell(text: string, device: Device): (Node | string)[] {
  const finger = device === 'phone' || device === 'tablet'
  return text.split(/(\[[^\]]+\]|\*\*[^*]+\*\*)/).filter(Boolean).map((bit) => {
    if (bit.startsWith('**')) return make('strong', '', bit.slice(2, -2))
    if (!bit.startsWith('[')) return bit
    const [, main, sign, words] = /^\[(!?)(?:#([\w-]+) ?)?(.*)\]$/.exec(bit) ?? []
    const key = make('span', `key${finger ? ' tap' : ''}${main ? ' main' : ''}`)
    if (sign) key.append(icon(sign))
    if (words) key.append(words)
    else if (sign) {
      key.setAttribute('role', 'img')
      key.setAttribute('aria-label', { bike: 'Get around', star: 'Things to do', menu: 'Menu' }[sign] ?? sign)
    }
    return key
  })
}

/** Where the thumbs go. */
function screen(device: Device): HTMLElement {
  const el = make('div', `controls-screen ${device}`)
  const left = make('div', '')
  left.append(make('i'), 'Left thumb moves')
  const right = make('div', '')
  right.append('Right side looks around', make('b', '', 'Buttons'))
  el.append(left, right)
  return el
}

/** The controls, for whatever is being played on. */
export class Controls {
  open = false
  onOpen = () => {}
  /** Asked each time the guide opens. */
  doing: () => Doing | null = () => null
  touch = () => false
  private now: Doing | null = null
  private readonly root = document.getElementById('controls') as HTMLElement
  private readonly tabs = document.getElementById('controls-tabs') as HTMLElement
  private readonly list = document.getElementById('controls-list') as HTMLElement

  constructor() {
    for (const [id, { name }] of Object.entries(DEVICES)) {
      const tab = make('button', 'btn', name) as HTMLButtonElement
      tab.type = 'button'
      tab.dataset.device = id
      tab.addEventListener('click', () => this.show(id as Device))
      this.tabs.append(tab)
    }
    document.getElementById('controls-close')?.addEventListener('click', () => this.toggle(false))
    // A tap beside the sheet puts it away.
    this.root.addEventListener('click', (event) => {
      if (event.target === this.root) this.toggle(false)
    })
  }

  toggle(force = !this.open): void {
    if (force === this.open) return
    this.open = force
    this.root.hidden = !force
    if (!force) return
    this.onOpen()
    this.now = this.doing()
    // An iPad mini is 744 across. The widest phones, opened out, are under 700.
    this.show(!this.touch() ? 'desktop' : Math.min(window.screen.width, window.screen.height) >= 700 ? 'tablet' : 'phone')
  }

  private show(device: Device): void {
    this.tabs.querySelectorAll<HTMLElement>('[data-device]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.device === device)))
    const { guide, note } = DEVICES[device]
    const parts = [...PARTS].sort((a, b) => Number(b[0] === this.now) - Number(a[0] === this.now))
    this.list.replaceChildren()
    // After what matters right now, where the thumbs go.
    const extra: HTMLElement[] = []
    if (guide === TOUCH) extra.push(screen(device))
    if (note) extra.push(make('p', 'controls-note', note))
    for (const [id, title, sign] of parts) {
      const part = make('section', id === this.now ? 'now' : '')
      const head = make('h3')
      head.append(icon(sign), title)
      if (id === this.now) head.append(make('span', '', 'Right now'))
      const rows = make('dl')
      for (const [press, does] of guide[id]) {
        const row = make('div')
        const how = make('dt')
        how.append(...spell(press, device))
        const what = make('dd')
        what.append(...spell(does, device))
        row.append(how, what)
        rows.append(row)
      }
      part.append(head, rows)
      this.list.append(part, ...extra.splice(0))
    }
    this.list.scrollTop = 0
  }
}
