import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { attribute, float, mix, normalView, positionView, smoothstep, texture, uniform, vec3 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'

/** Colours for one person. The model's picture has the weave, the folds and the shading; these dye it. */
export interface Look {
  /** Leave it out for the skin the model was painted with. */
  skin?: number
  hair: number
  shirt: number
  pants: number
  /** What shows under an open jacket. */
  inner?: number
}

const BONES = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r',
] as const
type BoneName = (typeof BONES)[number]

/** A loaded model, and the one material everybody made from it shares. */
export interface Template {
  scene: THREE.Group
  material: MeshStandardNodeMaterial
  /** Average colour of the bare skin in the picture, linear. */
  skin: THREE.Color
}

const templates = new Map<string, Promise<Template>>()

/**
 * 1 while the kids stand in front of the camera to be picked, for a soft light on their faces after
 * dark. A real lamp switched on and off would rebuild every shader in town, twice.
 */
export const castGlow = uniform(0)

const tone = attribute('tone', 'vec4') as unknown as { rgb: ReturnType<typeof vec3>; a: ReturnType<typeof float> }

/** One draw for skin, hair and clothes. The dye, and how matte it is, sit on each vertex. */
function bodyMaterial(map: THREE.Texture, bumps: THREE.Texture | null): MeshStandardNodeMaterial {
  map.anisotropy = 4
  const mat = new MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide, alphaTest: 0.42, normalMap: bumps, envMapIntensity: 0.9 })
  const texel = texture(map)
  const paint = texel.rgb.mul(tone.rgb)
  mat.colorNode = paint as never
  mat.opacityNode = texel.a as never
  const close = smoothstep(float(-9), float(-5), positionView.z)
  mat.emissiveNode = paint.mul(normalView.z.max(0)).mul(close).mul(castGlow).mul(0.3) as never
  mat.roughnessNode = mix(float(0.42), float(0.95), tone.a) as never
  return mat
}

export function loadPerson(base: string, name: string): Promise<Template> {
  let found = templates.get(name)
  if (!found) {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    found = loader.loadAsync(`${base}assets/people/${name}.glb`).then(({ scene }) => {
      let body: THREE.SkinnedMesh | null = null
      scene.traverse((obj) => {
        if ((obj as THREE.SkinnedMesh).isSkinnedMesh) body = obj as THREE.SkinnedMesh
      })
      if (!body) throw new Error(`${name} has no body`)
      const { material, userData } = body as THREE.SkinnedMesh
      const { map, normalMap } = material as THREE.MeshStandardMaterial
      if (!map) throw new Error(`${name} has no picture`)
      return { scene, material: bodyMaterial(map, normalMap), skin: new THREE.Color().fromArray((userData.skin as number[] | undefined) ?? [1, 1, 1]) }
    })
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

  constructor(template: Template, look: Look) {
    this.root = clone(template.scene)
    let mesh: THREE.SkinnedMesh | null = null
    this.root.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) mesh = obj as THREE.SkinnedMesh
      const name = BONES.find((bone) => bone === obj.name)
      if (name) this.bone[name] = obj
    })
    if (!mesh) throw new Error('person has no body')
    this.mesh = mesh
    this.mesh.geometry = dyed(this.mesh.geometry, look, template.skin)
    this.mesh.material = template.material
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

  /**
   * A wave, `share` of the way up from the pose already laid on, `time` seconds in. The upper arm comes
   * up a little forward of the side, the elbow folds the forearm upright, and the upper arm rolls to swing it.
   */
  wave(share: number, time: number, style: keyof typeof WAVES = 'small'): void {
    if (share <= 0) return
    const b = this.bone
    const { smoothstep } = THREE.MathUtils
    const { side, raise, open, fold, swing, beat } = WAVES[style]
    const out = side === 'l' ? -1 : 1
    const up = smoothstep(share, 0, 1)
    // The elbow starts first on the way up and finishes last on the way down.
    const bent = smoothstep(share, 0, 0.8)
    const rock = Math.sin(time * beat) * up
    const palm = Math.PI / 2 - open
    const toward = (name: `${'upperarm' | 'lowerarm' | 'hand'}_${'l' | 'r'}`, part: number, pose: THREE.Quaternion) => b[name].quaternion.slerp(pose, part)
    // Elbow and wrist only hinge and roll. All the sideways movement comes from the shoulder.
    toward(`upperarm_${side}`, up, turned(raise, -out * open).multiply(turned(0, -out * rock * swing)))
    toward(`lowerarm_${side}`, bent, turned(fold, -out * palm * 0.4))
    // The hand trails the forearm a little.
    toward(`hand_${side}`, up, turned(0, -out * palm * 0.6).multiply(turned(Math.sin(time * beat - 0.9) * up * swing * 0.45, 0)))
    b[`clavicle_${side}`].rotation.z = out * raise * 0.09 * up
    b.spine_02.rotation.z -= out * 0.04 * up
    b.head.rotation.y *= 1 - up
    b.head.rotation.z += out * 0.07 * up
  }

  /** A leash in the right hand, laid over the pose. `pull` is how tight it is. */
  lead(pull: number): void {
    const { upperarm_r: upper, lowerarm_r: lower } = this.bone
    upper.rotation.set(0.1 + pull * 0.45 + upper.rotation.x * 0.25, 0, 0.09)
    lower.rotation.set(0.72 - pull * 0.35, 0, 0)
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

/** `raise` lifts the elbow, `open` is how far it points to the side rather than ahead, `beat` is in radians a second. */
const WAVES = {
  big: { side: 'r', raise: 1.12, open: 1.1, fold: 1.88, swing: 0.36, beat: 10.5 },
  small: { side: 'l', raise: 0.8, open: 0.95, fold: 2.1, swing: 0.3, beat: 9 },
} as const

/** Lifted by `x`, then turned about the upright by `y`. */
function turned(x: number, y: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, 0, 'YXZ'))
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** Grey the dyeable surfaces sit at in the pictures, so that a dye comes out as the colour it names. */
const CLOTH = new THREE.Color(0xcccccc).r
const DENIM = new THREE.Color(0x9e9e9e).r
const HAIR = new THREE.Color(0x999999).r

