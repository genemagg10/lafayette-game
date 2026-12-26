import { DepthTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, NodeMaterial, QuadMesh, RenderTarget, type Node, type PerspectiveCamera, type Texture, type WebGPURenderer } from 'three/webgpu'
import { Break, Fn, If, Loop, float, fract, int, mix, perspectiveDepthToViewZ, screenCoordinate, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

type Float = Node<'float'>
type Vec3 = Node<'vec3'>

const [WIDE, TALL] = [960, 540]

/**
 * The last picture, kept while the streets are wet. A wet street looks for itself in it: the ray that leaves the
 * street is followed until something in that picture stands in its way. In the alpha channel is how far
 * ahead of the camera each spot was.
 */
const target = new RenderTarget(WIDE, TALL, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter })
target.texture.name = 'last picture'
const last = texture(target.texture)
const lens = uniform(new Matrix4())
/** 1 while there is a last picture to look into. */
const kept = uniform(0)

/** How often a ray stops to look, and one over one less. */
const steps = uniform(11, 'int')
const stride = uniform(1 / 10)

/** Phones look less often. */
export function lookOften(times: number): void {
  steps.value = times
  stride.value = 1 / (times - 1)
}

const near = uniform(0.1)
const far = uniform(1000)

/**
 * What a ray off the street or the water meets between `first` and `final` metres. `sky` is what it would
 * see in the open, and `soft` how many times over the picture is halved, for a surface that is not smooth.
 */
export const mirrored = Fn(([sky, from, way, first, final, soft]: [Vec3, Vec3, Vec3, Float, Float, Float]) => {
  const up = way.y
  // Low rays run into trees and houses, whether or not they are in the picture.
  const open = smoothstep(-0.02, 0.42, up).mul(0.72).add(0.28)
  const out = sky.mul(open).toVar()
  If(kept.greaterThan(0.5).and(up.greaterThan(0)), () => {
    const jitter = fract(float(52.9829189).mul(fract(screenCoordinate.x.mul(0.06711056).add(screenCoordinate.y.mul(0.00583715)))))
    const t = jitter.add(1).mul(first).toVar()
    const growth = final.div(first).pow(stride).toVar()
    const before = float(0).toVar()
    const hit = float(0).toVar()
    const at = vec2(0, 0).toVar()
    const clear = float(0).toVar()
    Loop({ start: int(0), end: steps, type: 'int' }, () => {
      const c = lens.mul(vec4(from.add(way.mul(t)), 1)).toVar()
      at.assign(c.xy.div(c.w).mul(vec2(0.5, -0.5)).add(0.5))
      const rim = at.min(at.oneMinus())
      clear.assign(0)
      If(c.w.lessThan(0.3).or(rim.x.min(rim.y).lessThan(0)), () => {
        Break()
      })
      const deep = last.sample(at).level(float(0)).a
      const behind = c.w.sub(deep)
      If(behind.greaterThan(0.04).and(behind.lessThan(t.mul(0.55).add(0.5))), () => {
        hit.assign(1)
        Break()
      })
      clear.assign(1)
      before.assign(t)
      t.mulAssign(growth)
    })
    If(hit.greaterThan(0.5), () => {
      const [low, high] = [before.toVar(), t.toVar()]
      Loop(4, () => {
        const mid = low.add(high).mul(0.5).toVar()
        const c = lens.mul(vec4(from.add(way.mul(mid)), 1)).toVar()
        at.assign(c.xy.div(c.w).mul(vec2(0.5, -0.5)).add(0.5))
        const behind = c.w.sub(last.sample(at).level(float(0)).a)
        If(behind.greaterThan(0.04), () => {
          high.assign(mid)
        }).Else(() => {
          low.assign(mid)
        })
      })
      const rim = at.min(at.oneMinus())
      const sure = smoothstep(0, 0.07, rim.x.min(rim.y))
      const seen = last.sample(at).level(soft).rgb.min(vec3(9))
      out.assign(mix(out, seen, sure))
    }).ElseIf(clear.greaterThan(0.5), () => {
      // Nothing in the way for a hundred metres: that is the sky.
      out.assign(sky)
    })
  })
  return out
})

/** Keeps each picture for the next one. */
export class Mirror {
  private readonly quad: QuadMesh
  private readonly paint = new NodeMaterial()

  constructor(color: Texture, depth: DepthTexture) {
    const mat = this.paint
    mat.name = 'last picture'
    const ahead = perspectiveDepthToViewZ(texture(depth, uv()).r as never, near, far).negate()
    mat.fragmentNode = vec4(texture(color, uv()).rgb.min(vec3(12)), ahead) as never
    this.quad = new QuadMesh(mat)
  }

  /** Call it once the picture is drawn. */
  keep(renderer: WebGPURenderer, camera: PerspectiveCamera): void {
    near.value = camera.near
    far.value = camera.far
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    this.quad.render(renderer)
    renderer.setRenderTarget(before)
    lens.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    kept.value = 1
  }

  forget(): void {
    kept.value = 0
  }

  dispose(): void {
    this.forget()
    this.paint.dispose()
    target.dispose()
  }
}
