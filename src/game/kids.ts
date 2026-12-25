import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { IRIS, loadPerson, Person, SKIN } from './people.ts'
import { clothMaterial } from './wind.ts'

export type KidId = 'milo' | 'juniper'

const KEY = 'lafayette-days-kid'

export interface Kid {
  id: KidId
  name: string
  line: string
  skin: number
  hair: number
  shirt: number
  shorts: number
  shoes: number
  accent: number
  cloth: number
  pack: number
  hat: boolean
  /** Quicker steps when higher. */
  stride: number
  /** Arm and leg swing. */
  swing: number
  /** Idle and run hop. */
  bounce: number
  runLean: number
  wave: 'big' | 'small'
  flight: 'wide' | 'dart'
  jump: 'cheer' | 'tuck'
  /** Brighter, snappier blips. */
  bright: boolean
}

export const KIDS: Record<KidId, Kid> = {
  milo: {
    id: 'milo',
    name: 'Milo',
    line: 'Nine. Bounces when he runs.',
    skin: 0xf0c2a0,
    hair: 0x3a2418,
    shirt: 0xe25b2a,
    shorts: 0x243656,
    shoes: 0xf7f1e6,
    accent: 0xf2c14e,
    cloth: 0xc4343c,
    pack: 0x6b3a2a,
    hat: true,
    stride: 0.92,
    swing: 1.15,
    bounce: 1.3,
    runLean: 0.16,
    wave: 'big',
    flight: 'wide',
    jump: 'cheer',
    bright: true,
  },
  juniper: {
    id: 'juniper',
    name: 'Juniper',
    line: 'Eleven. Light on the pedals.',
    skin: 0xc68658,
    hair: 0x1a1216,
    shirt: 0x178a86,
    shorts: 0xf0c43a,
    shoes: 0xf7f4ee,
    accent: 0xf0c43a,
    cloth: 0x7ec8e3,
    pack: 0x6b3d78,
    hat: false,
    stride: 1.22,
    swing: 0.78,
    bounce: 0.72,
    runLean: 0.04,
    wave: 'small',
    flight: 'dart',
    jump: 'tuck',
    bright: false,
  },
}

export function loadKid(): KidId {
  try {
    return localStorage.getItem(KEY) === 'juniper' ? 'juniper' : 'milo'
  } catch {
    return 'milo'
  }
}

export function saveKid(id: KidId): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* private mode */
  }
}

export interface KidRig {
  body: Person
  cloth: THREE.Bone
  clothTip: THREE.Bone
  pack: THREE.Object3D
  ring: THREE.Mesh
}

/** Fetch both kids. The picker shows them side by side, so they load before the title. */
export async function loadKids(base: string): Promise<Record<KidId, KidRig>> {
  const [milo, juniper] = await Promise.all([loadPerson(base, 'milo'), loadPerson(base, 'juniper')])
  return { milo: buildKid(KIDS.milo, milo), juniper: buildKid(KIDS.juniper, juniper) }
}

function buildKid(kid: Kid, template: THREE.Group): KidRig {
  const body = new Person(template, { skin: kid.skin, hair: kid.hair, shirt: kid.shirt, pants: kid.shorts, shoes: kid.shoes, socks: kid.accent, brows: false })
  const back = body.bone.spine_03
  const spine = new THREE.Vector3()
  for (let at: THREE.Object3D | null = back; at && at !== body.root; at = at.parent) spine.add(at.position)

  const pack = new THREE.Group()
  const canvas = new THREE.MeshStandardMaterial({ color: kid.pack, roughness: 0.88 })
  const buckle = new THREE.MeshStandardMaterial({ color: kid.accent, roughness: 0.7 })
  const bag = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.29, 0.12, 3, 0.045), canvas)
  const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.13, 0.06, 2, 0.025), canvas)
  pocket.position.set(0, -0.06, 0.07)
  const flap = new THREE.Mesh(new RoundedBoxGeometry(0.245, 0.09, 0.13, 2, 0.03), buckle)
  flap.position.set(0, 0.11, 0.004)
  pack.add(bag, pocket, flap)
  pack.position.set(0, 0.93 - spine.y, 0.15)
  back.add(pack)

  const clothMat = clothMaterial(kid.cloth)
  const topW = kid.flight === 'wide' ? 0.17 : 0.07
  const botW = kid.flight === 'wide' ? 0.3 : 0.12
  const { root: cloth, tip: clothTip } = drape(topW, botW, kid.flight === 'wide' ? 0.76 : 0.82, clothMat)
  cloth.position.set(kid.flight === 'dart' ? -0.05 : 0, 1.07 - spine.y, 0.1)
  back.add(cloth)

  body.bone.head.add(new THREE.Mesh(browShape(kid.id, body, template), new THREE.MeshStandardMaterial({ color: kid.hair, roughness: 0.9 })))
  if (kid.hat) body.bone.head.add(strawHat(kid.accent, kid.cloth))
  for (const part of [pack, cloth]) part.traverse((obj) => (obj.castShadow = true))

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.014, 8, 48), new THREE.MeshBasicMaterial({ color: 0xe7c36a }))
  ring.rotation.x = Math.PI / 2
  ring.position.y = 0.01
  ring.visible = false
  return { body, cloth, clothTip, pack, ring }
}

const browShapes = new Map<KidId, THREE.BufferGeometry>()

