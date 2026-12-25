import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { F_ROAD, F_WATER, type Heightfield } from './height.ts'
import { Instances } from './instances.ts'
import { hash01 } from './math.ts'

/** Planted in earnest from Armistice Day 2006. */
export const CROSSES_YEAR = 2006

/** The bare slope above Deer Hill Road, off the aerial photograph: its foot from west to east, then its top edge back. */
const SLOPE: [number, number][] = [[48, -753], [95, -767], [140, -780], [190, -790], [204, -798], [186, -812], [160, -826], [132, -809], [104, -799], [70, -783], [48, -768]]
const APART = 1.62

function inside(x: number, z: number): boolean {
  let hit = false
  for (let i = 0, j = SLOPE.length - 1; i < SLOPE.length; j = i++) {
    const [ax, az] = SLOPE[i]
    const [bx, bz] = SLOPE[j]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit
  }
  return hit
}

function box(w: number, h: number, d: number, x: number, y: number, turn = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  if (turn) g.rotateZ(turn)
  g.translate(x, y, 0)
  return g
}

/** A cross, a Star of David on a stake, and a crescent on a stake: what stands on the hill, most common first. */
function markers(): THREE.BufferGeometry[] {
  const stake = () => box(0.1, 1, 0.05, 0, 0.3)
  const star = [0, 1].flatMap((flip) => [0, 1, 2].map((i) => {
    const a = (i * Math.PI * 2) / 3 + flip * Math.PI
    return box(0.56, 0.07, 0.05, Math.sin(a) * 0.16, 1.08 + Math.cos(a) * 0.16, -a)
  }))
  const moon = Array.from({ length: 7 }, (_, i) => {
    const a = Math.PI * (0.3 + (i / 6) * 1.4)
    return box(0.15, 0.08, 0.05, Math.cos(a) * 0.24, 1.08 + Math.sin(a) * 0.24, a + Math.PI / 2)
  })
  return [mergeGeometries([box(0.13, 1.6, 0.06, 0, 0.55), box(0.74, 0.13, 0.06, 0, 0.98)]), mergeGeometries([stake(), ...star]), mergeGeometries([stake(), ...moon])]
}

/** The Lafayette Hillside Memorial: thousands of white markers on the slope that faces the station and the freeway. */
export function raiseCrosses(height: Heightfield): THREE.Group {
  const group = new THREE.Group()
  group.name = 'crosses'
  const spots: { x: number; z: number; kind: number; seed: number }[] = []
  let seed = 0
  for (let z = -826; z < -752; z += APART) {
    for (let x = 48; x < 204; x += APART) {
      seed++
      const px = x + (hash01(seed * 3) - 0.5) * 0.9
      const pz = z + (hash01(seed * 5) - 0.5) * 0.9
      // They thin out towards the top.
      if (!inside(px, pz) || hash01(seed * 7) < 0.1 || height.flag(px, pz) & (F_ROAD | F_WATER)) continue
      // The big sign has its own clearing.
      if (Math.abs(px - 131) < 5.4 && pz > -790 && pz < -776) continue
      const luck = hash01(seed * 11)
      spots.push({ x: px, z: pz, seed, kind: luck < 0.955 ? 0 : luck < 0.985 ? 1 : 2 })
    }
  }
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0.25, side: THREE.DoubleSide })
  const at = new THREE.Object3D()
  markers().forEach((shape, kind) => {
    const mine = spots.filter((spot) => spot.kind === kind)
    const mesh = new Instances(shape, paint, mine.length)
    mine.forEach(({ x, z, seed: s }, i) => {
      at.position.set(x, height.sample(x, z), z)
      // They face the station, each a little off true.
      at.rotation.set((hash01(s * 13) - 0.5) * 0.16, 0.2 + (hash01(s * 17) - 0.5) * 0.4, (hash01(s * 19) - 0.5) * 0.14)
      at.scale.setScalar(0.85 + hash01(s * 23) * 0.4)
      at.updateMatrix()
      mesh.setMatrixAt(i, at.matrix)
    })
    mesh.receiveShadow = true
    group.add(mesh)
  })
  group.add(remember(height))
  return group
}

/** The board that carried the count until 2022, and has read REMEMBER since. */
function remember(height: Heightfield): THREE.Group {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 256
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f5f2ea'
  g.fillRect(0, 0, 1024, 256)
  g.fillStyle = '#16181a'
  g.font = '700 168px Outfit, system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('REMEMBER', 512, 138, 940)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const sign = new THREE.Group()
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a6048, roughness: 0.9 })
  const board = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.8), new THREE.MeshStandardMaterial({ map, roughness: 0.8 }))
  board.position.set(0, 1.75, 0.06)
  const back = new THREE.Mesh(new THREE.BoxGeometry(7.3, 1.9, 0.1), wood)
  back.position.y = 1.75
  sign.add(board, back)
  for (const x of [-3, 0, 3]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.4, 0.14), wood)
    post.position.set(x, 1, -0.1)
    sign.add(post)
  }
  const [x, z] = [131, -782]
  sign.position.set(x, height.sample(x, z), z)
  sign.rotation.y = 0.24
  sign.traverse((item) => {
    item.castShadow = item !== board
    item.receiveShadow = true
  })
  return sign
}
