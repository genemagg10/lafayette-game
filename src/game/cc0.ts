import { RepeatWrapping, SRGBColorSpace } from 'three/webgpu'
import type { WebGPURenderer } from 'three/webgpu'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { surface, type SurfaceName } from './materials.ts'

const FILES: Record<SurfaceName, string> = {
  asphalt: 'asphalt_02',
  concrete: 'concrete_wall_006',
  plaster: 'plastered_wall_02',
  brick: 'brick_wall_02',
  wood: 'wood_planks',
  grass: 'leafy_grass',
  dryGrass: 'withered_grass',
  soil: 'brown_mud_leaves_01',
}

/** Poly Haven KTX2 diffuse maps. Each one drops into its material node as it lands; the title never waits. */
export async function streamSurfaces(renderer: WebGPURenderer, base: string): Promise<void> {
  const loader = new KTX2Loader().setTranscoderPath(`${base}basis/`)
  try {
    loader.detectSupport(renderer)
  } catch (err) {
    console.warn('CC0 textures unavailable', err)
    return
  }
  await Promise.all(
    (Object.keys(FILES) as SurfaceName[]).map(async (name) => {
      try {
        const tex = await loader.loadAsync(`${base}assets/cc0/ktx/${FILES[name]}_diff.ktx2`)
        tex.wrapS = RepeatWrapping
        tex.wrapT = RepeatWrapping
        tex.anisotropy = 8
        tex.colorSpace = SRGBColorSpace
        tex.needsUpdate = true
        surface[name].value = tex
      } catch (err) {
        console.warn('surface map unavailable', name, err)
      }
    }),
  )
  loader.dispose()
}
