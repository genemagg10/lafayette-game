export class AudioBus {
  muted = false
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private windGain: GainNode | null = null
  private rotorGain: GainNode | null = null
  private rotorOsc: OscillatorNode | null = null
  private engineGain: GainNode | null = null
  private engineOsc: OscillatorNode | null = null
  private growlOsc: OscillatorNode | null = null
  private muffler: AudioParam | null = null
  private squeal: { gain: AudioParam; tone: AudioParam } | null = null
  private road: { gain: AudioParam; tone: AudioParam } | null = null
  private rotorPanner: PannerNode | null = null
  private enginePanner: PannerNode | null = null
  private eraOn = false
  private eraGain: GainNode | null = null
  private townGain: GainNode | null = null
  private townFilter: BiquadFilterNode | null = null
  private waterGain: GainNode | null = null
  private nightGain: GainNode | null = null

  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    const ctx = new AudioContext()
    const master = ctx.createGain()
    master.gain.value = 0.65
    master.connect(ctx.destination)
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const src = ctx.createBufferSource()
    src.buffer = noise
    src.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 420
    const wind = ctx.createGain()
    wind.gain.value = 0
    src.connect(filter)
    filter.connect(wind)
    wind.connect(master)
    src.start()

    const rotor = ctx.createOscillator()
    rotor.type = 'sawtooth'
    rotor.frequency.value = 46
    const rFilter = ctx.createBiquadFilter()
    rFilter.type = 'lowpass'
    rFilter.frequency.value = 160
    const rotorGain = ctx.createGain()
    rotorGain.gain.value = 0
    const rotorPanner = this.panner(ctx)
    rotor.connect(rFilter)
    rFilter.connect(rotorGain)
    rotorGain.connect(rotorPanner)
    rotorPanner.connect(master)
    rotor.start()

    // Two notes an octave apart through a filter that opens with the throttle.
    const engine = ctx.createOscillator()
    engine.type = 'sawtooth'
    engine.frequency.value = 60
    const growl = ctx.createOscillator()
    growl.type = 'square'
    growl.frequency.value = 30
    const muffler = ctx.createBiquadFilter()
    muffler.type = 'lowpass'
    muffler.frequency.value = 260
    muffler.Q.value = 1.1
    const engineGain = ctx.createGain()
    engineGain.gain.value = 0
    const enginePanner = this.panner(ctx)
    engine.connect(muffler)
    growl.connect(muffler)
    muffler.connect(engineGain)
    growl.start()
    engineGain.connect(enginePanner)
    enginePanner.connect(master)
    engine.start()

    const loop = (type: BiquadFilterType, hz: number, q: number) => {
      const source = ctx.createBufferSource()
      source.buffer = noise
      source.loop = true
      const shape = ctx.createBiquadFilter()
      shape.type = type
      shape.frequency.value = hz
      shape.Q.value = q
      const gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(shape)
      shape.connect(gain)
      gain.connect(master)
      source.start()
      return { gain: gain.gain, tone: shape.frequency }
    }
    this.squeal = loop('bandpass', 1150, 5)
    this.road = loop('lowpass', 260, 0.4)

    this.townFilter = ctx.createBiquadFilter()
    this.townFilter.type = 'lowpass'
    this.townFilter.frequency.value = 380
    this.townGain = ctx.createGain()
    this.townGain.gain.value = 0
    const townSrc = ctx.createBufferSource()
    townSrc.buffer = noise
    townSrc.loop = true
    townSrc.connect(this.townFilter)
    this.townFilter.connect(this.townGain)
    this.townGain.connect(master)
    townSrc.start()

    this.waterGain = ctx.createGain()
    this.waterGain.gain.value = 0
    const waterFilter = ctx.createBiquadFilter()
    waterFilter.type = 'bandpass'
    waterFilter.frequency.value = 620
    waterFilter.Q.value = 0.7
    const waterSrc = ctx.createBufferSource()
    waterSrc.buffer = noise
    waterSrc.loop = true
    waterSrc.connect(waterFilter)
    waterFilter.connect(this.waterGain)
    this.waterGain.connect(master)
    waterSrc.start()

    this.nightGain = ctx.createGain()
    this.nightGain.gain.value = 0
    const nightFilter = ctx.createBiquadFilter()
    nightFilter.type = 'highpass'
    nightFilter.frequency.value = 2400
    const nightSrc = ctx.createBufferSource()
    nightSrc.buffer = noise
    nightSrc.loop = true
    nightSrc.connect(nightFilter)
    nightFilter.connect(this.nightGain)
    this.nightGain.connect(master)
    nightSrc.start()

    this.ctx = ctx
    this.master = master
    this.windGain = wind
    this.rotorGain = rotorGain
    this.rotorOsc = rotor
    this.engineGain = engineGain
    this.engineOsc = engine
    this.growlOsc = growl
    this.muffler = muffler.frequency
    this.rotorPanner = rotorPanner
    this.enginePanner = enginePanner
    this.applyEraBed()
  }

  private panner(ctx: AudioContext): PannerNode {
    const node = ctx.createPanner()
    node.panningModel = 'HRTF'
    node.distanceModel = 'inverse'
    node.refDistance = 10
    node.maxDistance = 220
    node.rolloffFactor = 1.15
    return node
  }

  hear(
    cam: { x: number; y: number; z: number },
    forward: { x: number; y: number; z: number },
    heli: { x: number; y: number; z: number },
    car: { x: number; y: number; z: number },
  ): void {
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    const ear = ctx.listener
    ear.positionX.setTargetAtTime(cam.x, now, 0.05)
    ear.positionY.setTargetAtTime(cam.y, now, 0.05)
    ear.positionZ.setTargetAtTime(cam.z, now, 0.05)
    ear.forwardX.setTargetAtTime(forward.x, now, 0.05)
    ear.forwardY.setTargetAtTime(forward.y, now, 0.05)
    ear.forwardZ.setTargetAtTime(forward.z, now, 0.05)
    ear.upX.setTargetAtTime(0, now, 0.05)
    ear.upY.setTargetAtTime(1, now, 0.05)
    ear.upZ.setTargetAtTime(0, now, 0.05)
    this.rotorPanner?.positionX.setTargetAtTime(heli.x, now, 0.08)
    this.rotorPanner?.positionY.setTargetAtTime(heli.y, now, 0.08)
    this.rotorPanner?.positionZ.setTargetAtTime(heli.z, now, 0.08)
    this.enginePanner?.positionX.setTargetAtTime(car.x, now, 0.08)
    this.enginePanner?.positionY.setTargetAtTime(car.y, now, 0.08)
    this.enginePanner?.positionZ.setTargetAtTime(car.z, now, 0.08)
  }

  toggleMute(): boolean {
    this.muted = !this.muted
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.65
    return this.muted
  }

  /** Place-aware beds. Downtown is traffic, the station is freeway, the Res is water. */
  placeBed(kind: 'town' | 'station' | 'water' | 'hills', night: number, near: number): void {
    if (!this.ctx || !this.townGain || !this.waterGain || !this.nightGain || !this.townFilter) return
    const now = this.ctx.currentTime
    const town = kind === 'town' ? 0.05 * near : kind === 'station' ? 0.07 * near : 0.018 * near
    const water = kind === 'water' ? 0.055 * near : 0
    this.townFilter.frequency.setTargetAtTime(kind === 'station' ? 240 : 420, now, 0.4)
    this.townGain.gain.setTargetAtTime(this.muted ? 0 : town, now, 0.45)
    this.waterGain.gain.setTargetAtTime(this.muted ? 0 : water, now, 0.45)
    this.nightGain.gain.setTargetAtTime(this.muted ? 0 : night * 0.02, now, 0.5)
  }

  honkGoose(): void {
    this.ensure()
    this.tone(420, 0.16, 'sawtooth', 0.035)
    window.setTimeout(() => this.tone(360, 0.2, 'triangle', 0.03), 140)
  }

  wind(amount: number): void {
    if (!this.windGain || !this.ctx) return
    this.windGain.gain.setTargetAtTime(Math.max(0, amount) * 0.18, this.ctx.currentTime, 0.3)
  }

  rotor(amount: number, rpm: number): void {
    if (!this.rotorGain || !this.rotorOsc || !this.ctx) return
    this.rotorGain.gain.setTargetAtTime(Math.max(0, amount) * 0.22, this.ctx.currentTime, 0.08)
    this.rotorOsc.frequency.setTargetAtTime(38 + rpm * 8, this.ctx.currentTime, 0.1)
  }

  /** `revs` runs from 0 to 1 in each gear, `load` is how hard the engine is pushed. */
  engine(amount: number, revs: number, load: number): void {
    if (!this.engineGain || !this.engineOsc || !this.growlOsc || !this.muffler || !this.ctx) return
    const now = this.ctx.currentTime
    const hz = 44 + revs * 118
    this.engineGain.gain.setTargetAtTime(Math.max(0, amount) * (0.07 + load * 0.07), now, 0.07)
    this.engineOsc.frequency.setTargetAtTime(hz, now, 0.04)
    this.growlOsc.frequency.setTargetAtTime(hz / 2, now, 0.04)
    this.muffler.setTargetAtTime(170 + revs * 420 + load * 520, now, 0.08)
  }

  /** Tires: a squeal when they slide on asphalt, a hiss on dirt, and a rumble that rises with speed. */
  tires(slide: number, paved: boolean, speed: number): void {
    if (!this.squeal || !this.road || !this.ctx) return
    const now = this.ctx.currentTime
    this.squeal.gain.setTargetAtTime(slide * (paved ? 0.16 : 0.07), now, 0.05)
    this.squeal.tone.setTargetAtTime(paved ? 900 + slide * 380 : 420, now, 0.08)
    this.road.gain.setTargetAtTime(Math.min(0.14, speed * (paved ? 0.0035 : 0.008)), now, 0.1)
    this.road.tone.setTargetAtTime(140 + speed * 13, now, 0.1)
  }

  /** Two things meeting. `power` is in metres per second. */
  crunch(power: number): void {
    this.ensure()
    const k = Math.min(1, power / 16)
    this.tone(92 - k * 30, 0.16 + k * 0.16, 'sine', 0.1 + k * 0.24)
    this.burst(0.09 + k * 0.16, 'bandpass', 900 - k * 350, 0.06 + k * 0.2)
  }

  /** Wheels meeting the ground after a jump. */
  land(power: number): void {
    this.ensure()
    const k = Math.min(1, power / 11)
    this.tone(78, 0.14 + k * 0.14, 'sine', 0.07 + k * 0.2)
    this.burst(0.09 + k * 0.05, 'lowpass', 420, 0.05 + k * 0.12)
  }

  /** The kick at the end of a drift, or as the turbo comes in. */
  boost(tier: number): void {
    this.ensure()
    this.whoosh(0.55 + tier * 0.2)
    this.slur(150 + tier * 40, 420 + tier * 170, 0.32, 'sawtooth', 0.035 + tier * 0.012)
  }

  /** A drift reaching the next colour. */
  sparkUp(tier: number): void {
    this.tone(520 + tier * 220, 0.09, 'triangle', 0.05)
  }

  /** A bicycle coasting. */
  freewheel(): void {
    this.tone(2600, 0.012, 'square', 0.007)
  }

  door(): void {
    this.ensure()
    this.tone(130, 0.09, 'triangle', 0.12)
    this.burst(0.07, 'lowpass', 700, 0.1)
  }

  /** A bus letting its air out as it kneels to the curb, or shutting up to go. */
  doors(open: boolean, distance: number): void {
    this.ensure()
    const k = 1 / (1 + (distance / 14) ** 2)
    this.burst(open ? 0.75 : 0.32, 'highpass', open ? 2300 : 3100, 0.13 * k)
    window.setTimeout(() => this.burst(0.09, 'lowpass', 520, 0.16 * k), open ? 420 : 160)
  }

  /** The bell a passenger rings. */
  stopBell(): void {
    this.ensure()
    this.tone(988, 0.9, 'sine', 0.16)
    this.tone(1976, 0.4, 'sine', 0.05)
  }

  /** A locked car saying hello, or goodbye. */
  chirpChirp(): void {
    this.ensure()
    this.tone(1480, 0.07, 'square', 0.03)
    window.setTimeout(() => this.tone(1480, 0.07, 'square', 0.03), 130)
  }

  /** Something light going flying. */
  bonk(note: 'cone' | 'bin' | 'box', power: number): void {
    this.ensure()
    const k = 0.4 + Math.min(0.6, power / 18)
    if (note === 'cone') this.slur(340, 190, 0.13, 'triangle', 0.14 * k)
    else if (note === 'bin') {
      this.tone(118, 0.2, 'triangle', 0.18 * k)
      this.burst(0.14, 'bandpass', 520, 0.14 * k)
    } else this.burst(0.1, 'lowpass', 900, 0.2 * k)
  }

  /** One note sliding to another. */
  private slur(from: number, to: number, dur: number, type: OscillatorType, gain: number): void {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + dur)
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g)
    g.connect(this.master)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  private burst(dur: number, type: BiquadFilterType, hz: number, gain: number): void {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const len = Math.floor(this.ctx.sampleRate * dur)
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = hz
    const g = this.ctx.createGain()
    g.gain.value = gain
    src.connect(filter)
    filter.connect(g)
    g.connect(this.master)
    src.start(t)
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number): void {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g)
    g.connect(this.master)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  /** Soft click when the town-clock hand snaps. */
  tick(): void {
    this.ensure()
    this.tone(1800, 0.03, 'square', 0.018)
  }

  /** A small bell, used when the hand lands on 1955. */
  bellSoft(): void {
    this.ensure()
    this.tone(1318, 0.26, 'sine', 0.045)
    window.setTimeout(() => this.tone(1760, 0.2, 'sine', 0.028), 90)
  }

  /** A corner is coming up. */
  corner(): void {
    this.tone(880, 0.16, 'sine', 0.05)
    window.setTimeout(() => this.tone(1175, 0.24, 'sine', 0.05), 130)
  }

  /** Two short blasts for the toy BART train. */
  toot(): void {
    this.ensure()
    this.tone(440, 0.16, 'sawtooth', 0.05)
    this.tone(330, 0.2, 'triangle', 0.04)
    window.setTimeout(() => {
      this.tone(392, 0.26, 'sawtooth', 0.045)
      this.tone(294, 0.28, 'triangle', 0.035)
    }, 220)
  }

  /** One step up a five-note scale for each thing in a row, so a run of them plays a tune. */
  ding(step = 0): void {
    this.ensure()
    const scale = [0, 2, 4, 7, 9]
    const n = Math.max(0, Math.min(14, step))
    const note = 587 * 2 ** ((scale[n % 5] + 12 * Math.floor(n / 5)) / 12)
    this.tone(note, 0.24, 'sine', 0.09)
    this.tone(note * 2, 0.12, 'triangle', 0.025)
  }

  /** A burst of filtered noise that slides from one pitch to another. */
  private hiss(dur: number, from: number, to: number, gain: number, type: BiquadFilterType = 'bandpass'): void {
    this.ensure()
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const len = Math.floor(this.ctx.sampleRate * dur)
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.setValueAtTime(from, t)
    filter.frequency.exponentialRampToValueAtTime(to, t + dur)
    const g = this.ctx.createGain()
    g.gain.value = gain
    src.connect(filter)
    filter.connect(g)
    g.connect(this.master)
    src.start(t)
  }

  splash(amount = 1): void {
    this.hiss(0.25 + 0.35 * amount, 1500, 380, 0.3 * amount)
    this.tone(150, 0.14, 'sine', 0.08 * amount)
  }

  /** A float bobbing under for a moment. */
  plip(): void {
    this.ensure()
    this.tone(720, 0.05, 'sine', 0.07)
    window.setTimeout(() => this.tone(1080, 0.05, 'sine', 0.05), 45)
  }

  /** One tooth of a fishing reel. */
  click(): void {
    this.tone(2300, 0.018, 'square', 0.02)
  }

  /** A rolled newspaper landing. */
  paper(): void {
    this.hiss(0.09, 900, 300, 0.4, 'lowpass')
    this.tone(120, 0.07, 'sine', 0.09)
  }

  /** A ball on a goalpost. */
  clank(): void {
    this.ensure()
    this.tone(830, 0.4, 'triangle', 0.09)
    this.tone(1247, 0.3, 'sine', 0.05)
  }

  /** Called when there is something to cheer about. */
  onCheer: (() => void) | null = null

  /** A small crowd that is very pleased. */
  cheer(): void {
    this.onCheer?.()
    this.hiss(1.1, 700, 1500, 0.2)
    this.chime()
  }

  /** Rubber-stamp thump for a walking milestone. */
  thump(): void {
    this.ensure()
    this.tone(140, 0.06, 'sine', 0.07)
    this.tone(90, 0.08, 'triangle', 0.04)
  }

  /** A short pencil scratch when a street finishes inking. */
  scratch(): void {
    this.ensure()
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const src = this.ctx.createBufferSource()
    const len = Math.floor(this.ctx.sampleRate * 0.16)
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) {
      const env = 1 - i / len
      data[i] = (Math.random() * 2 - 1) * env * env
    }
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 1600
    filter.Q.value = 0.6
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(0.045, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16)
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start(t)
  }

  bell(): void {
    this.ensure()
    this.tone(1568, 0.45, 'sine', 0.22)
    window.setTimeout(() => this.tone(2093, 0.35, 'sine', 0.08), 70)
  }

  horn(): void {
    this.ensure()
    this.tone(392, 0.38, 'sawtooth', 0.12)
    this.tone(311, 0.38, 'square', 0.05)
  }

  /** Another driver, somewhere near. */
  passingHorn(distance: number): void {
    const gain = 0.05 / (1 + Math.max(0, distance) * 0.12)
    this.tone(415, 0.24, 'sawtooth', gain)
    this.tone(330, 0.24, 'square', gain * 0.5)
  }

  foot(bright = true): void {
    if (!this.ctx || !this.master || Math.random() > 0.85) return
    const t = this.ctx.currentTime
    const src = this.ctx.createBufferSource()
    const buffer = this.ctx.createBuffer(1, 800, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
    src.buffer = buffer
    const g = this.ctx.createGain()
    g.gain.value = bright ? 0.07 : 0.1
    const f = this.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = bright ? 640 : 220
    src.connect(f)
    f.connect(g)
    g.connect(this.master)
    src.start(t)
  }

  /** Short voice blips. Milo is bright and snappy. Juniper is rounder. */
  blip(kind: 'hello' | 'pick' | 'jump' | 'fly', bright: boolean): void {
    this.ensure()
    if (kind === 'hello') {
      const a = bright ? 784 : 523
      const b = bright ? 1046 : 698
      this.tone(a, 0.11, 'sine', 0.11)
      window.setTimeout(() => this.tone(b, 0.16, 'triangle', 0.08), bright ? 70 : 100)
      return
    }
    if (kind === 'pick') {
      const notes = bright ? [659, 880, 1174] : [494, 659, 880]
      notes.forEach((note, i) => window.setTimeout(() => this.tone(note, 0.14, 'sine', 0.1), i * 95))
      return
    }
    if (kind === 'jump') {
      if (bright) {
        this.tone(620, 0.07, 'sine', 0.07)
        window.setTimeout(() => this.tone(932, 0.14, 'sine', 0.09), 55)
      } else {
        this.tone(392, 0.1, 'triangle', 0.08)
        window.setTimeout(() => this.tone(659, 0.18, 'sine', 0.09), 80)
      }
      return
    }
    this.tone(bright ? 988 : 698, 0.18, 'sine', 0.07)
    window.setTimeout(() => this.tone(bright ? 1318 : 880, 0.16, 'triangle', 0.05), 90)
  }

  chime(): void {
    this.ensure()
    const notes = [523, 659, 784, 1046]
    notes.forEach((note, i) => window.setTimeout(() => this.tone(note, 0.22, 'sine', 0.09), i * 110))
  }

  /** A short rising door: whoosh, then a bright stack of fifths. */
  portal(): void {
    this.ensure()
    this.whoosh(0.85)
    const notes = [349, 440, 523, 659, 880]
    notes.forEach((note, i) => window.setTimeout(() => this.tone(note, 0.34, 'sine', 0.06), 40 + i * 78))
    window.setTimeout(() => this.tone(1174, 0.45, 'triangle', 0.04), 420)
  }

  shutter(): void {
    this.ensure()
    this.tone(1800, 0.04, 'square', 0.04)
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const len = Math.floor(this.ctx.sampleRate * 0.12)
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len)
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const g = this.ctx.createGain()
    g.gain.value = 0.12
    src.connect(g)
    g.connect(this.master)
    src.start(t)
  }

  chirp(): void {
    this.ensure()
    const base = 1400 + Math.random() * 800
    this.tone(base, 0.12, 'sine', 0.05)
    window.setTimeout(() => this.tone(base + 400, 0.1, 'sine', 0.04), 90)
  }

  whoosh(amount = 1): void {
    this.ensure()
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const len = Math.floor(this.ctx.sampleRate * 0.36)
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) {
      const e = 1 - i / len
      data[i] = (Math.random() * 2 - 1) * e * e
    }
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(420, t)
    filter.frequency.exponentialRampToValueAtTime(1500, t + 0.2)
    filter.Q.value = 0.65
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.18 * amount, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34)
    src.connect(filter)
    filter.connect(g)
    g.connect(this.master)
    src.start(t)
    this.tone(320 * (0.7 + amount * 0.3), 0.24, 'sine', 0.06 * amount)
  }

  thud(): void {
    this.ensure()
    this.tone(68, 0.32, 'sine', 0.3)
    this.tone(44, 0.4, 'triangle', 0.16)
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const len = 1400
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len)
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 180
    const g = this.ctx.createGain()
    g.gain.value = 0.22
    src.connect(filter)
    filter.connect(g)
    g.connect(this.master)
    src.start(t)
  }

  found(): void {
    this.ensure()
    this.tone(523, 0.18, 'sine', 0.12)
    window.setTimeout(() => this.tone(659, 0.18, 'sine', 0.1), 120)
    window.setTimeout(() => this.tone(784, 0.28, 'sine', 0.1), 240)
  }

  /** A clock winding, not the memory-door chime. */
  eraShift(): void {
    this.ensure()
    this.tone(988, 0.04, 'square', 0.025)
    window.setTimeout(() => this.tone(740, 0.04, 'square', 0.02), 110)
    const notes = [392, 494, 587, 784]
    notes.forEach((note, i) => window.setTimeout(() => this.tone(note, 0.42, 'triangle', 0.06), 200 + i * 130))
  }

  /** Soft hooves. The wagon calls this while it is moving. */
  clop(): void {
    this.ensure()
    this.tone(170, 0.045, 'triangle', 0.07)
    window.setTimeout(() => this.tone(120, 0.05, 'sine', 0.05), 80)
  }

  /**
   * 1955 bed: distant traffic and a faint radio fifth.
   * Today leaves the gain at zero, so the mix matches the untimed town.
   */
  setEraBed(on: boolean): void {
    this.eraOn = on
    this.applyEraBed()
  }

  private applyEraBed(): void {
    if (!this.ctx || !this.master) return
    if (!this.eraGain) {
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      const noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate)
      const data = noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      const src = this.ctx.createBufferSource()
      src.buffer = noise
      src.loop = true
      const filter = this.ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 280
      const hush = this.ctx.createGain()
      hush.gain.value = 0.35
      src.connect(filter)
      filter.connect(hush)
      hush.connect(gain)
      src.start()
      const a = this.ctx.createOscillator()
      a.type = 'sine'
      a.frequency.value = 220
      const e = this.ctx.createOscillator()
      e.type = 'sine'
      e.frequency.value = 330
      const tone = this.ctx.createGain()
      tone.gain.value = 0.22
      a.connect(tone)
      e.connect(tone)
      tone.connect(gain)
      a.start()
      e.start()
      gain.connect(this.master)
      this.eraGain = gain
    }
    const target = this.eraOn && !this.muted ? 0.045 : 0
    this.eraGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.7)
  }
}
