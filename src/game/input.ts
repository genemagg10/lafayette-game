export class Input {
  moveX = 0
  moveY = 0
  throttle = 0
  steer = 0
  sprint = false
  /** Held on a keyboard or a pad. On touch one tap keeps it on until the brake or another tap. */
  turbo = false
  /** The touch button is on. It also holds the gas down. */
  cruise = false
  private turboHeld = false
  handbrake = false
  ascend = 0
  lookX = 0
  lookY = 0
  zoom = 0
  jumpEdge = false
  flyEdge = false
  useEdge = false
  hornEdge = false
  mapEdge = false
  camEdge = false
  debugEdge = false
  hudEdge = false
  pauseEdge = false
  confirmEdge = false
  photoEdge = false
  flyHoldEdge = false
  wheelEdge = false
  controlsEdge = false
  /** One-shot travel pick: walk, bike, car, heli, fly, drone. */
  travel = ''
  usingTouch = false
  pointerLocked = false
  /** Title and pause keep the pointer free so the cast can be clicked. */
  allowLock = false
  /** Play shows the on-screen controls. Title, loading, and pause keep them off. */
  private touchWanted = false
  private touchRoot: HTMLElement | null = null

  private keys = new Set<string>()
  private jumpHeld = false
  private flyHeld = false
  private useHeld = false
  private hornHeld = false
  private mapHeld = false
  private camHeld = false
  private debugHeld = false
  private hudHeld = false
  private pauseHeld = false
  private confirmHeld = false
  private photoHeld = false
  private wheelHeld = false
  private controlsHeld = false
  private spaceDownAt = 0
  private flyHoldSent = false
  private stickId = -1
  private stick: HTMLElement | null = null
  private knob: HTMLElement | null = null
  private readonly stickAt = { x: 0, y: 0 }
  private stickX = 0
  private stickY = 0
  private btn = new Set<string>()

  private view: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.view = canvas
    const typing = (e: Event) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA'
    }
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return
      this.usingTouch = false
      this.applyTouch()
      this.keys.add(e.code)
      const pick = ({ Digit1: 'walk', Digit2: 'bike', Digit3: 'car', Digit4: 'heli', Digit5: 'fly', Digit6: 'drone' } as Record<string, string>)[e.code]
      if (pick && !e.repeat) this.queuedTravel = pick
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault()
    })
    window.addEventListener('keyup', (e) => this.keys.delete(e.code))
    window.addEventListener('blur', () => this.keys.clear())
    this.bindView(canvas)
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.view
    })
    window.addEventListener('mousemove', (e) => {
      if (this.pointerLocked || e.buttons === 2) {
        this.lookX += e.movementX
        this.lookY += e.movementY
      }
    })
    window.addEventListener('wheel', (e) => {
      this.zoom += e.deltaY
    }, { passive: true })

    this.stick = document.getElementById('stick')
    this.knob = document.getElementById('knob')
    this.touchRoot = document.getElementById('touch')
    if (matchMedia('(pointer: coarse)').matches) this.usingTouch = true
    this.bindFingers()
    this.applyTouch()

    document.querySelectorAll<HTMLButtonElement>('#touch [data-act]').forEach((button) => {
      // The label and the action change with the ride, so read the action at the press.
      let held = ''
      const down = (e: Event) => {
        held = button.dataset.act || ''
        this.btn.add(held)
        e.preventDefault()
      }
      const up = () => this.btn.delete(held)
      button.addEventListener('pointerdown', down)
      button.addEventListener('pointerup', up)
      button.addEventListener('pointercancel', up)
      button.addEventListener('pointerleave', up)
    })
  }

  /**
   * Left half walks, right half looks, and two fingers on the right zoom.
   * The stick comes to wherever the thumb lands, so nobody has to look down for it.
   */
  private bindFingers(): void {
    const looks = new Map<number, { x: number; y: number }>()
    let spread = 0
    const gap = () => {
      const [a, b] = [...looks.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return
      this.usingTouch = true
      this.applyTouch()
      const target = e.target as HTMLElement
      const onScene = target === this.view || (this.touchRoot?.contains(target) && !target.closest('button'))
      if (!this.touchWanted || !onScene) return
      if (e.clientX < window.innerWidth * 0.45 && this.stickId < 0) {
        this.stickId = e.pointerId
        this.plantStick(e.clientX, e.clientY)
      } else {
        looks.set(e.pointerId, { x: e.clientX, y: e.clientY })
        spread = gap()
      }
    })
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickId) {
        this.moveStick(e.clientX, e.clientY)
        return
      }
      const last = looks.get(e.pointerId)
      if (!last) return
      if (looks.size === 1) {
        this.lookX += e.clientX - last.x
        this.lookY += e.clientY - last.y
      }
      last.x = e.clientX
      last.y = e.clientY
      if (looks.size === 2) {
        const now = gap()
        this.zoom += (spread - now) * 4
        spread = now
      }
    })
    const lift = (e: PointerEvent) => {
      looks.delete(e.pointerId)
      if (e.pointerId === this.stickId) this.releaseStick()
    }
    window.addEventListener('pointerup', lift)
    window.addEventListener('pointercancel', lift)
    // A call or the app switcher can take the finger away without telling the page.
    document.addEventListener('visibilitychange', () => {
      looks.clear()
      this.releaseStick()
      this.btn.clear()
    })
  }

  /** The picture swaps the canvas node after a device loss. Listen on the new one. */
  retarget(canvas: HTMLCanvasElement): void {
    this.view = canvas
    this.bindView(canvas)
  }

  private bindView(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('click', () => {
      if (this.usingTouch || !this.allowLock) return
      if (navigator.webdriver) return
      const lock = canvas.requestPointerLock?.()
      if (lock && typeof (lock as Promise<void>).catch === 'function') void (lock as Promise<void>).catch(() => {})
    })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  private releaseStick(): void {
    this.stickId = -1
    this.stickX = 0
    this.stickY = 0
    if (this.stick) {
      this.stick.style.left = ''
      this.stick.style.top = ''
      this.stick.style.bottom = ''
      this.stick.classList.remove('held')
    }
    if (this.knob) this.knob.style.transform = 'translate(-50%, -50%)'
  }

  private plantStick(x: number, y: number): void {
    const stick = this.stick
    if (!stick) return
    const half = stick.offsetWidth / 2
    this.stickAt.x = Math.max(half + 6, x)
    this.stickAt.y = Math.min(window.innerHeight - half - 6, Math.max(half + 6, y))
    stick.style.left = `${this.stickAt.x - half}px`
    stick.style.top = `${this.stickAt.y - half}px`
    stick.style.bottom = 'auto'
    stick.classList.add('held')
    this.moveStick(x, y)
  }

  private moveStick(x: number, y: number): void {
    const max = (this.stick?.offsetWidth ?? 110) * 0.4
    let dx = x - this.stickAt.x
    let dy = y - this.stickAt.y
    const len = Math.hypot(dx, dy)
    if (len > max) {
      dx = (dx / len) * max
      dy = (dy / len) * max
    }
    // The middle is dead, so a resting thumb does not creep.
    const pull = Math.min(1, len / max)
    const live = pull < 0.12 ? 0 : (pull - 0.12) / 0.88 / pull
    this.stickX = (dx / max) * live
    this.stickY = (dy / max) * live
    if (this.knob) this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`
  }

  /** The use key, or the pill, is down. */
  get using(): boolean {
    return this.useHeld
  }

  private down(code: string): boolean {
    return this.keys.has(code)
  }

  private edge(held: boolean, code: boolean): boolean {
    return code && !held
  }

  update(): void {
    const pad = navigator.getGamepads?.()[0] ?? null
    const ax = (i: number) => (pad && Math.abs(pad.axes[i] || 0) > 0.18 ? pad.axes[i] : 0)
    const btn = (i: number) => (pad ? (pad.buttons[i]?.pressed ?? false) : false)
    const trigger = (i: number) => (pad ? (pad.buttons[i]?.value ?? 0) : 0)

    let mx = 0
    let my = 0
    if (this.down('KeyA') || this.down('ArrowLeft')) mx -= 1
    if (this.down('KeyD') || this.down('ArrowRight')) mx += 1
    if (this.down('KeyW') || this.down('ArrowUp')) my += 1
    if (this.down('KeyS') || this.down('ArrowDown')) my -= 1
    mx += this.stickX + ax(0)
    my += -this.stickY - ax(1)
    const mag = Math.hypot(mx, my)
    if (mag > 1) {
      mx /= mag
      my /= mag
    }
    // A thumb is never quite straight. Small slips steer less.
    if (this.stickId >= 0) this.steer = Math.sign(mx) * Math.abs(mx) ** 1.45
    else this.steer = Math.max(-1, Math.min(1, mx))
    this.moveX = mx
    this.moveY = my
    this.throttle = Math.max(-1, Math.min(1, my))
    const rt = trigger(7)
    const lt = trigger(6)
    if (this.btn.has('gas')) this.throttle = 1
    if (this.btn.has('brake')) this.throttle = -1
    if (rt > 0.05) this.throttle = Math.max(this.throttle, rt)
    if (lt > 0.05) this.throttle = Math.min(this.throttle, -lt)

    const deflected = Math.hypot(this.stickX, this.stickY) > 0.93
    const turboNow = this.btn.has('turbo')
    if (this.edge(this.turboHeld, turboNow)) this.cruise = !this.cruise
    this.turboHeld = turboNow
    if (this.btn.has('brake') || this.btn.has('down') || !this.usingTouch) this.cruise = false
    this.turbo = this.down('ShiftLeft') || this.down('ShiftRight') || btn(10) || btn(4) || this.cruise
    this.sprint = this.turbo || btn(7) || deflected
    this.handbrake = this.down('Space') || btn(0) || this.btn.has('jump')
    let ascend = 0
    if (this.down('Space') || btn(0) || this.btn.has('jump')) ascend += 1
    // Q as well, because Ctrl and W together close the tab on Windows and Linux.
    if (this.down('KeyQ') || this.down('ControlLeft') || this.down('ControlRight') || btn(6) || this.btn.has('down')) ascend -= 1
    this.ascend = Math.max(-1, Math.min(1, ascend))

    this.lookX += ax(2) * 28
    this.lookY += ax(3) * 18

    const jumpNow = this.down('Space') || btn(0) || this.btn.has('jump')
    const flyNow = this.down('KeyF') || this.btn.has('fly')
    const useNow = this.down('KeyE') || btn(2) || this.btn.has('use')
    const hornNow = this.down('KeyH') || btn(1) || this.btn.has('horn')
    const mapNow = this.down('KeyM') || btn(3) || this.btn.has('map')
    const camNow = this.down('KeyC') || btn(5) || this.btn.has('cam')
    const debugNow = this.down('F3')
    const hudNow = this.down('KeyP')
    const pauseNow = this.down('Escape')
    const confirmNow = this.down('Enter')
    const photoNow = this.down('KeyV') || this.btn.has('photo')
    const wheelNow = this.down('Tab')
    const controlsNow = this.down('KeyK')
    const nowMs = performance.now()
    if (jumpNow && !this.jumpHeld) {
      this.spaceDownAt = nowMs
      this.flyHoldSent = false
    }
    this.flyHoldEdge = jumpNow && !this.flyHoldSent && nowMs - this.spaceDownAt > 280
    if (this.flyHoldEdge) this.flyHoldSent = true
    const picks: [string, string][] = [
      ['Digit1', 'walk'],
      ['Digit2', 'bike'],
      ['Digit3', 'car'],
      ['Digit4', 'heli'],
      ['Digit5', 'fly'],
      ['Digit6', 'drone'],
    ]
    this.travel = this.queuedTravel
    this.queuedTravel = ''
    for (const [code, kind] of picks) {
      if (this.edge(this.keysTravel.has(code), this.down(code))) this.travel = kind
    }
    for (const [code] of picks) {
      if (this.down(code)) this.keysTravel.add(code)
      else this.keysTravel.delete(code)
    }
    this.jumpEdge = this.edge(this.jumpHeld, jumpNow)
    this.flyEdge = this.edge(this.flyHeld, flyNow)
    this.useEdge = this.edge(this.useHeld, useNow)
    this.hornEdge = this.edge(this.hornHeld, hornNow)
    this.mapEdge = this.edge(this.mapHeld, mapNow)
    this.camEdge = this.edge(this.camHeld, camNow)
    this.debugEdge = this.edge(this.debugHeld, debugNow)
    this.hudEdge = this.edge(this.hudHeld, hudNow)
    this.pauseEdge = this.edge(this.pauseHeld, pauseNow)
    this.confirmEdge = this.edge(this.confirmHeld, confirmNow)
    this.photoEdge = this.edge(this.photoHeld, photoNow)
    this.wheelEdge = this.edge(this.wheelHeld, wheelNow)
    this.wheelHeld = wheelNow
    this.controlsEdge = this.edge(this.controlsHeld, controlsNow)
    this.controlsHeld = controlsNow
    this.jumpHeld = jumpNow
    this.flyHeld = flyNow
    this.useHeld = useNow
    this.hornHeld = hornNow
    this.mapHeld = mapNow
    this.camHeld = camNow
    this.debugHeld = debugNow
    this.hudHeld = hudNow
    this.pauseHeld = pauseNow
    this.confirmHeld = confirmNow
    this.photoHeld = photoNow
  }

  private keysTravel = new Set<string>()
  private queuedTravel = ''

  /** Travel-wheel buttons call this. Read on the next update. */
  pickTravel(kind: string): void {
    this.queuedTravel = kind
  }

  /** Show the stick and buttons only while playing on a touch device. */
  setTouchVisible(on: boolean): void {
    this.touchWanted = on
    this.applyTouch()
  }

  private applyTouch(): void {
    if (!this.touchRoot) return
    this.touchRoot.hidden = !(this.touchWanted && this.usingTouch)
  }

  endFrame(): void {
    this.lookX = 0
    this.lookY = 0
    this.zoom = 0
    this.jumpEdge = false
    this.flyEdge = false
    this.useEdge = false
    this.hornEdge = false
    this.mapEdge = false
    this.camEdge = false
    this.debugEdge = false
    this.hudEdge = false
    this.pauseEdge = false
    this.confirmEdge = false
    this.photoEdge = false
    this.flyHoldEdge = false
    this.wheelEdge = false
    this.controlsEdge = false
    this.travel = ''
  }
}
