import { SRGBColorSpace, type Texture, type WebGPURenderer } from 'three/webgpu'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

/** Mips to keep, from the top. Past these a mip is smaller than one compressed block, which Safari reads as black. */
const MIPS = 9

let shared: { loader: KTX2Loader; renderer: WebGPURenderer } | null = null

/** One loader for every compressed picture, so they share a decoder. */
function loaderFor(renderer: WebGPURenderer, base: string): KTX2Loader {
  if (shared?.renderer !== renderer) {
    shared?.loader.dispose()
    shared = { loader: new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(renderer), renderer }
  }
  return shared.loader
}

/** A compressed colour picture, or null when it can't be had. The game looks plainer without it and still runs. */
export async function loadKtx(renderer: WebGPURenderer, base: string, file: string): Promise<Texture | null> {
  try {
    const tex: Texture = await loaderFor(renderer, base).loadAsync(base + file)
    tex.mipmaps!.length = Math.min(tex.mipmaps!.length, MIPS)
    tex.colorSpace = SRGBColorSpace
    tex.needsUpdate = true
    return tex
  } catch (err) {
    console.warn('picture unavailable', file, err)
    return null
  }
}
