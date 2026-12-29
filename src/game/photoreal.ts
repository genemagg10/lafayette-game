import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { TilesRenderer } from '3d-tiles-renderer/three'
import {
  GLTFExtensionsPlugin,
  GoogleCloudAuthPlugin,
  ReorientationPlugin,
  TilesFadePlugin,
} from '3d-tiles-renderer/plugins'
import type { Quality } from './pipeline.ts'

/** Game origin used by the baked map. Tiles are recentered here so walkers stay on the streets. */
const ORIGIN = { lat: 37.888, lon: -122.125 }

export class PhotorealTown {
  readonly group = new THREE.Group()
  active = false
  private tiles: TilesRenderer | null = null
  private readonly ray = new THREE.Raycaster()
  private readonly down = new THREE.Vector3(0, -1, 0)
  private readonly origin = new THREE.Vector3()
  private aligned = false

  private readonly scene: THREE.Scene
  private readonly camera: THREE.Camera
  private readonly renderer: WebGPURenderer
  private readonly base: string

  constructor(scene: THREE.Scene, camera: THREE.Camera, renderer: WebGPURenderer, base: string) {
    this.scene = scene
    this.camera = camera
    this.renderer = renderer
    this.base = base
    this.group.name = 'photoreal-tiles'
    // The tiles plugin puts +X west and +Z north. The town frame is +X east and +Z south.
    this.group.rotation.y = Math.PI
  }

  /**
   * Start Google Photorealistic 3D Tiles when a key is present and the device is not low-end.
   * Any failure leaves the hand-built town in place.
   */
  async start(quality: Quality, onReady: () => void): Promise<boolean> {
    const key = (import.meta.env.VITE_GOOGLE_MAPS_KEY ?? '').trim()
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    if (!key || quality === 'low' || (memory !== undefined && memory <= 2)) return false
    try {
      const draco = new DRACOLoader().setDecoderPath(`${this.base}draco/`)
      const ktx = new KTX2Loader().setTranscoderPath(`${this.base}basis/`).detectSupport(this.renderer)
      const tiles = new TilesRenderer()
      tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }))
      tiles.registerPlugin(
        new ReorientationPlugin({
          lat: (ORIGIN.lat * Math.PI) / 180,
          lon: (ORIGIN.lon * Math.PI) / 180,
          height: 0,
        }),
      )
      tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco, ktxLoader: ktx }))
      tiles.registerPlugin(new TilesFadePlugin())
      const phone = matchMedia('(pointer: coarse)').matches
      tiles.errorTarget = phone ? 28 : quality === 'high' ? 12 : 18
      tiles.lruCache.maxSize = phone ? 280 : quality === 'high' ? 900 : 520
      tiles.lruCache.minSize = phone ? 180 : 320
      tiles.lruCache.maxBytesSize = phone ? 180 * 1024 * 1024 : quality === 'high' ? 640 * 1024 * 1024 : 360 * 1024 * 1024
      tiles.lruCache.minBytesSize = phone ? 90 * 1024 * 1024 : 180 * 1024 * 1024
      tiles.setCamera(this.camera)
      this.fitResolution(tiles)
      this.group.add(tiles.group)
      this.scene.add(this.group)
      this.tiles = tiles
      // The load camera may not be over downtown yet. Look at the boulevard so the first tiles stream.
      this.camera.position.set(453, 220, -360)
      this.camera.lookAt(453, 110, -440)
      this.camera.updateMatrixWorld()
      const ready = await this.waitForGround(14000)
      if (!ready) {
        this.dispose()
        return false
      }
      this.active = true
      onReady()
      return true
    } catch (err) {
      console.warn('Photoreal tiles unavailable', err)
      this.dispose()
      return false
    }
  }

  update(anchorY: number): void {
    const tiles = this.tiles
    if (!tiles) return
    this.fitResolution(tiles)
    tiles.update()
    if (!this.aligned) this.align(anchorY)
    this.paintAttribution()
  }

  /** Ground height from a downward ray against the streamed tiles. */
  ground(x: number, z: number, refY: number | null): number | null {
    if (!this.tiles) return null
    const top = (refY ?? 180) + 80
    this.origin.set(x, top, z)
    this.ray.set(this.origin, this.down)
    this.ray.far = 220
    const hits = this.ray.intersectObject(this.group, true)
    const hit = hits.find((item) => item.point.y < top - 1)
    return hit ? hit.point.y : null
  }

  attributions(): string {
    const tiles = this.tiles
    if (!tiles) return ''
    const list: { type: string; value: unknown }[] = []
    tiles.getAttributions(list)
    return list
      .map((item) => String(item.value ?? ''))
      .filter(Boolean)
      .join(' · ')
  }

  private fitResolution(tiles: TilesRenderer): void {
    const canvas = this.renderer.domElement
    tiles.setResolution(this.camera, Math.max(1, canvas.width), Math.max(1, canvas.height))
  }

  private async waitForGround(timeoutMs: number): Promise<boolean> {
    const start = performance.now()
    while (performance.now() - start < timeoutMs) {
      this.tiles?.update()
      if (this.ground(453, -440, 120) != null) return true
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return false
  }

  private align(anchorY: number): void {
    const hit = this.ground(453.2, -439.7, anchorY)
    if (hit == null) return
    this.group.position.y += anchorY - hit
    this.aligned = true
  }

  private paintAttribution(): void {
    const root = document.getElementById('maps-attrib')
    const text = document.getElementById('maps-attrib-text')
    if (!root || !text) return
    root.hidden = !this.active
    const copy = this.attributions()
    text.textContent = copy || 'Google Maps'
  }

  dispose(): void {
    this.active = false
    this.tiles?.dispose()
    this.tiles = null
    this.group.removeFromParent()
    const root = document.getElementById('maps-attrib')
    if (root) root.hidden = true
  }
}
