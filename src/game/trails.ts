import { BufferAttribute, BufferGeometry, Mesh, MeshStandardNodeMaterial, type Group, type Material } from 'three/webgpu'
import { abs, attribute, mix, positionWorld, smoothstep, varying, vec2, vec3 } from 'three/tsl'
import { groundColour, seasonal } from './ground.ts'
import type { Heightfield } from './height.ts'
import { fineNoise, grain } from './materials.ts'

/** Points across a trail, as shares of half its width. */
const ACROSS = [-1, -0.4, 0.4, 1]

/**
 * Footpaths and fire roads: bare earth, trodden hardest in the middle or in two wheel tracks, that
 * frays into the grass on either side. The file has 1 for a fire road, the width, the first point and
 * the steps to the rest, all in centimetres from the corner of the tile.
 */
export function layTrails(rows: number[][], x0: number, z0: number, height: Heightfield, group: Group, material: Material): void {
  const position: number[] = []
  const normal: number[] = []
  const trail: number[] = []
  const index: number[] = []
  for (const [road, width, ...steps] of rows) {
    let [x, z] = [0, 0]
    const points: [number, number][] = []
    for (let k = 0; k < steps.length; k += 2) {
      const [px, pz] = [x, z]
      x += steps[k] / 100
      z += steps[k + 1] / 100
      // Often enough to follow the ground.
      const n = k ? Math.max(1, Math.round(Math.hypot(x - px, z - pz) / 3)) : 1
      for (let i = 1; i <= n; i++) points.push([x0 + px + ((x - px) * i) / n, z0 + pz + ((z - pz) * i) / n])
    }
    const half = width / 160
    let drawn = false
    for (const [k, [cx, cz]] of points.entries()) {
      // A bridge has planks of its own.
      if (height.span(cx, cz) !== null) {
        drawn = false
        continue
      }
      const [ax, az] = points[Math.max(0, k - 1)]
      const [bx, bz] = points[Math.min(points.length - 1, k + 1)]
      const len = Math.hypot(bx - ax, bz - az) || 1
      const o = position.length / 3
      for (const t of ACROSS) {
        const [vx, vz] = [cx - ((bz - az) / len) * half * t, cz + ((bx - ax) / len) * half * t]
        position.push(vx, height.sample(vx, vz) + 0.02, vz)
        const [sx, sz] = [height.sample(vx - 1.5, vz) - height.sample(vx + 1.5, vz), height.sample(vx, vz - 1.5) - height.sample(vx, vz + 1.5)]
        const up = Math.hypot(sx, 3, sz)
        normal.push(sx / up, 3 / up, sz / up)
        trail.push(t, road)
      }
      if (drawn) for (let i = 0; i < ACROSS.length - 1; i++) index.push(o + i - 4, o + i, o + i - 3, o + i - 3, o + i, o + i + 1)
      drawn = true
    }
  }
  if (!index.length) return
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  geo.setAttribute('trail', new BufferAttribute(new Float32Array(trail), 2))
  geo.setIndex(new BufferAttribute(position.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1))
  const mesh = new Mesh(geo, material)
  mesh.name = 'trails'
  mesh.receiveShadow = true
  mesh.userData.unique = true
  group.add(mesh)
}

export function trailMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0, transparent: true, depthWrite: false })
  const xz = vec2(positionWorld.x, positionWorld.z)
  const trail = varying(attribute<'vec2'>('trail', 'vec2'))
  const off = abs(trail.x)
  const rough = fineNoise(xz.mul(0.31)).sub(0.5).mul(0.75).add(fineNoise(xz.mul(1.7)).sub(0.5).mul(0.35))
  const trodden = smoothstep(1, 0.5, off.add(rough.mul(0.8)))
  // Grass grows between the wheels.
  const crown = smoothstep(0.3, 0.12, off.add(rough.mul(0.3))).mul(trail.y).mul(0.6)
  const land = seasonal(groundColour(xz).rgb as never)
  const light = land.dot(vec3(0.3, 0.59, 0.11))
  // Paler than the ground it crosses, and the brown of the clay under the grass.
  const earth = vec3(0.36, 0.265, 0.175).mul(light.mul(1.5).add(0.62))
  mat.colorNode = mix(land, earth, 0.78).mul(grain('soil', xz.mul(0.37))).mul(fineNoise(xz.mul(0.09)).mul(0.3).add(0.85)) as never
  mat.opacityNode = trodden.mul(crown.oneMinus()).mul(0.92) as never
  return mat
}
