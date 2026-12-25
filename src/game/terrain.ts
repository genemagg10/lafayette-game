import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  RedFormat,
  RGFormat,
  UnsignedByteType,
  type Camera,
  type MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu'
import { attribute, float, ivec2, max, mix, positionGeometry, positionWorld, textureLoad, texture, transformNormalToView, uniform, vec2, vec3 } from 'three/tsl'
import { groundMaterial } from './ground.ts'
import type { Heightfield } from './height.ts'
import { sunk } from './sink.ts'

/** Quads along one side of a patch. */
const PATCH = 32
/** Detail levels. Each one covers twice the ground with the same patch. */
const LEVELS = 6
/** Camera distance where the finest level ends. Each level reaches twice as far as the last. */
const FIRST = 190
const MOST = 420

type Vec2 = Node<'vec2'>
type Float = Node<'float'>

/**
 * The ground, drawn in one call. A patch of 32 by 32 squares is laid down some eighty times,
 * small near the camera and large far off, and reads its heights from a picture of the whole
 * town. Between two sizes the corners slide from one grid to the next, so nothing pops or cracks.
 */
export class Terrain {
  readonly root = new Group()
  private readonly places: InstancedBufferAttribute
  private readonly geometry: InstancedBufferGeometry
  /** Lowest and highest ground under every patch, one grid per level. */
  private readonly spans: { cols: number; rows: number; low: Float32Array; high: Float32Array }[] = []
  private readonly eye = uniform(vec3(0, 0, 0))
  private readonly reach = uniform(1)
  private readonly planes: number[][] = []
  private readonly cellX: number
  private readonly cellZ: number
  private readonly height: Heightfield
  private count = 0

