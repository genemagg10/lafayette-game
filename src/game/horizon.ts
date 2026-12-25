import { BufferAttribute, BufferGeometry, DataTexture, Group, Mesh, MeshStandardNodeMaterial, RepeatWrapping, SRGBColorSpace, type Object3D, type WebGPURenderer } from 'three/webgpu'
import { cameraPosition, exp, float, hash, max, min, mix, output, positionGeometry, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { aerial, fogTint } from './grade.ts'
import { loadKtx } from './ktx.ts'
import { fineNoise, gradeNight, hillDry } from './materials.ts'
import { unpack } from './unpack.ts'

/**
 * The country past the edge of the map, out to 52 km: Mt. Diablo, Briones, Las Trampas, the bay and
 * the far side of it. One ring of real elevations and one picture of it from above, both laid out
 * the same way: round the compass, and outward in steps that grow with distance. scripts/land bakes them.
 */

/** Slices of the ring, so what is behind the camera is not drawn. */
const SLICES = 16

function plain(): DataTexture {
  const tex = new DataTexture(new Uint8Array([124, 122, 92, 255]), 1, 1)
  tex.colorSpace = SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

const photo = texture(plain())

function farMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0 })
  mat.fog = false
  const away = positionGeometry.sub(cameraPosition)
  const dist = away.length()
  // Everything keeps its place in the picture, but is drawn no further off than the lens can reach.
  const drawn = dist.min(8000).add(exp(dist.sub(8000).max(0).div(-15000)).oneMinus().mul(6000))
  mat.positionNode = cameraPosition.add(away.mul(drawn.div(dist)))
  const far = varying(dist)
  const at = varying(vec2(positionGeometry.x, positionGeometry.z))

  const base = photo.sample(uv()).rgb
  const light = base.dot(vec3(0.3, 0.59, 0.11))
  const most = max(base.r, max(base.g, base.b))
  const grey = float(1).sub(min(base.r, min(base.g, base.b)).div(most))
  const straw = smoothstep(0.3, 0.42, grey).mul(smoothstep(0.98, 1.1, base.r.div(base.g))).mul(smoothstep(0.1, 0.17, light))
  const fresh = vec3(0.115, 0.185, 0.05).mul(light.mul(2.4).add(0.35))
  // Breaks up the picture's pixels on the nearest hills, where a tree is about one of them.
  const speck = fineNoise(at.mul(0.031)).sub(0.5).mul(smoothstep(9000, 2500, far)).mul(0.9)
  const season = mix(base, fresh, straw.mul(float(1).sub(hillDry)).mul(0.85))
  mat.colorNode = season.mul(speck.add(1)) as never

  // Street lamps and windows of the next towns over, at night. Water is grey too, but bluer.
  const town = smoothstep(0.3, 0.2, grey).mul(smoothstep(0.08, 0.15, light)).mul(smoothstep(1.02, 0.94, base.b.div(base.r)))
  const cell = vec2(uv().x.mul(5200), uv().y.mul(860)).floor()
  const lamp = smoothstep(0.86, 1, hash(cell.x.add(cell.y.mul(5200)))).mul(town).mul(gradeNight)
  const tone = mix(vec3(1, 0.62, 0.28), vec3(0.95, 0.95, 0.9), hash(cell.x.add(cell.y.mul(5200)).add(77)))
  mat.emissiveNode = tone.mul(lamp).mul(1.5) as never

  mat.outputNode = vec4(mix(output.rgb, fogTint, aerial(far)), 1) as never
  return mat
}

export class Horizon {
  constructor(scene: Object3D, file: ArrayBuffer) {
    const head = new DataView(file)
    const across = head.getUint16(4, true)
    const out = head.getUint16(6, true)
    const halfX = head.getFloat32(8, true)
    const halfZ = head.getFloat32(12, true)
    const reach = head.getFloat32(16, true)
    const low = head.getFloat32(20, true)
    const packed = new Uint8Array(file, 24)
    const count = across * out

    // Each height is stored as its step from the one before it.
    const height = new Float32Array(count)
    let first = 0
    for (let j = 0; j < out; j++) {
      let at = first
      for (let i = 0; i < across; i++) {
        const k = j * across + i
        at += ((packed[k] | (packed[count + k] << 8)) << 16) >> 16
        if (!i) first = at
        height[k] = at / 20 + low
      }
    }

    const point = (i: number, j: number, to: Float32Array, o: number) => {
      const turn = (i / across) * Math.PI * 2
      const [c, s] = [Math.cos(turn), Math.sin(turn)]
      const edge = Math.min(halfX / Math.max(1e-6, Math.abs(c)), halfZ / Math.max(1e-6, Math.abs(s)))
      const r = edge * (reach / edge) ** (j / (out - 1))
      to[o] = c * r
      to[o + 1] = height[j * across + (((i % across) + across) % across)]
      to[o + 2] = s * r
    }

    const wide = across / SLICES
    const index: number[] = []
    for (let j = 0; j < out - 1; j++) {
      for (let i = 0; i < wide; i++) {
        const a = j * (wide + 1) + i
        const b = a + wide + 1
        index.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
    const order = new BufferAttribute(new Uint16Array(index), 1)
    const material = farMaterial()
    const ring = new Group()
    ring.name = 'horizon'
    const [l, r, u, d] = [0, 0, 0, 0].map(() => new Float32Array(3))
    for (let slice = 0; slice < SLICES; slice++) {
      const n = (wide + 1) * out
      const position = new Float32Array(n * 3)
      const normal = new Float32Array(n * 3)
      const place = new Float32Array(n * 2)
      for (let j = 0; j < out; j++) {
        for (let k = 0; k <= wide; k++) {
          const i = slice * wide + k
          const o = j * (wide + 1) + k
          point(i, j, position, o * 3)
          point(i - 1, j, l, 0)
          point(i + 1, j, r, 0)
          point(i, Math.max(0, j - 1), u, 0)
          point(i, Math.min(out - 1, j + 1), d, 0)
          const [ax, ay, az] = [r[0] - l[0], r[1] - l[1], r[2] - l[2]]
          const [bx, by, bz] = [d[0] - u[0], d[1] - u[1], d[2] - u[2]]
          const [nx, ny, nz] = [by * az - bz * ay, bz * ax - bx * az, bx * ay - by * ax]
          const len = Math.hypot(nx, ny, nz) || 1
          const up = ny < 0 ? -1 : 1
          normal.set([(nx / len) * up, (ny / len) * up, (nz / len) * up], o * 3)
          place.set([i / across, j / (out - 1)], o * 2)
        }
      }
      const geo = new BufferGeometry()
      geo.setAttribute('position', new BufferAttribute(position, 3))
      geo.setAttribute('normal', new BufferAttribute(normal, 3))
      geo.setAttribute('uv', new BufferAttribute(place, 2))
      geo.setIndex(order)
      const mesh = new Mesh(geo, material)
      mesh.matrixAutoUpdate = false
      ring.add(mesh)
    }
    scene.add(ring)
  }
}

export async function loadHorizon(base: string): Promise<ArrayBuffer> {
  return unpack(await fetch(`${base}assets/land/far.lft`))
}

/** The picture can come later. Until then the hills are one plain colour behind the haze. */
export async function loadFarPhoto(renderer: WebGPURenderer, base: string): Promise<void> {
  const tex = await loadKtx(renderer, base, 'assets/land/far.ktx2')
  if (!tex) return
  tex.wrapS = RepeatWrapping
  tex.anisotropy = 8
  const old = photo.value
  photo.value = tex
  old.dispose()
}