/** Dye the numbered surfaces. Positions, weights and bones stay shared between everyone on this model. */
function dyed(source: THREE.BufferGeometry, look: Look, skin: THREE.Color): THREE.BufferGeometry {
  const part = source.getAttribute('_part')
  const white = new THREE.Color(1, 1, 1)
  const dye = (hex: number, over: number) => new THREE.Color(hex).multiplyScalar(1 / over)
  const flesh = look.skin == null ? white : new THREE.Color(look.skin)
  if (look.skin != null) flesh.setRGB(flesh.r / skin.r, flesh.g / skin.g, flesh.b / skin.b)
  // skin, hair, shirt, trousers, shoes, eyes and other fixed colours, under the jacket, accent
  const palette = [flesh, dye(look.hair, HAIR), dye(look.shirt, CLOTH), dye(look.pants, DENIM), white, white, dye(look.inner ?? 0xe9e6de, CLOTH), white]
  const matte = [0.3, 0.35, 1, 1, 0.5, 0.55, 1, 1]
  const roots = new THREE.Color(look.hair).multiplyScalar(0.6)
  const out = new Float32Array(part.count * 4)
  const c = new THREE.Color()
  for (let i = 0; i < part.count; i++) {
    const slot = part.getX(i)
    c.copy(palette[slot] ?? white)
    // Scalp under hair takes its colour, so partings do not shine.
    if (slot === 0) c.lerp(roots, part.getZ(i) / 255)
    c.multiplyScalar(part.getY(i) / 255)
    out.set([c.r, c.g, c.b, matte[slot] ?? 1], i * 4)
  }
  const geometry = new THREE.BufferGeometry()
  for (const [name, attr] of Object.entries(source.attributes)) if (name !== '_part') geometry.setAttribute(name, attr)
  geometry.setIndex(source.index)
  geometry.setAttribute('tone', new THREE.BufferAttribute(out, 4))
  geometry.boundingSphere = source.boundingSphere
  return geometry
}
