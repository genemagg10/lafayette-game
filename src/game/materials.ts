import { UI_FONT } from './pieces.ts'
import {
  BackSide,
  CanvasTexture,
  ClampToEdgeWrapping,
  DataTexture,
  DoubleSide,
  LinearSRGBColorSpace,
  MeshStandardNodeMaterial,
  type Node,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  color,
  float,
  fract,
  frameGroup,
  fwidth,
  instanceColor,
  materialColor,
  materialRoughness,
  mix,
  modelViewMatrix,
  normalLocal,
  normalWorldGeometry,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  positionView,
  positionWorld,
  screenCoordinate,
  screenSize,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl'
import { hash01 } from './math.ts'
import { town } from './palette.ts'
import { ROOM_H, ROOM_W } from './facades.ts'
import { noiseTexture } from './sky.ts'
import { canopySway, sunDirShade, swayFromHeight, swayFromTip, windStrength, windTime } from './wind.ts'
import { raised, sunk } from './sink.ts'
import { SHEET } from './paint.ts'

/** A 1×1 stand-in, so a surface is plain until its map lands. White for a colour map, or three plain numbers. */
function blank(...data: number[]): DataTexture {
  const tex = new DataTexture(new Uint8Array(data.length ? [...data, 255] : [255, 255, 255, 255]), 1, 1)
  if (!data.length) tex.colorSpace = SRGBColorSpace
  tex.wrapS = RepeatWrapping
  tex.wrapT = RepeatWrapping
  tex.needsUpdate = true
  return tex
}

/**
 * Surface maps by role. They stream in after the title; the materials below read
 * whichever texture each node holds, so nothing recompiles when one arrives.
 */
export const surface = {
  asphalt: texture(blank()),
  concrete: texture(blank()),
  plaster: texture(blank()),
  brick: texture(blank()),
  wood: texture(blank()),
  grass: texture(blank()),
  dryGrass: texture(blank()),
  soil: texture(blank()),
}

export type SurfaceName = keyof typeof surface

/** The average colour of the map in each surface. White until it lands, like the stand-in. */
export const surfaceMean = {
  asphalt: uniform(new Vector3(1, 1, 1)),
  concrete: uniform(new Vector3(1, 1, 1)),
  plaster: uniform(new Vector3(1, 1, 1)),
  brick: uniform(new Vector3(1, 1, 1)),
  wood: uniform(new Vector3(1, 1, 1)),
  grass: uniform(new Vector3(1, 1, 1)),
  dryGrass: uniform(new Vector3(1, 1, 1)),
  soil: uniform(new Vector3(1, 1, 1)),
} satisfies Record<SurfaceName, unknown>

/** Falls off with distance. From the air the repeats of a map line up into stripes across the town. */
const nearby = smoothstep(float(35), float(130), positionView.length()).mul(-0.9).add(1)

/**
 * The map's grain with its own average colour divided out. The average is a number we ship, not
 * the 1×1 mip: Safari reads the smallest mips of a compressed texture as black, and dividing by
 * that turned every street and wall white. The ceiling keeps any other surprise from doing it.
 */
export function grain(name: SurfaceName, at: unknown, strength: number | typeof nearby = 1) {
  return mix(vec3(1, 1, 1), broadGrain(name, at), nearby.mul(strength))
}

/** The same at any distance, for a map stretched wide enough to hide its repeats. */
export function broadGrain(name: SurfaceName, at: unknown) {
  return surface[name].sample(at as never).rgb.div(surfaceMean[name]).min(vec3(4, 4, 4))
}

const noiseAt = (at: unknown) => texture(noiseTexture()).sample(at as never)

/** The fine channel of the shared noise. */
export const fineNoise = (at: unknown) => noiseAt(at).g

/** Dithered fade. The crown stays opaque, so it still sorts, writes depth, and casts a shadow. */
function dither(fade: unknown) {
  const p = screenCoordinate
  const n = fract(float(52.9829189).mul(fract(p.x.mul(0.06711056).add(p.y.mul(0.00583715)))))
  return step(n, fade as never)
}

/** Leaf sprays lit as one rounded crown. `fade` is per tree so a crown in the lens can disappear. */
export function townLeafMaterial(): MeshStandardNodeMaterial {
  const mat = leafCards()
  mat.opacityNode = dither(attribute('fade', 'float')) as never
  return mat
}

/** Same crown, for a mesh that is not instanced and has no fade attribute. */
export function solidCanopyMaterial(): MeshStandardNodeMaterial {
  return leafCards()
}

function leafCards(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    color: 0xffffff,
    map: leafCardTexture(),
    alphaTest: 0.32,
    roughness: 0.72,
    metalness: 0,
    vertexColors: true,
    side: DoubleSide,
    envMapIntensity: 0.7,
  })
  // DoubleSide flips the normal on a back face, which would darken half of every crown.
  mat.normalNode = transformNormalToView(normalLocal).normalize() as never
  // Sun through the leaf, strongest when you look toward it.
  const through = positionViewDirection.negate().dot(cameraViewMatrix.transformDirection(sunDirShade)).max(0).pow(3)
  mat.emissiveNode = vertexColor().mul(texture(leafCardTexture()).rgb).mul(vec3(1.0, 1.15, 0.4)).mul(through.mul(0.5).mul(sunDirShade.y.max(0).min(1))) as never
  // Sway the raw geometry by a few centimetres. Rotating positionLocal
  // spins the crown around the world origin and paints it across the road.
  mat.positionNode = canopySway()
  return mat
}

let leafCard: CanvasTexture | null = null

/** A twig of small leaves with a cut-out edge. Shared by every crown card. */
export function leafCardTexture(): CanvasTexture {
  if (leafCard) return leafCard
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const shades = ['#4d5f2c', '#5a6f34', '#687f3d', '#789047', '#8ba355', '#9db266']
  leafCard = canvasTex((g, s) => {
    g.clearRect(0, 0, s, s)
    const total = 420
    for (let i = 0; i < total; i++) {
      const t = i / total
      const ang = rnd() * Math.PI * 2
      const rad = Math.pow(rnd(), 0.62) * s * 0.44 * (0.82 + 0.18 * Math.sin(ang * 5))
      const len = s * (0.026 + rnd() * 0.022)
      g.save()
      g.translate(s * 0.5 + Math.cos(ang) * rad, s * 0.5 + Math.sin(ang) * rad)
      g.rotate(ang + (rnd() - 0.5) * 2.2)
      // Dark leaves go down first, so the spray has depth of its own.
      g.fillStyle = shades[Math.min(shades.length - 1, Math.floor(t * 4.2 + rnd() * 1.9))]
      g.beginPath()
      g.moveTo(-len, 0)
      g.quadraticCurveTo(0, -len * 0.62, len, 0)
      g.quadraticCurveTo(0, len * 0.62, -len, 0)
      g.fill()
      g.restore()
    }
  }, 512)
  leafCard.wrapS = ClampToEdgeWrapping
  leafCard.wrapT = ClampToEdgeWrapping
  return leafCard
}

