import * as THREE from 'three'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'

/**
 * A crown built from leaf sprays on six overlapping lobes. Every vertex carries the
 * normal of the rounded crown rather than of its card, so the sun wraps the whole
 * tree, and the inside of the crown is painted darker than the rim.
 *
 * Two crowns share the buffers: the full one, then one of a few large sprays for the
 * distance.
 */
export function clusterCanopy(radius = 1): THREE.BufferGeometry {
  const lobes: [number, number, number, number][] = [
    [0, 0.86, 0, 0.72],
    [0.52, 0.72, 0.18, 0.5],
    [-0.46, 0.78, 0.3, 0.52],
    [0.1, 0.7, -0.54, 0.5],
    [-0.28, 1.16, -0.2, 0.46],
    [0.26, 1.2, 0.16, 0.44],
  ]
  const pos: number[] = []
  const nor: number[] = []
  const uvs: number[] = []
  const col: number[] = []
  const index: number[] = []
  const q = new THREE.Quaternion()
  const tilt = new THREE.Quaternion()
  const out = new THREE.Vector3()
  const v = new THREE.Vector3()
  const forward = new THREE.Vector3(0, 0, 1)
  let salt = 3
  const rnd = () => hash01(++salt * 7)
  const spray = ([lx, ly, lz, lr]: [number, number, number, number], cards: number, spread: number) => {
    for (let i = 0; i < cards; i++) {
      // Fibonacci sphere: even cover with no pole.
      const y = 1 - ((i + 0.5) / cards) * 2
      const ring = Math.sqrt(1 - y * y)
      const ang = i * 2.399963 + lr * 9
      out.set(Math.cos(ang) * ring, y, Math.sin(ang) * ring)
      const size = lr * (0.62 + rnd() * 0.24) * spread
      q.setFromUnitVectors(forward, out)
      tilt.setFromAxisAngle(forward, rnd() * Math.PI * 2)
      q.multiply(tilt)
      tilt.setFromEuler(new THREE.Euler((rnd() - 0.5) * 1.3, (rnd() - 0.5) * 1.3, 0))
      q.multiply(tilt)
      const cx = lx + out.x * lr * 0.74
      const cy = ly + out.y * lr * 0.62
      const cz = lz + out.z * lr * 0.74
      const at = pos.length / 3
      const shade = 0.86 + rnd() * 0.26
      for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        v.set(u * size, w * size, 0).applyQuaternion(q)
        const x = cx + v.x
        const yy = cy + v.y
        const z = cz + v.z
        pos.push(x * radius, yy * radius, z * radius)
        v.set(x * 0.9, yy - 0.72, z * 0.9)
        const depth = Math.min(1, v.length() / 0.95)
        v.normalize()
        v.y += 0.22
        v.normalize()
        nor.push(v.x, v.y, v.z)
        uvs.push((u + 1) / 2, (w + 1) / 2)
        const ao = (0.34 + depth * 0.5 + Math.max(0, v.y) * 0.24) * shade
        col.push(ao, ao, ao * 0.94)
      }
      index.push(at, at + 1, at + 2, at, at + 2, at + 3)
    }
  }
  for (const lobe of lobes) spray(lobe, Math.round(26 * lobe[3] + 4), 1)
  const full = index.length
  for (const lobe of lobes) spray(lobe, 5, 1.45)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(pos.length / 3), 1))
  geo.setIndex(index)
  geo.userData.crown = { full, far: index.length - full }
  geo.setDrawRange(0, full)
  return geo
}

/** Per-instance phase so the 4s sway does not lock a whole row. */
export function assignPhase(geo: THREE.BufferGeometry, count: number, seed: number): void {
  const phase = new THREE.InstancedBufferAttribute(new Float32Array(count), 1)
  for (let i = 0; i < count; i++) phase.setX(i, hash01(seed + i * 17) * Math.PI * 2)
  geo.setAttribute('phase', phase)
}

/** Lowest vertex of `clusterCanopy(1)`, with a little slack so the crown overlaps the bole. */
export const CANOPY_BOTTOM = 0.15

