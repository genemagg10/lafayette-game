import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'

/**
 * A crown built from leaf sprays on six overlapping lobes. Every vertex carries the
 * normal of the rounded crown rather than of its card, so the sun wraps the whole
 * tree, and the inside of the crown is painted darker than the rim.
 *
 * Two crowns share the buffers: the full one, then one of a few large sprays for the
 * distance. `crownDetail` picks between them with the draw range.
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

/** Show the light crown once the nearest tree of an instanced wood is this far off. */
export function crownDetail(mesh: Instances, eye: THREE.Vector3, reach = 130): void {
  const parts = mesh.geometry.userData.crown as { full: number; far: number } | undefined
  if (!parts) return
  if (!mesh.boundingSphere) mesh.computeBoundingSphere()
  const ball = mesh.boundingSphere
  const far = ball !== null && ball.center.distanceTo(eye) - ball.radius > reach
  mesh.geometry.setDrawRange(far ? parts.full : 0, far ? parts.far : parts.full)
}

/** Per-instance phase so the 4s sway does not lock a whole row. */
export function assignPhase(geo: THREE.BufferGeometry, count: number, seed: number): void {
  const phase = new THREE.InstancedBufferAttribute(new Float32Array(count), 1)
  for (let i = 0; i < count; i++) phase.setX(i, hash01(seed + i * 17) * Math.PI * 2)
  geo.setAttribute('phase', phase)
}

/** Top of the bole in local space. Crowns seat on this, not above it. */
export const TRUNK_TOP = 3.15
/** Lowest vertex of `clusterCanopy(1)`, with a little slack so the crown overlaps the bole. */
export const CANOPY_BOTTOM = 0.15

/** Lift for an instanced crown so its bottom rests on the bole and tucks `tuck` meters over the limbs. */
export function crownLift(trunkScaleY: number, canopyScaleY: number, tuck = 0.45): number {
  return TRUNK_TOP * trunkScaleY - tuck - CANOPY_BOTTOM * canopyScaleY
}

const BARK_LO = [0x6a / 255, 0x4e / 255, 0x3c / 255]
const BARK_HI = [0x8a / 255, 0x6a / 255, 0x50 / 255]

/** A tapered bole. Short limbs stay inside the crown. */
export function treeTrunk(): THREE.BufferGeometry {
  const bole = new THREE.CylinderGeometry(0.1, 0.17, 3.15, 8)
  bole.translate(0, 1.58, 0)
  const parts: THREE.BufferGeometry[] = [bole]
  const limbs: [number, number, number][] = [
    [0.6, 0.38, 2.78],
    [2.7, 0.34, 2.62],
    [4.4, 0.36, 2.88],
  ]
  for (const [yaw, pitch, y] of limbs) {
    const limb = new THREE.CylinderGeometry(0.035, 0.075, 0.95, 5)
    limb.translate(0, 0.47, 0)
    limb.rotateZ(pitch)
    limb.rotateY(yaw)
    limb.translate(0, y, 0)
    parts.push(limb)
  }
  const merged = mergeGeometries(parts) ?? bole
  paintBark(merged)
  return merged
}