/** 0 dry, 1 soaked. */
export const wetness = uniform(0)
export const gradeGolden = uniform(0)
export const gradeNight = uniform(0)
export const blurAmount = uniform(0)
/** 0 keeps the current grade. Higher values lift and warm the frame like film. */
export const eraFilm = uniform(0).setGroup(frameGroup)

function canvasTex(draw: (ctx: CanvasRenderingContext2D, size: number) => void, size = 256): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  draw(ctx, size)
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  tex.wrapS = RepeatWrapping
  tex.wrapT = RepeatWrapping
  tex.anisotropy = 8
  return tex
}

function windows(g: CanvasRenderingContext2D, y: number, h: number, lit: boolean): void {
  const cols = 3
  const bay = 78
  for (let i = 0; i < cols; i++) {
    const x = 16 + i * bay
    g.fillStyle = '#2c2824'
    g.fillRect(x, y, 64, h)
    g.fillStyle = lit ? '#ffb15e' : '#3d4a52'
    g.fillRect(x + 5, y + 5, 54, h - 10)
    g.fillStyle = lit ? 'rgba(255,236,200,0.28)' : 'rgba(180,196,204,0.28)'
    g.fillRect(x + 8, y + 8, 22, (h - 16) * 0.45)
  }
}

export function createTextures() {
  const wall = canvasTex((g, s) => {
    g.fillStyle = '#f6f3ec'
    g.fillRect(0, 0, s, s)
    g.fillStyle = '#e4ddd2'
    g.fillRect(0, 0, s, 10)
    g.fillRect(0, s - 16, s, 16)
    g.fillStyle = '#d5cdc0'
    g.fillRect(0, 10, s, 3)
    windows(g, 40, 64, false)
    windows(g, 148, 64, false)
  })
  const store = canvasTex((g, s) => {
    g.fillStyle = '#f7f4ee'
    g.fillRect(0, 0, s, s)
    g.fillStyle = '#e7e1d6'
    g.fillRect(0, s - 92, s, 92)
    g.fillStyle = '#7a4a36'
    g.fillRect(0, s - 96, s, 8)
    g.fillStyle = '#3d4a52'
    g.fillRect(18, s - 78, s - 36, 58)
    g.strokeStyle = 'rgba(28,36,48,0.28)'
    g.lineWidth = 3
    g.strokeRect(18, s - 78, s - 36, 58)
    windows(g, 28, 62, false)
    windows(g, 112, 48, true)
  })
  const windowsEmissive = canvasTex((g, s) => {
    g.fillStyle = '#000'
    g.fillRect(0, 0, s, s)
    g.fillStyle = '#ffb15e'
    const panes = [
      [18, 36, 40, 70],
      [76, 36, 40, 70],
      [134, 36, 40, 70],
      [192, 140, 40, 70],
    ]
    for (const [x, y, w, h] of panes) g.fillRect(x, y, w, h)
  })
  const soft = canvasTex((g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 8, s / 2, s / 2, s / 2)
    grd.addColorStop(0, 'rgba(255,255,255,0.95)')
    grd.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grd
    g.fillRect(0, 0, s, s)
  }, 128)
  soft.wrapS = ClampToEdgeWrapping
  soft.wrapT = ClampToEdgeWrapping
  const waterNormals = canvasTex((g, s) => {
    const img = g.createImageData(s, s)
    const waves = Array.from({ length: 22 }, (_, i) => {
      const angle = hash01(i * 7 + 1) * Math.PI * 2
      const crests = 2 + hash01(i * 13 + 5) * 13
      return [Math.round(Math.cos(angle) * crests) || 1, Math.round(Math.sin(angle) * crests), hash01(i * 3) * 6.3]
    })
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        let sx = 0
        let sy = 0
        for (const [kx, ky, phase] of waves) {
          // Slope of a crest that repeats a whole number of times across the tile.
          const slope = Math.cos(((x * kx + y * ky) / s) * Math.PI * 2 + phase) / Math.hypot(kx, ky) ** 0.35
          sx += (slope * kx) / Math.hypot(kx, ky)
          sy += (slope * ky) / Math.hypot(kx, ky)
        }
        const i = (y * s + x) * 4
        img.data[i] = 128 + sx * 21
        img.data[i + 1] = 128 + sy * 21
        img.data[i + 2] = 230
        img.data[i + 3] = 255
      }
    }
    g.putImageData(img, 0, 0)
  }, 128)
  waterNormals.generateMipmaps = true
  waterNormals.colorSpace = LinearSRGBColorSpace
  waterNormals.wrapS = RepeatWrapping
  waterNormals.wrapT = RepeatWrapping
  return { wall, store, windows: windowsEmissive, soft, waterNormals }
}

export type Textures = ReturnType<typeof createTextures>

export function foliageMaterial(hex: number, roughness = 0.86, flex = 0.2): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: hex, roughness })
  material.positionNode = positionLocal.add(swayFromHeight(flex) as never)
  return material
}

/** 1 in summer, when the hills are gold. 0 in winter, when they are green. */
export const hillDry = uniform(1)

export const turn = (xz: ReturnType<typeof vec2>) => vec2(xz.x.mul(0.82).add(xz.y.mul(0.57)), xz.y.mul(0.82).sub(xz.x.mul(0.57)))
export const macroNoise = (xz: ReturnType<typeof vec2>, turned: ReturnType<typeof vec2>) => noiseAt(xz.mul(0.0031)).r.mul(0.6).add(noiseAt(turned.mul(0.017)).r.mul(0.4))

/** Metres of grass around the player. The last fifth sinks into the ground, so its edge never shows. */
export const meadowReach = uniform(60)

function sinking() {
  const away = positionLocal.sub(cameraPosition).xz.length()
  return positionLocal.add(swayFromTip() as never).sub(vec3(0, smoothstep(meadowReach.mul(0.78), meadowReach, away).mul(0.6), 0))
}

/** Blades cut from a card, in the colour of the ground they stand on, so the two read as one field. */
export function grassMaterial(ground: (xz: ReturnType<typeof vec2>) => ReturnType<typeof vec3>): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, map: bladeTexture(), alphaTest: 0.4, roughness: 0.95, metalness: 0, side: DoubleSide, envMapIntensity: 0.6 })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const rise = uv().y
  const patchy = noiseAt(xz.mul(0.11)).g.mul(0.7).add(0.68)
  const field = ground(xz).mul(1.3).mul(patchy)
  material.colorNode = field.mul(texture(bladeTexture()).rgb).mul(rise.mul(0.55).add(0.72)) as never
  material.opacityNode = texture(bladeTexture()).a as never
  material.normalNode = transformNormalToView(normalLocal).normalize() as never
  material.positionNode = sinking() as never
  return material
}

