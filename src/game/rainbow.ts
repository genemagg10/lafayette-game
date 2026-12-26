import { BufferGeometry, CustomBlending, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, Vector3, type Node, type Scene } from 'three/webgpu'
import { exp, float, positionGeometry, smoothstep, uniform, vec3 } from 'three/tsl'

type Float = Node<'float'>

/** Metres to the falling drops it is seen in. Trees and houses stand in front of it, and the far hills behind. */
const AWAY = 620
const DEG = Math.PI / 180
/** Degrees from the point opposite the sun: where the brighter air inside the bow starts, and the end of the second bow. */
const [INNER, OUTER] = [26, 55]
const [ROUND, ACROSS] = [120, 6]

/** Red on one side of it to violet on the other. `t` runs from 0 at violet to 1 at red. */
function colors(t: Float): Node<'vec3'> {
  const band = (middle: number, wide: number) => exp(t.sub(middle).div(wide).pow(2).negate())
  return vec3(band(0.86, 0.2).add(band(0.02, 0.15).mul(0.3)), band(0.55, 0.19), band(0.22, 0.2)) as unknown as Node<'vec3'>
}

/** What the sun paints on the rain that has just gone by: the bow, a fainter one round it the other way about, and brighter air inside. */
export class Rainbow {
  private readonly mesh: Mesh
  private readonly strength = uniform(0)
  private readonly to = new Vector3()

  constructor(scene: Scene) {
    // A piece of a ball with the eye in its middle, whose north pole is opposite the sun.
    const [spots, index]: [number[], number[]] = [[], []]
    for (let i = 0; i <= ROUND; i++) {
      for (let j = 0; j <= ACROSS; j++) {
        const [turn, wide] = [(i / ROUND) * Math.PI * 2, (INNER + ((OUTER - INNER) * j) / ACROSS) * DEG]
        spots.push(Math.cos(turn) * Math.sin(wide) * AWAY, Math.sin(turn) * Math.sin(wide) * AWAY, Math.cos(wide) * AWAY)
        const n = i * (ACROSS + 1) + j
        if (i < ROUND && j < ACROSS) index.push(n, n + 1, n + ACROSS + 1, n + 1, n + ACROSS + 2, n + ACROSS + 1)
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(spots, 3))
    geo.setIndex(index)
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide })
    mat.forceSinglePass = true
    // Added to the sky, which gives way a little, or the colors would wash out on a white cloud.
    mat.blending = CustomBlending
    mat.blendSrc = OneFactor
    mat.blendDst = OneMinusSrcAlphaFactor
    mat.fog = false
    const degrees = positionGeometry.normalize().z.clamp(-1, 1).acos().div(DEG) as unknown as Float
    const first = colors(degrees.sub(40.2).div(2.3) as unknown as Float)
    const second = colors(float(53.6).sub(degrees).div(3.4) as unknown as Float).mul(0.22)
    const both = first.add(second).mul(this.strength).toVar()
    const inside = smoothstep(INNER, 40.5, degrees).mul(smoothstep(41.6, 40.6, degrees)).mul(this.strength).mul(0.05)
    mat.colorNode = both.mul(0.46).add(inside) as never
    mat.opacityNode = both.dot(vec3(0.4, 0.4, 0.4)).min(1).mul(0.4) as never
    this.mesh = new Mesh(geo, mat)
    this.mesh.name = 'rainbow'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  update(eye: Vector3, sun: Vector3, strength: number): void {
    this.mesh.visible = strength > 0.01
    if (!this.mesh.visible) return
    this.strength.value = strength
    this.mesh.position.copy(eye)
    this.mesh.lookAt(this.to.copy(eye).sub(sun))
  }
}
