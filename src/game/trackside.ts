import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial, type Group, type Node } from 'three/webgpu'
import { Fn, abs, float, fract, fwidth, max, min, mix, smoothstep, uv, vec3 } from 'three/tsl'
import { SIDE, trace, type Casts, type FreewayFile } from './freeway.ts'
import type { Heightfield } from './height.ts'
import { gradeNight } from './materials.ts'
import type { Work } from './slices.ts'

/**
 * The wire fence on both sides of BART's tracks. The laser went through the wire and hit the rail along its top, a
 * metre above the ground and four from the middle of the track, from one end of town to the other.
 */

const AWAY = 3.95
export const FENCE_TOP = 1.07
/** Metres from post to post. */
const POST = 3
/** The mesh of the wire, and how thick it is, in metres. */
const MESH = 0.055
const WIRE = 0.0045

export interface Fence {
  x: number[]
  y: number[]
  z: number[]
}

/** Its pieces, with a point at every post. It ends where the tracks go onto a bridge. */
export function fences(file: FreewayFile, height: Heightfield): Fence[] {
  const out: Fence[] = []
  for (const [track, side] of [[file.tracks[0], 1], [file.tracks[1], -1]] as const) {
    const { x, z } = trace(track.p, height.originX, height.originZ)
    let line: Fence | null = null
    let ahead = 0
    for (let k = 1; k < x.length; k++) {
      const [dx, dz] = [x[k] - x[k - 1], z[k] - z[k - 1]]
      const len = Math.hypot(dx, dz)
      if (track.b[k] === '1' || track.b[k - 1] === '1') {
        line = null
        continue
      }
      if (!line) {
        out.push((line = { x: [], y: [], z: [] }))
        ahead = 0
      }
      for (; ahead < len; ahead += POST) {
        const [px, pz] = [x[k - 1] + (dx * ahead - dz * AWAY * side) / len, z[k - 1] + (dz * ahead + dx * AWAY * side) / len]
        line.x.push(px)
        // Over the station's hall it stands on the hall's roof, not on its floor.
        line.y.push(height.before(px, pz) ?? height.sample(px, pz))
        line.z.push(pz)
      }
      ahead -= len
    }
  }
  return out.filter((line) => line.x.length > 2)
}

/** Posts and the rail in steel, and the wire between them. */
export function* layFence(list: Fence[], height: Heightfield, casts: Casts, root: Group): Work {
  const nets = new Map<string, { position: number[]; uv: number[] }>()
  for (const { x, y, z } of list) {
    for (let k = 1; k < x.length; k++) {
      const [a, b] = [k - 1, k]
      const [mx, mz] = [(x[a] + x[b]) / 2, (z[a] + z[b]) / 2]
      const len = Math.hypot(x[b] - x[a], z[b] - z[a])
      const [ux, uz] = [(x[b] - x[a]) / len, (z[b] - z[a]) / len]
      const cast = casts.at(mx, mz)
      const spot = (i: number, along: number, across: number, up: number) => [x[i] + ux * along - uz * across, y[i] + up, z[i] + uz * along + ux * across]
      // The rail, with three sides.
      const rail = [[0.025, FENCE_TOP - 0.05], [0, FENCE_TOP], [-0.025, FENCE_TOP - 0.05]]
      rail.forEach(([across, up], i) => {
        const [next, high] = rail[(i + 1) % 3]
        cast.quad(spot(a, 0, across, up), spot(b, 0, across, up), spot(b, 0, next, high), spot(a, 0, next, high), 1, 1, 1, 1, 1.5)
      })
      const post = [[0, -0.04], [-0.035, 0.03], [0.035, 0.03]]
      post.forEach(([along, across], i) => {
        const [along2, across2] = post[(i + 1) % 3]
        cast.quad(spot(a, along, across, -0.5), spot(a, along2, across2, -0.5), spot(a, along2, across2, FENCE_TOP), spot(a, along, across, FENCE_TOP), 1, 1, 1, 1, 1.4)
      })
      const key = `${Math.floor((mx - height.originX) / SIDE)},${Math.floor((mz - height.originZ) / SIDE)}`
      let net = nets.get(key)
      if (!net) nets.set(key, (net = { position: [], uv: [] }))
      for (const [i, up] of [[a, 0.02], [b, 0.02], [b, FENCE_TOP - 0.03], [a, 0.02], [b, FENCE_TOP - 0.03], [a, FENCE_TOP - 0.03]]) {
        net.position.push(x[i], y[i] + up, z[i])
        net.uv.push(i === a ? 0 : len, up)
      }
    }
    yield
  }
  const material = wireMaterial()
  for (const { position, uv } of nets.values()) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
    root.add(new Mesh(geo, material))
    yield
  }
}

/** Wire woven into squares that stand on their corners. Far away it is only a grey haze. */
function wireMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide })
  material.forceSinglePass = true
  material.opacityNode = Fn(() => {
    const at = uv().div(MESH * Math.SQRT2)
    const thick = float(WIRE / MESH)
    const strand = (u: Node<'float'>) => {
      const pixel = max(fwidth(u), 1e-4)
      const off = abs(fract(u).sub(0.5))
      const near = min(max(thick.add(pixel).mul(0.5).sub(off).div(pixel), 0), 1).mul(min(thick.div(pixel), 1))
      return mix(near, thick, smoothstep(0.35, 0.8, pixel))
    }
    const clear = strand(at.x.add(at.y)).oneMinus().mul(strand(at.x.sub(at.y)).oneMinus())
    return clear.oneMinus().mul(1.15).min(1)
  })() as never
  material.colorNode = vec3(0.5, 0.52, 0.53).mul(mix(float(1), float(0.06), gradeNight)) as never
  return material
}
