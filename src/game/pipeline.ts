import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  RenderPipeline,
  Scene,
  SRGBColorSpace,
  UnsignedByteType,
  WebGPURenderer,
  type Camera,
  type DepthTexture,
  type DirectionalLight,
  type LightShadow,
  type Object3D,
  type PassNode,
  type PerspectiveCamera,
  type RenderTarget,
} from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  add,
  dot,
  float,
  getViewPosition,
  length,
  max,
  mix,
  mul,
  convertToTexture,
  renderOutput,
  screenSize,
  screenUV,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { pass } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { allAgain } from './again.ts'
import { SHADOW_LAYER } from './forest.ts'
import { teachLamplight } from './lamplight.ts'
import { invProj, shaftColor, shaftGain, sunClip, sunOn } from './wind.ts'
import GTAONode from 'three/addons/tsl/display/GTAONode.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import { blurAmount, eraFilm, gradeGolden, gradeNight } from './materials.ts'
import { Mirror } from './mirror.ts'
import type { Sky } from './sky.ts'

export type Quality = 'low' | 'medium' | 'high'

const LOST = /createBuffer|too large|out of memory|device lost|backend is initialized|getSupportedExtensions/i

type GpuNavigator = {
  requestAdapter?: () => Promise<unknown>
  getPreferredCanvasFormat?: () => string
}

type AdapterInfo = {
  vendor?: string
  architecture?: string
  device?: string
  description?: string
}

/**
 * Phone, or a window too short to spend a desktop shadow budget.
 * One predicate feeds the starting tier, the reflector, and the cascade choice.
 */
export function prefersMobile(): boolean {
  return matchMedia('(pointer: coarse)').matches
}

/** Milliseconds the browser gets to come up with a graphics card after it took one away. */
const ANSWER = 4000

/** Shaders the graphics card may be given at once while nothing is on screen yet. */
const ABREAST = 6

type Pipelines = { getForRender: (object: unknown, promises?: Promise<unknown>[] | null) => unknown }

/**
 * `compileAsync` waits for each shader before it writes the next, which is kind to a running game
 * and leaves most of the processor idle behind the title. Until the returned function is called,
 * it only waits when `ABREAST` are under way. The function resolves when the last one is ready.
 */
function shadersAbreast(renderer: WebGPURenderer): () => Promise<void> {
  const pipelines = (renderer as unknown as { _pipelines?: Pipelines | null })._pipelines
  if (!pipelines) return async () => {}
  const original = pipelines.getForRender
  const pending = new Set<Promise<unknown>>()
  pipelines.getForRender = (object, promises = null) => {
    if (!promises) return original.call(pipelines, object)
    const fresh: Promise<unknown>[] = []
    const made = original.call(pipelines, object, fresh)
    for (const each of fresh) {
      const settled: Promise<unknown> = each.catch(() => undefined).then(() => pending.delete(settled))
      pending.add(settled)
    }
    if (pending.size >= ABREAST) promises.push(Promise.race(pending))
    return made
  }
  return async () => {
    pipelines.getForRender = original
    await Promise.all(pending)
  }
}

export class Picture {
  renderer: WebGPURenderer
  pipeline: RenderPipeline
  quality: Quality
  webgpu = false
  bloomOn = true
  /** First adapt step: shadows, bloom and the depth passes off. Geometry stays. */
  economy = false
  /** Frames that actually presented. Compile hitches before the first one do not count. */
  presented = 0
  /** The streets are wet, and look for themselves in the last picture. */
  wet = false
  /** Run the game without drawing it. */
  held = false
  /** Stop the frame loop. The backend is not safe to render. */
  terminal = false
  gpuLine = ''
  onCanvas: ((canvas: HTMLCanvasElement) => void) | null = null
  /** `away` when the device went while the player was in another app, and not because it was full. */
  onRecovered: ((away: boolean) => void) | null = null
  onTerminal: (() => void) | null = null