export function flowerMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, map: blossomTexture(), alphaTest: 0.4, roughness: 0.8, metalness: 0, side: DoubleSide })
  material.normalNode = transformNormalToView(normalLocal).normalize() as never
  material.positionNode = sinking() as never
  return material
}

let bladeTex: CanvasTexture | null = null

function bladeTexture(): CanvasTexture {
  if (bladeTex) return bladeTex
  bladeTex = canvasTex((g, s) => {
    g.clearRect(0, 0, s, s)
    for (let i = 0; i < 92; i++) {
      const x = s * (0.05 + hash01(i * 3) * 0.9)
      const tall = s * (0.42 + hash01(i * 5 + 1) * 0.55) * (1 - Math.abs(x / s - 0.5) * 0.7)
      const lean = (hash01(i * 7 + 2) - 0.5) * s * 0.34
      const wide = s * (0.009 + hash01(i * 11) * 0.009)
      const shade = Math.round(150 + (i / 92) * 60 + hash01(i * 13) * 40)
      g.fillStyle = `rgb(${shade}, ${shade}, ${Math.round(shade * 0.93)})`
      g.beginPath()
      g.moveTo(x - wide, s)
      g.quadraticCurveTo(x - wide * 0.6 + lean * 0.2, s - tall * 0.6, x + lean, s - tall)
      g.quadraticCurveTo(x + wide * 1.4 + lean * 0.2, s - tall * 0.55, x + wide, s)
      g.fill()
    }
  }, 256)
  bladeTex.wrapS = ClampToEdgeWrapping
  bladeTex.wrapT = ClampToEdgeWrapping
  return bladeTex
}

let blossomTex: CanvasTexture | null = null

/** A few white blossoms on stems. The instance colour tints the petals. */
function blossomTexture(): CanvasTexture {
  if (blossomTex) return blossomTex
  blossomTex = canvasTex((g, s) => {
    g.clearRect(0, 0, s, s)
    for (let i = 0; i < 9; i++) {
      const x = s * (0.14 + hash01(i * 3 + 1) * 0.72)
      const y = s * (0.12 + hash01(i * 7 + 2) * 0.42)
      g.strokeStyle = '#55663a'
      g.lineWidth = s * 0.012
      g.beginPath()
      g.moveTo(s * (0.35 + hash01(i) * 0.3), s)
      g.quadraticCurveTo(x, s * 0.7, x, y)
      g.stroke()
      g.fillStyle = '#ffffff'
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + i
        g.beginPath()
        g.ellipse(x + Math.cos(a) * s * 0.026, y + Math.sin(a) * s * 0.02, s * 0.03, s * 0.024, a, 0, Math.PI * 2)
        g.fill()
      }
    }
  }, 256)
  blossomTex.wrapS = ClampToEdgeWrapping
  blossomTex.wrapT = ClampToEdgeWrapping
  return blossomTex
}

/** Yard grass. Shadowed lawns stay near their instance color instead of going black. */
export function lawnMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 })
  const tint = instanceColor
  const xz = vec2(positionWorld.x, positionWorld.z)
  material.colorNode = tint.mul(0.62).mul(grain('grass', xz.mul(0.42))) as never
  material.polygonOffset = true
  material.polygonOffsetFactor = -2
  material.polygonOffsetUnits = -2
  return material
}

/** Painted wall with a photographed grain and rain streaks under the parapet. */
export function facadeMaterial(roughness = 0.9, map: SurfaceName = 'plaster', scale = 1): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness, metalness: 0, vertexColors: true })
  const at = uv().mul(scale)
  const streak = noiseAt(vec2(uv().x.mul(0.21), uv().y.mul(0.06))).g
  // Small repeats, such as bricks, shimmer in bands once a course is finer than a pixel.
  const fine = scale > 1.5 ? smoothstep(16, 55, positionView.length()).oneMinus() : 1
  material.colorNode = grain(map, at, fine).mul(streak.mul(0.12).add(0.94)) as never
  return material
}

/** Metres along a wall, whichever way it faces, and metres up. Houses have no UV of their own. */
const wallMetres = () => vec2(positionWorld.x.mul(normalWorldGeometry.z).sub(positionWorld.z.mul(normalWorldGeometry.x)), positionWorld.y)

/** Fine lines are only drawn where a pixel can hold them. */
const closeUp = (metres: number) => smoothstep(float(metres * 0.45), float(metres), positionView.length()).oneMinus()

/**
 * Light off the lawn and the drive. The reflection probe holds only sky, so a wall turned away
 * from the sun would come out sky blue without it.
 */
const lawnBounce = () => mix(vec3(1.36, 1.06, 0.72), vec3(1, 1, 1), smoothstep(float(-0.05), float(0.3), normalWorldGeometry.dot(sunDirShade)))

/** Colour as painted, and in the last byte which cladding or roofing it is painted on. */
const paint = () => attribute('paint', 'vec4') as unknown as ReturnType<typeof vec4>
const paintTint = () => paint().rgb.pow(vec3(2.2, 2.2, 2.2))
/** 1 for the numbered finish, 0 for every other. */
const finish = (k: number) => {
  const id = paint().a.mul(255)
  return step(k - 0.5, id).mul(step(id, k + 0.5))
}

/**
 * Every house wall in town: stucco, lapped boards, board and batten, shakes, brick, stone,
 * footing and plain painted trim, in the order of `Skin` in homeplan.ts. One material, so a street is one draw.
 */
