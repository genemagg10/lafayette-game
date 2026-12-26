import * as THREE from 'three'
import { output, positionWorld, vec4 } from 'three/tsl'
import type { Season, WeatherId } from './types.ts'
import type { World } from './world.ts'
import { createSky } from './sky.ts'
import { sunForClock } from './sun.ts'
import { damp } from './math.ts'
import { carLamps } from './cars.ts'
import { gradeGolden, gradeNight, roomLight, roomsLit } from './materials.ts'
import { FOOT, HEAD, setFog, throughAir } from './fog.ts'
import { fogTint } from './grade.ts'
import { rainfall, wetness } from './wet.ts'
import { bounceTint, farHaze, leafGlow, overcastShade, shaftColor, shaftGain, murk, windDir, windStrength, windTime } from './wind.ts'

/** How far below the horizon the sun is, in radians, when its last light has gone. */
const DOWN = -0.08

/** Far enough east for the fog to lie over all of town, in metres along x. */
const OVER = 9000
/** How far the bay's fog reaches by the hour. It comes over the ridge in the evening and is back at the bay by lunch. */
const TIDE = [[0, OVER], [9, OVER], [11, -4000], [12.5, -11000], [16.5, -11000], [19, -4500], [21, OVER], [24, OVER]]

function tide(hour: number): number {
  const next = Math.max(1, TIDE.findIndex(([at]) => at >= hour))
  const [[h0, x0], [h1, x1]] = [TIDE[next - 1], TIDE[next]]
  return THREE.MathUtils.mapLinear(hour, h0, h1, x0, x1)
}

export class Atmosphere {
  minutes = 14 * 60 + 40
  rate = 0.55
  season: Season = 'summer'
  weather: WeatherId = 'clear'
  forced = false
  fog = 0
  overcast = 0
  rain = 0
  wet = 0
  /** How much of a lamp or a signal shows in a wet street: all of it at night, little in the sun, and nothing in the dry. */
  sheen = 0
  /** How strong a rainbow is. It shows for a minute when the sun comes out after rain. */
  bow = 0
  /** How much of the bay's fog is about, and how much of it is over your head. */
  marine = 0
  under = 0
  /** How far east it has come, in metres along x. */
  private front = OVER
  /** Drops still in the air, which outlast the shower a little. */
  private drops = 0
  wind = 0.25
  sunAlt = 0.4
  night = 0
  /** How far the street lamps are on. */
  lamps = 0
  morning = 0
  shadows = true
  /** How dark the sun's shadows are. 0 when they are switched off, and once the sun is down. */
  shadowDepth = 0.94
  /** How far eyes have opened to the dark: 0 under street lamps, 1 out in the hills. */
  private sight = 0
  private readonly scene: THREE.Scene
  readonly sunDir = new THREE.Vector3(0.2, 0.8, -0.3)
  /** Where the light that throws the shadows stands: the sun, and after dark the moon. */
  readonly keyDir = new THREE.Vector3(0.2, 0.8, -0.3)
  private nextSwap = 90
  readonly sky: ReturnType<typeof createSky>
  readonly sun: THREE.DirectionalLight
  private readonly hemi: THREE.HemisphereLight
  private clock = 0
  private readonly fogColor = new THREE.Color()
  private readonly dusk = new THREE.Color(0xe0a67c)
  private readonly dayFog = new THREE.Color(0xb3cbe4)
  private readonly sunNoon = new THREE.Color(0xfff5e8)
  private readonly sunGold = new THREE.Color(0xffa45c)
  private readonly moonlight = new THREE.Color(0xc6d0e2)
  private readonly skyFill = new THREE.Color(0xc3d3e6)
  private readonly nightFill = new THREE.Color(0x93a2c6)
  private readonly dayGround = new THREE.Color(0x8a7a5c)
  private readonly nightGround = new THREE.Color(0x39404f)
  private readonly nightFog = new THREE.Color(0x1b2433)
  private readonly grayFog = new THREE.Color(0xaeb6bf)
  private readonly bankFog = new THREE.Color(0xd5dde4)
  /** The same two after dark, with nothing to light them but the town. */
  private readonly nightGray = new THREE.Color(0x272c37)
  private readonly nightBank = new THREE.Color(0x343a46)
  /** Fog over streets with lamps in them. */
  private readonly townBank = new THREE.Color(0x57514b)
  private readonly mist = new THREE.Color()
  private readonly shine = new THREE.Color()
  private readonly morningFog = new THREE.Color(0xe7eef2)
  /** The light that rain catches out in the open. */
  readonly air = new THREE.Color()
  /** Where the wind goes, in metres per second. */
  readonly gust = new THREE.Vector2()

