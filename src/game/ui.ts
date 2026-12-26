import type { Quality } from './pipeline.ts'
import { isPlaceholderText } from './stories.ts'
import type { Season, StoryPerson, WeatherId } from './types.ts'
import type { KidId } from './kids.ts'
import { ERAS, type EraId } from './eras.ts'
import { icon } from './pieces.ts'
import { Controls } from './controls.ts'

export class Hud {
  debugOpen = false
  onPlay = () => {}
  onTitle = () => {}
  onTravel = (_x: number, _z: number, _name?: string) => {}
  /** The map, on or off. */
  onMap = (_open?: boolean) => {}
  onWeather = (_id: WeatherId | 'auto') => {}
  onSeason = (_season?: Season) => {}
  onHour = (_h: number) => {}
  onTravelKind = (_kind: string) => {}
  private coached = false
  onRate = (_r: number) => {}
  onTeleport = (_id: string) => {}
  onBloom = (_on: boolean) => {}
  onQuality = (_quality: Quality) => {}
  onMute = () => {}
  onKid = (_id: KidId) => {}
  onHoverKid = (_id: KidId | null) => {}
  onPause = () => {}
  onPhoto = () => {}
  onEra = (_id: EraId) => {}
  onTour = () => {}
  onTrain = () => {}

  readonly controls = new Controls()
  private readonly dev: boolean
  private stationTaps = 0
  private stationAt = 0
  private toastUntil = 0
  private cardTimer = 0
  private stampTimer = 0
  private shownPrompt = ''
  private shownSpeed = ''