/**
 * Two eyebrows in the space of the head bone. The body has too few corners on the forehead to
 * paint a clean line, so these are thin arcs laid on the skin above each eye.
 */
function browShape(id: KidId, body: Person, template: THREE.Group): THREE.BufferGeometry {
  const known = browShapes.get(id)
  if (known) return known
  let part: THREE.BufferAttribute | null = null
  template.traverse((obj) => (part ??= ((obj as THREE.Mesh).geometry?.getAttribute('_part') as THREE.BufferAttribute) ?? null))
  const slots = part as unknown as THREE.BufferAttribute
  const { head } = body.bone
  body.root.updateMatrixWorld(true)
  const skin: THREE.Vector3[] = []
  const irises: Record<'left' | 'right', THREE.Box3> = { left: new THREE.Box3(), right: new THREE.Box3() }
  for (let i = 0; i < slots.count; i++) {
    const slot = slots.getX(i)
    if (slot !== SKIN && slot !== IRIS) continue
    const at = head.worldToLocal(body.mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(body.mesh.matrixWorld))
    if (slot === SKIN) skin.push(at)
    else irises[at.x < 0 ? 'left' : 'right'].expandByPoint(at)
  }
  const arcs = Object.values(irises).map((iris) => {
    const eye = iris.getCenter(new THREE.Vector3())
    const r = iris.getSize(new THREE.Vector3()).x
    const points: THREE.Vector3[] = []
    for (let i = 0; i <= 8; i++) {
      const t = i / 8
      const x = eye.x + Math.sign(eye.x) * r * (-1.5 + 3.3 * t)
      const y = eye.y + r * (1.8 + 0.55 * (1 - ((t - 0.55) / 0.55) ** 2))
      let sum = 0
      let z = 0
      for (const p of skin) {
        if (p.z > eye.z + r * 3) continue
        const w = 1 / ((p.x - x) ** 2 + (p.y - y) ** 2 + 1e-7) ** 2
        sum += w
        z += p.z * w
      }
      points.push(new THREE.Vector3(x, y, z / sum - r * 0.22))
    }
    const arc = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, r * 0.26, 6)
    // Thin toward the temple.
    const at = arc.getAttribute('position') as THREE.BufferAttribute
    const mid = new THREE.Vector3()
    const v = new THREE.Vector3()
    const curve = arc.parameters.path
    for (let i = 0; i < at.count; i++) {
      const t = Math.floor(i / 7) / 16
      curve.getPointAt(t, mid)
      v.fromBufferAttribute(at, i).sub(mid).multiplyScalar(0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - ((t - 0.35) / 0.65) ** 2)))
      v.z *= 0.6
      at.setXYZ(i, mid.x + v.x, mid.y + v.y, mid.z + v.z)
    }
    return arc
  })
  const both = mergeGeometries(arcs)
  browShapes.set(id, both)
  return both
}

/** Turned on a lathe, with a dipped brim and a ribbon. */
function strawHat(straw: number, ribbon: number): THREE.Group {
  const hat = new THREE.Group()
  const outline: [number, number][] = [
    [0, 0.112], [0.05, 0.11], [0.082, 0.098], [0.096, 0.07], [0.104, 0.02], [0.112, 0.004], [0.16, -0.006], [0.205, -0.004], [0.212, 0.002], [0.205, 0.004], [0.16, 0.003], [0.108, 0.012],
  ]
  const crown = new THREE.Mesh(
    new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 28),
    new THREE.MeshStandardMaterial({ color: straw, roughness: 0.9, side: THREE.DoubleSide }),
  )
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.107, 0.028, 28, 1, true), new THREE.MeshStandardMaterial({ color: ribbon, roughness: 0.8 }))
  band.position.y = 0.024
  hat.add(crown, band)
  hat.position.set(0, 0.134, -0.012)
  hat.rotation.x = -0.1
  hat.traverse((obj) => (obj.castShadow = true))
  return hat
}

/** One length of cloth hung from a bone, with a second bone half way down so it can bend. */
function drape(top: number, bottom: number, length: number, material: THREE.Material): { root: THREE.Bone; tip: THREE.Bone } {
  const geo = new THREE.PlaneGeometry(1, length, 8, 14)
  const pos = geo.getAttribute('position')
  const bones = new Uint16Array(pos.count * 4)
  const weights = new Float32Array(pos.count * 4)
  for (let i = 0; i < pos.count; i++) {
    const t = 0.5 - pos.getY(i) / length
    const u = pos.getX(i) * 2
    // Cupped across the shoulders, with a soft pleat that opens toward the hem.
    pos.setXYZ(i, u * (top + (bottom - top) * t ** 0.8), -t * length, 0.03 * (1 - u * u) + (0.03 + Math.cos(u * 9) * 0.016) * t)
    const low = THREE.MathUtils.smoothstep(t, 0.25, 0.8)
    bones.set([0, 1, 0, 0], i * 4)
    weights.set([1 - low, low, 0, 0], i * 4)
  }
  geo.computeVertexNormals()
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4))
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
  const root = new THREE.Bone()
  const tip = new THREE.Bone()
  tip.position.y = -length / 2
  root.add(tip)
  const mesh = new THREE.SkinnedMesh(geo, material)
  // The cloth swings well outside the box it was cut from.
  mesh.frustumCulled = false
  root.add(mesh)
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton([root, tip]))
  return { root, tip }
}
