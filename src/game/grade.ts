import { Color } from 'three/webgpu'
import { exp, length, smoothstep, uniform, vec3 } from 'three/tsl'
import { farHaze } from './wind.ts'

/** The color of far-off air. */
export const fogTint = uniform(new Color(0xc5d7ea))

/**
 * How much of a thing the air hides at a distance, for red, green and blue. Clear air takes the
 * blue first and gives it back as haze, which is why Mt. Diablo, 18 km off, looks blue and pale.
 */
export function aerial(metres: ReturnType<typeof length>) {
  const clear = exp(vec3(0.03, 0.038, 0.055).mul(metres.div(-1000))).oneMinus()
  const weather = smoothstep(80, 1500, metres).add(smoothstep(1500, 9000, metres).mul(0.8)).mul(farHaze)
  return clear.add(weather).clamp(0, 0.97)
}