export function inDowntown(x: number, z: number): boolean {
  return x > 20 && x < 1040 && z > -720 && z < -220
}

export function coreBoulevard(name: string, x: number, z: number): boolean {
  return /mount diablo boulevard/i.test(name) && x > 160 && x < 960 && z > -560 && z < -340
}

/** A clump of leaves with no trunk. */
export interface Bush {
  x: number
  /** Height of its foot. */
  y: number
  z: number
  wide: number
  tall: number
  tint?: number
}

/** A mound of nine twigs, one metre across and one tall. */
function mound(): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const uvs: number[] = []
  const col: number[] = []
  const index: number[] = []
  const q = new THREE.Quaternion()
  const tilt = new THREE.Quaternion()
  const out = new THREE.Vector3()
  const v = new THREE.Vector3()
  const forward = new THREE.Vector3(0, 0, 1)
  const cards = 9
  for (let i = 0; i < cards; i++) {
    const y = 1 - (i + 0.4) / cards
    const ring = Math.sqrt(1 - y * y)
    const ang = i * 2.399963
    out.set(Math.cos(ang) * ring, y, Math.sin(ang) * ring)
    q.setFromUnitVectors(forward, out).multiply(tilt.setFromAxisAngle(forward, hash01(i * 7) * 6.28))
    const at = pos.length / 3
    for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      v.set(u * 0.3, w * 0.3, 0).applyQuaternion(q)
      const [x, up, z] = [out.x * 0.3 + v.x, Math.max(0, out.y * 0.62 + 0.12 + v.y * 1.2), out.z * 0.3 + v.z]
      pos.push(x, up, z)
      v.set(x, up * 0.7 + 0.35, z).normalize()
      nor.push(v.x, v.y, v.z)
      uvs.push((u + 1) / 2, (w + 1) / 2)
      const ao = 0.42 + Math.min(1, up) * 0.6
      col.push(ao, ao, ao * 0.94)
    }
    index.push(at, at + 1, at + 2, at, at + 2, at + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(index)
  return geo
}

/** Every shrub, hedge and vine in a tile, from the light version of a tree's crown. */
export function plantBushes(group: THREE.Group, bushes: Bush[], material: THREE.Material): void {
  if (!bushes.length) return
  const geo = clusterCanopy(1)
  const { full, far } = geo.userData.crown as { full: number; far: number }
  const index = geo.getIndex()
  if (index) geo.setIndex(Array.from(index.array).slice(full, full + far))
  geo.setDrawRange(0, far)
  geo.userData = {}
  // The crown is about 2.4 across and 1.9 tall, with its foot just above zero.
  spread(group, geo, bushes, material, 2.4, 1.9, CANOPY_BOTTOM).castShadow = true
}

/** Ground cover: far more of it, so far less in each. */
export function plantClumps(group: THREE.Group, clumps: Bush[], material: THREE.Material): void {
  if (clumps.length) spread(group, mound(), clumps, material, 1, 1, 0)
}

function spread(group: THREE.Group, geo: THREE.BufferGeometry, bushes: Bush[], material: THREE.Material, wide: number, tall: number, foot: number): Instances {
  assignPhase(geo, bushes.length, 5)
  geo.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array(bushes.length).fill(1), 1))
  const mesh = new Instances(geo, material, bushes.length)
  const dummy = new THREE.Object3D()
  const color = new THREE.Color()
  bushes.forEach((bush, i) => {
    const k = bush.tall / tall
    dummy.position.set(bush.x, bush.y - foot * k - 0.04, bush.z)
    dummy.rotation.set(0, hash01(i * 7) * 6.28, 0)
    dummy.scale.set(bush.wide / wide, k, bush.wide / wide)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    // Leaves are green in the texture. A flower tint has to push past that.
    if (bush.tint == null) color.setScalar(0.85 + hash01(i * 13) * 0.3)
    else {
      color.setHex(bush.tint)
      color.setRGB(color.r / 0.2, color.g / 0.27, color.b / 0.09)
    }
    mesh.setColorAt(i, color)
  })
  mesh.receiveShadow = true
  mesh.userData.unique = true
  group.add(mesh)
  return mesh
}
