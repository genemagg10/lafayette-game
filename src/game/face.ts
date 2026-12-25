import * as THREE from 'three'
import { clamp, damp } from './math.ts'

/** What a face is doing, from 0 to 1 unless noted. */
export interface Expression {
  smile: number
  /** Below 0 is a frown. */
  brow: number
  /** How far the lids hang. Below 0 the eyes open wide. */
  lids: number
  /** Lower lids pushed up, as they are by a real smile. */
  squint: number
}

export const CALM: Expression = { smile: 0.08, brow: 0, lids: 0.13, squint: 0.05 }

/** Radians that shut each lid. The same numbers as SHUT and RISE in scripts/blender/human.py. */
const LIDS = { shut: 0.62, rise: 0.16 }
/** Seconds of a blink: down fast, a moment shut, up slower. */
const BLINK = { down: 0.075, shut: 0.035, up: 0.17 }
/** As far as an eyeball turns before the head has to. */
export const EYES = { side: 0.52, up: 0.34 }

const PARTS = ['eye', 'lid', 'under', 'brow', 'smile'] as const
type Part = (typeof PARTS)[number]

interface Half {
  /** -1 for the left. */
  out: number
  bone: Record<Part, THREE.Object3D>
  rest: Record<Part, THREE.Vector3>
}

/** Eyes, lids, brows and the corners of the mouth, on the bones people.py gives the kids. */
export class Face {
  private readonly halves: Half[] = []
  private readonly now: Expression = { ...CALM }
  private blinkT = -1
  private nextBlink = 1 + Math.random() * 3

  constructor(root: THREE.Object3D) {
    for (const side of ['l', 'r'] as const) {
      const bone = {} as Half['bone']
      const rest = {} as Half['rest']
      for (const part of PARTS) {
        const found = root.getObjectByName(`${part}_${side}`)
        if (!found) return
        bone[part] = found
        rest[part] = found.position.clone()
      }
      this.halves.push({ out: side === 'l' ? -1 : 1, bone, rest })
    }
  }

  blink(): void {
    if (this.blinkT < 0) this.blinkT = 0
  }

  /** `yaw` and `pitch` turn the eyes in the head: left and up are positive, like the bones. */
  update(dt: number, want: Expression, yaw: number, pitch: number): void {
    const { now } = this
    for (const key of ['smile', 'brow', 'lids', 'squint'] as const) now[key] = damp(now[key], want[key], key === 'smile' ? 7 : 11, dt)
    const shut = this.lidsDown(dt)
    const side = clamp(yaw, -EYES.side, EYES.side)
    const up = clamp(pitch, -EYES.up, EYES.up)
    // The upper lid rides on the eye, up and down.
    const hang = clamp(now.lids - up * 0.75, -0.3, 1)
    const upper = hang + (1 - hang) * shut
    const lower = clamp(now.squint, 0, 1) * (1 - shut) + shut
    for (const { out, bone, rest } of this.halves) {
      bone.eye.rotation.set(up, side, 0, 'YXZ')
      bone.lid.rotation.x = -LIDS.shut * upper
      bone.under.rotation.x = LIDS.rise * lower
      // The eyeball bulges at the front, so a closing lid needs a little more room.
      bone.lid.scale.setScalar(1 + 0.03 * Math.max(0, upper))
      bone.brow.position.copy(rest.brow)
      bone.brow.position.y += now.brow * (now.brow > 0 ? 0.0052 : 0.0034) - shut * 0.0006
      bone.brow.position.x -= out * Math.max(0, -now.brow) * 0.0016
      const pull = now.smile
      bone.smile.position.copy(rest.smile)
      bone.smile.position.x += out * pull * 0.0036
      bone.smile.position.y += pull * 0.0058
      bone.smile.position.z += pull * 0.003
    }
  }

  private lidsDown(dt: number): number {
    this.nextBlink -= dt
    if (this.nextBlink <= 0) {
      this.blink()
      // Now and then two in a row.
      this.nextBlink = Math.random() < 0.14 ? 0.32 : 1.8 + Math.random() * 1.6 + Math.random() * 3
    }
    if (this.blinkT < 0) return 0
    this.blinkT += dt
    const { down, shut, up } = BLINK
    const t = this.blinkT
    if (t >= down + shut + up) this.blinkT = -1
    const { smoothstep } = THREE.MathUtils
    return t < down + shut ? smoothstep(t, 0, down) : 1 - smoothstep(t, down + shut, down + shut + up)
  }
}