export function houseWallMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0 })
  const at = wallMetres()
  const fine = closeUp(70)
  const mid = closeUp(38)
  const stain = noiseAt(vec2(at.x.mul(0.19), at.y.mul(0.055))).g.mul(0.18).add(0.89)
  // Stucco is the photographed plaster. The others are drawn.
  const plaster = grain('plaster', at.mul(0.34), 0.7)
  const lap = fract(at.y.div(0.18))
  const boards = smoothstep(0.8, 0.96, lap).mul(0.42).add(lap.mul(0.07)).mul(fine).oneMinus()
  const strip = fract(at.x.div(0.41))
  const batten = smoothstep(0.02, 0.05, strip).mul(smoothstep(0.13, 0.16, strip).oneMinus()).mul(0.12)
    .sub(smoothstep(0.15, 0.17, strip).mul(smoothstep(0.17, 0.24, strip).oneMinus()).mul(0.5)).mul(fine).add(0.98)
  // Shakes: courses with ragged widths and tones.
  const row = at.y.div(0.17)
  const shake = at.x.div(0.16).add(fract(row.floor().mul(0.618)).mul(7))
  const tone = noiseAt(vec2(shake.floor().mul(0.171), row.floor().mul(0.293))).r.sub(0.5)
  const shakes = tone.mul(0.6).sub(smoothstep(0.82, 0.98, fract(row)).mul(0.42)).sub(smoothstep(0.9, 0.98, fract(shake)).mul(0.25)).mul(fine).add(1)
  const course = at.y.div(0.076)
  const brick = at.x.div(0.215).add(step(1, course.floor().mod(2)).mul(0.5))
  const fired = noiseAt(vec2(brick.floor().mul(0.137), course.floor().mul(0.219))).r.sub(0.5).mul(0.75)
  const joint = smoothstep(0.86, 0.9, fract(course)).max(smoothstep(0.945, 0.96, fract(brick)))
  const bricks = mix(vec3(1, 1, 1).mul(fired.mul(mid).add(1)), vec3(1.75, 1.95, 2.1), joint.mul(mid).mul(0.6).add(mid.oneMinus().mul(0.1)))
  // Stone in beds of uneven height, each with its own colour.
  const pair = fract(at.y.div(0.36))
  const bed = at.y.div(0.36).floor().mul(2).add(mix(pair.div(0.36), pair.sub(0.36).div(0.64).add(1), step(0.36, pair)))
  const slab = at.x.div(fract(bed.floor().mul(0.734)).mul(0.22).add(0.26)).add(fract(bed.floor().mul(0.618)).mul(5))
  const rock = noiseAt(vec2(slab.floor().mul(0.191), bed.floor().mul(0.273)))
  const seam = smoothstep(0.84, 0.95, fract(bed)).max(smoothstep(0.9, 0.97, fract(slab)))
  const stones = vec3(rock.r.mul(0.34), rock.r.mul(0.28), rock.r.mul(0.16)).sub(0.13).mul(1.6).add(1).sub(seam.mul(0.5)).mul(mid).add(mid.oneMinus())
  const worn = noiseAt(at.mul(0.23)).r.mul(0.3).add(0.82)
  const look = plaster.mul(finish(0)).add(vec3(1, 1, 1).mul(boards.mul(finish(1)).add(batten.mul(finish(2))).add(shakes.mul(finish(3))).add(worn.mul(finish(6))).add(finish(7)))).add(bricks.mul(finish(4))).add(stones.mul(finish(5)))
  material.colorNode = paintTint().mul(look).mul(stain).mul(lawnBounce()) as never
  return material
}

/**
 * Every house roof: composition shingle, barrel tile, gravel on tar, and standing seam metal, in
 * the order of `Cover`. A course is a step in height, so it runs level round every hip and valley.
 */
export function houseRoofMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, side: DoubleSide })
  const n = normalWorldGeometry
  const flat = vec2(positionWorld.x, positionWorld.z)
  const lean = vec2(n.x, n.z).length().max(0.05)
  const along = flat.dot(vec2(n.z, n.x.negate()).div(lean))
  // Metres up the slope, whatever its pitch.
  const up = positionWorld.y.div(lean)
  const near = closeUp(60)
  const patchy = noiseAt(flat.mul(0.09)).g.mul(0.3).add(0.84)
  const rise = up.div(0.145)
  const course = rise.floor()
  const tab = along.div(0.3).add(fract(course.mul(0.618)).mul(3)).floor()
  const mottle = noiseAt(vec2(tab.mul(0.173), course.mul(0.291))).r.sub(0.5).mul(0.55)
  const shingle = mottle.sub(smoothstep(0.78, 1, fract(rise)).mul(0.3)).mul(near).add(1)
  const pan = fract(along.div(0.24)).sub(0.5).abs().mul(2)
  const tileRow = up.div(0.38)
  const fired = noiseAt(vec2(along.div(0.24).floor().mul(0.137), tileRow.floor().mul(0.213))).r.sub(0.5).mul(0.5)
  const tile = fired.sub(smoothstep(0.45, 1, pan).mul(0.5)).sub(smoothstep(0.84, 1, fract(tileRow)).mul(0.35)).mul(closeUp(85)).add(1.06)
  const speck = noiseAt(flat.mul(1.7)).r.sub(0.5).mul(0.3).mul(near).add(noiseAt(flat.mul(0.045)).r.mul(0.34)).add(0.83)
  const rib = fract(along.div(0.42))
  const seams = smoothstep(0.93, 0.96, rib).mul(0.35).sub(smoothstep(0.02, 0.09, rib).oneMinus().mul(0.3)).mul(closeUp(90)).add(1)
  const look = shingle.mul(patchy).mul(finish(0)).add(tile.mul(patchy).mul(finish(1))).add(speck.mul(finish(2))).add(seams.mul(finish(3)))
  material.colorNode = paintTint().mul(look) as never
  material.roughnessNode = float(0.95).sub(finish(3).mul(0.5)).sub(finish(1).mul(0.12)) as never
  return material
}

/** Upright boards, 14 cm wide. */
export function fenceMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 })
  const board = wallMetres().x.div(0.14)
  const tone = noiseAt(vec2(board.floor().mul(0.137), 0.4)).r.sub(0.5).mul(0.6)
  const gap = smoothstep(0.86, 0.97, fract(board)).mul(0.5)
  material.colorNode = vec3(1, 1, 1).mul(tone.sub(gap).mul(closeUp(55)).add(0.92)) as never
  return material
}

/** Doors, trim, gutters. */
export function paintMaterial(): MeshStandardNodeMaterial {
  return new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0 })
}

/** Driveways, walks and steps. */
export function concreteMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0 })
  // Laid flat on top, and along the wall on the sides of a step.
  const flat = mix(wallMetres(), vec2(positionWorld.x, positionWorld.z), step(0.5, normalWorldGeometry.y))
  material.colorNode = vec3(0.5, 0.48, 0.44).mul(grain('concrete', flat.mul(0.3), 0.6)).mul(noiseAt(flat.mul(0.13)).g.mul(0.35).add(0.8)) as never
  return material
}

/** How brightly rooms are lit: a dim shop by day, warm windows after dark. */
export const roomLight = uniform(0.2)
/** Share of upstairs windows with a lamp on. */
export const roomsLit = uniform(0)

/**
 * Glass with a room behind it. The view ray is followed into a box the size of a shop
 * (`ROOM_W` by `ROOM_H`, 4 m deep), so shelves and ceiling lights shift as you walk by
 * without any interior geometry. Town glass brings metres in its UV and a seed in its
 * colour; a house has neither, so `world` takes both from the wall's position.
 */
