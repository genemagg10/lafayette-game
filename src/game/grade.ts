import { Color } from 'three/webgpu'
import { uniform } from 'three/tsl'

/** Fog color shared by the height fog and the god-ray march. */
export const fogTint = uniform(new Color(0xc5d7ea))
export const fogHeight = uniform(104)
export const fogDensity = uniform(0.00115)