  constructor() {
    this.dev = new URLSearchParams(location.search).has('debug')
    const devTools = document.getElementById('dev-tools')
    if (devTools) devTools.hidden = !this.dev
    document.getElementById('play')?.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      this.onTitle()
    })
    document.getElementById('cast-go')?.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      this.onPlay()
    })
    document.getElementById('pause-btn')?.addEventListener('click', () => this.onPause())
    document.getElementById('photo-btn')?.addEventListener('click', () => this.onPhoto())
    document.getElementById('card')?.addEventListener('click', () => this.hideCard())
    document.querySelectorAll<HTMLButtonElement>('#cast [data-kid]').forEach((button) => {
      const id = (button.dataset.kid || 'milo') as KidId
      button.addEventListener('click', () => this.onKid(id))
      button.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'touch') return
        this.onHoverKid(id)
      })
      button.addEventListener('pointerleave', () => this.onHoverKid(null))
    })
    document.getElementById('menu-btn')?.addEventListener('click', () => this.toggleMenu())
    document.getElementById('daybook-btn')?.addEventListener('click', () => {
      this.toggleMenu(false)
      this.toggleDebug()
    })
    for (const id of ['controls-btn', 'cast-controls']) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.toggleMenu(false)
        this.controls.toggle(true)
      })
    }
    document.getElementById('wheel-btn')?.addEventListener('click', () => this.toggleWheel())
    document.querySelectorAll<HTMLButtonElement>('#wheel [data-travel]').forEach((button) => {
      button.addEventListener('click', () => this.onTravelKind(button.dataset.travel || 'walk'))
    })
    document.querySelectorAll<HTMLButtonElement>('[data-hour]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll<HTMLButtonElement>('[data-hour]').forEach((other) => other.classList.toggle('on', other === button))
        this.onHour(Number(button.dataset.hour || '14.67'))
      })
    })
    document.getElementById('mute')?.addEventListener('click', () => this.onMute())
    document.getElementById('map-btn')?.addEventListener('click', () => {
      this.toggleMenu(false)
      this.onMap()
    })
    document.getElementById('map-close')?.addEventListener('click', () => this.onMap(false))
    document.getElementById('mini')?.addEventListener('click', () => this.onMap(true))
    document.getElementById('tour')?.addEventListener('click', () => this.onTour())
    document.getElementById('open-travel')?.addEventListener('click', () => this.onMap(true))
    document.querySelectorAll<HTMLButtonElement>('[data-season]').forEach((button) => {
      button.addEventListener('click', () => this.onSeason(button.dataset.season as Season))
    })
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((button) => {
      button.addEventListener('click', () => this.onQuality((button.dataset.quality || 'high') as Quality))
    })
    document.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((other) => other.classList.toggle('on', other === button))
        this.onWeather((button.dataset.weather || 'auto') as WeatherId | 'auto')
      })
    })
    document.querySelectorAll<HTMLButtonElement>('[data-tp]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.tp === 'bart') this.noteStationTap()
        this.onTeleport(button.dataset.tp || 'downtown')
      })
    })
    const time = document.getElementById('time') as HTMLInputElement | null
    const scale = document.getElementById('tscale') as HTMLInputElement | null
    time?.addEventListener('input', () => this.onHour(Number(time.value)))
    scale?.addEventListener('input', () => this.onRate(Number(scale.value)))
    const bloom = document.getElementById('bloom') as HTMLInputElement | null
    bloom?.addEventListener('change', () => this.onBloom(bloom.checked))
    const eras = document.getElementById('era-list')
    if (eras) {
      eras.replaceChildren()
      eras.className = ''
      const dial = document.createElement('div')
      dial.id = 'era-dial'
      const face = document.createElement('div')
      face.className = 'dial-face'
      const hand = document.createElement('div')
      hand.className = 'dial-hand'
      hand.id = 'era-hand'
      const cap = document.createElement('div')
      cap.className = 'dial-cap'
      face.append(hand, cap)
      const step = 360 / ERAS.length
      ERAS.forEach((era, index) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'era-tick'
        button.dataset.era = era.id
        button.style.setProperty('--ang', `${index * step}deg`)
        button.title = era.playable ? era.label : era.note
        if (!era.playable) {
          button.classList.add('locked')
          button.append(icon('lock'))
        }
        const label = document.createElement('span')
        label.textContent = era.short
        button.append(label)
        button.addEventListener('click', () => this.onEra(era.id))
        face.append(button)
      })
      for (let i = 0; i < 12; i++) {
        const mark = document.createElement('span')
        mark.className = 'dial-mark'
        mark.style.setProperty('--ang', `${i * 30}deg`)
        face.append(mark)
      }
      const run = document.createElement('div')
      run.id = 'quail-run'
      run.hidden = true
      const pos = document.createElement('div')
      pos.className = 'quail-pos'
      const quailFace = document.createElement('div')
      quailFace.className = 'quail-face'
      const flip = document.createElement('div')
      flip.className = 'quail-flip'
      const quail = document.createElement('canvas')
      quail.id = 'quail'
      quail.width = 42
      quail.height = 32
      paintQuail(quail)
      flip.append(quail)
      const say = document.createElement('p')
      say.className = 'quail-say'
      say.textContent = 'chi-ca-go'
      say.hidden = true
      quailFace.append(flip, say)
      pos.append(quailFace)
      const prints = document.createElement('div')
      prints.id = 'quail-prints'
      run.append(pos)
      face.append(prints, run)
      dial.append(face)
      eras.append(dial)
    }
    document.getElementById('daybook-close')?.addEventListener('click', () => this.toggleDebug(false))
    document.getElementById('place-card')?.addEventListener('click', () => {
      const name = document.getElementById('place')?.textContent ?? ''
      if (/station/i.test(name)) this.noteStationTap()
    })
    // A tap on the town puts the menu and the ride picker away.
    window.addEventListener('pointerdown', (event) => {
      const on = event.target as Element | null
      if (!on?.closest('#menu-sheet, #menu-btn')) this.toggleMenu(false)
      if (!on?.closest('#wheel, #wheel-btn')) this.toggleWheel(false)
    })
  }

  /** A street walked end to end, or a round share of the town. Shown on a street sign. */
  stamp(name: string): void {
    const el = document.getElementById('street-stamp')
    if (!el) return
    const title = document.createElement('strong')
    title.textContent = name
    el.replaceChildren(title, name.endsWith('%') ? 'of Lafayette walked' : 'Whole street walked')
    el.hidden = false
    el.classList.remove('show')
    void el.offsetWidth
    el.classList.add('show')
    window.clearTimeout(this.stampTimer)
    this.stampTimer = window.setTimeout(() => {
      el.classList.remove('show')
      el.hidden = true
    }, 2600)
  }

  loading(message: string | null): void {
    const el = document.getElementById('loading')
    const msg = document.getElementById('load-msg')
    if (msg && message) msg.textContent = message
    if (el) el.hidden = message == null
  }

  /** How far along the town is, from 0 to 1. `null` once it is up. */
  building(share: number | null): void {
    document.body.classList.toggle('building', share != null)
    if (share != null) document.body.style.setProperty('--built', share.toFixed(3))
  }

  /** Play was pressed early. Say so on the button that was pressed. */
  waiting(): void {
    const go = document.getElementById('cast-go') as HTMLButtonElement | null
    if (!go) return
    go.disabled = true
    go.textContent = 'Opening the street…'
  }

  /** Fade the still picture away from in front of the live one. */
  unveil(): void {
    const poster = document.getElementById('poster')
    poster?.classList.add('gone')
    poster?.addEventListener('transitionend', () => poster.remove())
  }

  openPicker(): void {
    const title = document.getElementById('title')
    if (title) title.hidden = true
    this.showCast('pick')
  }

  beginPlay(): void {
    const title = document.getElementById('title')
    const hud = document.getElementById('hud')
    if (title) title.hidden = true
    if (hud) hud.hidden = false
    const go = document.getElementById('cast-go') as HTMLButtonElement | null
    if (go) go.disabled = false
    this.hideCast()
  }

  showCast(mode: 'pick' | 'pause'): void {
    const cast = document.getElementById('cast')
    const go = document.getElementById('cast-go')
    const kicker = document.getElementById('cast-kicker')
    if (mode === 'pause') this.toggleMenu(false)
    if (cast) {
      cast.hidden = false
      cast.classList.toggle('is-pause', mode === 'pause')
      if (mode === 'pause') cast.scrollTop = 0
    }
    if (go) {
      go.hidden = false
      go.textContent = mode === 'pause' ? 'Keep exploring' : 'Start exploring'
    }
    if (kicker) kicker.textContent = mode === 'pause' ? 'Paused' : 'Who’s exploring today?'
  }

  hideCast(): void {
    const cast = document.getElementById('cast')
    if (cast) cast.hidden = true
  }

  setKid(id: KidId): void {
    document.querySelectorAll<HTMLButtonElement>('#cast [data-kid]').forEach((button) => {
      const on = button.dataset.kid === id
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    const who = document.getElementById('who')
    if (who) who.textContent = id === 'juniper' ? 'Juniper' : 'Milo'
  }

  toggleDebug(force?: boolean): void {
    this.debugOpen = force ?? !this.debugOpen
    const el = document.getElementById('debug')
    if (el) el.hidden = !this.debugOpen
  }

  setHudHidden(hidden: boolean): void {
    const hud = document.getElementById('hud')
    if (hud) hud.hidden = hidden
  }

  setLetterbox(on: boolean): void {
    const el = document.getElementById('letterbox')
    if (el) el.hidden = !on
  }

  setEra(id: EraId, label: string): void {
    const index = Math.max(0, ERAS.findIndex((era) => era.id === id))
    const hand = document.getElementById('era-hand')
    hand?.style.setProperty('--hand', `${index * (360 / ERAS.length)}deg`)
    if (hand) {
      hand.classList.remove('snap')
      void hand.offsetWidth
      hand.classList.add('snap')
    }
    document.querySelectorAll<HTMLButtonElement>('.era-tick').forEach((button) => {
      const on = button.dataset.era === id
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    const face = document.getElementById('era-face')
    if (face) face.textContent = label
    document.getElementById('era-grade')?.classList.toggle('on', id === 'fifties')
  }

  setEraVeil(year: number | null): void {
    const veil = document.getElementById('era-veil')
    const label = document.getElementById('era-year')
    if (label && year != null) label.textContent = String(year)
    veil?.classList.toggle('shut', year != null)
  }

  showStory(card: { kicker: string; title: string; history?: string; line?: string; now?: string; people?: StoryPerson[]; approximate?: boolean }): void {
    const root = document.getElementById('card')
    const kicker = document.getElementById('card-kicker')
    const title = document.getElementById('card-title')
    const history = document.getElementById('card-history')
    const approx = document.getElementById('card-approx')
    const flag = document.getElementById('card-flag')
    const credits = document.getElementById('card-credits')
    const people = document.getElementById('card-people')
    const line = document.getElementById('card-line')
    const now = document.getElementById('card-now')
    const folks = card.people ?? []
    const historyText = card.history ?? ''
    const nowText = card.now ?? ''
    if (kicker) kicker.textContent = card.kicker
    if (title) title.textContent = card.title
    if (history) {
      history.hidden = historyText.length === 0
      history.textContent = historyText
    }
    const placeholder =
      isPlaceholderText(historyText) ||
      isPlaceholderText(nowText) ||
      folks.some((person) => isPlaceholderText(`${person.name} ${person.role} ${person.contribution} ${person.source}`))
    if (flag) flag.hidden = !placeholder
    if (approx) approx.hidden = card.approximate !== true
    if (credits) credits.hidden = folks.length === 0
    if (people) {
      people.replaceChildren()
      for (const person of folks) {
        const item = document.createElement('li')
        const name = document.createElement('span')
        name.className = 'credit-name'
        name.textContent = person.name
        const role = document.createElement('span')
        role.className = 'credit-role'
        role.textContent = person.role
        const contribution = document.createElement('span')
        contribution.className = 'credit-contribution'
        contribution.textContent = person.contribution
        const source = document.createElement('span')
        source.className = 'credit-source'
        source.textContent = person.source
        item.append(name, role, contribution, source)
        people.append(item)
      }
    }
    if (now) {
      now.hidden = nowText.length === 0
      now.textContent = nowText
    }
    if (line) {
      line.hidden = !card.line
      line.textContent = card.line ?? ''
    }
    if (root) root.hidden = false
    const long = historyText.length + nowText.length
    this.cardTimer = folks.length > 0 ? Math.min(34, 12 + folks.length * 3.2) : long > 80 ? 16 : 8.4
  }

  hideCard(): void {
    const card = document.getElementById('card')
    if (card) card.hidden = true
  }

  setUseLabel(label: string | null): void {
    const button = document.getElementById('context-pill')
    if (!button) return
    button.hidden = !label
    if (label) button.textContent = label
  }

  /** Thumb pedals for whatever you are riding. Null hides one. */
  setPedals(go: string | null, slow: string | null): void {
    const fill = (id: string, label: string | null, act: string) => {
      const button = document.getElementById(id)
      if (!button) return
      button.hidden = !label
      if (!label || button.textContent === label) return
      button.textContent = label
      button.dataset.act = act
    }
    fill('gas', go, 'gas')
    fill('brake', slow, slow === 'Down' ? 'down' : 'brake')
  }

  setContext(label: string | null): void {
    const button = document.getElementById('context-btn')
    if (!button) return
    button.hidden = !label
    if (!label || button.textContent === label) return
    button.textContent = label
    button.classList.toggle('long', label.length > 6)
    button.classList.remove('spring')
    void button.offsetWidth
    button.classList.add('spring')
  }

  /** How far up the turbo is, whether it is staying on by itself, and whether there is a horn to ring. */
  setTurbo(share: number, on: boolean, horn: boolean): void {
    const button = document.getElementById('turbo')
    if (button) {
      button.classList.toggle('on', on)
      button.style.setProperty('--full', `${Math.round(share * 100)}%`)
    }
    const beep = document.getElementById('horn')
    if (beep) beep.hidden = !horn
  }

  toggleMenu(force?: boolean): void {
    const sheet = document.getElementById('menu-sheet')
    if (!sheet) return
    sheet.hidden = force == null ? !sheet.hidden : !force
    document.getElementById('menu-btn')?.setAttribute('aria-expanded', String(!sheet.hidden))
  }

  toggleWheel(force?: boolean): void {
    const wheel = document.getElementById('wheel')
    if (!wheel) return
    wheel.hidden = force == null ? !wheel.hidden : !force
  }

  poof(label: string): void {
    this.toast(`${label} appears beside you.`)
  }

  coachLine(touch: boolean): string {
    if (this.coached) return ''
    try {
      if (sessionStorage.getItem('ld-coach') === '1') {
        this.coached = true
        return ''
      }
    } catch {
      /* private mode */
    }
    return touch ? 'Hold to fly' : 'Hold Space to fly'
  }

  noteCoach(): void {
    this.coached = true
    try {
      sessionStorage.setItem('ld-coach', '1')
    } catch {
      /* private mode */
    }
  }

  setPhotoOffer(label: string | null): void {
    const button = document.getElementById('photo-btn') as HTMLButtonElement | null
    if (!button) return
    button.hidden = label == null
    if (label) relabel(button, label)
  }

  setTour(on: boolean): void {
    const el = document.getElementById('tour')
    if (!el) return
    el.classList.toggle('on', on)
    relabel(el, on ? 'End the tour' : 'Tour')
  }

  /** Places that have been found, on the pause sheet. */
  setTravelList(marks: { name: string; x: number; z: number }[]): void {
    const list = document.getElementById('travel-spots')
    if (!list) return
    list.replaceChildren()
    if (marks.length === 0) {
      const empty = document.createElement('li')
      empty.className = 'travel-empty'
      empty.textContent = 'Places you find show up here, and you can jump back to any of them.'
      list.append(empty)
      return
    }
    for (const mark of marks) {
      const li = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'btn wide row'
      button.append(icon('map-pin'), mark.name)
      button.addEventListener('click', () => this.onTravel(mark.x, mark.z, mark.name))
      li.append(button)
      list.append(li)
    }
  }

  showEase(): void {
    const note = document.getElementById('ease-note')
    if (note) note.hidden = false
  }

  waddleQuail(): void {
    const quail = document.getElementById('quail')
    const run = document.getElementById('quail-run')
    const pos = run?.querySelector('.quail-pos') as HTMLElement | null
    const quailFace = run?.querySelector('.quail-face') as HTMLElement | null
    const flip = run?.querySelector('.quail-flip') as HTMLElement | null
    const say = run?.querySelector('.quail-say') as HTMLElement | null
    const prints = document.getElementById('quail-prints')
    const hand = document.getElementById('era-hand')
    if (hand) {
      hand.classList.remove('spin')
      void hand.offsetWidth
      hand.classList.add('spin')
    }
    if (!quail || !run || !pos || !quailFace || !flip || !prints) return
    if (quailFrame) cancelAnimationFrame(quailFrame)
    quailFrame = 0
    prints.replaceChildren()
    run.hidden = false
    quail.classList.add('bob')
    if (say) say.hidden = false
    const hold = new URLSearchParams(location.search).get('egg') === 'quail'
    const place = (ang: number) => {
      pos.style.transform = `rotate(${ang}deg) translateY(-78px) rotate(${-ang}deg)`
      const faceRight = Math.cos((ang * Math.PI) / 180) >= 0
      // Flip the bird only. The call bubble stays in the parent so the words do not mirror.
      flip.style.transform = faceRight ? 'scaleX(1)' : 'scaleX(-1)'
      if (say) say.classList.toggle('face-left', !faceRight)
    }
    const drop = (ang: number, opacity: number) => {
      const dot = document.createElement('span')
      dot.className = 'quail-print'
      dot.style.opacity = String(opacity)
      dot.style.transform = `rotate(${ang}deg) translateY(-78px)`
      prints.append(dot)
      if (!hold) {
        const born = performance.now()
        const fade = () => {
          const t = (performance.now() - born) / 1400
          dot.style.opacity = String(Math.max(0, opacity * (1 - t)))
          if (t < 1) requestAnimationFrame(fade)
          else dot.remove()
        }
        requestAnimationFrame(fade)
      }
    }
    if (hold) {
      place(128)
      drop(108, 0.72)
      drop(90, 0.48)
      drop(72, 0.28)
      drop(54, 0.12)
      run.dataset.held = '1'
      return
    }
    delete run.dataset.held
    const started = performance.now()
    let lastDrop = -1
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / 2800)
      const ang = -24 + t * 250
      place(ang)
      if (t - lastDrop > 0.08) {
        lastDrop = t
        drop(ang - 16, 0.7)
      }
      if (t < 1) quailFrame = requestAnimationFrame(step)
      else {
        quailFrame = 0
        run.hidden = true
        quail.classList.remove('bob')
        if (say) say.hidden = true
        prints.replaceChildren()
      }
    }
    quailFrame = requestAnimationFrame(step)
  }

  /** A few words at the side of the screen, gone in a moment. For rewards and small news. */
  notice(text: string, mark?: string): void {
    const host = document.getElementById('pops')
    if (!host) return
    const el = document.createElement('p')
    el.className = 'notice pop'
    if (mark) el.append(icon(mark))
    el.append(text)
    host.append(el)
    while (host.childElementCount > 3) host.firstElementChild?.remove()
    window.setTimeout(() => el.remove(), 2900)
  }

  toast(text: string, seconds = 5.2): void {
    const el = document.getElementById('toast')
    if (!el) return
    if (text.startsWith('Softened the picture')) {
      if (softToastShown) return
      try {
        if (sessionStorage.getItem('ld-soft-toast') === '1') {
          softToastShown = true
          return
        }
        sessionStorage.setItem('ld-soft-toast', '1')
      } catch {
        /* once this run */
      }
      softToastShown = true
    }
    el.textContent = text
    el.classList.add('show')
    el.classList.remove('hold')
    el.onclick = null
    this.toastUntil = performance.now() + seconds * 1000
  }

  /** Stays up until the click. Used when the picture cannot rebuild itself. */
  holdToast(text: string, onClick: () => void): void {
    const el = document.getElementById('toast')
    if (!el) return
    el.textContent = text
    el.classList.add('show', 'hold')
    this.toastUntil = 0
    el.onclick = () => onClick()
  }

  tickToast(dt: number, holdCard = false): void {
    const toast = document.getElementById('toast')
    if (this.toastUntil > 0 && !toast?.classList.contains('hold') && performance.now() >= this.toastUntil) {
      this.toastUntil = 0
      if (toast) {
        toast.classList.remove('show')
        toast.textContent = ''
      }
    }
    // A story waits under an open menu.
    if (holdCard || this.cardTimer <= 0 || document.getElementById('menu-sheet')?.hidden === false) return
    this.cardTimer -= dt
    if (this.cardTimer <= 0) this.hideCard()
  }

  setMuteLabel(muted: boolean): void {
    const el = document.getElementById('mute')
    if (!el) return
    relabel(el, muted ? 'Sound off' : 'Sound on')
    el.querySelector('use')?.setAttribute('href', muted ? '#i-volume-x' : '#i-volume-2')
  }

  setQualityLabel(quality: Quality): void {
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((button) => {
      button.classList.toggle('on', button.dataset.quality === quality)
    })
  }

  setSeasonLabel(season: 'summer' | 'winter' | 'spring'): void {
    document.querySelectorAll<HTMLButtonElement>('[data-season]').forEach((button) => {
      button.classList.toggle('on', button.dataset.season === season)
    })
  }

  update(state: {
    minutes: number
    weather: string
    place: string
    found: string
    prompt: string
    hint: string
    speed: string
    fps: string
    gems: string
    area: string
    distance: string
    activity: string
  }): void {
    const set = (id: string, text: string) => {
      const el = document.getElementById(id)
      if (el && el.textContent !== text) el.textContent = text
    }
    const h = Math.floor(state.minutes / 60)
    const m = Math.floor(state.minutes % 60)
    const ampm = h >= 12 ? 'PM' : 'AM'
    const hr = h % 12 || 12
    set('clock', `${hr}:${m.toString().padStart(2, '0')} ${ampm}`)
    set('weather', state.weather)
    const parts = state.place.split(' · ')
    set('place', parts[0] || state.place)
    set('area', state.area === parts[0] ? '' : state.area)
    set('era-pill', parts[1] || '')
    set('found', state.found)
    this.setPrompt(state.prompt)
    set('hint', state.hint)
    this.setSpeed(state.speed)
    if (this.dev) set('fps', state.fps)
    this.setGems(state.gems)
    set('distance', state.distance)
    const activity = document.getElementById('activity')
    if (activity) {
      activity.hidden = state.activity.length === 0
      if (!activity.hidden && activity.textContent !== state.activity) activity.textContent = state.activity
    }
  }

  /** "Press E to…" shows the E as a key. */
  private setPrompt(text: string): void {
    if (text === this.shownPrompt) return
    this.shownPrompt = text
    const el = document.getElementById('prompt')
    if (!el) return
    const press = /^Press (\w)\b[ .]*(?:to )?(.*)$/.exec(text)
    if (!press) {
      el.textContent = text
      return
    }
    const key = document.createElement('span')
    key.className = 'key'
    key.textContent = press[1]
    el.replaceChildren(key, press[2].charAt(0).toUpperCase() + press[2].slice(1))
  }

  /** "20 mph · 40 ft up" shows the number large and the rest small. */
  private setSpeed(text: string): void {
    if (text === this.shownSpeed) return
    this.shownSpeed = text
    const el = document.getElementById('speed')
    if (!el) return
    el.hidden = text.length === 0
    const [, number, unit, rest] = /^(\d+) ([^·]+?)(?: · (.*))?$/.exec(text) ?? []
    if (!number) {
      el.textContent = text
      return
    }
    const big = document.createElement('strong')
    big.textContent = number
    const small = document.createElement('span')
    small.textContent = unit
    el.replaceChildren(big, small)
    if (rest) {
      const up = document.createElement('em')
      up.textContent = rest
      el.append(up)
    }
  }

  private setGems(text: string): void {
    const el = document.getElementById('gems')
    const label = el?.querySelector('.t')
    const count = text.replace(/ gems?$/, '')
    if (!el || !label || label.textContent === count) return
    const first = label.textContent === '0'
    label.textContent = count
    if (first) return
    el.classList.remove('spring')
    void el.offsetWidth
    el.classList.add('spring')
  }

  private noteStationTap(): void {
    const now = performance.now()
    if (now - this.stationAt > 4000) this.stationTaps = 0
    this.stationAt = now
    this.stationTaps += 1
    if (this.stationTaps >= 5) {
      this.stationTaps = 0
      this.onTrain()
    }
  }

}

/** Change the words on a button and leave its icon alone. */
function relabel(button: HTMLElement, text: string): void {
  const words = button.querySelector('.t') ?? button
  if (words.textContent !== text) words.textContent = text
}

let softToastShown = false
let quailFrame = 0

function paintQuail(canvas: HTMLCanvasElement): void {
  const g = canvas.getContext('2d')
  if (!g) return
  g.imageSmoothingEnabled = false
  const pix = (x: number, y: number, color: string) => {
    g.fillStyle = color
    g.fillRect(x, y, 1, 1)
  }
  const body = '#8d8f86'
  const belly = '#e4d2b0'
  const ink = '#1c2430'
  const cream = '#f4f1ea'
  // Plump body, facing right. Feet sit on the bottom row.
  for (let y = 14; y <= 24; y++) {
    for (let x = 8; x <= 28; x++) {
      const dx = (x - 18) / 11
      const dy = (y - 19) / 6
      if (dx * dx + dy * dy <= 1) pix(x, y, y > 21 ? belly : body)
    }
  }
  for (let y = 12; y <= 18; y++) {
    for (let x = 24; x <= 32; x++) {
      const dx = (x - 27) / 6
      const dy = (y - 15) / 4
      if (dx * dx + dy * dy <= 1) pix(x, y, body)
    }
  }
  // Black face and a white cheek stripe.
  for (let x = 29; x <= 33; x++) pix(x, 14, ink)
  pix(30, 13, ink)
  pix(31, 13, ink)
  pix(32, 13, ink)
  pix(33, 14, ink)
  pix(34, 15, ink)
  pix(28, 15, cream)
  pix(28, 16, cream)
  pix(29, 15, cream)
  // Beak.
  pix(34, 16, '#c4a574')
  pix(35, 16, '#c4a574')
  pix(35, 17, '#c4a574')
  // Eye.
  pix(31, 14, cream)
  pix(32, 14, ink)
  // Curled black topknot, forward over the beak.
  const plume = [
    [27, 12], [28, 11], [29, 10], [30, 9], [31, 8], [32, 7], [33, 6], [34, 6], [35, 7], [35, 8], [34, 9], [33, 10], [32, 11],
  ]
  for (const [x, y] of plume) pix(x, y, ink)
  pix(31, 8, ink)
  pix(33, 7, ink)
  // Scale flecks on the belly.
  pix(16, 22, ink)
  pix(19, 23, ink)
  pix(22, 22, ink)
  pix(14, 21, '#6e6258')
  // Two feet.
  pix(14, 26, '#c4a574')
  pix(15, 27, '#c4a574')
  pix(16, 27, '#c4a574')
  pix(22, 26, '#c4a574')
  pix(23, 27, '#c4a574')
  pix(24, 27, '#c4a574')
}