export function glassMaterial(world = false): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0x66737c, roughness: 0.04, metalness: 1, envMapIntensity: 1.5 })
  const n = normalWorldGeometry
  const along = vec3(n.z, 0, n.x.negate())
  const tag = vertexColor() as unknown as { x: typeof n.x; y: typeof n.x }
  const metres = world ? vec2(positionWorld.dot(along).add(400), positionWorld.y.add(200)) : uv().add(vec2(0, 0))
  const cell = metres.div(vec2(ROOM_W, ROOM_H)).floor()
  const seed = fract(cell.x.mul(0.731).add(cell.y.mul(0.387)).add(world ? n.x.mul(3.1) : tag.x.mul(7.7)))
  const home = world ? float(1) : tag.y
  const at = metres.sub(cell.mul(vec2(ROOM_W, ROOM_H)))
  const dir = positionWorld.sub(cameraPosition).normalize()
  const d = vec3(dir.dot(along), dir.y, dir.dot(n).negate().max(0.02))
  const away = (v: typeof n.x) => v.abs().max(0.001)
  const tx = step(0, d.x).mul(ROOM_W).sub(at.x).abs().div(away(d.x))
  const ty = step(0, d.y).mul(ROOM_H).sub(at.y).abs().div(away(d.y))
  const tz = float(ROOM_D).div(d.z)
  const t = tx.min(ty).min(tz)
  const hit = vec3(at, 0).add(d.mul(t))
  // Back wall: rows of stock in a shop, one plain colour upstairs.
  const shelf = vec2(hit.x.mul(3.2).floor(), hit.y.mul(2.1).floor())
  const jar = noiseAt(shelf.mul(0.137).add(seed))
  const stock = mix(vec3(0.62, 0.55, 0.46), vec3(jar.r, jar.r.add(jar.g).mul(0.42), jar.g), 0.45)
  const goods = stock.mul(stock).mul(1.5).mul(step(0.12, fract(hit.y.mul(2.1)))).mul(step(hit.y, 2.2)).add(vec3(0.2, 0.18, 0.15))
  const plain = vec3(0.5, 0.46, 0.4).mul(seed.mul(0.5).add(0.6))
  const back = mix(goods, plain, home)
  const lamp = step(0.62, fract(hit.x.mul(0.72))).mul(step(0.35, fract(hit.z.mul(0.6))))
  const lid = mix(vec3(0.16, 0.14, 0.12), vec3(0.55, 0.54, 0.5).add(lamp.mul(2.2)), step(0, d.y))
  const side = vec3(0.36, 0.33, 0.29).mul(seed.mul(0.4).add(0.7))
  const inside = step(tz, t).mul(back).add(step(tx, t).mul(side)).add(step(ty, t).mul(lid))
  const deep = hit.z.div(ROOM_D).mul(-0.62).add(1)
  // Upstairs, most windows have a blind drawn part way.
  const drop = fract(seed.mul(5.3)).mul(1.1).add(world ? 0.2 : 0.7)
  const blind = step(drop, world ? fract(at.y.mul(0.7)).mul(2) : at.y).mul(home)
  const slats = fract(metres.y.mul(16)).mul(0.25).add(0.62)
  const warm = mix(vec3(1, 1, 1), vec3(1.25, 0.86, 0.5), roomsLit)
  const on = mix(float(1), step(fract(seed.mul(9.1)), 0.5).mul(1.15).add(0.06), roomsLit.mul(home))
  const seen = mix(inside.mul(deep), vec3(0.72, 0.69, 0.62).mul(slats), blind)
  // The flatter you look along the glass, the more of the street it mirrors.
  const clear = d.z.mul(0.75).add(0.25).min(1)
  material.emissiveNode = seen.mul(warm).mul(on).mul(clear).mul(roomLight) as never
  return material
}

const ROOM_D = 4

/**
 * Reservoir and ponds. Three layers of the same ripple slide over each other, and the
 * sky in the reflection probe does the rest, so it costs one draw on any device.
 */
export function waterMaterial(ripples: Texture): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0, envMapIntensity: 1.35 })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const map = texture(ripples)
  const slope = (at: unknown) => {
    const t = map.sample(at as never)
    return vec2(t.r, t.g).mul(2).sub(1)
  }
  const reach = positionWorld.sub(cameraPosition).length()
  // Far ripples are smaller than a pixel. Flatten them instead of letting them sparkle.
  const calm = float(60).div(reach.add(60))
  const near = slope(xz.mul(0.21).add(windTime.mul(vec2(0.021, 0.013)))).add(slope(xz.mul(0.13).yx.add(windTime.mul(vec2(-0.012, 0.017)))))
  const swell = slope(xz.mul(0.019).add(windTime.mul(0.004)))
  const n = near.mul(calm).mul(0.16).add(swell.mul(0.05)).mul(windStrength.mul(0.9).add(0.55))
  material.normalNode = cameraViewMatrix.transformDirection(vec3(n.x, 1, n.y).normalize()) as never
  const down = positionWorld.sub(cameraPosition).normalize().y.negate().clamp(0, 1)
  const gust = noiseAt(xz.mul(0.0031).add(windTime.mul(0.0008))).r
  material.colorNode = mix(vec3(0.03, 0.085, 0.1), vec3(0.045, 0.125, 0.11), down.mul(0.6).add(gust.mul(0.4))) as never
  // The bank gives way with distance, so the water has to give way as much, or it would climb.
  material.vertexNode = sunk(vec3(0, 1, 0)) as never
  return material
}

/** 24 m of road, repeating. Red: sealed cracks. Green: patches, paler above one half and fresher below. Blue: stains. */
const wearMap = texture(blank(0, 128, 128))

export async function loadWear(base: string): Promise<void> {
  try {
    const tex = await new TextureLoader().loadAsync(`${base}assets/land/wear.webp`)
    tex.wrapS = RepeatWrapping
    tex.wrapT = RepeatWrapping
    tex.anisotropy = 4
    wearMap.value = tex
  } catch (err) {
    console.warn('road wear', err)
  }
}

/**
 * Asphalt that has been driven on: tar over the cracks where it is old, squared-off patches, stains.
 * `tone` 1 is an ordinary street, and `old` runs from 0, freshly laid, to 1.
 */