  constructor(scene: THREE.Scene) {
    this.scene = scene
    this.sky = createSky()
    scene.add(this.sky.mesh)
    this.sun = new THREE.DirectionalLight(0xffe2b8, 2.8)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(1024, 1024)
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 320
    this.sun.shadow.camera.left = -72
    this.sun.shadow.camera.right = 72
    this.sun.shadow.camera.top = 72
    this.sun.shadow.camera.bottom = -72
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.06
    this.sun.shadow.radius = 2.2
    scene.add(this.sun, this.sun.target)
    this.hemi = new THREE.HemisphereLight(0xcfdcea, 0xb89a68, 0.9)
    scene.add(this.hemi)
    // Aerial perspective: every kilometre of air lifts the hills toward the sky,
    // which is what tells the eye that the ridge is far and the marquee is near.
    const fogScene = scene as THREE.Scene & { fogNode: unknown }
    fogScene.fog = null
    fogScene.fogNode = vec4(throughAir(output.rgb, positionWorld), output.a)
  }

  /** Half-width of the shadow box, in metres. The tier picks it. */
  shadowSpan = 72
  private readonly aimX = new THREE.Vector3()
  private readonly aimY = new THREE.Vector3()
  private readonly aim = new THREE.Vector3()

  /**
   * Centre the shadow box on the player in whole texels. A box that slides
   * freely re-rasterises every edge each frame, and the shade crawls as you walk.
   */
  private aimShadow(focus: THREE.Vector3): void {
    const span = this.shadowSpan
    const texel = (span * 2) / Math.max(256, this.sun.shadow.mapSize.x)
    this.aimX.set(0, 1, 0).cross(this.keyDir)
    if (this.aimX.lengthSq() < 1e-4) this.aimX.set(1, 0, 0)
    this.aimX.normalize()
    this.aimY.copy(this.keyDir).cross(this.aimX).normalize()
    const u = this.aim.copy(focus).dot(this.aimX)
    const v = this.aim.dot(this.aimY)
    this.aim
      .addScaledVector(this.aimX, Math.round(u / texel) * texel - u)
      .addScaledVector(this.aimY, Math.round(v / texel) * texel - v)
    this.sun.target.position.copy(this.aim)
    this.sun.position.copy(this.aim).addScaledVector(this.keyDir, 180)
    const lens = this.sun.shadow.camera as THREE.OrthographicCamera
    if (lens.right !== span) {
      lens.left = -span
      lens.right = span
      lens.top = span
      lens.bottom = -span
      lens.updateProjectionMatrix()
    }
  }

  get time(): number {
    return this.clock
  }

  setWeather(id: WeatherId | 'auto'): void {
    if (id === 'auto') {
      this.forced = false
      return
    }
    this.forced = true
    this.weather = id
  }

  toggleSeason(): Season {
    this.season = this.season === 'summer' ? 'winter' : this.season === 'winter' ? 'spring' : 'summer'
    return this.season
  }

