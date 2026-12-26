import { Color, Vector2, Vector3, type Node } from 'three/webgpu'
import { Fn, If, cameraPosition, exp, float, mix, pow, select, smoothstep, texture, uniform, vec3, vec4 } from 'three/tsl'
import { aerial, fogTint } from './grade.ts'
import { noiseTexture } from './noise.ts'

type Float = Node<'float'>
type Vec2 = Node<'vec2'>
type Vec3 = Node<'vec3'>

/**
 * The fog that comes over the ridge from the bay. It is a layer of cloud at one height: from the street it is a
 * ceiling that the hills go up into, and from above it is a sea that the ridges stand out of. Thinner mist hangs
 * under it, down to the street. Both are known by height alone, so how much of them lies between the eye and a
 * thing is one sum, without steps along the way.
 */

/** How much of it there is today, from 0 to 1. */
export const layer = uniform(0)
/** How far it reaches from the west, in metres along x. */
const front = uniform(0)
/** Where the wind has carried it. */
const drift = uniform(new Vector2())
/** What it looks like by itself, and what comes through it around the sun, or the moon, and where that is. */
const body = uniform(new Color(0.72, 0.76, 0.8))
const shine = uniform(new Color(0, 0, 0))
const source = uniform(new Vector3(0, 1, 0))

/** Its foot and its head, in metres above the sea. Downtown is at 90, the reservoir at 135, the ridges at 200 to 300. */
export const FOOT = 172
export const HEAD = 246
/** Half the height over which either one fades. */
const EDGE = 15
/** How much of a view the layer takes in each metre. */
const CLOUD = 0.0036
/** The same for the mist, down on the streets of downtown, and the metres up over which it thins to a third. */
const MIST = 0.0015
const FALL = 45
/** How much of the sky straight up it takes, as seen from below. */
const LID = 1.9
/** The front is not a wall. Half of how wide it is. */
const SLOPE = 1700

export function setFog(amount: number, reach: number, time: number, color: Color, sun: Vector3, light: Color): void {
  layer.value = amount < 0.004 ? 0 : amount
  front.value = reach
  drift.value.set(time * -5.2, time * -1.4)
  body.value.copy(color)
  source.value.copy(sun)
  shine.value.copy(light)
}

const plain = (color: unknown) => vec3(color as Vec3)
const noiseAt = (at: Vec2) => texture(noiseTexture()).sample(at)
const covers = (x: Float) => smoothstep(front.add(SLOPE), front.sub(SLOPE), x)

/** All the mist up to a height. */
const mistTo = (y: Float) => exp(y.sub(90).div(-FALL)).mul(-FALL)

/** All of the layer up to a height above its foot, or above its head. */
function rampTo(y: Float): Float {
  const on = y.clamp(-EDGE, EDGE).add(EDGE)
  return on.mul(on).div(4 * EDGE).add(y.sub(EDGE).max(0))
}

/** The light in it, toward the sun and away from it. */
const around = (look: Vec3) => {
  const near = look.dot(source).max(0).toVar()
  const wide = near.mul(near).mul(near).mul(near).toVar()
  const tight = wide.mul(wide).mul(wide).toVar()
  return shine.mul(wide.mul(0.5).add(tight.mul(tight).mul(tight).mul(tight).mul(0.7)))
}

/** What the air and the fog make of a color at a place. */
export function throughAir(color: Vec3, place: Vec3): Vec3 {
  const way = place.sub(cameraPosition)
  const metres = way.length()
  const clear = aerial(metres)
  return Fn(() => {
    const seen = mix(color, plain(fogTint), clear).toVar()
    If(layer.greaterThan(0), () => {
      const eye = cameraPosition
      const rise = select(way.y.abs().lessThan(0.5), float(0.5), way.y).toVar()
      const to = eye.y.add(rise)
      // Metres on the way for each metre up.
      const each = metres.div(rise)
      const mist = each.mul(mistTo(to).sub(mistTo(eye.y)))
      // It is not the same everywhere: look where the view goes through the middle of it. The bumps below reach 30 m past its edges.
      const reach = (height: number) => float(height).sub(eye.y).div(rise).clamp(0, 1)
      const spot = eye.xz.add(way.xz.mul(reach(FOOT - 30).add(reach(HEAD + 30)).mul(0.5))).toVar()
      const bumps = noiseAt(spot.add(drift).mul(1 / 2300))
      const lump = bumps.r.mul(0.65).add(bumps.g.mul(0.35)).toVar()
      const lift = lump.sub(0.5).mul(80)
      // Toward the bay it is deeper, and stands over the ridge like a wave.
      const head = smoothstep(-2600, -8000, spot.x).mul(190).add(HEAD).add(lift)
      const cloud = rampTo(to.sub(FOOT).add(lift)).sub(rampTo(eye.y.sub(FOOT).add(lift))).sub(rampTo(to.sub(head))).add(rampTo(eye.y.sub(head)))
      const deep = each.mul(cloud).mul(CLOUD).mul(covers(spot.x)).toVar()
      const light = plain(body).mul(lump.sub(0.5).mul(0.7).mul(deep.min(1)).add(1)).add(around(way.div(metres.max(0.001))))
      seen.assign(mix(light, seen, exp(mist.mul(MIST).add(deep).mul(layer).negate())))
    })
    return seen
  })() as unknown as Vec3
}

/** The fog in front of the sky: its color, and how much of the sky it takes. */
export function overhead(look: Vec3, eye: Vec3): Node<'vec4'> {
  return Fn(() => {
    const all = vec4(0, 0, 0, 0).toVar()
    If(layer.greaterThan(0), () => {
      const up = look.y.max(0.012)
      const spot = eye.xz.add(look.xz.div(up).mul(eye.y.negate().add((FOOT + HEAD) / 2).max(16))).toVar()
      const at = spot.add(drift)
      const lump = noiseAt(at.div(2300)).r.mul(0.6).add(noiseAt(at.div(520)).g.mul(0.4)).toVar()
      const lid = lump.mul(1.7).add(0.15).mul(LID).div(pow(up, float(0.4))).mul(covers(spot.x)).mul(smoothstep(HEAD + 20, FOOT + 10, eye.y))
      const mist = mistTo(eye.y).mul(-MIST).div(up)
      const share = exp(lid.add(mist).mul(layer).negate()).oneMinus()
      const light = plain(body).mul(lump.sub(0.5).mul(0.55).add(1)).add(around(look))
      all.assign(vec4(light, share))
    })
    return all
  })() as unknown as Node<'vec4'>
}
