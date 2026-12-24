import * as THREE from 'three'

/** Quads along one side of a chunk. A power of two, so every coarse step divides it. */
const CHUNK = 64
/** Grid step for each detail level, and the camera distance where it takes over. */
const STEPS = [1, 2, 4]
const RANGE = [0, 520, 1150]

interface Chunk {
  mesh: THREE.Mesh
  lods: THREE.BufferGeometry[]
  center: THREE.Vector3
  radius: number
}

/**
 * One heightfield cut into chunks. Every chunk reads the same vertex buffers and only
 * owns an index, so the whole valley costs one upload, the camera culls what it cannot
 * see, and hills across town are drawn from fewer triangles.
 */
export class TerrainChunks {
  readonly root = new THREE.Group()
  private readonly chunks: Chunk[] = []

  constructor(attributes: Record<string, THREE.BufferAttribute>, cols: number, rows: number, material: THREE.Material) {
    this.root.name = 'terrain'
    const pos = attributes.position.array as Float32Array
    for (let j = 0; j < rows - 1; j += CHUNK) {
      for (let i = 0; i < cols - 1; i += CHUNK) {
        const w = Math.min(CHUNK, cols - 1 - i)
        const h = Math.min(CHUNK, rows - 1 - j)
        const box = new THREE.Box3()
        const p = new THREE.Vector3()
        for (let b = 0; b <= h; b += 4) {
          for (let a = 0; a <= w; a += 4) {
            const o = ((j + b) * cols + i + a) * 3
            box.expandByPoint(p.set(pos[o], pos[o + 1], pos[o + 2]))
          }
        }
        // Slack for the vertices the box did not sample and for road cuts made later.
        box.expandByScalar(14)
        const sphere = box.getBoundingSphere(new THREE.Sphere())
        const lods = STEPS.map((step) => {
          const geo = new THREE.BufferGeometry()
          for (const [name, attr] of Object.entries(attributes)) geo.setAttribute(name, attr)
          const even = w % step === 0 && h % step === 0
          geo.setIndex(new THREE.BufferAttribute(chunkIndex(i, j, w, h, cols, even ? step : 1), 1))
          geo.boundingSphere = sphere.clone()
          geo.boundingBox = box.clone()
          return geo
        })
        const mesh = new THREE.Mesh(lods[0], material)
        mesh.name = 'terrain-chunk'
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        this.root.add(mesh)
        this.chunks.push({ mesh, lods, center: sphere.center, radius: sphere.radius })
      }
    }
  }

  /** Pick a detail level per chunk from the camera. `reach` below 1 coarsens sooner on small devices. */
  update(camera: THREE.Vector3, reach = 1): void {
    for (const chunk of this.chunks) {
      const d = (chunk.center.distanceTo(camera) - chunk.radius) / reach
      chunk.mesh.geometry = chunk.lods[d > RANGE[2] ? 2 : d > RANGE[1] ? 1 : 0]
    }
  }
}

/**
 * Triangles for a chunk at a grid step. The rim always keeps every vertex, so chunks at
 * different steps share an edge and no crack opens between them.
 */
function chunkIndex(i0: number, j0: number, w: number, h: number, cols: number, step: number): Uint32Array {
  const out: number[] = []
  const at = (i: number, j: number) => (j0 + j) * cols + i0 + i
  for (let j = 0; j < h; j += step) {
    for (let i = 0; i < w; i += step) {
      const rim = step > 1 && (i === 0 || j === 0 || i + step === w || j + step === h)
      if (!rim) {
        const a = at(i, j)
        const b = at(i + step, j)
        const c = at(i, j + step)
        const d = at(i + step, j + step)
        out.push(a, c, b, b, c, d)
        continue
      }
      const ring: number[] = []
      const side = (fine: boolean, n: (k: number) => number) => {
        for (let k = 0; k < step; k += fine ? 1 : step) ring.push(n(k))
      }
      side(i === 0, (k) => at(i, j + k))
      side(j + step === h, (k) => at(i + k, j + step))
      side(i + step === w, (k) => at(i + step, j + step - k))
      side(j === 0, (k) => at(i + step - k, j))
      const mid = at(i + step / 2, j + step / 2)
      for (let k = 0; k < ring.length; k++) out.push(mid, ring[k], ring[(k + 1) % ring.length])
    }
  }
  return new Uint32Array(out)
}
