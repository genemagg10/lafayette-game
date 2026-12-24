import type { Front } from './facades.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Heightfield } from './height.ts'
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
export function crownDetail(mesh: THREE.InstancedMesh, eye: THREE.Vector3, reach = 130): void {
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

/**
 * Downtown Lafayette, as the street reads today.
 * Heights and the hero sites follow the research spec: sourced where a
 * document or address exists, estimated where the spec says so.
 */

export type HeroId = 'theater' | 'garrett' | 'pioneer' | 'library'

export interface Facade {
  wall: number
  base: number
  roof: number
  awning: number
  hero: HeroId | null
  /** 1, 2, or 3. Two is the boulevard read. */
  stories: number
}

const HEROES: { id: HeroId; x: number; z: number; r: number }[] = [
  // Park Theater, 3558 Mt Diablo Blvd. Address geocode [S, Census].
  { id: 'theater', x: 368.8, z: -422.9, r: 42 },
  // Garrett Building, 3565. The odd address is the other side of the boulevard [S number, E side].
  { id: 'garrett', x: 392, z: -458, r: 36 },
  // Pioneer Store, 3535 Plaza Way. Coordinate is low-confidence [E].
  { id: 'pioneer', x: 603.6, z: -404.9, r: 34 },
  // Library and Learning Center. Footprint is the OSM way; this is its centre [S].
  { id: 'library', x: 820, z: -438, r: 48 },
]

const STUCCO = [0xe6dccb, 0xddd4c4, 0xe7e0d4, 0xd8cbb8]
const BATTEN = [0xcfc6b4]
const BRICK = [0x9a5a44, 0x8e4e3c, 0xa46652]
const STONE = [0xc5beb4, 0x9a948c, 0xb7aea2]
const AWNING = [0x7a4a36, 0x3f5a4a]
export const BATTEN_HEX = 0xcfc6b4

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

export function noteHero(name: string, x: number, z: number, best: Map<HeroId, number>): void {
  const hero = heroNear(name, x, z)
  if (!hero) return
  const spot = HEROES.find((item) => item.id === hero)
  const d = spot ? Math.hypot(x - spot.x, z - spot.z) : 0
  const prev = best.get(hero)
  if (prev == null || d < prev) best.set(hero, d)
}

export function facadeFor(x: number, z: number, name: string, salt: number, best?: Map<HeroId, number>): Facade | null {
  if (!inDowntown(x, z) && !/library/i.test(name)) return null
  let hero = heroNear(name, x, z)
  if (hero && best) {
    const spot = HEROES.find((item) => item.id === hero)
    const d = spot ? Math.hypot(x - spot.x, z - spot.z) : 99
    if (d > (best.get(hero) ?? 0) + 0.8) hero = null
  }
  if (hero === 'theater') return { wall: 0xe6dccb, base: 0xd8cbb8, roof: 0xb56a4a, awning: 0x7a4a36, hero, stories: 2 }
  if (hero === 'garrett') return { wall: 0x9a5a44, base: 0x7a4638, roof: 0xb56a4a, awning: 0x3f5a4a, hero, stories: 2 }
  if (hero === 'pioneer') return { wall: BATTEN_HEX, base: 0xb7ad9c, roof: 0xb56a4a, awning: 0x7a4a36, hero, stories: 2 }
  if (hero === 'library') return { wall: 0xe6dccb, base: 0xc5beb4, roof: 0xb8b1a4, awning: 0x3f5a4a, hero, stories: 2 }
  const n = hash01(salt)
  // Mt Diablo Blvd is one and two storeys. Taller blocks stay near BART.
  const stories = n < 0.28 ? 1 : 2
  const family = hash01(salt + 5)
  const upper = family < 0.4 ? STUCCO : family < 0.62 ? BATTEN : family < 0.86 ? BRICK : STONE
  const lower = family < 0.5 ? STONE : family < 0.75 ? BRICK : BATTEN
  const wall = upper[Math.abs(salt) % upper.length]
  const base = lower[Math.abs(salt + 2) % lower.length]
  return {
    wall,
    base,
    roof: hash01(salt + 9) > 0.45 ? 0xb56a4a : 0xb8b1a4,
    awning: AWNING[Math.abs(salt) % AWNING.length],
    hero: null,
    stories,
  }
}

export function storyHeight(stories: number): number {
  if (stories <= 1) return 3.6
  if (stories >= 3) return 10.1
  return 6.4
}

function heroNear(name: string, x: number, z: number): HeroId | null {
  if (/library/i.test(name)) return 'library'
  let best: HeroId | null = null
  let bestD = Infinity
  for (const hero of HEROES) {
    if (hero.id === 'library') continue
    const d = Math.hypot(x - hero.x, z - hero.z)
    if (d < hero.r && d < bestD) {
      best = hero.id
      bestD = d
    }
  }
  return best
}

const signCache = new Map<string, THREE.CanvasTexture>()

export function shopSignTexture(title: string): THREE.CanvasTexture {
  const text = title.length > 22 ? `${title.slice(0, 20)}…` : title
  const cached = signCache.get(text)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.fillStyle = '#f7f1e4'
  g.fillRect(0, 0, 512, 128)
  g.strokeStyle = '#2a241c'
  g.lineWidth = 10
  g.strokeRect(6, 6, 500, 116)
  g.fillStyle = '#1c2430'
  g.font = '700 54px Outfit, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, 256, 68)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  signCache.set(text, tex)
  return tex
}

/** Letters stacked for a sign that hangs out over the pavement. */
function bladeTexture(word: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 512
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas unavailable')
  g.fillStyle = '#8f1f26'
  g.fillRect(0, 0, 128, 512)
  g.strokeStyle = '#ffd98a'
  g.lineWidth = 6
  g.strokeRect(9, 9, 110, 494)
  g.fillStyle = '#fff3d0'
  g.font = '700 92px Outfit, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const step = 460 / word.length
  for (let i = 0; i < word.length; i++) g.fillText(word[i], 64, 30 + step * (i + 0.5))
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** The wall a hero building shows the boulevard, which runs near z = -432. */
function streetFront(fronts: Front[]): Front | null {
  let best: Front | null = null
  let most = 0
  for (const front of fronts) {
    const mx = (front.x1 + front.x2) / 2
    const mz = (front.z1 + front.z2) / 2
    const toward = front.nz * Math.sign(-432 - mz) + Math.abs(front.nx) * 0.1 + mx * 1e-6
    const score = Math.hypot(front.x2 - front.x1, front.z2 - front.z1) * Math.max(0, toward)
    if (score <= most) continue
    most = score
    best = front
  }
  return best
}

/** The one feature that marks out a landmark building, fixed to its street wall. */
export function addHeroAccent(group: THREE.Group, hero: HeroId, fronts: Front[]): void {
  const front = streetFront(fronts)
  if (!front) return
  const width = Math.hypot(front.x2 - front.x1, front.z2 - front.z1)
  // Local +Z points out from the wall, and the origin is the foot of the wall's middle.
  const accent = new THREE.Group()
  const reserve = (span: number) => front.taken.push([(width - span) / 2, (width + span) / 2])
  accent.position.set((front.x1 + front.x2) / 2, front.base, (front.z1 + front.z2) / 2)
  accent.rotation.y = Math.atan2(front.nx, front.nz)
  if (hero === 'theater') {
    const span = Math.min(7.6, width * 0.7)
    reserve(span)
    const red = new THREE.MeshStandardMaterial({ color: 0x8f1f26, roughness: 0.5 })
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(span, 1, 1.9), red)
    canopy.position.set(0, 3.95, 0.95)
    const letters = new THREE.MeshBasicMaterial({ map: shopSignTexture('PARK THEATER') })
    const face = new THREE.Mesh(new THREE.PlaneGeometry(span - 0.3, 0.82), letters)
    face.position.set(0, 3.95, 1.92)
    const bulbs = new THREE.Mesh(
      new THREE.BoxGeometry(span + 0.08, 0.09, 1.98),
      new THREE.MeshStandardMaterial({ color: 0xfff1c2, emissive: 0xffd27a, emissiveIntensity: 1.1, roughness: 0.3 }),
    )
    bulbs.position.set(0, 3.42, 0.95)
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.4, 1.15), red)
    spine.position.set(0, 6.75, 0.72)
    accent.add(canopy, face, bulbs, spine)
    const blade = new THREE.MeshBasicMaterial({ map: bladeTexture('PARK') })
    for (const side of [-1, 1]) {
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 4.2), blade)
      sign.position.set(side * 0.16, 6.75, 0.72)
      sign.rotation.y = (side * Math.PI) / 2
      accent.add(sign)
    }
  } else if (hero === 'garrett') {
    const turret = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.5, 9.4, 16),
      new THREE.MeshStandardMaterial({ color: 0x8e4038, roughness: 0.78 }),
    )
    turret.position.set(width / 2 - 0.9, 4.7, -0.6)
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.8, 2.2, 16), new THREE.MeshStandardMaterial({ color: 0x3a3330, roughness: 0.7 }))
    cap.position.set(width / 2 - 0.9, 10.5, -0.6)
    accent.add(turret, cap)
  } else if (hero === 'pioneer') {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6e4a34, roughness: 0.8 })
    const span = Math.min(8.5, width * 0.9)
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, 1.9), wood)
    canopy.position.set(0, 3.2, 0.95)
    accent.add(canopy)
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.2, 0.14), wood)
      post.position.set(side * (span / 2 - 0.2), 1.6, 1.75)
      accent.add(post)
    }
  }
  group.add(accent)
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
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count)
  const canopy = new THREE.InstancedMesh(canopyGeo, canopyMat, count)
  canopy.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  trunks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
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
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    trunks.setMatrixAt(i, dummy.matrix)
    const n = hash01(i * 5 + 3)
    bark.setRGB(1, 1, 1)
    bark.multiplyScalar(0.94 + n * 0.1)
    trunks.setColorAt(i, bark)
    const jitter = 0.82 + hash01(i * 9 + 2) * 0.36
    const crown = (plane ? 2.0 : 1.75) * jitter
    const canopyScaleY = plane ? crown * 1.35 : crown * 0.78
    const lift = crownLift(1, canopyScaleY)
    dummy.position.set(p.x, y + lift, p.z)
    if (plane) dummy.scale.set(crown * 0.86, canopyScaleY, crown * 0.86)
    else dummy.scale.set(canopyScaleY * 1.25, canopyScaleY, canopyScaleY * 1.25)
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
