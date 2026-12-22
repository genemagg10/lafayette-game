import * as THREE from 'three'

type Sample = (x: number, z: number) => number

function ribbon(
  pts: { x: number; z: number }[],
  offset: number,
  width: number,
  yLift: number,
  sample: Sample,
  color: number,
): THREE.Mesh {
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(pts.length - 1, i + 1)]
    let dx = next.x - prev.x
    let dz = next.z - prev.z
    const len = Math.hypot(dx, dz) || 1
    dx /= len
    dz /= len
    const px = -dz
    const pz = dx
    const cx = pts[i].x + px * offset
    const cz = pts[i].z + pz * offset
    const y = sample(cx, cz) + yLift
    positions.push(cx + px * width * 0.5, y, cz + pz * width * 0.5)
    positions.push(cx - px * width * 0.5, y, cz - pz * width * 0.5)
    if (i < pts.length - 1) {
      const a = i * 2
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.02 }))
  mesh.receiveShadow = true
  return mesh
}

function wall(pts: { x: number; z: number }[], offset: number, sample: Sample): THREE.Mesh {
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(pts.length - 1, i + 1)]
    let dx = next.x - prev.x
    let dz = next.z - prev.z
    const len = Math.hypot(dx, dz) || 1
    const px = -dz / len
    const pz = dx / len
    const x = pts[i].x + px * offset
    const z = pts[i].z + pz * offset
    const y = sample(x, z)
    positions.push(x, y, z, x, y + 3.4, z)
    if (i < pts.length - 1) {
      const a = i * 2
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: 0xcfc6b8, roughness: 0.92, side: THREE.DoubleSide }),
  )
}

/** Divided Hwy 24: two carriageways, a median, sound walls, and grass shoulders. */
export function buildFreeway(median: [number, number][], sample: Sample): THREE.Group {
  const pts = median.map(([x, z]) => ({ x, z }))
  const group = new THREE.Group()
  group.name = 'hwy-24'
  group.add(ribbon(pts, 0, 46, 0.02, sample, 0x6d8a4c))
  group.add(ribbon(pts, 18, 11.5, 0.08, sample, 0x3c3b38))
  group.add(ribbon(pts, -18, 11.5, 0.08, sample, 0x3a3936))
  group.add(ribbon(pts, 0, 4.2, 0.12, sample, 0xb7b1a6))
  group.add(ribbon(pts, 18, 0.18, 0.14, sample, 0xece7dc))
  group.add(ribbon(pts, -18, 0.18, 0.14, sample, 0xece7dc))
  group.add(wall(pts, 28, sample))
  group.add(wall(pts, -28, sample))
  return group
}
