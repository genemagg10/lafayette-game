import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { attribute, float, mix, normalView, positionGeometry, positionView, smoothstep, uniform, vec2, vec3 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { fineNoise } from './materials.ts'

/** Colours for one person, in the order the model numbers its surfaces. */
export interface Look {
  skin: number
  hair: number
  shirt: number
  pants: number
  shoes: number
  sole?: number
  socks?: number
  iris?: number
  /** False leaves the painted eyebrows off, for somebody who gets modelled ones. */
  brows?: boolean
}

const BONES = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l',
  'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r',
] as const
type BoneName = (typeof BONES)[number]

const templates = new Map<string, Promise<THREE.Group>>()
let shared: MeshStandardNodeMaterial | null = null

/**
 * 1 while the kids stand in front of the camera to be picked, for a soft light on their faces after
 * dark. A real lamp switched on and off would rebuild every shader in town, twice.
 */
export const castGlow = uniform(0)

/** One material dresses everybody. The colour, and how matte it is, sit on each vertex. */
function bodyMaterial(): MeshStandardNodeMaterial {
  if (shared) return shared
  const mat = new MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 })
  const tone = attribute('tone', 'vec4') as unknown as { rgb: ReturnType<typeof vec3>; a: ReturnType<typeof float> }
  // A trace of weave, read in the rest pose so it stays put while the cloth bends.
  const weave = fineNoise(vec2(positionGeometry.x.add(positionGeometry.z).mul(2.6), positionGeometry.y.mul(2.6)))
  const paint = tone.rgb.mul(mix(float(1), weave.mul(0.5).add(0.76), tone.a))
  mat.colorNode = paint as never
  const close = smoothstep(float(-9), float(-5), positionView.z)
  mat.emissiveNode = paint.mul(normalView.z.max(0)).mul(close).mul(castGlow).mul(0.3) as never
  mat.roughnessNode = mix(float(0.52), float(0.92), tone.a) as never
  shared = mat
  return mat
}

export function loadPerson(base: string, name: string): Promise<THREE.Group> {
  let found = templates.get(name)
  if (!found) {
    found = new GLTFLoader().loadAsync(`${base}assets/people/${name}.glb`).then((gltf) => gltf.scene)
    templates.set(name, found)
  }
  return found
}

/** A skinned person with the bones the game poses. Every bone rests unrotated: +x swings a limb forward. */
export class Person {
  readonly root: THREE.Object3D
  readonly mesh: THREE.SkinnedMesh
  readonly bone = {} as Record<BoneName, THREE.Object3D>
  readonly hipY: number
  private readonly rest = new THREE.Vector3()

