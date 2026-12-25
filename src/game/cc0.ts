import { RepeatWrapping, type WebGPURenderer } from 'three/webgpu'
import { loadKtx } from './ktx.ts'
import { surface, surfaceMean, type SurfaceName } from './materials.ts'

/** Each map, and its average colour in linear light, taken from the 1×1 mip in the file. */
const FILES: Record<SurfaceName, { file: string; mean: [number, number, number] }> = {
  asphalt: { file: 'assets/land/asphalt.ktx2', mean: [0.1298, 0.1292, 0.124] },
  concrete: { file: 'assets/cc0/ktx/concrete_wall_006_diff.ktx2', mean: [0.102, 0.084, 0.067] },
  plaster: { file: 'assets/cc0/ktx/plastered_wall_02_diff.ktx2', mean: [0.491, 0.445, 0.356] },
  brick: { file: 'assets/cc0/ktx/brick_wall_02_diff.ktx2', mean: [0.407, 0.323, 0.223] },
  wood: { file: 'assets/cc0/ktx/wood_planks_diff.ktx2', mean: [0.171, 0.084, 0.041] },
  grass: { file: 'assets/cc0/ktx/leafy_grass_diff.ktx2', mean: [0.31, 0.238, 0.11] },
  dryGrass: { file: 'assets/cc0/ktx/withered_grass_diff.ktx2', mean: [0.423, 0.301, 0.202] },
  soil: { file: 'assets/cc0/ktx/brown_mud_leaves_01_diff.ktx2', mean: [0.141, 0.098, 0.038] },
}

/** Diffuse maps. Each one drops into its material node as it lands; the title never waits. */
export async function streamSurfaces(renderer: WebGPURenderer, base: string): Promise<void> {
  await Promise.all(
    (Object.keys(FILES) as SurfaceName[]).map(async (name) => {
      const { file, mean } = FILES[name]
      const tex = await loadKtx(renderer, base, file)
      if (!tex) return
      tex.wrapS = RepeatWrapping
      tex.wrapT = RepeatWrapping
      tex.anisotropy = 8
      surface[name].value = tex
      surfaceMean[name].value.set(...mean)
    }),
  )
}