  private env: RenderTarget | null = null
  private pmrem: PMREMGenerator | null = null
  private failed = false
  private pendingFallback = false
  private swapping = false
  private disposing = false
  private sawDevice = false
  private watchGen = 0
  private sky: Sky | null = null
  private gpuQuery: string | null
  private loseLeft: number
  private loseReady = false
  private framesSinceArm = 0
  private armFrame = 0
  private bloomNode: { strength: { value: number }; radius: { value: number } } | null = null
  private csm: CSMShadowNode | null = null
  /** Everything the current post chain holds on the GPU. */
  private chain: { dispose: () => void }[] = []
  /**
   * Where the town is drawn, before the post chain. It stays for the life of the renderer: with a
   * new one per chain, whatever was being compiled for the old one came to nothing.
   */
  private canvasPass: PassNode | null = null
  private mirror: Mirror | null = null
  /** When the page last came back into view. */
  private back = -Infinity
  private away = false
  /** When the device was lost, in the last few minutes. */
  private losses: number[] = []
  /** Frames in a row that threw. */
  private stumbles = 0

  private canvas: HTMLCanvasElement
  private readonly scene: Scene
  private readonly camera: Camera
  private readonly sun: DirectionalLight

  constructor(canvas: HTMLCanvasElement, scene: Scene, camera: Camera, sun: DirectionalLight, quality: Quality, gpuQuery: string | null) {
    this.canvas = canvas
    this.scene = scene
    this.camera = camera
    this.sun = sun
    // Cascades copy their cameras from this one.
    sun.shadow.camera.layers.enable(SHADOW_LAYER)
    this.quality = quality
    this.gpuQuery = gpuQuery
    this.loseLeft = gpuQuery === 'lose' ? 2 : 0
    this.renderer = this.mountRenderer(gpuQuery === 'webgl')
    this.pipeline = new RenderPipeline(this.renderer)
    this.bindVisibility()
  }

  get busy(): boolean {
    return this.swapping || this.terminal || this.failed
  }

  isMobile(): boolean {
    return prefersMobile()
  }

  /** WebGPU when the browser has it. A lost device gets a new canvas before the next backend. */
  private mountRenderer(forceWebGL: boolean): WebGPURenderer {
    const renderer = new WebGPURenderer({
      canvas: this.canvas,
      antialias: false,
      forceWebGL,
      outputBufferType: this.quality === 'low' ? UnsignedByteType : undefined,
    })
    teachLamplight(renderer)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    // WebGPU loss is watched on the device itself. A lost WebGL context only reports here, and
    // from then on the renderer draws nothing without saying so.
    const lost = renderer.onDeviceLost as (info: { api: string }) => void
    renderer.onDeviceLost = (info: { api: string }) => {
      lost.call(renderer, info)
      if (info.api === 'WebGL' && renderer === this.renderer && !this.disposing) this.pendingFallback = true
    }
    return renderer
  }

  async init(sky: Sky): Promise<void> {
    this.sky = sky
    try {
      await this.renderer.init()
    } catch (err) {
      console.warn(err)
      await this.recoverFromInit()
      return
    }
    this.finishInit(this.gpuQuery === 'webgl')
  }

  private backendIsWebGPU(): boolean {
    const backend = this.renderer.backend as { isWebGPUBackend?: boolean }
    return backend.isWebGPUBackend === true
  }

  /**
   * Three files shaders by how deeply the draw is nested in other draws. The town is drawn from
   * inside the post chain, but `compileAsync` always files as if it were not, so everything it
   * prepared was thrown away and built again on first sight. File the town under one name.
   */
  private fileTownTogether(): void {
    type Get = (target: unknown, mrt?: unknown, depth?: unknown) => unknown
    const contexts = (this.renderer as unknown as { _renderContexts?: { get: Get } | null })._renderContexts
    if (!contexts) return
    const get = contexts.get.bind(contexts)
    contexts.get = (target, mrt, depth) => get(target, mrt, target && target === this.canvasPass?.renderTarget ? 'town' : depth)
  }

