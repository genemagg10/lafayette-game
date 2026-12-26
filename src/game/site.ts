import * as THREE from 'three'
import { Frame, type P, type Skins } from './kit.ts'
import type { Ring } from './paving.ts'
import type { Lettering, Panel } from './skins.ts'

export interface Sheet {
  /** Metres above the ground. */
  lift?: number
  holes?: Ring[]
  /** Only these triangles of the ring. */
  tris?: number[][]
  /** Over the asphalt too, where there is any. */
  street?: boolean
}

/** What a landmark needs from the tile it stands in. */
export interface Site {
  skins: Skins
  text: Lettering
  ground(x: number, z: number): number
  /** A wall you bump into. `top` is a height in the world. */
  block(poly: number[], top: number): void
  /** A canopy or a porch roof. You walk under it, and it keeps the rain off. */
  cover(poly: number[], top: number): void
  /** A clump of leaves: a shrub, a vine, a hedge. Middle, then how wide and tall it is. */
  bush(x: number, y: number, z: number, wide: number, tall: number, tint?: number): void
  /** A low mound of leaves without a shadow of its own, for beds that take hundreds. */
  clump(x: number, y: number, z: number, wide: number, tall: number, tint?: number): void
  /** Pavers, turf or bark, or concrete, laid over the ground in one sheet. Wild grass keeps off it. */
  lay(what: 'paver' | 'sod' | 'slab', ring: Ring, color: THREE.Color, sheet?: Sheet): void
  /** Brick paving from the foot of a wall out to the street. */
  pave(x1: number, z1: number, x2: number, z2: number): void
}

export const hex = (value: number, shade = 1) => new THREE.Color(value).multiplyScalar(shade)

export type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void

/** Stand a frame on two corners of a front, left to right for someone facing it. */
export function frontage(site: Site, x1: number, z1: number, x2: number, z2: number): { f: Frame; w: number } {
  const w = Math.hypot(x2 - x1, z2 - z1)
  const y = Math.max(site.ground(x1, z1), site.ground(x2, z2), site.ground((x1 + x2) / 2, (z1 + z2) / 2)) + 0.02
  return { f: new Frame(site.skins, x1, z1, (x2 - x1) / w, (z2 - z1) / w, y), w }
}

/** Lettering flat on the front of a frame. */
export function write(site: Site, f: Frame, s0: number, s1: number, y0: number, y1: number, d: number, paint: Paint | Panel, glow = 0.7, res = 90): Panel {
  const panel = typeof paint === 'function' ? site.text.panel((s1 - s0) * res, (y1 - y0) * res, paint) : paint
  site.text.hang(panel, ([[s0, y0, d], [s1, y0, d], [s1, y1, d], [s0, y1, d]] as P[]).map((p) => f.world(p)), glow)
  return panel
}

interface Type {
  ink?: string
  paper?: string
  font?: string
  rim?: string
  /** Share of the panel the letters fill, top to bottom. */
  size?: number
}

export const SERIF = 'Fraunces, Georgia, serif'
export const SANS = 'Outfit, system-ui, sans-serif'

/** One or more lines, centred. Leave out `paper` for letters mounted straight on the wall. */
export function words(text: string | string[], { ink = '#f6efdd', paper, font = SANS, rim, size = 0.6 }: Type = {}): Paint {
  return (g, w, h) => {
    if (paper) {
      g.fillStyle = paper
      g.fillRect(0, 0, w, h)
    }
    if (rim) {
      const t = Math.max(2, Math.min(w, h) * 0.05)
      g.strokeStyle = rim
      g.lineWidth = t
      g.strokeRect(t * 1.2, t * 1.2, w - t * 2.4, h - t * 2.4)
    }
    const lines = Array.isArray(text) ? text : [text]
    const step = h / lines.length
    g.fillStyle = ink
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    lines.forEach((line, i) => {
      g.font = `700 ${Math.round(step * size)}px ${font}`
      g.fillText(line, w / 2, step * (i + 0.54), w * 0.92)
    })
  }
}
