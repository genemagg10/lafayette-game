import { EnvironmentNode, MeshPhysicalNodeMaterial, type NodeBuilder } from 'three/webgpu'
import type { Texture } from 'three'
import { attribute, dot, float, Fn, fwidth, mix, normalView, pmremTexture, positionGeometry, positionLocal, positionView, positionViewDirection, sin, smoothstep, step, uniform, varying, vec3 } from 'three/tsl'

type V3 = ReturnType<typeof vec3>
type V1 = ReturnType<typeof float>
type V4 = { rgb: V3; x: V1; y: V1; z: V1; w: V1; a: V1 }

/** Head and tail lamps. 0 by day. */
export const carLamps = uniform(0)

/**
 * The sky, with a street around it. The probe the town is lit by sees open sky down to the horizon, but a car in
 * town mirrors trees and house fronts there and dark road below, and that band is most of what makes paint look like paint.
 */
const street = Fn(([sky]: [V3], builder: NodeBuilder) => {
  const { getUV, getTextureLevel } = (builder as unknown as { context: { getUV: () => V3; getTextureLevel: () => V1 } }).context
  const way = getUV()
  const soft = getTextureLevel().mul(0.5)
  const round = way.z.abs().add(way.x.abs()).add(0.001)
  const turn = way.x.div(round)
  const over = way.z.div(round)
  // Treetops and roofs, uneven as they go round.
  const top = sin(turn.mul(9).add(over.mul(4))).mul(0.045).add(sin(turn.mul(17).add(over.mul(23)).add(1)).mul(0.03)).add(0.2)
  const above = smoothstep(top.sub(0.035).sub(soft), top.add(0.035).add(soft), way.y)
  const below = smoothstep(float(0.03).add(soft), float(-0.03).sub(soft), way.y)
  const light = (sky as unknown as V4).rgb
  // Leaves, plaster and asphalt have colors of their own, whatever the sky's is.
  const bright = dot(light, vec3(0.25, 0.6, 0.15)).toVar()
  const walls = vec3(0.27, 0.29, 0.24).mul(bright)
  const road = vec3(0.4, 0.39, 0.37).mul(bright)
  return mix(mix(walls, light, above), road, below)
})

/** The light inside a bus. */
const LIT = vec3(1, 0.92, 0.78)

const probes = new WeakMap<Texture, object>()

class CarMaterial extends MeshPhysicalNodeMaterial {
  setupEnvironment(builder: NodeBuilder): never {
    const given = (builder as unknown as { environmentNode: { isTextureNode?: boolean; value: Texture } | null }).environmentNode
    if (!given) return null as never
    let sky: unknown = given
    // Three turns a plain texture into one that can be read by direction, but not one that is inside another node.
    if (given.isTextureNode) {
      sky = probes.get(given.value)
      if (!sky) probes.set(given.value, (sky = pmremTexture(given.value) as unknown as object) as object)
    }
    return new EnvironmentNode(street(sky as never) as never) as never
  }
}

function dress(glass: boolean): MeshPhysicalNodeMaterial {
  const tint = attribute('_tint', 'vec4') as unknown as V4
  const surf = attribute('_surf', 'vec4') as unknown as V4
  const paint = attribute('paint', 'vec4') as unknown as V4
  const mat = new CarMaterial({ clearcoat: 1, clearcoatRoughness: 0.03 })
  mat.clearcoatRoughnessNode = float(0.03) as never
  // Colour was baked as a square root. The fourth value is 1 for paint and a half for other glossy things.
  const base = tint.rgb.mul(tint.rgb)
  if (glass) {
    mat.colorNode = base as never
    mat.transparent = true
    // More of a mirror, and so harder to see through, toward the edges.
    const graze = float(1).sub(dot(normalView, positionViewDirection).clamp(0, 1))
    mat.opacityNode = tint.a.add(tint.a.oneMinus().mul(graze.pow(4).mul(0.9).add(0.04))) as never
    mat.roughnessNode = float(0.08) as never
    mat.metalnessNode = float(0) as never
    // The side windows of a bus after dark, with the lights on behind them.
    const side = varying(step(1.1, positionGeometry.x.abs()).mul(smoothstep(-4.9, -4.2, positionGeometry.z)))
    mat.emissiveNode = LIT.mul(side).mul(step(1.5, paint.w)).mul(carLamps).mul(0.2) as never
    mat.depthWrite = false
    return mat
  }
  const own = base.mul(paint.rgb.sub(1).mul(step(0.75, tint.a)).add(1))
  // A gap between panels thinner than a dot on the screen comes out as dashes. It fades to a shade of the paint instead.
  const gap = step(0.06, tint.a).mul(step(tint.a, 0.2))
  const pixel = fwidth(positionView).length()
  const thin = smoothstep(0.003, 0.011, pixel)
  mat.colorNode = mix(own, paint.rgb.mul(0.62), gap.mul(thin)) as never
  mat.clearcoatNode = step(0.25, tint.a) as never
  mat.roughnessNode = surf.x as never
  mat.metalnessNode = surf.y as never
  mat.aoNode = surf.w as never
  // A bus adds 2 to its brake light, or 4 on the way to the second place on its sign.
  const bus = step(1.5, paint.w)
  const second = step(3.5, paint.w)
  const brake = paint.w.sub(bus.add(second).mul(2))
  const driven = step(-0.5, brake)
  const lamps = carLamps.mul(driven)
  const first = step(0.79, surf.z).mul(step(surf.z, 0.815))
  const other = step(0.815, surf.z).mul(step(surf.z, 0.85))
  mat.positionNode = positionLocal.mul(first.mul(second).add(other.mul(second.oneMinus())).mul(bus).oneMinus()) as never
  // After dark the lights are on inside, but not over the driver. From down the street that is the color of its windows.
  const at = positionGeometry
  const behind = smoothstep(-4.9, -4.2, at.z)
  const cabin = varying(step(at.x.abs(), 1.12).mul(step(0.5, at.y)).mul(step(at.y, 2.88)).mul(step(at.z, 5.8)).mul(behind))
  const pane = step(surf.x, 0.08).mul(step(0.25, tint.a)).mul(step(tint.a, 0.75)).mul(varying(behind))
  const aboard = LIT.mul(own.mul(cabin).mul(1.6).add(pane.mul(0.24))).mul(bus).mul(lamps)
  const front = surf.z.sub(0.5).max(0).mul(2)
  const back = float(0.5).sub(surf.z).max(0).mul(2)
  // The thin strips burn by day too, as they do on anything recent.
  const strip = step(0.5, front).mul(step(front, 0.7)).mul(driven)
  mat.emissiveNode = vec3(1, 0.95, 0.86).mul(front.mul(lamps).mul(3.4).add(strip.mul(0.9)))
    .add(vec3(1, 0.025, 0.015).mul(back).mul(lamps.mul(0.6).add(brake.max(0).mul(step(0.75, back).mul(1.9).add(0.5)))))
    .add(aboard) as never
  return mat
}

let body: MeshPhysicalNodeMaterial | null = null
let panes: MeshPhysicalNodeMaterial | null = null

/**
 * Every solid part of every car. Colour and finish are per vertex; `paint` is per car, with the
 * brake light in its fourth value, or -1 when all its lamps are off. A bus has 2 or 4 on top of that.
 */
export function carMaterial(): MeshPhysicalNodeMaterial {
  body ??= dress(false)
  return body
}

export function glassMaterial(): MeshPhysicalNodeMaterial {
  panes ??= dress(true)
  return panes
}