function driven(material: MeshStandardNodeMaterial, tone: Node<'float'>, old: Node<'float'>): Node<'vec3'> {
  const xz = vec2(positionWorld.x, positionWorld.z)
  const turned = turn(xz)
  const cloud = noiseAt(turned.mul(0.037)).r.sub(0.5)
  const worn = wearMap.sample(turned.div(24)).sub(vec3(0, 0.5, 0.5))
  const smear = wearMap.sample(xz.div(11.3)).b.sub(0.5)
  const seen = smoothstep(90, 25, positionView.length())
  const shade = tone
    .mul(cloud.mul(0.34).add(1))
    .mul(worn.g.mul(0.62).add(1))
    .mul(worn.b.mul(0.2).add(smear.mul(0.16)).add(1))
  const tar = smoothstep(0.25, 0.7, worn.r).mul(old.mul(0.62).add(0.06)).mul(seen)
  // Two sizes of the same stones, turned against each other, so the repeat never lines up.
  const stones = mix(grain('asphalt', xz.div(2.4)), grain('asphalt', turned.div(5.3)), float(0.35))
  const pool = smoothstep(0.5, 0.34, noiseAt(xz.mul(0.021)).r).mul(wetness)
  material.roughnessNode = mix(materialRoughness.sub(tar.mul(0.3)), float(0.05), pool) as never
  return mix(materialColor.mul(stones).mul(shade), vec3(0.028, 0.028, 0.03), tar.mul(0.72)) as Node<'vec3'>
}

/** Asphalt nobody has photographed, light and dark by chance. */
export function roadMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, vertexColors: true })
  const old = smoothstep(0.4, 0.6, noiseAt(vec2(positionWorld.x, positionWorld.z).mul(0.0043)).r)
  material.colorNode = driven(material, mix(float(0.84), float(1.08), old), old) as never
  return material
}

/** Asphalt as light or dark as the aerial survey saw it. Without a curb it frays into the dirt at its edge. */
export function streetMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: town.asphalt, roughness: 0.92, metalness: 0 })
  const look = attribute<'vec4'>('look', 'vec4')
  const light = look.x.mul(255 / 128)
  const xz = vec2(positionWorld.x, positionWorld.z)
  const street = driven(material, light.pow(1.5), smoothstep(0.86, 1.1, light))
  const ragged = look.y.mul(12.75).add(noiseAt(xz.mul(0.33)).g.sub(0.5).mul(0.5)).add(noiseAt(xz.mul(1.9)).r.sub(0.5).mul(0.22))
  const frayed = smoothstep(0.42, 0.1, ragged).mul(smoothstep(0.35, 0.1, look.z))
  const litter = vec3(0.17, 0.135, 0.09).mul(noiseAt(xz.mul(0.9)).g.mul(0.7).add(0.6))
  material.colorNode = mix(street, litter, frayed.mul(0.85)) as never
  return material
}

/** How much of a pixel a line `width` across covers, for lines `every` metres apart. Thin ones fade out with distance. */
function joint(at: Node<'float'>, every: number, width: number): Node<'float'> {
  const near = at.div(every).add(0.5).fract().sub(0.5).abs().mul(every)
  const pixel = fwidth(at).max(1e-4)
  return smoothstep(pixel.add(width / 2), float(width / 2), near).mul(float(width * 1.6).div(pixel).min(1)) as Node<'float'>
}

/**
 * Poured concrete, one slab at a time. Texture coordinates are metres along the street and out from the
 * gutter. Below 1 it is the curb and its pan, and from 1 up it is the sidewalk.
 */
export function flatworkMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: town.sidewalk, roughness: 0.9, metalness: 0 })
  const [along, out] = [uv().x, uv().y]
  const xz = vec2(positionWorld.x, positionWorld.z)
  const flat = step(0.9, out)
  const slab = mix(along.div(3).floor(), along.div(1.5).floor(), flat)
  const poured = noiseAt(vec2(slab.mul(0.171), xz.x.mul(0.0011).add(flat.mul(0.37)))).r.sub(0.5).mul(0.2)
  const stain = wearMap.sample(xz.div(9.1)).b.sub(0.5).mul(0.3).add(noiseAt(xz.mul(0.16)).g.sub(0.5).mul(0.24))
  // Leaves and tyre dust collect where the pan meets the curb.
  const silt = smoothstep(-0.34, -0.02, out).mul(step(out, 0.02)).mul(noiseAt(xz.mul(0.31)).g.mul(0.5).add(0.18))
  const cut = mix(joint(along, 3, 0.012), joint(along, 1.5, 0.014).max(joint(out.sub(1), 1.5, 0.014)), flat)
  const tone = poured.add(stain).add(1).mul(mix(float(1.12), float(1), flat)).mul(silt.oneMinus()).mul(cut.mul(0.55).oneMinus())
  material.colorNode = materialColor.mul(grain('concrete', xz.mul(0.42))).mul(tone) as never
  const pool = smoothstep(0.5, 0.34, noiseAt(xz.mul(0.021)).r).mul(wetness)
  material.roughnessNode = mix(materialRoughness, float(0.05), pool) as never
  return material
}

/**
 * Paint on the asphalt. Each ribbon knows its own stripes and dashes and works out how much of a pixel
 * they fill, so a line ten centimetres wide fades with distance where it would flicker. `sheet` holds
 * the words and arrows.
 */