  constructor(height: Heightfield) {
    this.height = height
    this.cellX = height.sizeX / (height.cols - 1)
    this.cellZ = height.sizeZ / (height.rows - 1)
    this.measure()

    const side = PATCH + 1
    const corners = new Float32Array(side * side * 3)
    const up = new Float32Array(side * side * 3)
    for (let j = 0, k = 0; j < side; j++) {
      for (let i = 0; i < side; i++, k += 3) {
        corners[k] = i
        corners[k + 2] = j
        up[k + 1] = 1
      }
    }
    const index = new Uint16Array(PATCH * PATCH * 6)
    for (let j = 0, k = 0; j < PATCH; j++) {
      for (let i = 0; i < PATCH; i++) {
        const a = j * side + i
        index.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], k)
        k += 6
      }
    }
    const patch = new InstancedBufferGeometry()
    patch.setAttribute('position', new BufferAttribute(corners, 3))
    patch.setAttribute('normal', new BufferAttribute(up, 3))
    patch.setIndex(new BufferAttribute(index, 1))
    this.places = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4)
    this.places.setUsage(DynamicDrawUsage)
    patch.setAttribute('place', this.places)
    patch.instanceCount = 0
    this.geometry = patch

    const mesh = new Mesh(patch as BufferGeometry, this.material())
    mesh.name = 'terrain'
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    this.root.name = 'terrain'
    this.root.add(mesh)
  }

  private material(): MeshStandardNodeMaterial {
    const { height, cellX, cellZ } = this
    const { cols, rows } = height
    const tall = new DataTexture(height.heights, cols, rows, RedFormat, FloatType)
    tall.minFilter = tall.magFilter = NearestFilter
    tall.needsUpdate = true
    const lean = new DataTexture(slopes(height, cellX, cellZ), cols, rows, RGFormat, UnsignedByteType)
    lean.minFilter = LinearMipmapLinearFilter
    lean.magFilter = LinearFilter
    lean.generateMipmaps = true
    lean.anisotropy = 4
    lean.needsUpdate = true

    const place = attribute('place', 'vec4') as unknown as Node<'vec4'>
    const last = vec2(cols - 1, rows - 1)
    const own = vec2(positionGeometry.x, positionGeometry.z)
    const spot = place.xy.add(own.mul(place.z))
    const flat = (cell: Vec2) => vec2(height.originX, height.originZ).add(cell.mul(vec2(cellX, cellZ)))
    const away = vec3(flat(spot).sub(this.eye.xy as unknown as Vec2), this.eye.z).length()
    // Past the end of its level a patch has become the next one up.
    const slide = away.div(place.w).sub(0.7).div(0.25).clamp(0, 1)
    const odd = own.mod(2)
    const cell = spot.sub(odd.mul(place.z).mul(slide)).toVar()
    const kept = cell.clamp(vec2(0, 0), last).toVar()
    const at = (x: Float, z: Float) => textureLoad(tall, ivec2(x.toInt(), z.toInt())).r as unknown as Float
    const base = kept.floor().min(last.sub(1)).toVar()
    const part = kept.sub(base)
    const row = (z: Float) => mix(at(base.x, z), at(base.x.add(1), z), part.x) as unknown as Float
    const tallness = mix(row(base.y), row(base.y.add(1)), part.y) as unknown as Float
    // Patches that stick out past the map hang down as a skirt.
    const beyond = cell.sub(kept).abs()
    const drop = max(beyond.x, beyond.y).min(1).mul(8)
    const ground = flat(kept)

    const mat = groundMaterial()
    mat.positionNode = vec3(ground.x, tallness.sub(drop), ground.y) as never
    const tilt = textureLoad(lean, ivec2(kept.x.round().toInt(), kept.y.round().toInt())).rg.mul(2).sub(1)
    mat.vertexNode = sunk(unpackNormal(tilt as unknown as Vec2)) as never
    const uv = vec2(positionWorld.x, positionWorld.z).sub(vec2(height.originX, height.originZ)).div(vec2(cellX, cellZ)).add(0.5).div(vec2(cols, rows))
    mat.normalNode = transformNormalToView(unpackNormal(texture(lean, uv).rg.mul(2).sub(1) as unknown as Vec2)) as never
    return mat
  }

  private measure(): void {
    const { heights, cols, rows } = this.height
    for (let level = 0; level < LEVELS; level++) {
      const wide = PATCH << level
      const across = Math.ceil((cols - 1) / wide)
      const down = Math.ceil((rows - 1) / wide)
      const low = new Float32Array(across * down).fill(Infinity)
      const high = new Float32Array(across * down).fill(-Infinity)
      if (level === 0) {
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++) {
            const h = heights[j * cols + i]
            const k = Math.min(down - 1, (j / wide) | 0) * across + Math.min(across - 1, (i / wide) | 0)
            if (h < low[k]) low[k] = h
            if (h > high[k]) high[k] = h
          }
        }
      } else {
        const fine = this.spans[level - 1]
        for (let j = 0; j < fine.rows; j++) {
          for (let i = 0; i < fine.cols; i++) {
            const k = (j >> 1) * across + (i >> 1)
            low[k] = Math.min(low[k], fine.low[j * fine.cols + i])
            high[k] = Math.max(high[k], fine.high[j * fine.cols + i])
          }
        }
      }
      this.spans.push({ cols: across, rows: down, low, high })
    }
  }

  /** Lay the patches out for this camera. `reach` below 1 coarsens sooner on small devices. */
  update(camera: Camera, reach = 1): void {
    const e = camera.matrixWorld.elements
    const above = Math.max(0, e[13] - this.height.sample(e[12], e[14]))
    this.eye.value.set(e[12], e[14], above)
    this.reach.value = reach
    const p = camera.projectionMatrix.elements
    // The two sides of the view and the plane behind it. Not its top and bottom: the reservoir
    // mirrors hills that stand above the picture.
    const right = [e[0], e[1], e[2]]
    const back = [e[8], e[9], e[10]]
    this.planes.length = 0
    for (const side of [1, -1]) {
      const n = [0, 1, 2].map((k) => right[k] * p[0] * side - back[k] * (1 - p[8] * side))
      const len = Math.hypot(n[0], n[1], n[2]) || 1
      this.planes.push([n[0] / len, n[1] / len, n[2] / len, -(n[0] * e[12] + n[1] * e[13] + n[2] * e[14]) / len])
    }
    this.planes.push([-back[0], -back[1], -back[2], back[0] * e[12] + back[1] * e[13] + back[2] * e[14] + 60])

    this.count = 0
    const top = this.spans[LEVELS - 1]
    for (let j = 0; j < top.rows; j++) for (let i = 0; i < top.cols; i++) this.lay(LEVELS - 1, i, j, e[12], e[14], above, reach)
    this.geometry.instanceCount = this.count
    this.places.clearUpdateRanges()
    this.places.addUpdateRange(0, this.count * 4)
    this.places.needsUpdate = true
  }

  private lay(level: number, i: number, j: number, x: number, z: number, above: number, reach: number): void {
    const span = this.spans[level]
    if (i >= span.cols || j >= span.rows || this.count >= MOST) return
    const wide = PATCH << level
    const x0 = this.height.originX + i * wide * this.cellX
    const z0 = this.height.originZ + j * wide * this.cellZ
    const x1 = x0 + wide * this.cellX
    const z1 = z0 + wide * this.cellZ
    const k = j * span.cols + i
    const low = span.low[k] - 8
    const high = span.high[k]
    for (const [nx, ny, nz, d] of this.planes) {
      if (nx * (nx > 0 ? x1 : x0) + ny * (ny > 0 ? high : low) + nz * (nz > 0 ? z1 : z0) + d < 0) return
    }
    const dx = Math.max(x0 - x, 0, x - x1)
    const dz = Math.max(z0 - z, 0, z - z1)
    const away = Math.hypot(dx, dz, above)
    if (level > 0 && away < FIRST * reach * 2 ** (level - 1)) {
      for (const b of [0, 1]) for (const a of [0, 1]) this.lay(level - 1, i * 2 + a, j * 2 + b, x, z, above, reach)
      return
    }
    // The coarsest level has nothing to turn into.
    const end = level === LEVELS - 1 ? 1e9 : FIRST * reach * 2 ** level
    this.places.setXYZW(this.count++, i * wide, j * wide, 1 << level, end)
  }
}

