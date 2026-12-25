import * as THREE from 'three'
import { Face } from './face.ts'
import { loadPerson, Person, type Template } from './people.ts'
import { clothMaterial } from './wind.ts'
import type { MeshStandardNodeMaterial } from 'three/webgpu'

export type KidId = 'milo' | 'juniper'

const KEY = 'lafayette-days-kid'

export interface Kid {
  id: KidId
  name: string
  line: string
  hair: number
  shirt: number
  pants: number
  /** The cape, or the loose end of the scarf. */
  cloth: number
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
    hair: 0x5a3c26,
    shirt: 0xd9552b,
    pants: 0x2c3c5a,
    cloth: 0xb8323a,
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
    hair: 0x2b1b16,
    shirt: 0x1f7d78,
    pants: 0x3f5f86,
    cloth: 0x79bcd6,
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

const dyed: Record<KidId, number> = { milo: KIDS.milo.cloth, juniper: KIDS.juniper.cloth }
const cloths: Record<KidId, MeshStandardNodeMaterial[]> = { milo: [], juniper: [] }

/** Change the color of a kid's cape or scarf end, wherever that kid is showing. */
export function dyeCloth(id: KidId, hex: number): void {
  dyed[id] = hex
  for (const material of cloths[id]) material.color.set(hex)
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
  face: Face
  cloth: THREE.Bone
  clothTip: THREE.Bone
  ring: THREE.Mesh
}

/** Fetch both kids. The picker shows them side by side, so they load before the title. */
export async function loadKids(base: string): Promise<Record<KidId, KidRig>> {
  const [milo, juniper] = await Promise.all([loadPerson(base, 'milo'), loadPerson(base, 'juniper')])
  return { milo: buildKid(KIDS.milo, milo), juniper: buildKid(KIDS.juniper, juniper) }
}

function buildKid(kid: Kid, template: Template): KidRig {
  const body = new Person(template, { hair: kid.hair, shirt: kid.shirt, pants: kid.pants })
  const { spine_03: back, neck_01: neck } = body.bone
  const material = clothMaterial(dyed[kid.id])
  cloths[kid.id].push(material)
  const { root: cloth, tip: clothTip } = kid.flight === 'wide' ? cape(back, neck, material) : scarfEnd(back, neck, material)

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.007, 8, 64), new THREE.MeshBasicMaterial({ color: 0xe7c36a }))
  ring.rotation.x = Math.PI / 2
  ring.position.y = 0.004
  ring.visible = false
  return { body, face: new Face(body.root), cloth, clothTip, ring }
}

const { smoothstep } = THREE.MathUtils

/** Tied at the neck, lying over both shoulders, then falling in pleats that open toward the hem. */
function cape(back: THREE.Object3D, neck: THREE.Object3D, material: THREE.Material): Drape {
  const drop = 0.68
  return drape(back, neck.position.clone().add(new THREE.Vector3(0, -0.01, 0.074)), drop, [32, 22], material, 0.2, (u, t) => {
    const wide = 0.125 + 0.145 * t ** 0.72
    // No two pleats are the same width.
    const pleat = Math.cos(u * 11 + Math.sin(u * 4.1) * 1.3) * (0.002 + 0.024 * t)
    const seat = smoothstep(t, 0, 0.14)
    const collar = 0.027 - 0.02 * u ** 4
    return [u * wide, collar * (1 - smoothstep(t, 0, 0.3)) - t * drop, (0.008 - 0.07 * u * u) * (1 - seat) + (0.022 - 0.018 * u * u) * seat + 0.04 * t + pleat]
  })
}

/** The loose end of the scarf, thrown back over the top of the school bag. */
function scarfEnd(back: THREE.Object3D, neck: THREE.Object3D, material: THREE.Material): Drape {
  const long = 0.5
  return drape(back, neck.position.clone().add(new THREE.Vector3(0.04, 0.004, 0.03)), long, [6, 24], material, 0.12, (u, t) => {
    const over = smoothstep(t, 0, 0.36)
    return [u * (0.02 + 0.018 * smoothstep(t, 0, 0.4)) + 0.01 * t, 0.115 * over - t * long, 0.18 * over + Math.cos(u * 3) * 0.006 + Math.sin(t * 11) * 0.005 * over]
  })
}

interface Drape {
  root: THREE.Bone
  tip: THREE.Bone
}

/**
 * One length of cloth hung from a bone. The first `held` of it stays put on whatever it lies on,
 * the rest swings from `root`, and `tip` bends it again half way down. `shape` places the cloth
 * for `u` from -1 to 1 across and `t` from 0 to 1 down.
 */
function drape(on: THREE.Object3D, at: THREE.Vector3, length: number, [across, down]: [number, number], material: THREE.Material, held: number, shape: (u: number, t: number) => [number, number, number]): Drape {
  const geo = new THREE.PlaneGeometry(2, 1, across, down)
  const pos = geo.getAttribute('position')
  const bones = new Uint16Array(pos.count * 4)
  const weights = new Float32Array(pos.count * 4)
  for (let i = 0; i < pos.count; i++) {
    const t = 0.5 - pos.getY(i)
    pos.setXYZ(i, ...shape(pos.getX(i), t))
    const loose = smoothstep(t, 0, held)
    const low = smoothstep(t, 0.25, 0.8)
    bones.set([0, 1, 2, 0], i * 4)
    weights.set([1 - loose, loose * (1 - low), loose * low, 0], i * 4)
  }
  geo.computeVertexNormals()
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4))
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
  const seam = new THREE.Bone()
  const root = new THREE.Bone()
  const tip = new THREE.Bone()
  tip.position.y = -length / 2
  root.add(tip)
  seam.add(root)
  const mesh = new THREE.SkinnedMesh(geo, material)
  // The cloth swings well outside the box it was cut from.
  mesh.frustumCulled = false
  mesh.castShadow = true
  root.add(mesh)
  seam.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton([seam, root, tip]))
  seam.position.copy(at)
  on.add(seam)
  return { root, tip }
}