  private finishInit(forceWebGL: boolean): void {
    this.fileTownTogether()
    this.webgpu = this.backendIsWebGPU() && !forceWebGL
    if (this.webgpu) this.sawDevice = true
    this.armDeviceWatch()
    this.applyShadowBudget()
    this.pmrem = new PMREMGenerator(this.renderer)
    if (this.sky) {
      try {
        this.refreshEnvironment(this.sky)
      } catch (err) {
        console.warn(err)
      }
    }
    this.compose()
    this.publishInfo()
    this.armFrame = (this.renderer.info as { render?: { frame?: number } } | undefined)?.render?.frame ?? 0
    this.framesSinceArm = 0
    this.loseReady = false
  }

  private publishInfo(): void {
    const backend = this.renderer.backend as {
      isWebGPUBackend?: boolean
      adapter?: { info?: AdapterInfo; isFallbackAdapter?: boolean; features?: { has: (name: string) => boolean } }
      device?: { limits?: { maxBufferSize?: number; maxStorageBufferBindingSize?: number; maxTextureDimension2D?: number; maxColorAttachments?: number } }
    }
    const info = backend.adapter?.info
    const limits = backend.device?.limits
    const named = info ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ') : 'no-adapter'
    const gpu = (navigator as Navigator & { gpu?: GpuNavigator }).gpu
    const format = gpu?.getPreferredCanvasFormat?.() ?? 'n/a'
    const core = backend.adapter?.features?.has('core-features-and-limits') ? 'core-features-and-limits' : 'no-core-features-and-limits'
    this.gpuLine = [
      named,
      backend.adapter?.isFallbackAdapter ? 'fallback-adapter' : 'adapter',
      core,
      `maxBufferSize=${limits?.maxBufferSize ?? 0}`,
      `maxStorageBufferBindingSize=${limits?.maxStorageBufferBindingSize ?? 0}`,
      `maxTextureDimension2D=${limits?.maxTextureDimension2D ?? 0}`,
      `maxColorAttachments=${limits?.maxColorAttachments ?? 0}`,
      `canvas=${format}`,
      `samples=${this.renderer.samples}`,
      this.webgpu ? 'webgpu' : 'webgl',
    ].join(' ')
    if (this.gpuQuery === 'info') console.info(this.gpuLine)
  }

  private applyShadowBudget(): void {
    // Cascades for the life of the renderer, or not at all: changing over rebuilds every shader in town.
    if (this.webgpu && !this.isMobile() && !this.csm) {
      try {
        this.cascades()
      } catch (err) {
        console.warn(err)
      }
    }
    const size = this.quality === 'high' ? 2048 : 1024
    for (const shadow of this.shadows()) shadow.mapSize.set(size, size)
  }

  /** The sun's shadow, and one per cascade once those exist. */
  private shadows(): LightShadow[] {
    const cascades = this.csm?.lights as unknown as { shadow: LightShadow }[] | undefined
    return [this.sun.shadow, ...(cascades ?? []).map((light) => light.shadow)]
  }

  /**
   * How dark the sun's shadows are. At 0 they are not drawn either. `castShadow` and
   * `shadowMap.enabled` have to stay as they are once the town has been drawn: three frees the
   * shadow map when they go off, and shaders it still has cached throw as soon as they come back.
   */
  setShadows(depth: number): void {
    for (const shadow of this.shadows()) {
      shadow.intensity = depth
      shadow.autoUpdate = depth > 0
    }
  }

  private armDeviceWatch(): void {
    const backend = this.renderer.backend as {
      device?: {
        lost: Promise<{ message?: string; reason?: string }>
        addEventListener?: (type: string, cb: (event: Event) => void) => void
      }
    }
    const device = backend.device
    if (!this.webgpu || !device) return
    const gen = this.watchGen
    device.lost.then((info) => {
      if (gen !== this.watchGen || this.disposing) return
      console.warn('WebGPU device lost', info?.reason ?? '', info?.message ?? '')
      this.pendingFallback = true
    }).catch((err) => {
      if (gen !== this.watchGen || this.disposing) return
      console.warn(err)
      this.pendingFallback = true
    })
    device.addEventListener?.('uncapturederror', (event: Event) => {
      if (gen !== this.watchGen || this.disposing) return
      const message = String((event as { error?: { message?: string } }).error?.message ?? '')
      if (LOST.test(message)) {
        console.warn(message)
        this.pendingFallback = true
      }
    })
  }