/** Warm brown in the vertex color. Instance color stays near white so it is not multiplied down to black. */
function paintBark(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  for (let i = 0; i < pos.count; i++) {
    const n = hash01(i * 17 + Math.round(pos.getY(i) * 40))
    const t = (pos.getY(i) - minY) / (maxY - minY || 1)
    const mix = Math.min(1, Math.max(0, n * 0.72 + (1 - t) * 0.18))
    colors[i * 3] = BARK_LO[0] + (BARK_HI[0] - BARK_LO[0]) * mix
    colors[i * 3 + 1] = BARK_LO[1] + (BARK_HI[1] - BARK_LO[1]) * mix
    colors[i * 3 + 2] = BARK_LO[2] + (BARK_HI[2] - BARK_LO[2]) * mix
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

/** Low grey-olive mounds for the open hills. The bottom sits on y=0. */
export function chaparralClump(): THREE.BufferGeometry {
  const blobs: THREE.BufferGeometry[] = []
  const lobes: [number, number, number, number][] = [
    [0, 0.12, 0, 1.15],
    [0.95, 0.04, 0.28, 0.72],
    [-0.78, 0.02, -0.42, 0.64],
    [0.18, 0, -0.95, 0.55],
    [-0.22, 0.06, 0.88, 0.5],
  ]
  for (const [ox, oy, oz, r] of lobes) {
    const geo = new THREE.IcosahedronGeometry(r, 0)
    geo.scale(1.05, 0.42, 1.05)
    geo.translate(ox, oy, oz)
    blobs.push(geo)
  }
  const merged = mergeGeometries(blobs) ?? blobs[0]
  const pos = merged.getAttribute('position')
  let minY = Infinity
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i))
  merged.translate(0, -minY + 0.02, 0)
  const colors = new Float32Array(pos.count * 3)
  const lo = [0x55 / 255, 0x66 / 255, 0x38 / 255]
  const hi = [0x7a / 255, 0x8a / 255, 0x48 / 255]
  const painted = merged.getAttribute('position')
  let maxY = -Infinity
  minY = Infinity
  for (let i = 0; i < painted.count; i++) {
    const y = painted.getY(i)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  for (let i = 0; i < painted.count; i++) {
    const n = hash01(i * 13 + Math.round(painted.getY(i) * 30))
    const t = (painted.getY(i) - minY) / (maxY - minY || 1)
    const mix = Math.min(1, Math.max(0, n * 0.6 + t * 0.4))
    colors[i * 3] = lo[0] + (hi[0] - lo[0]) * mix
    colors[i * 3 + 1] = lo[1] + (hi[1] - lo[1]) * mix
    colors[i * 3 + 2] = lo[2] + (hi[2] - lo[2]) * mix
  }
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  merged.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(painted.count), 1))
  return merged
}

export function inDowntown(x: number, z: number): boolean {
  return x > 20 && x < 1040 && z > -720 && z < -220
}

export function coreBoulevard(name: string, x: number, z: number): boolean {
  return /mount diablo boulevard/i.test(name) && x > 160 && x < 960 && z > -560 && z < -340
}

/** Grey pavers at Oak Hill, Moraga, and First [S, SIMP]. */
export function greyIntersection(x: number, z: number): boolean {
  const spots = [
    [412.8, -432.3],
    [551.4, -444.2],
    [763.2, -437],
  ]
  return spots.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 28)
}

export interface BlvdTree {
  x: number
  z: number
  /** plane = median London plane. gum = sidewalk sweetgum. pear = intersection Aristocrat [S, SIMP]. */
  kind: 'plane' | 'gum' | 'pear'
}

export interface PlantedTree {
  x: number
  z: number
  y: number
  trunkR: number
  canopyR: number
  canopyY: number
  index: number
}