  constructor(template: THREE.Group, look: Look) {
    this.root = clone(template)
    let mesh: THREE.SkinnedMesh | null = null
    this.root.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) mesh = obj as THREE.SkinnedMesh
      const name = BONES.find((bone) => bone === obj.name)
      if (name) this.bone[name] = obj
    })
    if (!mesh) throw new Error('person has no body')
    this.mesh = mesh
    this.mesh.geometry = tinted(this.mesh.geometry, look)
    this.mesh.material = bodyMaterial()
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    // The bind-pose sphere is too tight for a jump or a stride.
    this.mesh.frustumCulled = false
    this.rest.copy(this.bone.pelvis.position)
    this.hipY = this.rest.y
  }

  /** Back to standing, before a pose is laid on. */
  neutral(): void {
    for (const name of BONES) this.bone[name].rotation.set(0, 0, 0)
    this.bone.pelvis.position.copy(this.rest)
  }

  hips(x: number, y: number): void {
    this.bone.pelvis.position.set(this.rest.x + x, this.rest.y + y, this.rest.z)
  }

  /**
   * One frame of walking or running. `phase` advances by π per step, `amount` fades the gait
   * in from standing, `run` goes from a stroll at 0 to a sprint at 1.
   */
  stride(phase: number, amount: number, run: number, swing = 1): void {
    const b = this.bone
    const reach = (0.42 + run * 0.4) * amount * swing
    const lift = (0.85 + run * 0.85) * amount
    for (const [side, at] of [['l', phase], ['r', phase + Math.PI]] as const) {
      const s = Math.sin(at)
      const thigh = s * reach + (0.07 + run * 0.2) * amount
      // The knee folds as the leg comes through and gives a little as it takes the weight.
      const knee = 0.05 + lift * Math.pow(Math.max(0, Math.cos(at + 0.35)), 1.4) + 0.16 * amount * Math.max(0, Math.sin(at - 0.5))
      b[`thigh_${side}`].rotation.set(thigh, 0, 0)
      b[`calf_${side}`].rotation.set(-knee, 0, 0)
      const push = Math.max(0, -Math.sin(at + 0.6)) * (0.35 + run * 0.3) * amount
      b[`foot_${side}`].rotation.set(clamp(-(thigh - knee) * 0.8 - push, -0.7, 0.5), 0, 0)
      const arm = -Math.sin(at) * (0.34 + run * 0.42) * amount * swing
      const out = side === 'l' ? -1 : 1
      b[`upperarm_${side}`].rotation.set(arm - run * 0.12 * amount, 0, out * (0.04 + run * 0.1 * amount))
      b[`lowerarm_${side}`].rotation.set(0.12 + amount * (0.12 + run * 1.25) + Math.max(0, arm) * 0.5, 0, -out * run * 0.2 * amount)
    }
    const twist = Math.sin(phase) * 0.09 * amount
    b.pelvis.rotation.set(0, -twist, Math.sin(phase) * 0.03 * amount)
    b.spine_01.rotation.set(-(0.02 + run * 0.13) * amount, twist * 0.7, 0)
    b.spine_03.rotation.set(-run * 0.08 * amount, twist * 1.5, 0)
    b.head.rotation.set((0.02 + run * 0.16) * amount, -twist * 1.2, 0)
    // The body is highest as the legs pass and drops into each step.
    this.hips(0, -amount * (0.02 + run * 0.015) * (1 - Math.cos(phase * 2)) + run * amount * 0.03)
  }

  /** Weight shifting from foot to foot, and breath. */
  idle(time: number): void {
    const b = this.bone
    const shift = Math.sin(time * 0.55)
    this.hips(shift * 0.012, Math.sin(time * 1.6) * 0.002)
    b.pelvis.rotation.set(0, 0, shift * 0.02)
    b.thigh_l.rotation.z = b.thigh_r.rotation.z = -shift * 0.03
    b.spine_03.rotation.set(Math.sin(time * 1.6) * 0.012, 0, -shift * 0.025)
    b.head.rotation.set(0.02, Math.sin(time * 0.37) * 0.22, 0)
    b.upperarm_l.rotation.set(0.03 + shift * 0.02, 0, -0.03)
    b.upperarm_r.rotation.set(0.03 - shift * 0.02, 0, 0.03)
    b.lowerarm_l.rotation.x = b.lowerarm_r.rotation.x = 0.16
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** Two of the surface numbers painted by `tinted`. */
export const SKIN = 0
export const IRIS = 8

/** Paint the numbered surfaces. Positions, weights and bones stay shared between everyone on this model. */
function tinted(source: THREE.BufferGeometry, look: Look): THREE.BufferGeometry {
  const part = source.getAttribute('_part')
  const palette = [
    look.skin, look.hair, look.shirt, look.pants, look.shoes, look.sole ?? 0xe4e0d6, look.socks ?? 0xeeece6, 0xe9e4dc, look.iris ?? 0x2f2219,
  ].map((hex) => new THREE.Color(hex))
  const matte = [0.35, 0.3, 1, 1, 0.45, 0.7, 1, 0, 0]
  const lip = palette[0].clone().multiply(new THREE.Color(0xd08a84))
  const brow = palette[1].clone().multiplyScalar(0.8)
  const tone = new Float32Array(part.count * 4)
  const c = new THREE.Color()
  for (let i = 0; i < part.count; i++) {
    const slot = part.getX(i)
    c.copy(palette[slot] ?? palette[0])
    if (slot === SKIN) {
      c.lerp(lip, (part.getZ(i) / 255) * 0.8)
      if (look.brows !== false) c.lerp(brow, (part.getW(i) / 255) * 0.8)
    }
    c.multiplyScalar(part.getY(i) / 255)
    tone.set([c.r, c.g, c.b, matte[slot] ?? 1], i * 4)
  }
  const out = new THREE.BufferGeometry()
  for (const [name, attr] of Object.entries(source.attributes)) if (name !== '_part') out.setAttribute(name, attr)
  out.setIndex(source.index)
  out.setAttribute('tone', new THREE.BufferAttribute(tone, 4))
  out.boundingSphere = source.boundingSphere
  return out
}
