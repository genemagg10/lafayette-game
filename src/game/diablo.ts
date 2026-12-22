import { BufferAttribute, BufferGeometry, Color, Mesh } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { cameraPosition, float, mix, normalWorld, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl'
import type { Heightfield } from './height.ts'

export interface DiabloGrid {
  west: number
  east: number
  south: number
  north: number
  cols: number
  rows: number
  peak: { lat: number; lon: number; elev: number }
  heights: number[]
}

const ORIGIN = { lat: 37.888, lon: -122.125 }

function project(lat: number, lon: number): { x: number; z: number } {
  const mLat = 111320
  const mLon = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180)
  return { x: (lon - ORIGIN.lon) * mLon, z: -(lat - ORIGIN.lat) * mLat }
}

function sample(grid: DiabloGrid, col: number, row: number): number {
  const c = Math.min(grid.cols - 1, Math.max(0, col))
  const r = Math.min(grid.rows - 1, Math.max(0, row))
  return grid.heights[r * grid.cols + c] ?? 80
}

/**
 * Mt. Diablo from a Terrarium DEM, smoothed and shaded as the local massif:
 * golden grass on the open slopes, oak and chaparral in the steeper folds,
 * blue air in front of the ridge.
 */
export function buildDiablo(grid: DiabloGrid, height: Heightfield, _tint: ReturnType<typeof uniform>): Mesh {
  const peak = project(grid.peak.lat, grid.peak.lon)
  const east = height.originX + height.sizeX
  const targetX = east + 2400
  const targetZ = -180
  // Wider than the first bake so the two summits read as one broad mountain.
  const scaleXZ = 0.42
  const valley = 90
  const cols = grid.cols * 2 - 1
  const rows = grid.rows * 2 - 1
  const elevs = new Float32Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    const gr = row / 2
    const r0 = Math.floor(gr)
    const rt = gr - r0
    for (let col = 0; col < cols; col++) {
      const gc = col / 2
      const c0 = Math.floor(gc)
      const ct = gc - c0
      const a = sample(grid, c0, r0)
      const b = sample(grid, c0 + 1, r0)
      const c = sample(grid, c0, r0 + 1)
      const d = sample(grid, c0 + 1, r0 + 1)
      elevs[row * cols + col] = a * (1 - ct) * (1 - rt) + b * ct * (1 - rt) + c * (1 - ct) * rt + d * ct * rt
    }
  }
  // Low-pass the DEM so the ridgeline is a rounded massif, not a noisy spike.
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float32Array(elevs.length)
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        let sum = 0
        let n = 0
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const rr = Math.min(rows - 1, Math.max(0, row + dz))
            const cc = Math.min(cols - 1, Math.max(0, col + dx))
            sum += elevs[rr * cols + cc]
            n += 1
          }
        }
        next[row * cols + col] = sum / n
      }
    }
    elevs.set(next)
  }
  const positions = new Float32Array(cols * rows * 3)
  const colors = new Float32Array(cols * rows * 3)
  const grass = new Color(0xc6b06a)
  const dry = new Color(0xd8c48a)
  const oak = new Color(0x3f5530)
  const chaparral = new Color(0x4d5a34)
  const crest = new Color(0xe0d2a8)
  for (let row = 0; row < rows; row++) {
    const lat = grid.north - (row / (rows - 1)) * (grid.north - grid.south)
    for (let col = 0; col < cols; col++) {
      const lon = grid.west + (col / (cols - 1)) * (grid.east - grid.west)
      const real = project(lat, lon)
      const i = row * cols + col
      const elev = elevs[i]
      positions[i * 3] = targetX + (real.x - peak.x) * scaleXZ
      // Slightly compressed height so the massif stays broad, not a spike.
      positions[i * 3 + 1] = Math.max(8, (elev - valley) * 0.68)
      positions[i * 3 + 2] = targetZ + (real.z - peak.z) * scaleXZ
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col
      const hL = elevs[row * cols + Math.max(0, col - 1)]
      const hR = elevs[row * cols + Math.min(cols - 1, col + 1)]
      const hD = elevs[Math.max(0, row - 1) * cols + col]
      const hU = elevs[Math.min(rows - 1, row + 1) * cols + col]
      const slope = Math.hypot(hR - hL, hU - hD) / 80
      const elev = elevs[i]
      const color = grass.clone().lerp(dry, Math.min(1, Math.max(0, (elev - 220) / 700)))
      if (slope > 0.28) color.lerp(chaparral, Math.min(0.85, (slope - 0.28) * 1.6))
      if (slope > 0.55) color.lerp(oak, Math.min(0.7, (slope - 0.55) * 1.4))
      if (elev > 980 && slope < 0.35) color.lerp(crest, 0.35)
      colors[i * 3] = color.r
      colors[i * 3 + 1] = color.g
      colors[i * 3 + 2] = color.b
    }
  }
  const indices: number[] = []
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const a = row * cols + col
      const b = a + 1
      const c = a + cols
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mat = new MeshStandardNodeMaterial({
    roughness: 0.96,
    metalness: 0,
    vertexColors: true,
    emissive: 0x8d7a45,
    emissiveIntensity: 0.42,
  })
  mat.fog = false
  const haze = smoothstep(2200, 7000, cameraPosition.distance(positionWorld))
  const slopeShade = smoothstep(0.2, 0.75, float(1).sub(normalWorld.y))
  const ground = mix(vec3(0.78, 0.68, 0.38), vec3(0.28, 0.38, 0.2), slopeShade)
  mat.colorNode = mix(ground, vec3(0.58, 0.68, 0.8), haze.mul(0.5)) as never
  const mesh = new Mesh(geo, mat)
  mesh.name = 'mt-diablo'
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false
  return mesh
}

export async function loadDiablo(base: string): Promise<DiabloGrid | null> {
  try {
    const res = await fetch(`${base}data/diablo.json`)
    if (!res.ok) return null
    return (await res.json()) as DiabloGrid
  } catch {
    return null
  }
}
