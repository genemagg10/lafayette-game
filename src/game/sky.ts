import { BackSide, Mesh, NodeMaterial, SphereGeometry, Vector2, Vector3 } from 'three/webgpu'
import { Fn, cross, dot, float, hash, max, mix, normalize, positionLocal, pow, smoothstep, step, texture, uniform, vec2, vec3 } from 'three/tsl'
import { overhead } from './fog.ts'
import { noiseTexture } from './noise.ts'

/** Radius of the moon in the sky, in radians. Four times life size, which is how it feels over a ridge. */
const MOON = 0.019

/**
 * The sky: a scattering-style gradient that follows the sun's height, a sun disc bright enough
 * to bloom, one drifting cumulus deck, and after dark the stars, a full moon opposite the sun and
 * the glow of the cities round the bay.
 */
export function createSky() {
  const uSun = uniform(new Vector3(0, 1, 0))
  const uAlt = uniform(0.4)
  const uOvercast = uniform(0)
  const uDrift = uniform(new Vector2())
  /** Where the eye is, for the fog. The probe looks out from somewhere else. */
  const uEye = uniform(new Vector3(0, 95, 0))
  /** 1 while the reflection probe is captured: no sun disc, a paler blue, and sunlit ground below. */
  const uProbe = uniform(0)

  const material = new NodeMaterial()
  material.side = BackSide
  material.depthWrite = false
  material.depthTest = false
  material.fog = false
  material.lights = false
  material.colorNode = Fn(() => {
    // The dome is centred on the camera, so its local position is the view direction.
    const dir = normalize(positionLocal)
    const sun = normalize(uSun)
    const h = dir.y
    const k = max(h, float(0))
    const sunDot = max(dot(dir, sun), float(0))
    const day = smoothstep(float(-0.12), float(0.2), uAlt)
    const golden = smoothstep(float(0.42), float(0.05), uAlt).mul(smoothstep(float(-0.14), float(0.06), uAlt))
    const facing = sunDot.mul(0.5).add(0.5)

    // Air is thickest at the horizon, so the blue pales on a curve rather than in bands.
    // Straight up, rounding can carry k past 1, and a power of a negative number is not a number.
    const low = max(float(1).sub(k), float(0))
    const air = pow(low, float(4.2))
    const noon = mix(vec3(0.085, 0.215, 0.56), vec3(0.6, 0.76, 0.93), air)
    const lowSun = mix(vec3(0.62, 0.42, 0.4), vec3(1.15, 0.52, 0.2), pow(facing, float(3)))
    const dusk = mix(vec3(0.13, 0.22, 0.47), lowSun, pow(low, float(5.5)))
    const night = mix(vec3(0.006, 0.01, 0.028), vec3(0.045, 0.055, 0.095), air)
    const col = mix(noon, dusk, golden).toVar()
    col.assign(mix(night, col, day))

    // One star at most in each cell of a grid around the eye, set off-centre so no rows show.
    const starAt = dir.mul(170)
    const cell = starAt.floor()
    const seed = cell.dot(vec3(1, 353, 719)).add(200000)
    const place = vec3(hash(seed.add(1200000)), hash(seed.add(400000)), hash(seed.add(800000))).mul(0.5).add(0.25)
    const near = smoothstep(float(0.24), float(0.05), starAt.sub(cell).sub(place).length())
    const bright = pow(smoothstep(float(0.965), float(1), hash(seed)), float(2)).mul(1.1)
    const dark = smoothstep(float(0.02), float(-0.12), uAlt).mul(smoothstep(float(0.02), float(0.3), h))
    col.addAssign(vec3(0.86, 0.92, 1).mul(near).mul(bright).mul(dark))

    // Oakland and San Francisco light the air over the western ridge, Walnut Creek and Concord the east.
    const late = smoothstep(float(0), float(-0.16), uAlt)
    const cities = smoothstep(float(-0.3), float(1), dir.x.negate()).mul(0.8).add(smoothstep(float(0.1), float(1), dir.x).mul(0.5)).add(0.25)
    col.addAssign(vec3(0.1, 0.066, 0.04).mul(pow(low, float(8))).mul(cities).mul(late))

    // The first probe is taken before there is a clock, with the sun straight up, and then it has no side.
    const across = normalize(vec3(sun.z.add(0.0001), 0, sun.x.negate()))
    const spot = vec2(dot(dir, across), dot(dir, cross(sun, across))).div(MOON)
    const inDisc = spot.length()
    const moonDot = max(dot(dir, sun).negate(), float(0))
    const moonUp = smoothstep(float(-0.05), float(-0.15), uAlt).mul(uOvercast.mul(-0.85).add(1))
    const seas = smoothstep(float(0.4), float(0.6), texture(noiseTexture()).sample(spot.mul(0.13).add(0.31)).r).mul(0.42).add(0.58)
    const disc = smoothstep(float(1), float(0.94), inDisc).mul(step(float(0), moonDot)).mul(uProbe.oneMinus())
    col.assign(mix(col, vec3(1.5, 1.44, 1.3).mul(seas).mul(inDisc.mul(inDisc).mul(-0.3).add(1)), disc.mul(moonUp)))
    col.addAssign(vec3(0.75, 0.85, 1.1).mul(pow(moonDot, float(700)).mul(0.2).add(pow(moonDot, float(40)).mul(0.035))).mul(moonUp))

    const sunTint = mix(vec3(1, 0.94, 0.82), vec3(1, 0.55, 0.24), golden)
    const glow = pow(sunDot, float(9)).mul(0.13).add(pow(sunDot, float(220)).mul(0.7))
    const clear = float(1).sub(uOvercast)
    col.addAssign(sunTint.mul(glow).mul(day).mul(clear))
    col.addAssign(sunTint.mul(smoothstep(float(0.99984), float(0.99992), sunDot)).mul(14).mul(day).mul(clear).mul(uProbe.oneMinus()))

    // Clouds sit on a flat deck, so they gather and flatten toward the horizon.
    const deck = vec2(dir.x, dir.z).div(k.add(0.24)).mul(0.17).add(uDrift)
    const map = texture(noiseTexture())
    const thick = (uv: unknown) => {
      const at = uv as typeof deck
      return map.sample(at).r.mul(0.72).add(map.sample(at.mul(3.7)).g.mul(0.28))
    }
    const body = thick(deck)
    const ahead = thick(deck.add(vec2(sun.x, sun.z).mul(0.022)))
    const floor = mix(float(0.575), float(0.2), uOvercast)
    const cover = smoothstep(floor, floor.add(0.17), body).mul(smoothstep(float(0.015), float(0.16), h))
    const lit = body.sub(ahead).mul(3.4).add(0.62).clamp(0, 1)
    const top = mix(vec3(1.02, 1.0, 0.97), vec3(1.25, 0.72, 0.46), golden)
    const base = mix(vec3(0.5, 0.57, 0.67), vec3(0.42, 0.33, 0.42), golden)
    const cloudDay = mix(mix(base, top, lit), vec3(0.46, 0.49, 0.53).mul(lit.mul(0.5).add(0.7)), uOvercast.mul(0.8))
    // The moon silvers what drifts past it, and the towns below warm the rest.
    const cloudNight = vec3(0.034, 0.035, 0.046).add(vec3(0.17, 0.19, 0.24).mul(pow(moonDot, float(14)).mul(lit).mul(moonUp))).add(vec3(0.05, 0.034, 0.022).mul(pow(low, float(4))).mul(cities))
    const cloud = mix(cloudNight, cloudDay, day)
    col.assign(mix(col, cloud, cover.mul(mix(float(0.86), float(0.97), uOvercast))))

    const fog = overhead(dir as never, uEye as never)
    col.assign(mix(col, fog.rgb, fog.a))

    // The probe lights everything in shade. Under a bare sky dome that shade came out navy blue, because
    // a street also gets light from the walls, trees and ground around it. So the probe's blue is paler.
    const grey = col.dot(vec3(0.2126, 0.7152, 0.0722))
    col.assign(mix(col, vec3(1.0, 1.0, 1.02).mul(grey), uProbe.mul(day).mul(0.62)))
    // Below the horizon only the probe looks: dry grass and pavement with the sun on them.
    const lawn = vec3(0.3, 0.265, 0.185).mul(max(sun.y, float(0)).mul(clear.mul(0.85).add(0.15)).mul(1.15).add(0.3))
    col.assign(mix(col, lawn.mul(day.mul(0.96).add(0.02)), smoothstep(float(-0.01), float(-0.14), h)))
    return col
  })()

  const mesh = new Mesh(new SphereGeometry(7000, 48, 24), material)
  mesh.frustumCulled = false
  mesh.renderOrder = -2
  return { mesh, uSun, uAlt, uOvercast, uDrift, uEye, uProbe }
}

export type Sky = ReturnType<typeof createSky>