  update(dt: number, paused: boolean, focus: THREE.Vector3, world: World, renderer: { toneMappingExposure: number }): void {
    this.clock += dt
    if (!paused) this.minutes += dt * this.rate
    this.minutes = ((this.minutes % 1440) + 1440) % 1440
    if (!this.forced) {
      this.nextSwap -= dt
      if (this.nextSwap <= 0) {
        // The sun likes to come out right after rain, when it can paint a rainbow.
        const roll = this.weather === 'rain' ? Math.random() * 0.7 : Math.random()
        // The bay's fog comes in the evening and is gone by lunch.
        const foggy = this.minutes < 600 || this.minutes > 1080 ? 0.3 : 0.1
        this.weather = roll < 0.7 - foggy ? 'clear' : roll < 0.7 ? 'fog' : roll < 0.88 ? 'overcast' : 'rain'
        this.nextSwap = 75 + Math.random() * 80
      }
    }
    const goal = {
      clear: [0, 0, 0, 0.22],
      fog: [0.4, 0.1, 0, 0.16],
      overcast: [0.2, 1, 0, 0.38],
      rain: [0.28, 1, 1, 0.72],
    }[this.weather]
    this.fog = damp(this.fog, goal[0], 0.32, dt)
    this.marine = damp(this.marine, this.weather === 'fog' ? 1 : 0, 0.24, dt)
    this.overcast = damp(this.overcast, goal[1], 0.32, dt)
    this.rain = damp(this.rain, goal[2], 0.4, dt)
    this.wind = damp(this.wind, goal[3], 0.3, dt)
    // A street is wet within seconds and takes a good minute to dry.
    const soaking = this.rain * 0.9 + this.under * 0.06
    this.wet = damp(this.wet, soaking, soaking > this.wet ? 0.25 : 0.028, dt)
    this.drops = damp(this.drops, this.rain, this.rain > this.drops ? 0.5 : 0.022, dt)

    const solar = sunForClock(this.minutes, this.season)
    const altitude = solar.altitude
    const azimuth = solar.azimuth
    const hour = this.minutes / 60
    this.sunAlt = altitude
    const cosA = Math.cos(altitude)
    this.sunDir.set(Math.sin(azimuth) * cosA, Math.sin(altitude), -Math.cos(azimuth) * cosA)
    const day = THREE.MathUtils.smoothstep(this.sunAlt, -0.08, 0.18)
    this.night = 1 - day
    const golden = (1 - THREE.MathUtils.smoothstep(this.sunAlt, 0.02, 0.35)) * THREE.MathUtils.smoothstep(this.sunAlt, -0.08, 0.16)
    const blue = (1 - THREE.MathUtils.smoothstep(this.sunAlt, -0.02, 0.05)) * THREE.MathUtils.smoothstep(this.sunAlt, -0.22, -0.04)
    this.morning = THREE.MathUtils.smoothstep(hour, 5.4, 7.1) * (1 - THREE.MathUtils.smoothstep(hour, 9.2, 11.4))
    // Once the sun is down the same light is a full moon, which rises as the sun sets. It throws shadows too.
    const moonUp = 1 - THREE.MathUtils.smoothstep(this.sunAlt, -0.2, DOWN)
    this.keyDir.copy(this.sunDir)
    if (this.sunAlt < DOWN) this.keyDir.negate()
    this.aimShadow(focus)
    // Fog that was asked for is here, whatever the hour.
    const reach = this.forced ? OVER : tide(hour)
    this.front = dt > 0.5 ? reach : damp(this.front, reach, 0.2, dt)
    const here = this.marine * (1 - THREE.MathUtils.smoothstep(focus.x, this.front - 1700, this.front + 1700))
    const below = 1 - THREE.MathUtils.smoothstep(focus.y, FOOT, HEAD)
    this.under = here * below
    // Key light carries the picture. Sky light fills the shade blue instead of a flat lift.
    const veil = (1 - this.overcast * 0.82) * (1 - this.fog * 0.4) * (1 - this.under * 0.8)
    this.sun.intensity = (day * (5.4 - golden * 1.5) + moonUp * 0.62) * veil
    this.sun.color.copy(this.sunNoon).lerp(this.sunGold, golden)
    if (moonUp > 0) this.sun.color.copy(this.moonlight)
    if (moonUp > 0) leafGlow.value.copy(this.moonlight).multiplyScalar(moonUp * veil * 0.07)
    else leafGlow.value.set(0xffffff).multiplyScalar(veil * THREE.MathUtils.smoothstep(this.sunAlt, DOWN, 0.05))
    this.hemi.color.copy(this.skyFill).lerp(this.nightFill, this.night).lerp(this.grayFog, Math.max(this.overcast, this.under) * day)
    this.hemi.groundColor.copy(this.dayGround).lerp(this.nightGround, this.night)
    this.hemi.intensity = 0.2 + day * (0.27 + this.overcast * 0.85 + this.under) + golden * 0.34 + this.night * 0.55
    bounceTint.value.set(0xb89a68)
    this.shadowDepth = this.shadows ? 0.94 * THREE.MathUtils.smoothstep(day, 0.02, 0.14) + 0.86 * THREE.MathUtils.smoothstep(moonUp, 0.02, 0.3) : 0

    this.sky.mesh.position.copy(focus)
    this.sky.uSun.value.copy(this.sunDir)
    this.sky.uAlt.value = this.sunAlt
    this.sky.uOvercast.value = this.overcast
    this.sky.uEye.value.copy(focus)
    this.sky.uDrift.value.set(this.clock * 0.00042, this.clock * 0.00019)
    this.scene.environmentIntensity = 0.36 + day * (0.25 + Math.max(this.overcast * 0.23, this.under * 0.38))
    gradeGolden.value = golden
    gradeNight.value = this.night
    windTime.value = this.clock
    windStrength.value = 0.16 + this.wind * 0.9
    windDir.value.set(Math.cos(this.clock * 0.05), Math.sin(this.clock * 0.05))
    overcastShade.value = Math.max(this.overcast, this.under * 0.85)
    farHaze.value = this.fog * 0.6 + this.rain * 0.14 + golden * 0.1 + blue * 0.06
    murk.value = farHaze.value + this.under * 0.45
    // The sun draws lines through the trees when it stands in fog.
    shaftGain.value = this.under * day * 1.1
    shaftColor.value.set(golden > 0.2 ? 1 : 0.9, golden > 0.2 ? 0.68 : 0.9, golden > 0.2 ? 0.34 : 0.78)

    this.fogColor.copy(this.nightFog).lerp(this.dayFog, day).lerp(this.dusk, golden * 0.8)
    if (this.overcast > 0.4) this.fogColor.lerp(this.mist.copy(this.nightGray).lerp(this.grayFog, day), this.overcast)
    if (this.fog > 0.2) this.fogColor.lerp(this.mist.copy(this.nightBank).lerp(this.bankFog, day), this.fog * 0.7)
    if (this.morning > 0.2) this.fogColor.lerp(this.morningFog, this.morning * 0.45)
    fogTint.value.copy(this.fogColor)
    // From above the sun is on it. From below it is what gets through.
    this.mist.copy(this.townBank).lerp(this.nightBank, this.sight).lerp(this.bankFog, day).lerp(this.dusk, golden * 0.35).multiplyScalar(1 + (1 - below) * 0.3)
    this.shine.copy(this.sun.color).multiplyScalar(day * (0.55 + golden * 0.4) + moonUp * 0.05)
    setFog(this.marine, this.front, this.clock, this.mist, this.keyDir, this.shine)
    const dark = 1 - Math.min(1, world.lamplight.around(focus.x, focus.z) / 0.9)
    this.sight = dt > 0.5 ? dark : damp(this.sight, dark, 0.7, dt)
    renderer.toneMappingExposure = 0.88 + golden * 0.12 + this.night * (0.5 + this.sight * 0.7) + Math.max(this.overcast, this.under) * 0.12

    wetness.value = this.wet
    rainfall.value = this.rain
    carLamps.value = Math.min(1, this.night + golden * 0.35 + this.rain * 0.4 + this.under * 0.4)
    const windows = Math.max(this.night * 1.7, golden * 0.95 + blue * 1.25)
    world.windowMat.emissiveIntensity = windows
    roomsLit.value = Math.min(1, windows)
    roomLight.value = 0.1 + Math.min(1, windows) * 0.75
    world.storeMat.emissiveIntensity = windows * 1.15
    this.lamps = Math.min(1, Math.max(this.night, golden * 0.7 + blue))
    world.lampMat.emissiveIntensity = this.lamps * 2.4
    world.light(this.lamps)
    this.air.copy(this.fogColor).multiplyScalar(1.5)
    this.sheen = this.wet > 0.02 ? 1 - day * (1 - this.overcast) * 0.8 : 0
    this.bow = this.drops * (1 - this.overcast) ** 1.5 * (1 - this.marine) * THREE.MathUtils.smoothstep(this.sunAlt, 0.03, 0.14)
    this.gust.copy(windDir.value).multiplyScalar(0.5 + this.wind * 2.6)
  }
}

