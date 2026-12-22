import { BufferAttribute, BufferGeometry, Color, Mesh } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { cameraPosition, mix, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl'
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

/**
 * Mt. Diablo from a Terrarium DEM, compressed onto the east horizon.
 * The silhouette is the real massif. Distance is shortened so the peak
 * stays in frame from the boulevard, the way a local already pictures it.
 */
export function buildDiablo(grid: DiabloGrid, height: Heightfield, tint: ReturnType<typeof uniform>): Mesh {
  const peak = project(grid.peak.lat, grid.peak.lon)
  const east = height.originX + height.sizeX
  const targetX = east + 2100
  const targetZ = -220
  const scaleXZ = 0.26
  const valley = 78
  const geo = new BufferGeometry()
  const positions = new Float32Array(grid.cols * grid.rows * 3)
  const colors = new Float32Array(grid.cols * grid.rows * 3)
  const low = new Color(0x8a9a58)
  const mid = new Color(0xc4a46a)
  const high = new Color(0xd8c8a4)
  const rock = new Color(0xb7aa96)
  for (let row = 0; row < grid.rows; row++) {
    const lat = grid.north - (row / (grid.rows - 1)) * (grid.north - grid.south)
    for (let col = 0; col < grid.cols; col++) {
      const lon = grid.west + (col / (grid.cols - 1)) * (grid.east - grid.west)
      const real = project(lat, lon)
      const i = row * grid.cols + col
      const elev = grid.heights[i] ?? valley
      positions[i * 3] = targetX + (real.x - peak.x) * scaleXZ
      positions[i * 3 + 1] = Math.max(12, elev - valley)
      positions[i * 3 + 2] = targetZ + (real.z - peak.z) * scaleXZ
      const t = Math.min(1, Math.max(0, (elev - 180) / 900))
      const color = t < 0.45 ? low.clone().lerp(mid, t / 0.45) : t < 0.78 ? mid.clone().lerp(high, (t - 0.45) / 0.33) : high.clone().lerp(rock, (t - 0.78) / 0.22)
      colors[i * 3] = color.r
      colors[i * 3 + 1] = color.g
      colors[i * 3 + 2] = color.b
    }
  }
  const indices: number[] = []
  for (let row = 0; row < grid.rows - 1; row++) {
    for (let col = 0; col < grid.cols - 1; col++) {
      const a = row * grid.cols + col
      const b = a + 1
      const c = a + grid.cols
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mat = new MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0, vertexColors: true })
  mat.fog = false
  mat.colorNode = mix(tint as never, vec3(0.45, 0.58, 0.74), smoothstep(2800, 7200, cameraPosition.distance(positionWorld)).mul(0.42)) as never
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