export function roadPaintMaterial(sheet: Texture): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 })
  material.transparent = true
  material.depthWrite = false
  const side = attribute<'vec2'>('side', 'vec2')
  const run = attribute<'vec2'>('run', 'vec2')
  const shape = attribute<'vec4'>('shape', 'vec4').mul(255)
  const kind = attribute<'vec4'>('tint', 'vec4').mul(255)
  const beside = vec3(side.x, 0, side.y)
  // Wide enough on screen for the filter below to have something to fade into.
  const spot = (at: Node<'vec3'>) => {
    const clip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(at, 1))
    return clip.xy.div(clip.w.max(0.3))
  }
  const pixels = spot(positionGeometry.add(beside.mul(0.25)) as Node<'vec3'>).sub(spot(positionGeometry as Node<'vec3'>)).mul(screenSize).mul(2).length()
  const spare = float(0.9).div(pixels.max(0.25))
  material.positionNode = positionGeometry.add(beside.mul(run.x).mul(spare)) as never
  material.vertexNode = raised() as never
  material.normalNode = transformNormalToView(vec3(0, 1, 0)) as never
  const across = varying(run.x.mul(shape.y.div(100).add(spare)))
  const along = varying(run.y)
  const [inner, outer, period, dash] = [shape.x.div(100), shape.y.div(100), shape.z.div(10), shape.w.div(10)].map((v) => varying(v))
  const [tint, mode, cell] = [kind.x, kind.y, kind.z].map((v) => varying(v))
  // How much of the pixel's width lies between two edges, and how much of its length is dash.
  const breadth = fwidth(across).max(0.0005)
  const span = (from: Node<'float'>, to: Node<'float'>) => across.add(breadth.mul(0.5)).min(to).sub(across.sub(breadth.mul(0.5)).max(from)).div(breadth).clamp(0, 1)
  const length = fwidth(along).max(0.0005)
  const laid = (at: Node<'float'>) => at.div(period).floor().mul(dash).add(at.sub(at.div(period).floor().mul(period)).min(dash))
  const dashes = laid(along.add(length.mul(0.5)) as Node<'float'>).sub(laid(along.sub(length.mul(0.5)) as Node<'float'>)).div(length).clamp(0, 1)
  const right = span(inner, outer)
  const left = span(outer.negate() as Node<'float'>, inner.negate() as Node<'float'>)
  const whole = span(outer.negate() as Node<'float'>, outer)
  const is = (n: number) => step(n - 0.5, mode).mul(step(mode, n + 0.5))
  const inCell = vec2(across.div(outer).mul(0.5).add(0.5).clamp(0.02, 0.98), along.clamp(0.01, 0.99))
  const column = cell.sub(cell.div(SHEET.columns).floor().mul(SHEET.columns)).add(0.5).floor()
  const row = cell.div(SHEET.columns).add(0.001).floor()
  const drawn = texture(sheet, vec2(column.add(inCell.x).div(SHEET.columns), row.add(inCell.y.oneMinus()).div(SHEET.rows))).a
  const cover = left.add(right).mul(dashes).mul(is(0)).add(right.add(left.mul(dashes)).mul(is(1))).add(left.add(right).max(whole.mul(dashes)).mul(is(2))).add(drawn.mul(whole).mul(is(3)))
  // Tyres wear it away in patches, and the stones show through.
  const xz = vec2(positionWorld.x, positionWorld.z)
  const wear = noiseAt(xz.mul(0.71)).r.mul(0.55).add(noiseAt(xz.mul(0.09)).g.mul(0.45))
  const grit = noiseAt(xz.mul(5.3)).g.sub(0.5).mul(smoothstep(24, 6, positionView.length()))
  const kept = smoothstep(0.16, 0.5, wear.add(grit.mul(0.7))).mul(0.62).add(0.32)
  const paver = step(1.5, tint)
  material.opacityNode = cover.mul(mix(kept, float(0.9), paver)).clamp(0, 1) as never
  const paint = mix(color(town.laneWhite), color(town.laneYellow), step(0.5, tint))
  material.colorNode = mix(paint.mul(wear.mul(0.24).add(0.84)), color(town.paver).mul(wear.mul(0.5).add(0.72)), paver) as never
  return material
}

/**
 * Barriers, girders and columns: concrete poured on the spot, streaked by rain and grey with soot, and
 * the steel of the guard rails. `mark` holds how light it is, the height above the road, whether it is
 * steel, and how much of the sky it sees.
 */
export function structureMaterial(): MeshStandardNodeMaterial {
  // Seen from both sides, but only the far side of a wall may throw a shadow, or it would fall on the near one.
  const material = new MeshStandardNodeMaterial({ color: town.structure, roughness: 0.92, metalness: 0, side: DoubleSide, shadowSide: BackSide })
  const mark = attribute<'vec4'>('mark', 'vec4')
  const steel = step(0.5, mark.z)
  // Metres along the road, near enough. Turning with the wall itself would tear on every bend.
  const p = positionWorld
  const along = p.x.mul(1.13).add(p.z.mul(0.28)) as Node<'float'>
  const flat = step(0.7, normalWorldGeometry.y.abs())
  const at = mix(vec2(along, p.y), vec2(p.x, p.z), flat)
  const streak = noiseAt(vec2(along.mul(0.83), p.y.mul(0.03))).g.sub(0.5).mul(0.05).add(noiseAt(vec2(along.mul(0.19), p.y.mul(0.02))).r.sub(0.5).mul(0.07)).mul(flat.oneMinus())
  const blotch = noiseAt(at.mul(0.07)).r.sub(0.5).mul(0.14)
  // Tyres and spray darken the foot of a barrier.
  const spray = smoothstep(0.42, 0.02, mark.y.mul(2.55)).mul(noiseAt(vec2(along.mul(0.07), 0.3)).r.mul(0.5).add(0.12))
  const pour = joint(along, 6.1, 0.02).mul(flat.oneMinus()).mul(0.3)
  const tone = streak.add(blotch).add(1).mul(spray.oneMinus()).mul(pour.oneMinus()).mul(mark.x.mul(255 / 128))
  // The scan's own warm stains would turn a bridge brown, so only its light and dark are used.
  const poured = materialColor.mul(grain('concrete', at.mul(0.42), 0.5).g).mul(tone)
  const plate = color(town.steel).mul(blotch.mul(0.6).add(1))
  material.colorNode = mix(poured, plate, steel) as never
  material.roughnessNode = mix(materialRoughness, float(0.5), steel) as never
  material.metalnessNode = steel.mul(0.55) as never
  material.aoNode = mark.w as never
  return material
}

/** Painted steel and poured floors of the station: the vertex colour, with a little of the concrete's grain on every side. */
export function masonryMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, vertexColors: true })
  const p = positionWorld
  const at = mix(vec2(p.x.mul(1.13).add(p.z.mul(0.28)), p.y), vec2(p.x, p.z), step(0.7, normalWorldGeometry.y.abs()))
  material.colorNode = materialColor.mul(grain('concrete', at.mul(0.42), 0.7)).mul(noiseAt(at.mul(0.09)).r.mul(0.22).add(0.88)) as never
  return material
}

/** The bed under a railway: grey stones, concrete ties every 76 cm, and rust along the rails. `uv` is metres across and along. */
export function ballastMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0x77716a, roughness: 1, metalness: 0 })
  const [across, along] = [uv().x, uv().y]
  const xz = vec2(positionWorld.x, positionWorld.z)
  const stones = grain('asphalt', xz.div(1.3)).mul(noiseAt(xz.mul(0.13)).r.mul(0.4).add(noiseAt(turn(xz).mul(0.61)).g.mul(0.3)).add(0.65))
  const every = 0.76
  const pixel = fwidth(along).max(1e-4)
  const middle = along.div(every).fract().sub(0.5).abs().mul(every)
  // Thinner than a pixel, a tie is a share of its colour.
  const tie = mix(smoothstep(pixel.mul(0.5).add(0.12), float(0.12).sub(pixel.mul(0.5)), middle), float(0.31), smoothstep(0.25, 0.7, pixel)).mul(step(across.abs(), 1.3))
  const rust = smoothstep(0.42, 0.1, across.abs().sub(0.84).abs()).mul(0.5)
  const bed = materialColor.mul(stones)
  const poured = vec3(0.3, 0.285, 0.26).mul(noiseAt(xz.mul(0.7)).g.mul(0.4).add(0.8))
  material.colorNode = mix(mix(bed, poured, tie), vec3(0.13, 0.082, 0.052), rust) as never
  // Stones roll away from the edge of the bed.
  material.opacityNode = step(across.abs(), noiseAt(xz.mul(0.43)).g.mul(0.9).add(noiseAt(xz.mul(2.3)).r.mul(0.35)).add(1.95)) as never
  material.alphaTest = 0.5
  return material
}