/** London planes in the median, sweetgums on the sidewalk. Crowns start above eye level [S, SIMP]. */
export function plantBoulevard(
  group: THREE.Group,
  lines: BlvdTree[],
  height: Heightfield,
  trunkMat: THREE.Material,
  canopyMat: THREE.Material,
): { planted: PlantedTree[]; trunkFade: THREE.InstancedBufferAttribute; canopyFade: THREE.InstancedBufferAttribute } | null {
  if (!lines.length) return null
  const count = lines.length
  const trunkGeo = treeTrunk()
  const canopyGeo = clusterCanopy(1)
  const trunkFade = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1)
  const canopyFade = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1)
  trunkGeo.setAttribute('fade', trunkFade)
  canopyGeo.setAttribute('fade', canopyFade)
  assignPhase(canopyGeo, count, 11)
  const trunks = new Instances(trunkGeo, trunkMat, count)
  const canopy = new Instances(canopyGeo, canopyMat, count)
  const dummy = new THREE.Object3D()
  const color = new THREE.Color()
  const bark = new THREE.Color()
  const planted: PlantedTree[] = []
  for (let i = 0; i < count; i++) {
    const p = lines[i]
    const y = height.sample(p.x, p.z)
    const plane = p.kind === 'plane'
    dummy.position.set(p.x, y, p.z)
    dummy.rotation.set(0, hash01(i) * Math.PI, 0)
    // Old trees by now: tall enough to shade the pavement and clear a bus.
    const tall = plane ? 1.4 : 1.2
    dummy.scale.set(1.7, tall, 1.7)
    dummy.updateMatrix()
    trunks.setMatrixAt(i, dummy.matrix)
    const n = hash01(i * 5 + 3)
    bark.setRGB(1, 1, 1)
    bark.multiplyScalar(0.94 + n * 0.1)
    trunks.setColorAt(i, bark)
    const jitter = 0.82 + hash01(i * 9 + 2) * 0.36
    const crown = (plane ? 3.5 : 3.1) * jitter
    const canopyScaleY = plane ? crown * 1.05 : crown * 0.95
    const lift = crownLift(tall, canopyScaleY)
    dummy.position.set(p.x, y + lift, p.z)
    dummy.scale.set(crown * 1.15, canopyScaleY, crown * 1.15)
    dummy.updateMatrix()
    canopy.setMatrixAt(i, dummy.matrix)
    color.setRGB(1, 1, 1)
    canopy.setColorAt(i, color)
    planted.push({
      x: p.x,
      z: p.z,
      y,
      trunkR: 0.24,
      canopyR: crown,
      canopyY: y + lift,
      index: i,
    })
  }
  trunks.castShadow = true
  canopy.castShadow = true
  canopy.receiveShadow = true
  trunks.userData.unique = true
  canopy.userData.unique = true
  group.add(trunks, canopy)
  return { planted, trunkFade, canopyFade }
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

/** Low planting down the middle of the boulevard: green mounds with lavender and yellow among them. */
export function medianShrub(spot: { x: number; z: number }, i: number, height: Heightfield): Bush {
  const n = hash01(i * 7 + 5)
  const m = hash01(i * 11 + 1)
  return { ...spot, y: height.sample(spot.x, spot.z) + 0.05, wide: 1 + n * 0.8, tall: 0.55 + m * 0.6, tint: m > 0.88 ? 0xa48ccc : m > 0.8 ? 0xe8c04e : undefined }
}

/** Every shrub, hedge and vine in a tile, from the light version of a tree's crown. */
export function plantBushes(group: THREE.Group, bushes: Bush[], material: THREE.Material, shadow: boolean): void {
  if (!bushes.length) return
  const geo = clusterCanopy(1)
  const { full, far } = geo.userData.crown as { full: number; far: number }
  const index = geo.getIndex()
  if (index) geo.setIndex(Array.from(index.array).slice(full, full + far))
  geo.setDrawRange(0, far)
  geo.userData = {}
  assignPhase(geo, bushes.length, 5)
  geo.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array(bushes.length).fill(1), 1))
  const mesh = new Instances(geo, material, bushes.length)
  const dummy = new THREE.Object3D()
  const color = new THREE.Color()
  bushes.forEach((bush, i) => {
    // The crown is about 2.4 across and 1.9 tall, with its foot just above zero.
    const k = bush.tall / 1.9
    dummy.position.set(bush.x, bush.y - CANOPY_BOTTOM * k - 0.04, bush.z)
    dummy.rotation.set(0, hash01(i * 7) * 6.28, 0)
    dummy.scale.set(bush.wide / 2.4, k, bush.wide / 2.4)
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
  mesh.castShadow = shadow
  mesh.userData.unique = true
  group.add(mesh)
}