  private bindVisibility(): void {
    const wake = () => {
      if (!document.hidden) this.back = performance.now()
      if (document.hidden || this.swapping || this.terminal || !this.webgpu || !this.sawDevice) return
      const renderer = this.renderer as unknown as { _isDeviceLost?: boolean }
      const backend = this.renderer.backend as { isDeviceLost?: boolean }
      if (renderer._isDeviceLost || backend.isDeviceLost) this.pendingFallback = true
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) wake()
    })
    window.addEventListener('pageshow', () => wake())
  }

  private swapCanvas(): void {
    const next = this.canvas.cloneNode(false) as HTMLCanvasElement
    next.width = this.canvas.width
    next.height = this.canvas.height
    this.canvas.replaceWith(next)
    this.canvas = next
    this.onCanvas?.(next)
  }

  private disposeRenderer(): void {
    this.watchGen += 1
    this.disposing = true
    this.clearShadows()
    for (const part of this.chain) part.dispose()
    this.chain = []
    this.canvasPass?.dispose()
    this.canvasPass = null
    this.mirror?.dispose()
    this.mirror = null
    try {
      this.env?.dispose()
    } catch (err) {
      console.warn(err)
    }
    this.env = null
    try {
      this.pmrem?.dispose()
    } catch (err) {
      console.warn(err)
    }
    this.pmrem = null
    try {
      this.renderer.dispose()
    } catch (err) {
      console.warn(err)
    }
    this.disposing = false
  }

  private async swapRenderer(forceWebGL: boolean): Promise<boolean> {
    try {
      this.disposeRenderer()
      await allAgain()
      this.swapCanvas()
      this.renderer = this.mountRenderer(forceWebGL)
      this.pipeline = new RenderPipeline(this.renderer)
      await this.renderer.init()
    } catch (err) {
      console.warn(err)
      return false
    }
    this.failed = false
    this.finishInit(forceWebGL)
    this.onRecovered?.(this.away)
    this.swapping = false
    return true
  }

  private failTerminal(): void {
    this.failed = true
    this.terminal = true
    this.swapping = false
    this.webgpu = false
    this.pendingFallback = false
    this.onTerminal?.()
  }

  /** Init threw before a device existed. A new canvas, then WebGL. */
  private async recoverFromInit(): Promise<void> {
    if (this.terminal) return
    this.swapping = true
    const ok = await this.swapRenderer(true)
    if (!ok) this.failTerminal()
  }

  /**
   * The device that owned the canvas is gone, most often because graphics memory ran out.
   * Build a new one on a new canvas, WebGPU again if that is what we had and WebGL otherwise, and
   * give a busy machine a few seconds before giving up. Never call getContext on the old canvas.
   */
  private async recover(): Promise<void> {
    if (this.swapping || this.terminal || !this.sky) return
    this.swapping = true
    this.pendingFallback = false
    const wasGpu = this.webgpu
    const now = performance.now()
    this.away = now - this.back < 5000
    this.losses = [...this.losses.filter((at) => now - at < 180_000), now]
    if (this.losses.length > 4) {
      this.failTerminal()
      return
    }
    for (const wait of [0, 600, 1500, 3000]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
      const adapter = wasGpu && this.losses.length < 3 && (await this.hasAdapter())
      if (adapter && (await this.swapRenderer(false))) return
      if (await this.swapRenderer(true)) return
    }
    this.failTerminal()
  }

  /** A browser that has just lost the graphics card can leave this unanswered for good. */
  private async hasAdapter(): Promise<boolean> {
    try {
      const asked = (navigator as Navigator & { gpu?: GpuNavigator }).gpu?.requestAdapter?.()
      return (await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, ANSWER, null))])) != null
    } catch {
      return false
    }
  }

  /**
   * Let go of the sun's shadow maps. Only safe with the renderer on its way out, because compiled
   * shaders keep reading them. The property is deleted because a null shadow node is compiled
   * into the shader as the identifier `null`.
   */
  private clearShadows(): void {
    this.sun.dispose()
    const shadow = this.sun.shadow as { shadowNode?: CSMShadowNode }
    delete shadow.shadowNode
    // Each cascade owns a depth map, which disposing of the parent leaves behind.
    const cascades = (this.csm as unknown as { _shadowNodes: { dispose: () => void }[] } | null)?._shadowNodes
    for (const node of cascades ?? []) node.dispose()
    this.csm = null
  }

  private cascades(): void {
    const csm = new CSMShadowNode(this.sun, { cascades: 3, maxFar: 340, mode: 'practical', lightMargin: 64 })
    this.csm = csm
    csm.fade = true
    const shadow = this.sun.shadow as { shadowNode?: CSMShadowNode; mapSize: { set: (w: number, h: number) => void } }
    shadow.shadowNode = csm
    shadow.mapSize.set(2048, 2048)
  }

  refreshEnvironment(sky: Sky): void {
    if (!this.pmrem || this.terminal) return
    const probe = new Scene()
    const shell = sky.mesh.clone()
    shell.scale.setScalar(0.01)
    // The dome follows the camera around town. The probe looks out from the origin.
    shell.position.set(0, 0, 0)
    probe.add(shell)
    sky.uProbe.value = 1
    // Always into the same target. Compiled materials hold on to its texture, and swapping in
    // another one left them all sampling a texture that had been freed.
    this.env = this.pmrem.fromScene(probe, 0.04, 0.1, 80, this.env ? { renderTarget: this.env } : {})
    sky.uProbe.value = 0
    this.scene.environment = this.env.texture
  }

  setQuality(quality: Quality): void {
    this.quality = quality
    this.applyShadowBudget()
    this.compose()
  }

  /** Drop shadows and bloom before any mesh is swapped out. */
  setEconomy(on: boolean): void {
    if (this.economy === on) return
    this.economy = on
    this.applyShadowBudget()
    this.compose()
  }

  syncBloom(golden: number): void {
    if (!this.bloomNode) return
    this.bloomNode.strength.value = 0.16 + golden * 0.1 + gradeNight.value * 0.22
  }

  setBloom(on: boolean): void {
    this.bloomOn = on
    this.compose()
  }

  /** @returns true when this call destroyed the device and the frame must not render. */
  private maybeLose(): boolean {
    if (this.loseLeft <= 0 || !this.webgpu || this.loseReady || this.busy) return false
    const frame = (this.renderer.info as { render?: { frame?: number } } | undefined)?.render?.frame ?? 0
    this.framesSinceArm += 1
    if (frame <= this.armFrame && this.framesSinceArm <= 120) return false
    this.loseReady = true
    this.loseLeft -= 1
    const device = (this.renderer.backend as { device?: { destroy?: () => void } }).device
    try {
      device?.destroy?.()
    } catch (err) {
      console.warn(err)
    }
    return true
  }

  /**
   * scene (HDR) → ambient occlusion → shafts → bloom → speed smear
   * → tone map → grade in display space → FXAA.
   */
  private compose(): void {
    const asNode = (value: unknown) => value as never
    const old = this.chain
    const scenePass = (this.canvasPass ??= pass(this.scene, this.camera))
    this.chain = []
    const color = scenePass.getTextureNode('output')
    let picture: unknown = color.rgb

    // The WebGL backend often has no depth attachment on the post pass.
    // Sampling it throws "reading 'depthTexture'".
    const depth = this.readsDepth ? scenePass.getTextureNode('depth') : null
    if (depth) {
      const aoNode = new GTAONode(depth, null as never, this.camera)
      aoNode.resolutionScale = 0.5
      aoNode.samples.value = this.quality === 'high' ? 16 : 8
      aoNode.radius.value = 0.9
      this.chain.push(aoNode)
      const occlusion = float(asNode((aoNode.getTextureNode() as unknown as { r: unknown }).r))
      // Far off, what it darkens is smaller than a pixel and only specks the haze.
      const near = smoothstep(float(280), float(100), getViewPosition(screenUV, asNode(depth), invProj).z.negate())
      picture = mul(asNode(picture), occlusion.oneMinus().mul(0.7).mul(near).oneMinus())
    }

    if (depth) {
      const far = depth as { sample: (uv: unknown) => unknown }
      // Lines of light between the trees, when the sun stands in the fog.
      const lines = Fn(() => {
        const sum = vec3(0, 0, 0).toVar()
        const strength = shaftGain.mul(sunOn)
        If(strength.greaterThan(0.002), () => {
          const toSun = sunClip.sub(screenUV)
          const open = float(0).toVar()
          Loop(12, ({ i }) => {
            const uv = screenUV.add(toSun.mul(float(i).add(0.5).div(12).mul(0.9)))
            open.addAssign(smoothstep(float(80), float(340), length(getViewPosition(asNode(uv), asNode(far.sample(uv)), invProj))))
          })
          const near = smoothstep(float(0.85), float(0), length(toSun.mul(vec2(screenSize.x.div(screenSize.y), 1))))
          sum.assign(shaftColor.mul(open.div(12)).mul(near.mul(near)).mul(strength))
        })
        return sum
      })()
      picture = add(asNode(picture), asNode(lines))
    }

    this.bloomNode = null
    if (this.quality !== 'low' && this.bloomOn && !this.economy) {
      const glow = bloom(color, 0.16, 0.5, 1.05)
      glow.setResolutionScale(this.quality === 'high' ? 0.5 : 0.35)
      this.bloomNode = glow
      this.chain.push(glow)
      picture = add(asNode(picture), asNode((glow as unknown as { rgb: unknown }).rgb))
    }

    if (this.quality !== 'low') {
      const delta = screenUV.sub(vec2(0.5, 0.5))
      const smeared = color.sample(screenUV.sub(mul(asNode(delta), asNode(blurAmount)))).rgb
      const spread = mul(asNode(blurAmount), asNode(delta.length().mul(1.6)))
      picture = mix(asNode(picture), asNode(smeared), asNode(spread))
    }

    // Everything below works on display values, where a grade behaves like a film print
    // and FXAA can judge contrast the way an eye does.
    const shown = renderOutput(asNode(vec4(asNode(max(asNode(picture), asNode(vec3(0, 0, 0)))), 1)), ACESFilmicToneMapping, SRGBColorSpace)
    const graded = Fn(() => {
      const c = (shown as unknown as { rgb: ReturnType<typeof vec3> }).rgb.toVar()
      const luma = dot(c, vec3(0.2126, 0.7152, 0.0722)).toVar()
      // Cool shade, warm light.
      c.mulAssign(mix(vec3(0.985, 1.0, 1.025), vec3(1.02, 1.0, 0.97), smoothstep(float(0.12), float(0.78), luma)))
      c.assign(mix(vec3(luma), c, float(1.1)))
      c.assign(mix(c, c.mul(vec3(1.06, 0.98, 0.88)), gradeGolden.mul(0.5)))
      // Only the dark parts of a night are blue. Lamplight stays warm.
      c.assign(mix(c, c.mul(vec3(0.82, 0.92, 1.14)), gradeNight.mul(0.36).mul(smoothstep(float(0.62), float(0.16), luma))))
      const film = vec3(luma).mul(vec3(1.1, 0.96, 0.74)).add(vec3(0.05, 0.035, 0.015))
      c.assign(mix(c, film, eraFilm))
      return vec4(c.clamp(0, 1), 1)
    })()
    this.pipeline.outputColorTransform = false
    if (this.quality === 'low') this.pipeline.outputNode = graded as never
    else {
      const flat = convertToTexture(asNode(graded)) as unknown as { renderTarget: RenderTarget }
      this.chain.push(flat.renderTarget)
      this.pipeline.outputNode = fxaa(asNode(flat)) as never
    }
    this.pipeline.needsUpdate = true
    // Nothing frees these on its own. A full-size chain is some 40 MB, and an evening of weather
    // and pace changes used to pile up enough of them to lose the device.
    for (const part of old) part.dispose()
  }

  private get readsDepth(): boolean {
    return this.webgpu && this.quality !== 'low' && !this.economy
  }

  /**
   * Compile and upload what is in `what` without holding the page, so the frame it first shows up
   * in costs no more than the next one. It need not be in the scene yet. With `seen` only what
   * the camera has in view right now is prepared.
   */
  async warm(what: Object3D, seen = false, onShare?: (share: number) => void): Promise<void> {
    if (this.busy || !this.canvasPass) return
    const { renderer } = this
    const target = this.canvasPass.renderTarget
    // The pass does this itself on its first frame, and shaders are cached under it.
    target.samples = renderer.samples
    target.texture.type = renderer.getOutputBufferType()
    const culled: Object3D[] = []
    const hidden: Object3D[] = []
    const dark: Object3D[] = []
    if (!seen) {
      // Shaders are written for the lights that are on, so one inside something hidden has to stay off.
      const visit = (obj: Object3D, shown: boolean) => {
        const on = shown && obj.visible
        if ((obj as { isLight?: boolean }).isLight) {
          if (!on && obj.visible) dark.push(obj)
        } else {
          if (obj.frustumCulled) culled.push(obj)
          if (!obj.visible) hidden.push(obj)
        }
        for (const child of obj.children) visit(child, on)
      }
      visit(what, true)
    }
    for (const obj of culled) obj.frustumCulled = false
    for (const obj of hidden) obj.visible = true
    for (const obj of dark) obj.visible = false
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    const abreast = seen ? shadersAbreast(renderer) : null
    // The list of work is drawn up before this first gives way, so everything can go straight back.
    const done = renderer.compileAsync(what, this.camera, this.scene, (event: { loaded: number; total: number }) => onShare?.(event.loaded / event.total))
    renderer.setRenderTarget(before)
    for (const obj of culled) obj.frustumCulled = true
    for (const obj of hidden) obj.visible = false
    for (const obj of dark) obj.visible = true
    try {
      await done
    } catch (err) {
      // Whatever is missing gets compiled when it is first drawn.
      console.warn(err)
    } finally {
      await abreast?.()
    }
  }

  render(): void {
    if (this.held) return
    if (this.terminal || this.failed) return
    if (this.pendingFallback && !this.swapping) void this.recover()
    if (this.swapping) return
    if (this.maybeLose()) return
    try {
      this.pipeline.render()
      this.reflect()
      this.presented += 1
      this.stumbles = 0
    } catch (err) {
      this.stumble(err)
    }
  }

  /** Keep this picture for the next one, as long as there is a wet street to see it in. */
  private reflect(): void {
    const drawn = this.canvasPass?.renderTarget
    if (!this.wet || !this.readsDepth || !drawn?.depthTexture) this.mirror?.forget()
    else (this.mirror ??= new Mirror(drawn.texture, drawn.depthTexture as DepthTexture)).keep(this.renderer, this.camera as PerspectiveCamera)
  }

  /**
   * A frame that throws is skipped and the game carries on. If it keeps happening, give up every
   * extra pass, then the renderer itself.
   */
  private stumble(err: unknown): void {
    this.stumbles += 1
    if (this.stumbles === 1) console.warn(err)
    if (LOST.test(err instanceof Error ? err.message : String(err))) this.pendingFallback = true
    else if (this.stumbles === 8 && this.quality !== 'low') this.setQuality('low')
    else if (this.stumbles === 40) this.pendingFallback = true
  }
}
