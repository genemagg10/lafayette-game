import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js'

export interface Cc0Maps {
  asphalt: THREE.Texture
  grass: THREE.Texture
  dryGrass: THREE.Texture
  soil: THREE.Texture
  plaster: THREE.Texture
  brick: THREE.Texture
  wood: THREE.Texture
  concrete: THREE.Texture
}

let maps: Cc0Maps | null = null

export function cc0Maps(): Cc0Maps | null {
  return maps
}

function wrap(tex: THREE.Texture, srgb: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace
  tex.needsUpdate = true
  return tex
}

/** Poly Haven KTX2 maps. Diffuse only, so a phone does not pull the normal set. */
export async function loadCc0Maps(renderer: WebGPURenderer, base: string): Promise<Cc0Maps | null> {
  try {
    const loader = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(renderer)
    const load = (name: string) =>
      new Promise<THREE.Texture>((resolve, reject) => {
        loader.load(`${base}assets/cc0/ktx/${name}_diff.ktx2`, resolve, undefined, reject)
      })
    const [asphalt, grass, dryGrass, soil, plaster, brick, wood, concrete] = await Promise.all([
      load('asphalt_02'),
      load('leafy_grass'),
      load('withered_grass'),
      load('brown_mud_leaves_01'),
      load('plastered_wall_02'),
      load('brick_wall_02'),
      load('wood_planks'),
      load('concrete_wall_006'),
    ])
    maps = {
      asphalt: wrap(asphalt, true),
      grass: wrap(grass, true),
      dryGrass: wrap(dryGrass, true),
      soil: wrap(soil, true),
      plaster: wrap(plaster, true),
      brick: wrap(brick, true),
      wood: wrap(wood, true),
      concrete: wrap(concrete, true),
    }
    return maps
  } catch (err) {
    console.warn('CC0 textures unavailable', err)
    return null
  }
}

export async function loadHdri(base: string): Promise<THREE.DataTexture | null> {
  try {
    const tex = await new RGBELoader().loadAsync(`${base}assets/cc0/sky_1k.hdr`)
    tex.mapping = THREE.EquirectangularReflectionMapping
    return tex
  } catch (err) {
    console.warn('HDRI unavailable', err)
    return null
  }
}

async function loadModel(base: string, path: string): Promise<THREE.Group | null> {
  try {
    const gltf = await new GLTFLoader().loadAsync(`${base}${path}`)
    return gltf.scene
  } catch (err) {
    console.warn('model unavailable', path, err)
    return null
  }
}

/** Benches, lamps, and planters along the boulevard, plus a few parked Kenney cars. */
export async function dressCc0Props(
  scene: THREE.Scene,
  base: string,
  sample: (x: number, z: number) => number,
): Promise<void> {
  const [bench, lamp, planter, sedan, suv] = await Promise.all([
    loadModel(base, 'assets/cc0/models/painted_wooden_bench/painted_wooden_bench.gltf'),
    loadModel(base, 'assets/cc0/models/street_lamp_01/street_lamp_01.gltf'),
    loadModel(base, 'assets/cc0/models/planter_box_01/planter_box_01.gltf'),
    loadModel(base, 'assets/cc0/cars/sedan.glb'),
    loadModel(base, 'assets/cc0/cars/suv.glb'),
  ])
  const spots: { model: THREE.Group | null; x: number; z: number; yaw: number; scale: number }[] = []
  for (let i = 0; i < 8; i++) {
    spots.push({ model: bench, x: 280 + i * 55, z: -418, yaw: 0.1, scale: 1 })
    spots.push({ model: planter, x: 300 + i * 55, z: -452, yaw: 0, scale: 1 })
    spots.push({ model: lamp, x: 260 + i * 62, z: -408, yaw: 0, scale: 1 })
  }
  spots.push({ model: sedan, x: 430, z: -468, yaw: 1.4, scale: 1 })
  spots.push({ model: suv, x: 510, z: -470, yaw: 1.4, scale: 1 })
  spots.push({ model: sedan, x: 620, z: -472, yaw: 1.4, scale: 1 })
  for (const spot of spots) {
    if (!spot.model) continue
    const node = spot.model.clone(true)
    node.position.set(spot.x, sample(spot.x, spot.z), spot.z)
    node.rotation.y = spot.yaw
    node.scale.setScalar(spot.scale)
    node.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = false
        mesh.receiveShadow = true
      }
    })
    scene.add(node)
  }
}