/** Two numbers from -1 to 1 for each place: how far the ground's normal leans east and south. */
function slopes(height: Heightfield, cellX: number, cellZ: number): Uint8Array {
  const { heights, cols, rows } = height
  const out = new Uint8Array(cols * rows * 2)
  for (let j = 0; j < rows; j++) {
    const up = (j ? j - 1 : 0) * cols
    const down = (j < rows - 1 ? j + 1 : j) * cols
    const here = j * cols
    for (let i = 0; i < cols; i++) {
      const l = i ? i - 1 : 0
      const r = i < cols - 1 ? i + 1 : i
      const nx = -(heights[here + r] - heights[here + l]) / ((r - l) * cellX)
      const nz = -(heights[down + i] - heights[up + i]) / (((down - up) / cols) * cellZ)
      const inv = 1 / Math.sqrt(nx * nx + nz * nz + 1)
      // The square root spreads the byte's steps over gentle ground, where they would show.
      const o = (here + i) * 2
      out[o] = fold(nx * inv)
      out[o + 1] = fold(nz * inv)
    }
  }
  return out
}

function fold(lean: number): number {
  return Math.round((Math.sign(lean) * Math.sqrt(Math.abs(lean)) * 0.5 + 0.5) * 254)
}

function unpackNormal(folded: Vec2) {
  const lean = folded.mul(folded.abs())
  return vec3(lean.x, float(1).sub(lean.dot(lean)).max(0.01).sqrt(), lean.y)
}
