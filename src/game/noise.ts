import { DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three/webgpu'

const SIZE = 256

/** Tileable value-noise fbm. R is the cloud body, G is a finer break-up for the edges. */
function cloudNoise(): DataTexture {
  const lattice = (period: number, seed: number) => {
    const cells = new Float32Array(period * period)
    let s = seed
    for (let i = 0; i < cells.length; i++) {
      s = (s * 16807) % 2147483647
      cells[i] = s / 2147483647
    }
    return (x: number, y: number) => {
      const fx = (x / SIZE) * period
      const fy = (y / SIZE) * period
      const x0 = Math.floor(fx) % period
      const y0 = Math.floor(fy) % period
      const tx = fx - Math.floor(fx)
      const ty = fy - Math.floor(fy)
      const u = tx * tx * (3 - 2 * tx)
      const v = ty * ty * (3 - 2 * ty)
      const x1 = (x0 + 1) % period
      const y1 = (y0 + 1) % period
      const a = cells[y0 * period + x0] * (1 - u) + cells[y0 * period + x1] * u
      const b = cells[y1 * period + x0] * (1 - u) + cells[y1 * period + x1] * u
      return a * (1 - v) + b * v
    }
  }
  const octaves = [4, 8, 16, 32, 64].map((period, i) => lattice(period, 41 + i * 97))
  const data = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n = octaves.map((at) => at(x, y))
      const body = n[0] * 0.5 + n[1] * 0.26 + n[2] * 0.14 + n[3] * 0.07 + n[4] * 0.03
      const fine = n[2] * 0.4 + n[3] * 0.35 + n[4] * 0.25
      const o = (y * SIZE + x) * 4
      data[o] = Math.round(body * 255)
      data[o + 1] = Math.round(fine * 255)
      data[o + 3] = 255
    }
  }
  const tex = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType)
  tex.wrapS = RepeatWrapping
  tex.wrapT = RepeatWrapping
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.generateMipmaps = true
  tex.colorSpace = LinearSRGBColorSpace
  tex.needsUpdate = true
  return tex
}

let noise: DataTexture | null = null

/** Shared with the road and hill materials, so the whole town pays for one noise map. */
export function noiseTexture(): DataTexture {
  noise ??= cloudNoise()
  return noise
}
