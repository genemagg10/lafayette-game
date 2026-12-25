import { RepeatWrapping, SRGBColorSpace } from 'three/webgpu'
import type { WebGPURenderer } from 'three/webgpu'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { surface, surfaceMean, type SurfaceName } from './materials.ts'

/** Each map, and its average colour in linear light, taken from the 1×1 mip in the file. */
const FILES: Record<SurfaceName, { file: string; mean: [number, number, number] }> = {
  asphalt: { file: 'asphalt_02', mean: [0.112, 0.112, 0.093] },
  concrete: { file: 'concrete_wall_006', mean: [0.102, 0.084, 0.067] },
  plaster: { file: 'plastered_wall_02', mean: [0.491, 0.445, 0.356] },
  brick: { file: 'brick_wall_02', mean: [0.407, 0.323, 0.223] },
  wood: { file: 'wood_planks', mean: [0.171, 0.084, 0.041] },
  grass: { file: 'leafy_grass', mean: [0.31, 0.238, 0.11] },
  dryGrass: { file: 'withered_grass', mean: [0.423, 0.301, 0.202] },
  soil: { file: 'brown_mud_leaves_01', mean: [0.141, 0.098, 0.038] },
}

/** Mips from 1024 px down to 4, the size of one compressed block. Safari gets the smaller ones wrong. */
const MIPS = 9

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
        const { file, mean } = FILES[name]
        const tex = await loader.loadAsync(`${base}assets/cc0/ktx/${file}_diff.ktx2`)
        tex.mipmaps.length = Math.min(tex.mipmaps.length, MIPS)
        tex.wrapS = RepeatWrapping
        tex.wrapT = RepeatWrapping
        tex.anisotropy = 8
        tex.colorSpace = SRGBColorSpace
        tex.needsUpdate = true
        surface[name].value = tex
        surfaceMean[name].value.set(...mean)
      } catch (err) {
        console.warn('surface map unavailable', name, err)
      }
    }),
  )
  loader.dispose()
}