/** Asphalt or paving in world space, so the grain never stretches along a ribbon. Rain pools in the low noise. */
export function pavingMaterial(map: SurfaceName, roughness: number, scale: number): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: 0xffffff, roughness, metalness: 0, vertexColors: true })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const wear = noiseAt(xz.mul(0.021)).r
  const patch = noiseAt(xz.mul(0.13)).g
  material.colorNode = materialColor.mul(grain(map, xz.mul(scale))).mul(wear.mul(0.5).add(patch.mul(0.24)).add(0.64)) as never
  const pool = smoothstep(0.5, 0.34, wear).mul(wetness)
  material.roughnessNode = mix(materialRoughness, float(0.05), pool) as never
  return material
}

const pillCache = new Map<string, CanvasTexture>()
const dotCache = new Map<string, CanvasTexture>()

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

/** Apple Maps-style label: pale pill, dark type, optional category dot. */
export function pillTexture(title: string, accent = ''): CanvasTexture {
  const text = title.length > 28 ? `${title.slice(0, 26)}…` : title
  const key = `${accent}|${text}`
  const cached = pillCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.clearRect(0, 0, 512, 128)
  g.fillStyle = 'rgba(28, 36, 48, 0.16)'
  roundRect(g, 20, 24, 472, 84, 28)
  g.fill()
  g.fillStyle = 'rgba(255, 252, 247, 0.94)'
  roundRect(g, 14, 14, 472, 84, 28)
  g.fill()
  g.fillStyle = '#1c2430'
  g.font = `700 46px ${UI_FONT}`
  g.textBaseline = 'middle'
  if (accent) {
    g.fillStyle = accent
    g.beginPath()
    g.arc(56, 56, 13, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#1c2430'
    g.textAlign = 'left'
    g.fillText(text, 84, 58)
  } else {
    g.textAlign = 'center'
    g.fillText(text, 250, 58)
  }
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  pillCache.set(key, tex)
  return tex
}

export function dotTexture(accent: string): CanvasTexture {
  const cached = dotCache.get(accent)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.clearRect(0, 0, 64, 64)
  g.fillStyle = 'rgba(255,252,247,0.95)'
  g.beginPath()
  g.arc(32, 32, 22, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = accent
  g.beginPath()
  g.arc(32, 32, 14, 0, Math.PI * 2)
  g.fill()
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  dotCache.set(accent, tex)
  return tex
}

export function poiAccent(kind: string): string {
  if (/cafe|restaurant|fast_food|bar|pub|bakery|food|ice_cream/.test(kind)) return '#ff8a2a'
  if (/fuel/.test(kind)) return '#f0a020'
  if (/school|civic|townhall|library|worship|community|station/.test(kind)) return '#7a5af5'
  if (/park|garden|playground|pitch/.test(kind)) return '#22b14c'
  if (/parking/.test(kind)) return '#2f7bff'
  if (/shop|supermarket|store|market/.test(kind)) return '#3b7ddd'
  return '#5c6b7a'
}

const streetCache = new Map<string, CanvasTexture>()
const badgeCache = new Map<string, CanvasTexture>()

/** White street name, meant to lie flat on the asphalt. */
export function streetNameTexture(title: string): CanvasTexture {
  const text = title.replace(/\b(Street|Avenue|Boulevard|Road|Drive|Lane|Way|Court|Place)\b/gi, (w) => {
    const short: Record<string, string> = { street: 'St', avenue: 'Ave', boulevard: 'Blvd', road: 'Rd', drive: 'Dr', lane: 'Ln', way: 'Way', court: 'Ct', place: 'Pl' }
    return short[w.toLowerCase()] ?? w
  }).toUpperCase()
  const cached = streetCache.get(text)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 160
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.clearRect(0, 0, 1024, 160)
  g.font = `800 104px ${UI_FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineWidth = 22
  g.strokeStyle = 'rgba(10, 14, 18, 0.92)'
  g.lineJoin = 'round'
  g.strokeText(text, 512, 84)
  g.fillStyle = '#fffdf6'
  g.fillText(text, 512, 84)
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  streetCache.set(text, tex)
  return tex
}

/** Glowing category circle. Landmark kinds get a photo-like disc. */
export function badgeTexture(accent: string, landmark = false): CanvasTexture {
  const key = `${landmark ? 'L' : 'b'}|${accent}`
  const cached = badgeCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.clearRect(0, 0, 128, 128)
  const glow = g.createRadialGradient(64, 64, 10, 64, 64, 60)
  glow.addColorStop(0, accent)
  glow.addColorStop(0.45, accent)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = glow
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = '#fffdf8'
  g.beginPath()
  g.arc(64, 64, landmark ? 40 : 28, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = accent
  g.beginPath()
  g.arc(64, 64, landmark ? 34 : 22, 0, Math.PI * 2)
  g.fill()
  if (landmark) {
    g.save()
    g.beginPath()
    g.arc(64, 64, 30, 0, Math.PI * 2)
    g.clip()
    const sky = g.createLinearGradient(34, 34, 34, 94)
    sky.addColorStop(0, '#8ec8f0')
    sky.addColorStop(0.55, '#d7e7c8')
    sky.addColorStop(1, '#6d8a4a')
    g.fillStyle = sky
    g.fillRect(34, 34, 60, 60)
    g.fillStyle = '#f4efe6'
    g.fillRect(48, 58, 32, 28)
    g.fillStyle = '#c46a3a'
    g.beginPath()
    g.moveTo(46, 58)
    g.lineTo(64, 44)
    g.lineTo(82, 58)
    g.fill()
    g.fillStyle = '#ffe1a8'
    g.fillRect(58, 68, 8, 10)
    g.restore()
    g.strokeStyle = '#fffdf8'
    g.lineWidth = 4
    g.beginPath()
    g.arc(64, 64, 32, 0, Math.PI * 2)
    g.stroke()
  } else {
    g.fillStyle = '#fffdf8'
    g.beginPath()
    g.arc(64, 62, 7, 0, Math.PI * 2)
    g.fill()
  }
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  badgeCache.set(key, tex)
  return tex
}

export function makeSignTexture(title: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.fillStyle = '#f7f1e4'
  g.fillRect(0, 0, 512, 128)
  g.strokeStyle = '#2f5d34'
  g.lineWidth = 10
  g.strokeRect(8, 8, 496, 112)
  g.fillStyle = '#1c2430'
  g.font = `700 52px ${UI_FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const text = title.length > 26 ? title.slice(0, 24) + '…' : title
  g.fillText(text, 256, 68)
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}
