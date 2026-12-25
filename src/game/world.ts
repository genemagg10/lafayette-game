import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { WaterMesh } from 'three/addons/objects/WaterMesh.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Blockers, MeshBuilder, appendRibbon, drapePath, pointInPoly, tint } from './geom.ts'
import { Heightfield, F_BUILDING, F_PARK, F_PARKING, F_ROAD, F_URBAN, F_WATER } from './height.ts'
import { badgeTexture, facadeMaterial, foliageMaterial, glassMaterial, waterMaterial, pavingMaterial, hillDry, hillMaterial, makeSignTexture, pillTexture, poiAccent, streetNameTexture, townLeafMaterial, trunkMaterial, type Textures } from './materials.ts'
import { dressTown } from './dress.ts'
import { dressFacade, type Front } from './facades.ts'
import { SignBoard } from './signs.ts'
import { TerrainChunks } from './terrain.ts'
import { addClassroomRows, dressDistricts, footprintSize, schoolDress } from './districts.ts'
import { spanVisible } from './eras.ts'
import { dressFifties } from './period.ts'
import { forwardFromHeading, hash01, headingFromForward, wrapAngle } from './math.ts'
import { Homes, type HomeRow } from './homes.ts'
import { parseOsmColor, town } from './palette.ts'
import { assignPhase, clusterCanopy, coreBoulevard, crownLift, greyIntersection, inDowntown, medianShrub, plantBoulevard, plantBushes, treeTrunk, type BlvdTree, type Bush, crownDetail } from './downtown.ts'
import { TENANTS, hipRoof, lookFor, skirtRoof, type Look } from './blocks.ts'
import { SKINS, makeSkins, type SkinName } from './kit.ts'
import { landmarkAt, looseLandmarks, openView } from './landmarks.ts'
import { Lettering, neonMaterial, paverMaterial, seamMaterial, shingleMaterial, sidingMaterial, stoneMaterial, tileMaterial } from './skins.ts'
import type { Site } from './site.ts'
import { tileKey, tileOf, type TileSet, type VectorTile } from './tiles.ts'
import { parkedCar, type CarState } from './cars.ts'
import { Instances } from './instances.ts'
import { rest, type Work } from './slices.ts'
import { signalGreen } from './traffic.ts'
import { StreetLamps, type Lamp } from './lamps.ts'
import type { Meta, Road, Season, WaterFile } from './types.ts'
import type { Quality } from './pipeline.ts'

const WHITE = new THREE.Color(0xffffff)

/** The blocks with brick pavements and black acorn lamps: the boulevard's core and the streets round the plaza. */
function inPaved(x: number, z: number): boolean {
  return x > 150 && x < 960 && z > -560 && z < -372
}

interface TreeOccluder {
  x: number
  z: number
  y: number
  trunkR: number
  canopyR: number
  canopyY: number
  index: number
  trunkFade: THREE.InstancedBufferAttribute
  canopyFade: THREE.InstancedBufferAttribute
  fade: number
}

interface Seg {
  ax: number
  ay: number
  az: number
  bx: number
  by: number
  bz: number
  w: number
  trail: boolean
  paved: boolean
  name: string
  cls: string
}

interface Oak {
  x: number
  z: number
  n: number
  s: number
}

/** A dozen thin stalks leaning out of one root. */
function reedClump(): THREE.BufferGeometry {
  const stalks: THREE.BufferGeometry[] = []
  for (let i = 0; i < 12; i++) {
    const tall = 0.75 + hash01(i * 7) * 0.65
    const stalk = new THREE.ConeGeometry(0.022, tall, 3, 1, true)
    stalk.translate(0, tall / 2, 0)
    stalk.rotateZ((hash01(i * 3) - 0.5) * 0.5)
    stalk.rotateY(i * 2.4)
    stalk.translate(Math.cos(i * 2.4) * 0.05 * Math.sqrt(i), 0, Math.sin(i * 2.4) * 0.05 * Math.sqrt(i))
    stalks.push(stalk)
  }
  return mergeGeometries(stalks) ?? stalks[0]
}

/** Milliseconds a frame may spend on building the next street. */
const BUILD_MS = 5
/** Tiles this many metres away come before any scenery. */
const CLOSE = 320

export class World {
  readonly height: Heightfield
  readonly blockers = new Blockers()
  readonly root = new THREE.Group()
  readonly roads: Road[]
  readonly waterLevel: number
  readonly roadMat: MeshStandardNodeMaterial
  readonly windowMat: THREE.MeshStandardMaterial
  readonly storeMat: THREE.MeshStandardMaterial
  readonly lampMat: THREE.MeshStandardMaterial
  /** Lights along the main streets. Null until the roads are read. */
  lamps: StreetLamps | null = null
  private readonly meta: Meta
  private readonly tileset: TileSet
  private readonly present = new Set<string>()
  private readonly richTiles = new Set<string>()
  private readonly built = new Map<string, THREE.Group>()
  private readonly empty = new Set<string>()
  private readonly inflight = new Map<string, Promise<void>>()
  private readonly fails = new Map<string, number>()
  private readonly retryAt = new Map<string, number>()
  private readonly ready: { key: string; tile: VectorTile }[] = []
  private readonly labels: THREE.Sprite[] = []
  /** Place names draw over everything, so they have to go while somebody stands in front of the camera. */
  labelled = true
  private readonly streetNames: THREE.Mesh[] = []
  /** Shared by every painted name, including the dark stroke baked into the texture. */
  private readonly streetFade = uniform(0)
  private baseUrl = ''
  private readonly segGrid = new Map<string, Seg[]>()
  private readonly signs: THREE.Object3D[] = []
  private readonly shops: { x: number; z: number; wall: number }[] = []
  private signalColor: THREE.InstancedMesh | null = null
  private readonly signalBase: number[] = []
  private readonly signalPos: { x: number; z: number; dx: number; dz: number }[] = []
  private terrainColors: Float32Array | null = null
  private terrainAttr: Record<'position' | 'normal' | 'color' | 'ground', THREE.BufferAttribute> | null = null
  private terrain: TerrainChunks | null = null
  /** Below 1, hills coarsen closer to the camera. */
  private terrainReach = 1
  private groundCover: Float32Array | null = null
  private terrainCarved = false
  /** Grid window lowered since the last normal pass. */
  private carve = { i0: Infinity, i1: -1, j0: Infinity, j1: -1 }
  private season: Season = 'summer'
  private readonly canopies: Instances[] = []
  /** Hillside crowns, which stay for good, unlike the ones that come and go with a tile. */
  private readonly woods: Instances[] = []
  private readonly occluders: TreeOccluder[] = []
  private segCell = 40
  private readonly poles: { x: number; z: number; r: number }[] = []
  private readonly drivePolys: number[][] = []
  private readonly driveGrid = new Map<string, number[]>()
  /** Tiles whose driveways are in `drivePolys`. */
  private readonly driven = new Set<string>()
  private readonly homes: Homes
  /** Metres around the camera where houses have their doors, trim and planting. */
  private yardReach = 220
  /** Share of garden trees that get planted. */
  private lush = 0.86
  private readonly tmpColor = new THREE.Color()
  private trunkGeo = treeTrunk()
  private canopyGeo = clusterCanopy(1)
  private readonly reedGeo = reedClump()
  private trunkMat: THREE.Material
  private canopyMat: THREE.Material
  private reedMat: THREE.Material
  private reservoir: THREE.Mesh | null = null
  private reflective: WaterMesh | null = null
  private readonly sunDir = new THREE.Vector3(0.2, 0.8, 0.3)
  private readonly paperMat: THREE.Material
  /** One material for each skin a downtown building can wear. */
  private readonly skinMats: Record<SkinName, THREE.Material>
  private readonly roofMat: THREE.Material
  private readonly lineMat: THREE.MeshBasicMaterial
  private readonly walkMat: MeshStandardNodeMaterial
  private readonly trailMat: THREE.MeshStandardMaterial
  private eraYear = 2026
  /** Rings of 512 m tiles kept around the player. */
  private tileReach = 2
  private readonly parkedCars = new Map<string, CarState[]>()
  readonly townGlassMat: MeshStandardNodeMaterial
  private readonly paverMat: MeshStandardNodeMaterial
  private readonly waterMat: MeshStandardNodeMaterial
  private eraBits: { obj: THREE.Object3D; startYear: number | null; endYear: number | null }[] = []

  /** Built, and waiting for whoever owns the renderer to `show` it. */
  readonly finished: THREE.Object3D[] = []
  /** Scenery still to build, in order. */
  private readonly chores: Work[] = []
  /** The tile under construction. */
  private site: { key: string; work: Work } | null = null

  constructor(scene: THREE.Scene, meta: Meta, height: Heightfield, roads: Road[], tileset: TileSet, homes: HomeRow[], textures: Textures, baseUrl: string) {
    this.meta = meta
    this.height = height
    this.roads = roads
    this.tileset = tileset
    this.baseUrl = baseUrl
    for (const pair of tileset.present) this.present.add(tileKey(pair[0], pair[1]))
    for (const pair of tileset.rich) this.richTiles.add(tileKey(pair[0], pair[1]))
    this.waterLevel = height.waterLevel
    scene.add(this.root)

    this.roadMat = pavingMaterial('asphalt', 0.9, 0.34)
    this.windowMat = new THREE.MeshStandardMaterial({
      map: textures.wall,
      emissiveMap: textures.windows,
      emissive: 0xffc98a,
      emissiveIntensity: 0,
      roughness: 0.9,
      metalness: 0,
      vertexColors: true,
    })
    this.storeMat = new THREE.MeshStandardMaterial({
      map: textures.store,
      emissiveMap: textures.windows,
      emissive: 0xffe1b0,
      emissiveIntensity: 0,
      roughness: 0.9,
      metalness: 0,
      vertexColors: true,
    })
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff4d2,
      emissive: 0xffc56b,
      emissiveIntensity: 0,
      roughness: 0.35,
    })
    this.paperMat = facadeMaterial(0.9)
    this.townGlassMat = glassMaterial()
    this.skinMats = {
      stucco: this.paperMat,
      brick: facadeMaterial(0.88, 'brick', 2.1),
      siding: sidingMaterial(),
      shingle: shingleMaterial(),
      stone: stoneMaterial(),
      tile: tileMaterial(),
      seam: seamMaterial(),
      trim: facadeMaterial(0.82),
      glass: this.townGlassMat,
      cloth: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, vertexColors: true }),
      neon: neonMaterial(),
      turf: pavingMaterial('grass', 0.95, 0.42),
    }
    this.paverMat = paverMaterial()
    this.waterMat = waterMaterial(textures.waterNormals)
    this.roofMat = pavingMaterial('concrete', 0.92, 0.25)
    this.lineMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
    this.walkMat = pavingMaterial('concrete', 0.92, 0.3)
    this.trailMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true })
    this.roadMat.polygonOffset = true
    this.roadMat.polygonOffsetFactor = -4
    this.roadMat.polygonOffsetUnits = -4
    this.walkMat.polygonOffset = true
    this.walkMat.polygonOffsetFactor = -2
    this.walkMat.polygonOffsetUnits = -2
    this.paverMat.polygonOffset = true
    this.paverMat.polygonOffsetFactor = -2
    this.paverMat.polygonOffsetUnits = -2
    this.trunkMat = trunkMaterial()
    this.canopyMat = townLeafMaterial()
    this.reedMat = foliageMaterial(0x6a8f45, 0.9, 0.85)
    this.homes = new Homes(homes, height, (x, z, max) => this.nearestRoad(x, z, max), this.finished)

  }

  /** The ground, the water, and what stands on every street. Run it before anything asks for a height or a road. */
  *raise(water: WaterFile): Work {
    this.indexRoads()
    yield
    yield* this.buildTerrain()
    this.root.add(this.buildWater(water))
    yield
    this.addLamps()
    this.signalColor = this.addSignals()
    this.addMemorial()
  }

  /** Benches, planters and parked cars along the boulevard. */
  dressStreets(): void {
    const curb = dressTown(this.root, this.roads, this.height, this.meta.spawn, (x, z, dx, dz, name) => this.sibling(x, z, dx, dz, name), (x, z, name, slack) => this.nearJunction(x, z, name, slack))
    this.parkedCars.set('curb', curb)
  }

  /** Scenery for the slack in later frames. */
  furnish(water: WaterFile): void {
    const { spawn } = this.meta
    this.chores.push(this.homes.raise(spawn.x, spawn.z), this.addHillCover())
    this.later((stage) => {
      dressDistricts(stage, this.height, water, this.roads)
      this.poles.push({ x: 1124, z: 130, r: 1.15 }, { x: 1140, z: 118, r: 1.15 })
    })
    this.later((stage) => dressFifties(this, stage))
  }

  /** Build something in a quiet moment. It goes on show once its shaders are ready. */
  later(build: (stage: THREE.Group) => void): void {
    const { finished } = this
    this.chores.push(
      (function* () {
        const stage = new THREE.Group()
        build(stage)
        finished.push(stage)
      })(),
    )
  }

  /**
   * Show a mesh only inside an inclusive year span.
   * Untagged town geometry stays in every era, so Today matches the untimed town.
   */
  tagSpan(obj: THREE.Object3D, startYear: number | null, endYear: number | null): void {
    this.eraBits.push({ obj, startYear, endYear })
    obj.visible = spanVisible({ startYear, endYear }, this.eraYear)
  }

  setEra(year: number): void {
    this.eraYear = year
    this.blockers.setYear(year)
    for (const bit of this.eraBits) bit.obj.visible = spanVisible(bit, year)
  }

  private bartAt(): { x: number; z: number } {
    const place = this.meta.places.find((item) => item.id === 'bart')
    return place ?? { x: 31.9, z: -577.3 }
  }

  private dropEraBits(group: THREE.Object3D): void {
    this.eraBits = this.eraBits.filter((bit) => {
      let parent: THREE.Object3D | null = bit.obj
      while (parent) {
        if (parent === group) return false
        parent = parent.parent
      }
      return true
    })
  }

  /** Pale facade tints. Edit public/data/businesses.json to override a shop. */
  setStorefronts(rows: { lat: number; lon: number; wall: string }[]): void {
    const origin = this.meta.origin
    const mLat = 111320
    const mLon = 111320 * Math.cos((origin.lat * Math.PI) / 180)
    this.shops.length = 0
    for (const row of rows) {
      const wall = Number.parseInt(row.wall.slice(1), 16)
      if (!Number.isFinite(wall)) continue
      this.shops.push({
        x: (row.lon - origin.lon) * mLon,
        z: -(row.lat - origin.lat) * mLat,
        wall,
      })
    }
  }

  private shopWall(x: number, z: number): number | null {
    let best = 22
    let wall: number | null = null
    for (const shop of this.shops) {
      const distance = Math.hypot(shop.x - x, shop.z - z)
      if (distance < best) {
        best = distance
        wall = shop.wall
      }
    }
    return wall
  }

  private indexRoads(): void {
    for (const road of this.roads) {
      const n = road.p.length / 3
      for (let i = 0; i < n - 1; i++) {
        const seg: Seg = {
          ax: road.p[i * 3],
          ay: road.p[i * 3 + 2],
          az: road.p[i * 3 + 1],
          bx: road.p[(i + 1) * 3],
          by: road.p[(i + 1) * 3 + 2],
          bz: road.p[(i + 1) * 3 + 1],
          w: road.w,
          trail: road.d === 1,
          paved: road.d === 0 && road.t !== 'track' && road.t !== 'path',
          name: road.n,
          cls: road.t,
        }
        this.insertSeg(seg)
      }
    }
  }

  /** How far the hills stay fine and the town stays built, by quality tier. */
  setQuality(quality: Quality): void {
    this.terrainReach = quality === 'high' ? 1 : quality === 'medium' ? 0.7 : 0.45
    this.tileReach = quality === 'low' ? 1 : 2
    this.yardReach = quality === 'high' ? 220 : quality === 'medium' ? 140 : 90
    this.lush = quality === 'high' ? 0.86 : quality === 'medium' ? 0.55 : 0.35
  }

  /**
   * Signed gap to the other half of a divided road, measured to the right of travel along
   * (dx, dz). 0 when the road is not divided. The map stores each direction as its own line.
   */
  sibling(x: number, z: number, dx: number, dz: number, name: string): number {
    if (!name) return 0
    let best = 0
    for (const seg of this.segsAround(x, z, 1)) {
      if (seg.name !== name || !seg.paved) continue
      const sx = seg.bx - seg.ax
      const sz = seg.bz - seg.az
      const len = Math.hypot(sx, sz)
      if (len < 1 || Math.abs((sx * dx + sz * dz) / len) < 0.94) continue
      const t = ((x - seg.ax) * sx + (z - seg.az) * sz) / (len * len)
      if (t < -0.02 || t > 1.02) continue
      const gap = (seg.ax + sx * t - x) * -dz + (seg.az + sz * t - z) * dx
      if (Math.abs(gap) < 7 || Math.abs(gap) > 24) continue
      if (!best || Math.abs(gap) < Math.abs(best)) best = gap
    }
    return best
  }

  /** True within `slack` metres of the edge of a street with another name. */
  private nearJunction(x: number, z: number, name: string, slack: number): boolean {
    for (const seg of this.segsAt(x, z)) {
      if (!seg.paved || seg.name === name || seg.w < 5 || seg.cls === 'service') continue
      const d = this.segDistance(x, z, seg)
      if (d && d.dist < seg.w * 0.5 + slack) return true
    }
    return false
  }

  /** Split a road where another street crosses it, so paint and medians stop at the junction. */
  private betweenJunctions(pts: { x: number; y: number; z: number }[], name: string, slack: number): { x: number; y: number; z: number }[][] {
    const runs: { x: number; y: number; z: number }[][] = []
    let run: { x: number; y: number; z: number }[] = []
    for (const p of pts) {
      if (!this.nearJunction(p.x, p.z, name, slack)) run.push(p)
      else if (run.length) {
        runs.push(run)
        run = []
      }
    }
    if (run.length) runs.push(run)
    return runs.filter((part) => part.length > 1)
  }

  /** Cars standing in lots and along the curb, in every loaded tile. */
  *parked(): Iterable<CarState> {
    for (const cars of this.parkedCars.values()) yield* cars
  }

  signals(): readonly { x: number; z: number; dx: number; dz: number }[] {
    return this.signalPos
  }

  private insertSeg(seg: Seg): void {
    const minX = Math.min(seg.ax, seg.bx)
    const maxX = Math.max(seg.ax, seg.bx)
    const minZ = Math.min(seg.az, seg.bz)
    const maxZ = Math.max(seg.az, seg.bz)
    const i0 = Math.floor(minX / this.segCell)
    const i1 = Math.floor(maxX / this.segCell)
    const j0 = Math.floor(minZ / this.segCell)
    const j1 = Math.floor(maxZ / this.segCell)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const id = `${i},${j}`
        let list = this.segGrid.get(id)
        if (!list) {
          list = []
          this.segGrid.set(id, list)
        }
        list.push(seg)
      }
    }
  }

  private segsAt(x: number, z: number): Seg[] {
    return this.segsAround(x, z, 1)
  }

  private segsAround(x: number, z: number, radius: number): Seg[] {
    const i = Math.floor(x / this.segCell)
    const j = Math.floor(z / this.segCell)
    const out: Seg[] = []
    const seen = new Set<Seg>()
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const list = this.segGrid.get(`${i + dx},${j + dz}`)
        if (!list) continue
        for (const seg of list) {
          if (seen.has(seg)) continue
          seen.add(seg)
          out.push(seg)
        }
      }
    }
    return out
  }

  /** Flat floor while a memory portal has moved the walker off the heightfield. */
  memoryFloor: number | null = null

  surface(x: number, z: number, refY: number | null): number {
    if (this.memoryFloor !== null) return this.memoryFloor
    const ground = this.height.sample(x, z)
    let best = ground
    let bestScore = 0
    for (const seg of this.segsAt(x, z)) {
      const abx = seg.bx - seg.ax
      const abz = seg.bz - seg.az
      const ab2 = abx * abx + abz * abz || 1
      let t = ((x - seg.ax) * abx + (z - seg.az) * abz) / ab2
      t = Math.max(0, Math.min(1, t))
      const sx = seg.ax + abx * t
      const sz = seg.az + abz * t
      if (Math.hypot(x - sx, z - sz) > seg.w * 0.5 + 0.3) continue
      const authored = seg.ay + (seg.by - seg.ay) * t
      const y = authored > ground + 6 ? authored : ground + 0.12
      const close = refY == null ? y <= ground + 2.4 : Math.abs(y - refY) < 2.1
      if (close && y > bestScore) {
        bestScore = y
        best = y
      }
    }
    return Math.max(ground, best)
  }

  onPaved(x: number, z: number, y: number): boolean {
    for (const seg of this.segsAt(x, z)) {
      if (!seg.paved) continue
      const abx = seg.bx - seg.ax
      const abz = seg.bz - seg.az
      const ab2 = abx * abx + abz * abz || 1
      let t = ((x - seg.ax) * abx + (z - seg.az) * abz) / ab2
      t = Math.max(0, Math.min(1, t))
      const sx = seg.ax + abx * t
      const sz = seg.az + abz * t
      if (Math.hypot(x - sx, z - sz) > seg.w * 0.55) continue
      const ground = this.height.sample(sx, sz)
      const authored = seg.ay + (seg.by - seg.ay) * t
      const sy = authored > ground + 6 ? authored : ground + 0.12
      if (Math.abs(sy - y) < 2.2) return true
    }
    return false
  }

  /** Closest paved approach, used to keep a house off the asphalt. */
  nearestRoad(x: number, z: number, max = 72): { x: number; z: number; dx: number; dz: number; w: number } | null {
    return this.closestRoad(x, z, max, 2, () => true)
  }

  /**
   * The named residential street a house should face, when the closest
   * pavement is only a driveway. Null when the closest road is already that street.
   */
  frontage(x: number, z: number): { x: number; z: number; dx: number; dz: number; w: number } | null {
    const street = /^(residential|living_street|unclassified|tertiary|secondary)$/
    let any = Infinity
    let anyNamed = false
    let best = 74
    let hit: { x: number; z: number; dx: number; dz: number; w: number } | null = null
    for (const seg of this.segsAround(x, z, 3)) {
      if (seg.trail || seg.w < 2.2) continue
      const d = this.segDistance(x, z, seg)
      if (d == null) continue
      if (d.dist < any) {
        any = d.dist
        anyNamed = seg.name.length > 0 && street.test(seg.cls)
      }
      if (!seg.name || !street.test(seg.cls) || seg.w < 4.8) continue
      if (d.dist < best) {
        best = d.dist
        hit = d.hit
      }
    }
    if (!hit || best > 70) return null
    if (anyNamed && any <= best + 6) return null
    return hit
  }

  private segDistance(
    x: number,
    z: number,
    seg: Seg,
  ): { dist: number; hit: { x: number; z: number; dx: number; dz: number; w: number } } | null {
    const abx = seg.bx - seg.ax
    const abz = seg.bz - seg.az
    const ab2 = abx * abx + abz * abz || 1
    let t = ((x - seg.ax) * abx + (z - seg.az) * abz) / ab2
    t = Math.max(0, Math.min(1, t))
    const sx = seg.ax + abx * t
    const sz = seg.az + abz * t
    return { dist: Math.hypot(x - sx, z - sz), hit: { x: sx, z: sz, dx: abx, dz: abz, w: seg.w } }
  }

  private closestRoad(
    x: number,
    z: number,
    max: number,
    radius: number,
    accept: (seg: Seg) => boolean,
  ): { x: number; z: number; dx: number; dz: number; w: number } | null {
    let best = max
    let hit: { x: number; z: number; dx: number; dz: number; w: number } | null = null
    for (const seg of this.segsAround(x, z, radius)) {
      if (seg.trail || seg.w < 2.2 || !accept(seg)) continue
      const d = this.segDistance(x, z, seg)
      if (!d || d.dist >= best) continue
      best = d.dist
      hit = d.hit
    }
    return hit
  }

  /**
   * Where a map click should put the walker: on the paved centerline, preferring
   * the street they tapped, then slid along it until a house footprint is clear.
   */
  landing(x: number, z: number, name?: string): { x: number; z: number } | null {
    const want = name && name !== 'Selected street' ? name : ''
    const named = want ? this.closestSeg(x, z, 48, (seg) => seg.paved && seg.name === want) : null
    const hit = named ?? this.closestSeg(x, z, 48, (seg) => seg.paved)
    if (!hit) return null
    if (this.roadClear(hit.x, hit.z)) return { x: hit.x, z: hit.z }
    const nameKey = hit.seg.name
    let bestX = hit.x
    let bestZ = hit.z
    let bestD = Infinity
    const pool = this.segsAround(x, z, 2).filter((seg) => seg.paved && !seg.trail && (nameKey ? seg.name === nameKey : seg === hit.seg))
    for (const seg of pool) {
      const len = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az)
      const steps = Math.max(1, Math.ceil(len / 2))
      for (let i = 0; i <= steps; i++) {
        const u = i / steps
        const sx = seg.ax + (seg.bx - seg.ax) * u
        const sz = seg.az + (seg.bz - seg.az) * u
        if (!this.roadClear(sx, sz)) continue
        const d = Math.hypot(sx - x, sz - z)
        if (d < bestD) {
          bestD = d
          bestX = sx
          bestZ = sz
        }
      }
    }
    if (bestD < 56) return { x: bestX, z: bestZ }
    return { x: hit.x, z: hit.z }
  }

  /** Asphalt, a parking lot, or a house driveway. Grass tufts stay off these. */
  paved(x: number, z: number): boolean {
    if (this.height.flag(x, z) & (F_ROAD | F_PARKING)) return true
    if (this.onDrive(x, z)) return true
    // Asked thousands of times for one patch of grass, so it makes no lists and stops at the first hit.
    const i = Math.floor(x / this.segCell)
    const j = Math.floor(z / this.segCell)
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        for (const seg of this.segGrid.get(`${i + di},${j + dj}`) ?? []) {
          if (seg.trail || seg.w < 2.2) continue
          const abx = seg.bx - seg.ax
          const abz = seg.bz - seg.az
          const t = Math.max(0, Math.min(1, ((x - seg.ax) * abx + (z - seg.az) * abz) / (abx * abx + abz * abz || 1)))
          const edge = seg.w * 0.5 + 1.6
          if ((seg.ax + abx * t - x) ** 2 + (seg.az + abz * t - z) ** 2 <= edge * edge) return true
        }
      }
    }
    return false
  }

  noteDrives(polys: number[][]): void {
    for (const poly of polys) {
      if (poly.length < 6) continue
      const index = this.drivePolys.length
      this.drivePolys.push(poly)
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      for (let i = 0; i < poly.length; i += 2) {
        minX = Math.min(minX, poly[i])
        maxX = Math.max(maxX, poly[i])
        minZ = Math.min(minZ, poly[i + 1])
        maxZ = Math.max(maxZ, poly[i + 1])
      }
      const i0 = Math.floor(minX / 24)
      const i1 = Math.floor(maxX / 24)
      const j0 = Math.floor(minZ / 24)
      const j1 = Math.floor(maxZ / 24)
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const id = `${i},${j}`
          let list = this.driveGrid.get(id)
          if (!list) {
            list = []
            this.driveGrid.set(id, list)
          }
          list.push(index)
        }
      }
    }
  }

  private onDrive(x: number, z: number): boolean {
    const list = this.driveGrid.get(`${Math.floor(x / 24)},${Math.floor(z / 24)}`)
    if (!list) return false
    for (const index of list) {
      if (pointInPoly(x, z, this.drivePolys[index])) return true
    }
    return false
  }

  private roadClear(x: number, z: number): boolean {
    if (this.blockers.roofAt(x, z) != null) return false
    const pushed = this.blockers.resolve(x, z, 0.45)
    return Math.hypot(pushed.x - x, pushed.z - z) < 0.2
  }

  private closestSeg(
    x: number,
    z: number,
    max: number,
    accept: (seg: Seg) => boolean,
  ): { seg: Seg; t: number; x: number; z: number } | null {
    let best = max
    let hit: { seg: Seg; t: number; x: number; z: number } | null = null
    for (const seg of this.segsAround(x, z, 2)) {
      if (seg.trail || seg.w < 2.2 || !accept(seg)) continue
      const abx = seg.bx - seg.ax
      const abz = seg.bz - seg.az
      const ab2 = abx * abx + abz * abz || 1
      let t = ((x - seg.ax) * abx + (z - seg.az) * abz) / ab2
      t = Math.max(0, Math.min(1, t))
      const sx = seg.ax + abx * t
      const sz = seg.az + abz * t
      const dist = Math.hypot(x - sx, z - sz)
      if (dist >= best) continue
      best = dist
      hit = { seg, t, x: sx, z: sz }
    }
    return hit
  }

  /**
   * A heading along the nearest street. Prefers the way whose chase camera
   * stays out of a building, then the caller's preferred direction.
   */
  streetHeading(x: number, z: number, prefer = 0): number {
    const road = this.nearestRoad(x, z, 40)
    if (!road) return prefer
    const len = Math.hypot(road.dx, road.dz) || 1
    const h1 = headingFromForward(road.dx / len, road.dz / len)
    const h2 = headingFromForward(-road.dx / len, -road.dz / len)
    const score = (h: number) => {
      const f = forwardFromHeading(h)
      let s = 0
      for (const dist of [3, 7, 12, 18]) {
        const blocked = this.blockers.roofAt(x + f.x * dist, z + f.z * dist) != null
        if (!blocked) s += dist < 8 ? 5 : 1
        else if (dist <= 7) s -= 8
      }
      if (this.blockers.roofAt(x - f.x * 11, z - f.z * 11) == null) s += 3
      else s -= 4
      return s
    }
    const s1 = score(h1)
    const s2 = score(h2)
    if (Math.abs(s1 - s2) <= 2) {
      return Math.abs(wrapAngle(h1 - prefer)) <= Math.abs(wrapAngle(h2 - prefer)) ? h1 : h2
    }
    return s1 > s2 ? h1 : h2
  }

  roadName(x: number, z: number): string {
    let best = 28
    let name = ''
    for (const seg of this.segsAt(x, z)) {
      if (!seg.name) continue
      const abx = seg.bx - seg.ax
      const abz = seg.bz - seg.az
      const ab2 = abx * abx + abz * abz || 1
      let t = ((x - seg.ax) * abx + (z - seg.az) * abz) / ab2
      t = Math.max(0, Math.min(1, t))
      const d = Math.hypot(x - (seg.ax + abx * t), z - (seg.az + abz * t))
      if (d < best) {
        best = d
        name = seg.name
      }
    }
    return name
  }

  isDeep(x: number, z: number): boolean {
    if (this.memoryFloor !== null) return false
    return (this.height.flag(x, z) & F_WATER) !== 0 && this.height.sample(x, z) < this.waterLevel - 0.6
  }

  setSun(dir: THREE.Vector3): void {
    this.sunDir.copy(dir)
    if (this.reflective) this.reflective.sunDirection.value.copy(dir)
  }

  useReflections(normals: THREE.Texture, scale: number): void {
    const mesh = this.reservoir
    if (!mesh) return
    if (this.reflective) {
      this.reflective.resolutionScale = scale
      return
    }
    const water = new WaterMesh(mesh.geometry, {
      waterNormals: normals,
      sunColor: 0xfff1dd,
      waterColor: 0x176e78,
      distortionScale: 2.4,
      alpha: 0.94,
      size: 0.35,
      sunDirection: this.sunDir,
    })
    water.position.copy(mesh.position)
    water.rotation.copy(mesh.rotation)
    water.resolutionScale = scale
    mesh.parent?.add(water)
    water.visible = false
    this.reflective = water
  }

  /** The mirror draws the scene a second time, so it only runs beside the reservoir. */
  private pickWater(eye: THREE.Vector3): void {
    const mesh = this.reservoir
    if (!mesh || !this.reflective) return
    mesh.geometry.boundingSphere ?? mesh.geometry.computeBoundingSphere()
    const ball = mesh.geometry.boundingSphere
    const near = ball !== null && Math.hypot(eye.x - ball.center.x, eye.z + ball.center.y) < ball.radius + 120 && eye.y < mesh.position.y + 90
    this.reflective.visible = near
    mesh.visible = !near
  }

  /** Drop the reservoir reflector and put the flat water mesh back. */
  clearReflections(): void {
    const water = this.reflective
    const mesh = this.reservoir
    if (!water || !mesh) return
    mesh.visible = true
    water.removeFromParent()
    const material = water.material
    if (Array.isArray(material)) material.forEach((item) => item.dispose())
    else material.dispose()
    this.reflective = null
  }

  /** True when the tile under this point is already built, or there is no tile to build. */
  settled(x: number, z: number): boolean {
    const [tx, tz] = tileOf(x, z, this.tileset.originX, this.tileset.originZ, this.tileset.tileMeters)
    return this.resident(tileKey(tx, tz))
  }

  private resident(key: string): boolean {
    return this.built.has(key) || this.empty.has(key)
  }

  placeName(x: number, z: number): string {
    let best = 220 * 220
    let name = ''
    for (const p of this.meta.places) {
      if (this.eraYear < 1973 && p.id === 'bart') continue
      const d = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d < best) {
        best = d
        name = p.name
      }
    }
    if (best < 180 * 180) return name
    const road = this.roadName(x, z)
    if (road) return road
    if (this.height.sample(x, z) > this.waterLevel + 40) return 'The hills'
    return 'Lafayette'
  }

  setSeason(season: Season): void {
    this.season = season
    if (!this.terrainAttr || !this.terrainColors) return
    this.paint(this.terrainColors, season)
    this.terrainAttr.color.needsUpdate = true
    this.terrainAttr.ground.needsUpdate = true
    hillDry.value = season === 'summer' ? 1 : season === 'spring' ? 0.12 : 0
    for (const canopy of this.canopies) this.paintCanopy(canopy)
  }

  /** Start the downloads for the tiles within `reach` metres of a point. */
  fetchAround(x: number, z: number, reach: number): void {
    for (const { key, tx, tz } of this.tilesWithin(x, z, reach)) void this.fetchTile(tx, tz, key)
  }

  /** Fetch and build every tile within `reach` metres of a point, or until `stop` says to leave the rest for later. */
  async preload(x: number, z: number, reach: number, stop = () => false): Promise<void> {
    const want = this.tilesWithin(x, z, reach).filter(({ key }) => !this.resident(key))
    await Promise.all(want.map(({ key, tx, tz }) => this.fetchTile(tx, tz, key)))
    while (!stop() && want.some(({ key }) => this.pending(key))) {
      this.buildSome(12, x, z)
      await rest()
    }
  }

  /** Carry on building for about `ms` milliseconds: the tiles close to a point, then scenery, then the tiles beyond. */
  private buildSome(ms: number, x: number, z: number): void {
    const until = performance.now() + ms
    do {
      if (!this.site) {
        const next = this.nearestReady(x, z, this.chores.length ? CLOSE : Infinity)
        if (next) this.site = { key: next.key, work: this.buildVectorTile(next.key, next.tile) }
      }
      if (this.site) {
        if (this.site.work.next().done) this.site = null
      } else if (!this.chores.length) return
      else if (this.chores[0].next().done) this.chores.shift()
    } while (performance.now() < until)
  }

  /** Downloaded, and waiting for its turn or half built. */
  private pending(key: string): boolean {
    return this.site?.key === key || this.ready.some((item) => item.key === key)
  }

  private nearestReady(x: number, z: number, within: number): { key: string; tile: VectorTile } | null {
    let best = -1
    let near = within
    this.ready.forEach((item, i) => {
      const [dx, dz] = this.tileGap(item.key, x, z)
      const d = Math.hypot(dx, dz)
      if (d >= near) return
      near = d
      best = i
    })
    return best < 0 ? null : this.ready.splice(best, 1)[0]
  }

  /** How far a point is outside a tile, east-west and north-south. */
  private tileGap(key: string, x: number, z: number): [number, number] {
    const { originX, originZ, tileMeters } = this.tileset
    const [tx, tz] = key.split(',').map(Number)
    const gap = (at: number, lo: number) => Math.max(lo - at, at - lo - tileMeters, 0)
    return [gap(x, originX + tx * tileMeters), gap(z, originZ + tz * tileMeters)]
  }

  private tilesWithin(x: number, z: number, reach: number): { key: string; tx: number; tz: number }[] {
    const list: { key: string; tx: number; tz: number }[] = []
    this.forTiles(x, z, Math.ceil(reach / this.tileset.tileMeters), (key, tx, tz) => {
      const [dx, dz] = this.tileGap(key, x, z)
      if (Math.max(dx, dz) <= reach) list.push({ key, tx, tz })
    })
    return list
  }

  /** A tile that was finished and then dropped before its turn to be shown. */
  dropped(piece: THREE.Object3D): boolean {
    return Boolean(piece.userData.center) && this.built.get(piece.name) !== piece
  }

  /** Put a finished piece on show. */
  show(piece: THREE.Object3D): void {
    if (!this.dropped(piece)) this.root.add(piece)
  }

  /** Pull the chase rig in before a lamp or signal fills the lens. */
  clipPoles(fromX: number, fromZ: number, toX: number, toZ: number): number {
    let best = 1
    const dx = toX - fromX
    const dz = toZ - fromZ
    const len2 = dx * dx + dz * dz
    if (len2 < 0.25) return 1
    for (const pole of this.poles) {
      if (Math.abs(pole.x - fromX) > 20 && Math.abs(pole.x - toX) > 20) continue
      if (Math.abs(pole.z - fromZ) > 20 && Math.abs(pole.z - toZ) > 20) continue
      const u = ((pole.x - fromX) * dx + (pole.z - fromZ) * dz) / len2
      if (u < 0.05 || u > 1.02) continue
      const d = Math.hypot(pole.x - (fromX + dx * u), pole.z - (fromZ + dz * u))
      if (d < pole.r && u < best) best = Math.max(0.18, u - 0.16)
    }
    return best
  }

  /** Last step of the rig: never render from inside a wall or a pole. */
  escapeRig(x: number, y: number, z: number): { x: number; y: number; z: number } {
    let px = x
    let pz = z
    const out = this.blockers.resolve(px, pz, 0.65, y)
    px = out.x
    pz = out.z
    const keep = (cx: number, cz: number, rad: number) => {
      const dx = px - cx
      const dz = pz - cz
      const d = Math.hypot(dx, dz)
      if (d >= rad) return
      if (d < 1e-4) {
        px += rad
        return
      }
      px = cx + (dx / d) * rad
      pz = cz + (dz / d) * rad
    }
    for (let n = 0; n < 2; n++) {
      for (const pole of this.poles) {
        if (Math.abs(pole.x - px) > pole.r + 2 || Math.abs(pole.z - pz) > pole.r + 2) continue
        keep(pole.x, pole.z, pole.r)
      }
      if (y < this.height.sample(px, pz) + 8) {
        for (const tree of this.occluders) {
          if (Math.abs(tree.x - px) > 4 || Math.abs(tree.z - pz) > 4) continue
          if (y > tree.y + 4.8) continue
          keep(tree.x, tree.z, tree.trunkR + 0.9)
        }
      }
    }
    const floor = (this.memoryFloor ?? this.height.sample(px, pz)) + 0.55
    return { x: px, y: y < floor ? floor : y, z: pz }
  }

  /** Pull the chase rig in before a trunk crosses the line to the player. */
  clipTrees(fromX: number, fromZ: number, toX: number, toZ: number): number {
    let best = 1
    const dx = toX - fromX
    const dz = toZ - fromZ
    const len2 = dx * dx + dz * dz
    if (len2 < 0.25) return 1
    for (const tree of this.occluders) {
      if (Math.abs(tree.x - fromX) > 24 && Math.abs(tree.x - toX) > 24) continue
      if (Math.abs(tree.z - fromZ) > 24 && Math.abs(tree.z - toZ) > 24) continue
      const u = ((tree.x - fromX) * dx + (tree.z - fromZ) * dz) / len2
      if (u < 0.08 || u > 0.98) continue
      const d = Math.hypot(tree.x - (fromX + dx * u), tree.z - (fromZ + dz * u))
      if (d < tree.trunkR + 0.9 && u < best) best = Math.max(0.15, u - 0.12)
    }
    return best
  }

  /** Crowns and trunks on the camera-to-player segment fade out instead of blocking the street. */
  fadeOccluders(cx: number, cy: number, cz: number, px: number, pz: number): void {
    const dx = px - cx
    const dz = pz - cz
    const len2 = dx * dx + dz * dz || 1
    for (const tree of this.occluders) {
      if (Math.hypot(tree.x - cx, tree.z - cz) > 22) {
        if (tree.fade > 0.98) continue
        tree.fade = 1
      } else {
        const u = Math.max(0, Math.min(1, ((tree.x - cx) * dx + (tree.z - cz) * dz) / len2))
        const d = Math.hypot(tree.x - (cx + dx * u), tree.z - (cz + dz * u))
        const canopy = d < tree.canopyR * 0.85 && cy > tree.y + 1.4 && cy < tree.canopyY + tree.canopyR
        const trunk = d < tree.trunkR + 0.75
        const target = canopy || trunk ? 0.04 : 1
        tree.fade += (target - tree.fade) * 0.55
      }
      tree.trunkFade.setX(tree.index, tree.fade)
      tree.canopyFade.setX(tree.index, tree.fade)
      tree.trunkFade.needsUpdate = true
      tree.canopyFade.needsUpdate = true
    }
  }

  private noteTree(
    group: THREE.Group,
    x: number,
    z: number,
    y: number,
    trunkR: number,
    canopyR: number,
    canopyY: number,
    index: number,
    trunkFade: THREE.InstancedBufferAttribute,
    canopyFade: THREE.InstancedBufferAttribute,
  ): void {
    const list = (group.userData.occluders ??= []) as TreeOccluder[]
    const item = { x, z, y, trunkR, canopyR, canopyY, index, trunkFade, canopyFade, fade: 1 }
    list.push(item)
    this.occluders.push(item)
  }

  private fadeBuffer(geo: THREE.BufferGeometry, count: number): THREE.InstancedBufferAttribute {
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1)
    geo.setAttribute('fade', fade)
    return fade
  }

  update(x: number, z: number, airborne: boolean, camera: THREE.Camera, time: number): void {
    this.terrain?.update(camera.position, this.terrainReach)
    this.pickWater(camera.position)
    this.lamps?.update(camera.position)
    const radius = this.tileReach + (airborne ? 1 : 0)
    this.forTiles(x, z, radius, (key, tx, tz) => {
      if (!this.resident(key)) void this.fetchTile(tx, tz, key)
    })
    this.buildSome(BUILD_MS, x, z)
    // High above town nobody can make out a letterbox.
    if (camera.position.y < this.height.sample(camera.position.x, camera.position.z) + 160) this.homes.tend(camera.position.x, camera.position.z, this.yardReach, 1.5)
    const [cx, cz] = tileOf(x, z, this.tileset.originX, this.tileset.originZ, this.tileset.tileMeters)
    for (const [key, group] of this.built) {
      const [ix, iz] = key.split(',').map(Number)
      for (const child of group.children) if (child instanceof Instances) crownDetail(child, camera.position)
      if (Math.abs(ix - cx) > radius + 1 || Math.abs(iz - cz) > radius + 1) this.unloadTile(key, group)
    }
    for (const wood of this.woods) crownDetail(wood, camera.position)
    const camX = camera.position.x
    const camZ = camera.position.z
    const ranked = this.labels.map((sprite) => ({
      sprite,
      dist: Math.hypot(sprite.position.x - camX, sprite.position.z - camZ),
      kind: sprite.userData.label as string,
    }))
    ranked.sort((a, b) => a.dist - b.dist)
    const shown = { poi: 0, street: 0, pin: 0, place: 0 }
    const cap = { poi: 12, street: 7, pin: 16, place: 4 }
    for (const item of ranked) {
      const kind = item.kind === 'poi' || item.kind === 'street' || item.kind === 'pin' || item.kind === 'place' ? item.kind : 'poi'
      const far = kind === 'place' ? 1400 : kind === 'street' ? 520 : kind === 'pin' ? 280 : 260
      const near = kind === 'place' ? 28 : kind === 'pin' ? 18 : 8
      let visible = this.labelled && item.dist > near && item.dist < far
      if (visible && shown[kind] >= cap[kind]) visible = false
      if (visible) shown[kind] += 1
      item.sprite.visible = visible
      const base = item.sprite.userData.base as number | undefined
      if (base && visible) {
        const pop = item.kind === 'place' || item.sprite.userData.landmark ? THREE.MathUtils.smoothstep(item.dist, 90, 22) : THREE.MathUtils.smoothstep(item.dist, 40, 18)
        const s = base * (1 + pop * 0.22)
        item.sprite.scale.set(s, s, 1)
      }
    }
    for (const sign of this.signs) {
      sign.rotation.y = Math.atan2(camera.position.x - sign.position.x, camera.position.z - sign.position.z)
    }
    if (this.signalColor?.instanceColor) {
      for (let i = 0; i < this.signalPos.length; i++) {
        const p = this.signalPos[i]
        this.tmpColor.setHex(signalGreen(p.x, p.z, time, p.dx, p.dz) ? 0x3ddc6e : 0xe23b3b)
        this.signalColor.setColorAt(i, this.tmpColor)
        // Red is the top lens and green the bottom one.
        this.signalColor.instanceMatrix.array[i * 16 + 13] = this.signalBase[i] + (signalGreen(p.x, p.z, time, p.dx, p.dz) ? -0.31 : 0.31)
      }
      this.signalColor.instanceColor.needsUpdate = true
      this.signalColor.instanceMatrix.needsUpdate = true
    }
  }

  private forTiles(x: number, z: number, radius: number, visit: (key: string, tx: number, tz: number) => void): void {
    const [cx, cz] = tileOf(x, z, this.tileset.originX, this.tileset.originZ, this.tileset.tileMeters)
    for (let tz = cz - radius; tz <= cz + radius; tz++) {
      for (let tx = cx - radius; tx <= cx + radius; tx++) visit(tileKey(tx, tz), tx, tz)
    }
  }

  private fetchTile(tx: number, tz: number, key: string): Promise<void> {
    const coming = this.inflight.get(key)
    if (coming) return coming
    if (!this.present.has(key)) this.empty.add(key)
    if (this.resident(key) || this.pending(key) || (this.retryAt.get(key) ?? 0) > performance.now()) return Promise.resolve()
    const job = this.download(tx, tz, key).finally(() => this.inflight.delete(key))
    this.inflight.set(key, job)
    return job
  }

  private async download(tx: number, tz: number, key: string): Promise<void> {
    try {
      const res = await fetch(`${this.baseUrl}data/tiles/${this.tileset.zoom}/${tx}/${tz}.json`)
      if (!res.ok) throw new Error(String(res.status))
      this.ready.push({ key, tile: (await res.json()) as VectorTile })
      this.fails.delete(key)
      this.retryAt.delete(key)
    } catch (err) {
      const n = (this.fails.get(key) ?? 0) + 1
      this.fails.set(key, n)
      if (n >= 3) {
        console.warn('tile', key, err)
        this.empty.add(key)
      } else this.retryAt.set(key, performance.now() + 350 * n)
    }
  }

  private unloadTile(key: string, group: THREE.Group): void {
    this.dropEraBits(group)
    const drop = new Set<THREE.Object3D>()
    group.traverse((obj) => {
      if (obj.userData.label) drop.add(obj)
    })
    if (drop.size) this.labels.splice(0, this.labels.length, ...this.labels.filter((sprite) => !drop.has(sprite)))
    this.blockers.clear(key)
    this.parkedCars.delete(key)
    this.streetNames.splice(
      0,
      this.streetNames.length,
      ...this.streetNames.filter((mesh) => {
        let parent: THREE.Object3D | null = mesh
        while (parent) {
          if (parent === group) return false
          parent = parent.parent
        }
        return true
      }),
    )
    const owned = group.userData.occluders as TreeOccluder[] | undefined
    if (owned?.length) {
      const drop = new Set(owned)
      this.occluders.splice(0, this.occluders.length, ...this.occluders.filter((item) => !drop.has(item)))
    }
    group.removeFromParent()
    this.canopies.splice(
      0,
      this.canopies.length,
      ...this.canopies.filter((mesh) => {
        let parent: THREE.Object3D | null = mesh
        while (parent) {
          if (parent === group) return false
          parent = parent.parent
        }
        return true
      }),
    )
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.userData.unique) mesh.geometry?.dispose()
      if (mesh.userData.label && mesh.material) {
        const mat = mesh.material as THREE.MeshStandardMaterial
        if (mesh.userData.label === 'sign') mat.map?.dispose()
        mat.dispose()
      }
    })
    this.built.delete(key)
  }

  /** Two samples per DEM cell. Facets land near 6 m instead of a 13 m chevron. */
  private terrainDims(): { sub: number; cols: number; rows: number } {
    const sub = 2
    const h = this.height
    return { sub, cols: (h.cols - 1) * sub + 1, rows: (h.rows - 1) * sub + 1 }
  }

  private demCell(i: number, j: number, sub: number): { x: number; z: number; elev: number; ii: number; jj: number; f: number } {
    const h = this.height
    const fx = i / sub
    const fz = j / sub
    const i0 = Math.min(h.cols - 1, Math.floor(fx))
    const j0 = Math.min(h.rows - 1, Math.floor(fz))
    const i1 = Math.min(h.cols - 1, i0 + 1)
    const j1 = Math.min(h.rows - 1, j0 + 1)
    const tx = fx - i0
    const tz = fz - j0
    const at = (jj: number, ii: number) => h.heights[jj * h.cols + ii]
    const elev =
      at(j0, i0) * (1 - tx) * (1 - tz) +
      at(j0, i1) * tx * (1 - tz) +
      at(j1, i0) * (1 - tx) * tz +
      at(j1, i1) * tx * tz
    const x = h.originX + (fx / (h.cols - 1)) * h.sizeX
    const z = h.originZ + (fz / (h.rows - 1)) * h.sizeZ
    let f = h.flags[j0 * h.cols + i0]
    const corners = h.flags[j0 * h.cols + i1] | h.flags[j1 * h.cols + i0] | h.flags[j1 * h.cols + i1]
    if (corners & F_WATER) f |= F_WATER
    return { x, z, elev, ii: i0, jj: j0, f }
  }

  /** Hwy 24 valley. Straw here, so the station bowl is not a flag-colored checker. */
  private hwyValley(x: number, z: number): boolean {
    return x > -500 && x < 1100 && z > -1100 && z < -200
  }

  /** Within the carriageways. Dirt chords through this band read as orange ribbons. */
  private onFreeway(x: number, z: number): boolean {
    const line: [number, number][] = [
      [-180, -510],
      [0, -568],
      [180, -622],
      [400, -676],
      [720, -745],
    ]
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1][0]
      const az = line[i - 1][1]
      const bx = line[i][0]
      const bz = line[i][1]
      const dx = bx - ax
      const dz = bz - az
      const len2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2))
      if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < 34) return true
    }
    return false
  }

  private *buildTerrain(): Work {
    const { sub, cols, rows } = this.terrainDims()
    const positions = new Float32Array(cols * rows * 3)
    const colors = new Float32Array(cols * rows * 3)
    this.terrainColors = colors
    this.groundCover = new Float32Array(cols * rows)
    let k = 0
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const cell = this.demCell(i, j, sub)
        positions[k++] = cell.x
        positions[k++] = cell.elev
        positions[k++] = cell.z
      }
      if (j % 64 === 0) yield
    }
    this.paint(colors, this.season)
    yield
    const normals = new Float32Array(positions.length)
    this.terrainNormals(positions, normals, 0, cols - 1, 0, rows - 1)
    this.terrainAttr = {
      position: new THREE.BufferAttribute(positions, 3),
      normal: new THREE.BufferAttribute(normals, 3),
      color: new THREE.BufferAttribute(colors, 3),
      ground: new THREE.BufferAttribute(this.groundCover, 1),
    }
    yield
    this.terrain = new TerrainChunks(this.terrainAttr, cols, rows, hillMaterial())
    this.root.add(this.terrain.root)
    yield
  }

  /** Ground cover at a point: 0 paving or town soil, 1 open hill, 2 lawn. */
  coverAt(x: number, z: number): number {
    if (!this.groundCover) return 1
    const h = this.height
    const { cols, rows } = this.terrainDims()
    const i = Math.round(((x - h.originX) / h.sizeX) * (cols - 1))
    const j = Math.round(((z - h.originZ) / h.sizeZ) * (rows - 1))
    if (i < 0 || j < 0 || i >= cols || j >= rows) return 1
    return this.groundCover[j * cols + i]
  }

  /** Reservoir park land, which nobody waters. It goes gold with the hills. */
  private unwatered(x: number, z: number): boolean {
    const dx = Math.max(-2014 - x, x + 841, 0)
    const dz = Math.max(316 - z, z - 1118, 0)
    return Math.hypot(dx, dz) < 330
  }

  private paint(colors: Float32Array, season: Season): void {
    const h = this.height
    const { sub, cols, rows } = this.terrainDims()
    const c = new THREE.Color()
    const lawn = (n: number, winter: number, spring: number) => {
      if (season === 'winter') return n > 0.86 ? 0xc4b07a : winter
      if (season === 'spring') return n > 0.86 ? 0xc4b07a : spring
      if (n > 0.88) return 0xc4b07a
      return n > 0.5 ? 0x788a58 : 0x82945f
    }
    let k = 0
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const cell = this.demCell(i, j, sub)
        const { x, z, elev, ii, jj, f } = cell
        const n = hash01(ii * 13 + jj * 9)
        const hillHex = season === 'winter' ? 0x7f9a5a : season === 'spring' ? 0x8aa35c : 0xc8c090
        let hex = hillHex
        let vary = 0.97 + (n - 0.5) * 0.05
        // 0 town, 1 open hill, 2 lawn. Outside downtown the flag mosaic is not a ground color.
        let cover = 1
        if (inDowntown(x, z) && (f & F_WATER) === 0) {
          const nearBuilding = this.buildingNear(ii, jj)
          const park = (f & F_PARK) !== 0 && (f & F_BUILDING) === 0 && !nearBuilding
          hex = park ? 0x6f8f4e : 0x7d9458
          vary = 1
          cover = park ? 2 : 0
        } else if (f & F_WATER) {
          hex = 0x8a7a58
          vary = 1
          cover = 1
        } else if (this.hwyValley(x, z)) {
          hex = season === 'summer' ? (n > 0.78 ? 0xb7a56a : n > 0.4 ? 0x6f8a4e : 0x8a7350) : 0x5f7d45
          cover = 2
        } else if (this.unwatered(x, z) || (elev >= h.waterLevel + 18 && !this.buildingNear(ii, jj))) {
          hex = season === 'summer' ? (n > 0.7 ? 0xc4b07a : 0x8a9a58) : hillHex
          cover = 1
          if (season === 'spring' && n > 0.9) hex = n > 0.96 ? 0xe7a0b8 : 0xf2d36b
          else if (season === 'winter' && n > 0.92) hex = 0x6d8a48
        } else {
          hex = lawn(n, 0x6a7d52, 0x708656)
          cover = 2
          vary = 0.98 + (n - 0.5) * 0.04
        }
        c.setHex(hex)
        const shade = cover === 0 ? this.vertexShade(ii, jj, f) : 1
        if (this.groundCover) this.groundCover[j * cols + i] = cover
        colors[k++] = c.r * vary * shade
        colors[k++] = c.g * vary * shade
        colors[k++] = c.b * vary * shade
      }
    }
  }

  private buildWater(water: WaterFile): THREE.Group {
    const group = new THREE.Group()
    let widest = 0
    for (const body of water.bodies) {
      const n = body.p.length / 2
      if (n < 3) continue
      // Drawn flat in x and y, then laid down by the mesh, which is how the mirror finds its plane.
      const shape = new THREE.Shape()
      shape.moveTo(body.p[0], -body.p[1])
      for (let i = 1; i < n; i++) shape.lineTo(body.p[i * 2], -body.p[i * 2 + 1])
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.waterMat)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.y = (body.level || this.waterLevel) + 0.12
      mesh.name = 'water'
      if (body.p.length > widest) {
        widest = body.p.length
        this.reservoir = mesh
      }
      group.add(mesh)
    }
    const creeks = new MeshBuilder()
    const creekColor = new THREE.Color(0x45554a)
    for (const creek of water.creeks) {
      const pts: { x: number; y: number; z: number }[] = []
      const n = creek.p.length / 2
      for (let i = 0; i < n; i++) {
        const x = creek.p[i * 2]
        const z = creek.p[i * 2 + 1]
        pts.push({ x, y: this.height.sample(x, z) + 0.18, z })
      }
      appendRibbon(creeks, pts, 2.3, creekColor, 0)
    }
    const cg = creeks.geometry()
    if (cg) {
      const mesh = new THREE.Mesh(
        cg,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.05, vertexColors: true }),
      )
      mesh.userData.unique = true
      group.add(mesh)
    }
    return group
  }

  private addLamps(): void {
    const poles: Lamp[] = []
    for (const road of this.roads) {
      if (!road.s || road.b > 0) continue
      // The hill streets are dark at night. Lamps belong to downtown and the through roads.
      const through = /primary|secondary|tertiary/.test(road.t)
      if (!through && Math.hypot(road.p[0] - this.meta.spawn.x, road.p[1] - this.meta.spawn.z) > 650) continue
      const n = road.p.length / 3
      let carry = 12
      for (let i = 0; i < n - 1; i++) {
        const ax = road.p[i * 3]
        const az = road.p[i * 3 + 1]
        const bx = road.p[(i + 1) * 3]
        const bz = road.p[(i + 1) * 3 + 1]
        const len = Math.hypot(bx - ax, bz - az)
        if (len < 1) continue
        const dx = (bx - ax) / len
        const dz = (bz - az) / len
        let d = carry
        while (d < len) {
          const acorn = inPaved(ax + dx * d, az + dz * d)
          const pair = acorn && this.sibling(ax + dx * d, az + dz * d, dx, dz, road.n) !== 0
          const off = pair ? 6.5 : road.w * 0.5 + (acorn ? 0.9 : 1.5)
          const x = ax + dx * d
          const z = az + dz * d
          const gap = this.sibling(x, z, dx, dz, road.n)
          const side = gap ? -Math.sign(gap) : hash01((x * 10) | 0) > 0.5 ? 1 : -1
          const px = x - dz * off * side
          const pz = z + dx * off * side
          // The arm reaches back over the road.
          poles.push({ x: px, z: pz, heading: headingFromForward(dz * side, -dx * side), acorn })
          this.poles.push({ x: px, z: pz, r: acorn ? 0.5 : 1.15 })
          d += acorn ? 21 : 32
        }
        carry = d - len
      }
    }
    this.lamps = new StreetLamps(this.root, poles, this.height, this.lampMat)
  }

  /** Mast-arm signals on the far corner of each approach. Returns the lit lens, which `update` moves and tints. */
  private addSignals(): THREE.InstancedMesh | null {
    const list = this.meta.signals
    if (!list.length) return null
    const pole = new THREE.CylinderGeometry(0.09, 0.13, 6, 8)
    pole.translate(0, 3, 0)
    // The arm reaches back over the lanes along local -x.
    const arm = new THREE.CylinderGeometry(0.05, 0.08, 5.4, 6)
    arm.rotateZ(Math.PI / 2)
    arm.translate(-2.7, 5.75, 0)
    const heads = [-5.2, -2.6].map((x) => {
      const box = new THREE.BoxGeometry(0.36, 1.02, 0.26)
      box.translate(x, 5.6, 0)
      return box
    })
    const postGeo = mergeGeometries([pole, arm, ...heads]) ?? pole
    const lensGeo = mergeGeometries(
      [-5.2, -2.6].flatMap((x) =>
        [0.145, -0.145].map((z) => {
          const lens = new THREE.CircleGeometry(0.12, 12)
          if (z < 0) lens.rotateY(Math.PI)
          lens.translate(x, 5.6, z)
          return lens
        }),
      ),
    ) ?? pole
    const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x24292c, roughness: 0.55, metalness: 0.3 }), list.length)
    const lenses = new THREE.InstancedMesh(lensGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), list.length)
    lenses.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3)
    const dummy = new THREE.Object3D()
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const road = this.nearestRoad(s.x, s.z, 20)
      const dx = road?.dx ?? 1
      const dz = road?.dz ?? 0
      const gap = road ? this.sibling(s.x, s.z, dx, dz, this.roadName(s.x, s.z)) : 0
      const side = gap ? -Math.sign(gap) : hash01(i * 7) > 0.5 ? 1 : -1
      const off = (road?.w ?? 8) * 0.5 + 1.5
      const x = s.x - dz * off * side
      const z = s.z + dx * off * side
      dummy.position.set(x, this.surface(x, z, null), z)
      // Local +x points from the lane to the pole.
      dummy.rotation.set(0, Math.atan2(-dx * side, -dz * side), 0)
      dummy.updateMatrix()
      posts.setMatrixAt(i, dummy.matrix)
      lenses.setMatrixAt(i, dummy.matrix)
      this.poles.push({ x, z, r: 0.5 })
      this.signalPos.push({ x: s.x, z: s.z, dx, dz })
      this.signalBase.push(dummy.position.y)
    }
    posts.castShadow = true
    this.root.add(posts, lenses)
    return lenses
  }


  private addMemorial(): void {
    const m = this.meta.memorial
    const count = 64
    const upright = new THREE.BoxGeometry(0.1, 1.15, 0.05)
    upright.translate(0, 0.7, 0)
    const arm = new THREE.BoxGeometry(0.58, 0.08, 0.05)
    arm.translate(0, 0.95, 0)
    const mat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.7 })
    const a = new Instances(upright, mat, count)
    const b = new Instances(arm, mat, count)
    const dummy = new THREE.Object3D()
    const along = new THREE.Vector2(0.964, -0.264)
    const north = new THREE.Vector2(-0.264, -0.964)
    const curb = new THREE.Vector2(m.x, -746)
    let n = 0
    for (let row = 0; row < 8 && n < count; row++) {
      for (let col = -4; col < 4 && n < count; col++) {
        const x = curb.x + along.x * col * 6.5 + north.x * (6 + row * 7.2)
        const z = curb.y + along.y * col * 6.5 + north.y * (6 + row * 7.2)
        if (this.height.flag(x, z) & (F_ROAD | F_WATER)) continue
        const y = this.height.sample(x, z)
        dummy.position.set(x, y, z)
        dummy.rotation.set(0, hash01(n * 3) * 0.4, 0)
        dummy.scale.set(1, 0.8 + hash01(n * 5) * 0.45, 1)
        dummy.updateMatrix()
        a.setMatrixAt(n, dummy.matrix)
        b.setMatrixAt(n, dummy.matrix)
        n++
      }
    }
    a.shown = n
    b.shown = n
    this.root.add(a, b)
    const tex = makeSignTexture('Remember')
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.85), new THREE.MeshBasicMaterial({ map: tex, transparent: true }))
    const sx = curb.x + north.x * 4
    const sz = curb.y + north.y * 4
    sign.position.set(sx, this.height.sample(sx, sz) + 1.7, sz)
    sign.lookAt(sx, sign.position.y, sz + 8)
    this.root.add(sign)
    this.signs.push(sign)
  }

  private *buildVectorTile(key: string, data: VectorTile): Work {
    const [tx, tz] = key.split(',').map(Number)
    const group = new THREE.Group()
    group.name = key
    const meters = this.tileset.tileMeters
    group.userData.center = {
      x: this.tileset.originX + (tx + 0.5) * meters,
      z: this.tileset.originZ + (tz + 0.5) * meters,
    }
    const rich = this.richTiles.has(key)
    const walls = new MeshBuilder()
    const shops = new MeshBuilder()
    const paper = new MeshBuilder()
    const skins = makeSkins()
    // Window frames and sills by the thousand, too fine to be worth a shadow of their own.
    const joinery = new MeshBuilder()
    const facing = { ...skins, trim: joinery }
    const roofs = new MeshBuilder()
    const bartWalls = new MeshBuilder()
    const bartShops = new MeshBuilder()
    const bartPaper = new MeshBuilder()
    const bartRoofs = new MeshBuilder()
    const fronts: Front[] = []
    const lettering = new Lettering()
    const signs = new SignBoard(lettering)
    const blvdTrees: BlvdTree[] = []
    const pavers = new MeshBuilder()
    const median: { x: number; z: number }[] = []
    const bushes: Bush[] = []
    const ground = (x: number, z: number) => this.height.sample(x, z)
    const site: Site = {
      skins,
      text: lettering,
      ground,
      block: (poly, top) => this.blockers.add(key, poly, top, null),
      tree: (x, z, kind) => blvdTrees.push({ x, z, kind }),
      bush: (x, y, z, wide, tall, tint) => bushes.push({ x, y, z, wide, tall, tint }),
      pave: (x1, z1, x2, z2) => {
        const len = Math.hypot(x2 - x1, z2 - z1)
        this.apron(pavers, { x1, z1, x2, z2, nx: -(z2 - z1) / len, nz: (x2 - x1) / len }, 12)
      },
    }
    const bart = this.bartAt()
    for (const raw of data.building ?? []) {
      if (!Array.isArray(raw) || raw.length < 9) continue
      const height = Number(raw[0])
      const kind = String(raw[1])
      const name = String(raw[2] ?? '')
      // New tiles store roof shape and OSM colours before the footprint.
      // Older tiles start the footprint at index 3.
      let roofShape = ''
      let wallHex: number | null = null
      let roofHex: number | null = null
      let polyAt = 3
      if (typeof raw[3] === 'string') {
        roofShape = raw[3]
        wallHex = parseOsmColor(String(raw[4] ?? ''))
        roofHex = parseOsmColor(String(raw[5] ?? ''))
        polyAt = 6
      }
      const poly: number[] = []
      for (let i = polyAt; i < raw.length; i++) poly.push(Number(raw[i]))
      if (poly.length < 6 || !Number.isFinite(height)) continue
      let sx = 0
      let sz = 0
      const n = poly.length / 2
      for (let i = 0; i < n; i++) {
        sx += poly[i * 2]
        sz += poly[i * 2 + 1]
      }
      sx /= n
      sz /= n
      // Lafayette Station opened May 21, 1973. Hide that block before then.
      const later = Math.hypot(sx - bart.x, sz - bart.z) < 90
      const landmark = landmarkAt(sx, sz)
      if (landmark?.build) {
        landmark.build(site, poly)
        yield
        continue
      }
      const look = lookFor(sx, sz, (sx * 10 + sz) | 0)
      const dress = schoolDress(name, sx, sz, footprintSize(poly), height)
      if (dress?.rows) {
        addClassroomRows(paper, later ? bartRoofs : roofs, poly, (x, z) => this.height.sample(x, z))
        this.blockers.add(key, poly, this.roofOf(poly, dress.height), null)
        continue
      }
      // Mt Diablo Blvd is mostly one- and two-story retail. A baked height near
      // 11 m is the apartments default, and that is the only downtown block that
      // keeps a third story. Everything else stays low even if the extract guessed tall.
      const boulevard = look != null && !later
      let builtHeight = look ? 6.4 : height
      if (boulevard) builtHeight = [4.4, 6.9, 9.4][(look.stories ?? (height >= 10.2 ? 3 : height >= 7.15 ? 2 : 1)) - 1]
      else if (later) builtHeight = Math.min(16, Math.max(builtHeight, height))
      let wallPaint = look ? look.wall : wallHex
      let roofPaint = look ? look.roof : roofHex
      if (dress) {
        builtHeight = dress.height
        wallPaint = dress.wall
        roofPaint = dress.roof
      }
      // Outside downtown, houses come from homes.json, which knows far more of them than the tile does.
      if (!inDowntown(sx, sz) && !later && !dress) continue
      this.blockers.add(key, poly, this.roofOf(poly, builtHeight), later ? 1973 : null)
      const shop = kind === 'c' || kind === 's' || (name.length > 2 && height > 4)
      let target = dress ? paper : look ? skins[look.skin] : later ? (rich ? (shop ? bartShops : bartWalls) : bartPaper) : rich ? (shop ? shops : walls) : paper
      if (look && later && !dress) target = bartPaper
      let maxY = -Infinity
      for (let i = 0; i < n; i++) maxY = Math.max(maxY, ground(poly[i * 2], poly[i * 2 + 1]))
      const yTop = maxY + builtHeight + (rich ? 0.42 : 0)
      // The station block is a plain one: it only stands after 1973, and its trim is shared with the street.
      const dressed = boulevard && !dress ? look : null
      const hipped = dressed?.top === 'hip' && hipRoof(site, poly, yTop, dressed)
      const skirted = !hipped && dressed != null && dressed.top !== 'flat'
      if (skirted) skirtRoof(site, poly, yTop, dressed)
      this.extrude(poly, builtHeight, kind, target, later ? bartRoofs : roofs, rich, dressed ? 'none' : look ? '' : roofShape, wallPaint, dressed ? 0xaaa59b : roofPaint, look)
      if (dressed && !hipped) this.roofPlant(roofs, poly, yTop)
      const style = {
        wall: wallPaint ?? 0xe6dccb,
        base: look?.base ?? 0xc5beb4,
        awning: look?.cloth ?? (shop || boulevard ? 0x7a4a36 : 0),
        salt: ((poly[0] * 10 + poly[1] * 3) | 0),
        trim: dressed?.trim,
        stripe: dressed?.stripe,
        flowers: dressed?.flowers,
        eaves: hipped || skirted,
      }
      const lay = dressFacade(facing, poly, yTop, style, ground, (x, z) => this.nearestRoad(x, z, 40))
      for (const front of lay) {
        fronts.push(front)
        if (boulevard) this.apron(pavers, front)
      }
      landmark?.accent?.(site, yTop)
      yield
    }
    const side = this.tileset.tileMeters
    const [left, near] = [this.tileset.originX + tx * side, this.tileset.originZ + tz * side]
    for (const place of looseLandmarks(left, near, left + side, near + side)) {
      place.build(site)
      yield
    }
    this.settle(group, key)
    yield
    this.addMesh(group, walls, this.windowMat, true)
    this.addMesh(group, shops, this.storeMat, true)
    this.addMesh(group, paper, this.paperMat, true)
    this.addMesh(group, roofs, this.roofMat, true)
    this.addMesh(group, joinery, this.skinMats.trim, false, true)
    for (const name of SKINS) this.addMesh(group, skins[name], this.skinMats[name], name !== 'glass' && name !== 'neon', name !== 'glass')
    const station = new THREE.Group()
    station.name = 'bart-era'
    this.addMesh(station, bartWalls, this.windowMat, true)
    this.addMesh(station, bartShops, this.storeMat, true)
    this.addMesh(station, bartPaper, this.paperMat, true)
    this.addMesh(station, bartRoofs, this.roofMat, true)
    if (station.children.length > 0) {
      group.add(station)
      this.tagSpan(station, 1973, null)
    }
    yield
    yield* this.addRoads(group, data.transportation ?? [], rich, { trees: blvdTrees, pavers, median })
    if (inDowntown(left + side / 2, near + side / 2)) blvdTrees.push(...this.shadeTrees(left, near, side, fronts))
    plantBushes(group, bushes, this.canopyMat, true)
    plantBushes(group, median.map((spot, i) => medianShrub(spot, i, this.height)), this.canopyMat, false)
    // A quarter of the tile at a time, so the trees behind you and the ones far off cost little.
    for (const quarter of [0, 1, 2, 3]) {
      const trees = blvdTrees.filter((t) => (t.x > left + side / 2 ? 1 : 0) + (t.z > near + side / 2 ? 2 : 0) === quarter)
      const planted = plantBoulevard(group, trees, this.height, this.trunkMat, this.canopyMat)
      for (const tree of planted?.planted ?? []) {
        this.noteTree(group, tree.x, tree.z, tree.y, tree.trunkR, tree.canopyR, tree.canopyY, tree.index, planted!.trunkFade, planted!.canopyFade)
      }
    }
    yield
    this.addLanduse(group, data.landuse ?? [])
    this.addCrossings(group, data.crossing ?? [])
    this.addLabels(group, data, rich, signs, fronts)
    this.addTenants(group, signs, fronts)
    yield
    const board = lettering.mesh()
    if (board) group.add(board)
    yield
    // The map's own trees, less any that would stand inside a street tree.
    const own = (data.tree ?? []).filter((_, i, all) => {
      const k = i - (i % 3)
      return !blvdTrees.some((t) => Math.hypot(t.x - all[k], t.z - all[k + 1]) < 7)
    })
    if (own.length) this.addTrees(group, own)
    if (data.reed?.length) this.addReeds(group, data.reed)
    yield
    if (data.parking?.length) this.addParking(group, data.parking)
    this.built.set(key, group)
    this.finished.push(group)
  }

  /** What a tile owes its houses: solid walls, driveways, cars and garden trees. The houses themselves are in `homes`. */
  private settle(group: THREE.Group, key: string): void {
    const { center } = group.userData as { center: { x: number; z: number } }
    const half = this.tileset.tileMeters / 2
    const area = [center.x - half, center.z - half, center.x + half, center.z + half] as const
    for (const { poly, roof } of this.homes.walls(...area)) this.blockers.add(key, poly, roof, null)
    const { drives, cars, trees } = this.homes.gardens(...area, this.lush)
    if (!this.driven.has(key)) this.noteDrives(drives)
    this.driven.add(key)
    if (cars.length) this.parkedCars.set(key, cars.map((car) => parkedCar(car.x, this.height.sample(car.x, car.z) + 0.1, car.z, car.heading, car.seed)))
    // In quarters, so the far side of the tile can use the light crowns.
    for (const east of [false, true]) for (const south of [false, true]) this.plantGardens(group, trees.filter((tree) => tree.x > center.x === east && tree.z > center.z === south))
  }

  private plantGardens(group: THREE.Group, trees: { x: number; z: number; size: number }[]): void {
    const count = trees.length
    if (!count) return
    const trunkGeo = this.trunkGeo.clone()
    const canopyGeo = this.canopyGeo.clone()
    const trunkFade = this.fadeBuffer(trunkGeo, count)
    const canopyFade = this.fadeBuffer(canopyGeo, count)
    assignPhase(canopyGeo, count, 41)
    const trunks = new Instances(trunkGeo, this.trunkMat, count)
    const canopy = new Instances(canopyGeo, this.canopyMat, count)
    const dummy = new THREE.Object3D()
    trees.forEach(({ x, z, size }, i) => {
      const y = this.height.sample(x, z)
      const n = hash01(Math.round(x * 3 + z * 7))
      const trunkSY = 0.8 + size * 0.35
      dummy.position.set(x, y, z)
      dummy.rotation.set(0, n * Math.PI * 2, 0)
      dummy.scale.set(size, trunkSY, size)
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
      const canopySY = size * (1.7 + n * 0.9)
      const wide = size * (2.6 - n * 0.5)
      const lift = crownLift(trunkSY, canopySY)
      dummy.position.y = y + lift
      dummy.scale.set(wide, canopySY, wide)
      dummy.updateMatrix()
      canopy.setMatrixAt(i, dummy.matrix)
      this.noteTree(group, x, z, y, 0.25 * size, wide * 1.1, y + lift, i, trunkFade, canopyFade)
    })
    trunks.castShadow = true
    canopy.castShadow = true
    canopy.receiveShadow = true
    canopy.userData.canopy = true
    this.canopies.push(canopy)
    group.add(trunks, canopy)
  }

  private addMesh(group: THREE.Group, builder: MeshBuilder, material: THREE.Material, shadow: boolean, receive = shadow): void {
    const geo = builder.geometry()
    if (!geo) return
    const mesh = new THREE.Mesh(geo, material)
    mesh.castShadow = shadow
    mesh.receiveShadow = receive
    mesh.userData.unique = true
    group.add(mesh)
  }

  /**
   * Lower every terrain vertex under a ribbon, plus one cell past its edge,
   * so a facet whose corner sits outside the asphalt cannot arch through it.
   * The ribbon was already sampled from the uncarved heightfield.
   */
  private carveCorridor(pts: { x: number; y: number; z: number }[], width: number, lift: number): void {
    if (!this.terrainAttr || pts.length < 2 || width <= 0) return
    const arr = this.terrainAttr.position.array as Float32Array
    const { cols, rows } = this.terrainDims()
    const h = this.height
    const skirt = 11
    const half = width * 0.5
    const reach = half + skirt
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s]
      const b = pts[s + 1]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < 0.05) continue
      const inv = 1 / len
      const fx = dx * inv
      const fz = dz * inv
      const px = -fz
      const pz = fx
      const yL0 = h.sample(a.x + px * half, a.z + pz * half) + lift
      const yR0 = h.sample(a.x - px * half, a.z - pz * half) + lift
      const yL1 = h.sample(b.x + px * half, b.z + pz * half) + lift
      const yR1 = h.sample(b.x - px * half, b.z - pz * half) + lift
      const minX = Math.min(a.x, b.x) - reach
      const maxX = Math.max(a.x, b.x) + reach
      const minZ = Math.min(a.z, b.z) - reach
      const maxZ = Math.max(a.z, b.z) + reach
      const i0 = Math.max(0, Math.floor(((minX - h.originX) / h.sizeX) * (cols - 1)) - 1)
      const i1 = Math.min(cols - 1, Math.ceil(((maxX - h.originX) / h.sizeX) * (cols - 1)) + 1)
      const j0 = Math.max(0, Math.floor(((minZ - h.originZ) / h.sizeZ) * (rows - 1)) - 1)
      const j1 = Math.min(rows - 1, Math.ceil(((maxZ - h.originZ) / h.sizeZ) * (rows - 1)) + 1)
      for (let j = j0; j <= j1; j++) {
        const row = j * cols
        for (let i = i0; i <= i1; i++) {
          const idx = row + i
          const o = idx * 3
          const x = arr[o]
          const z = arr[o + 2]
          const relX = x - a.x
          const relZ = z - a.z
          const t = (relX * fx + relZ * fz) * inv
          if (t < -0.05 || t > 1.05) continue
          const lat = relX * px + relZ * pz
          if (Math.abs(lat) > reach) continue
          if ((h.flag(x, z) & F_WATER) !== 0) continue
          const tc = t < 0 ? 0 : t > 1 ? 1 : t
          const yL = yL0 + (yL1 - yL0) * tc
          const yR = yR0 + (yR1 - yR0) * tc
          let roadY: number
          if (lat >= half) roadY = yL
          else if (lat <= -half) roadY = yR
          else roadY = yR + ((yL - yR) * (lat + half)) / width
          const cap = roadY - 0.08
          if (arr[o + 1] > cap) {
            arr[o + 1] = cap
            this.terrainCarved = true
            if (i < this.carve.i0) this.carve.i0 = i
            if (i > this.carve.i1) this.carve.i1 = i
            if (j < this.carve.j0) this.carve.j0 = j
            if (j > this.carve.j1) this.carve.j1 = j
          }
        }
      }
    }
  }

  /**
   * Central-difference normals on the regular terrain grid, for a window of it.
   * `computeVertexNormals` walked every triangle in town each time a tile landed.
   */
  private terrainNormals(pos: Float32Array, out: Float32Array, i0: number, i1: number, j0: number, j1: number): void {
    const { cols, rows } = this.terrainDims()
    for (let j = j0; j <= j1; j++) {
      const up = Math.max(0, j - 1) * cols
      const down = Math.min(rows - 1, j + 1) * cols
      for (let i = i0; i <= i1; i++) {
        const o = (j * cols + i) * 3
        if (inDowntown(pos[o], pos[o + 2])) {
          out[o] = 0
          out[o + 1] = 1
          out[o + 2] = 0
          continue
        }
        const l = (j * cols + Math.max(0, i - 1)) * 3
        const r = (j * cols + Math.min(cols - 1, i + 1)) * 3
        const u = (up + i) * 3
        const d = (down + i) * 3
        const nx = -(pos[r + 1] - pos[l + 1]) / (pos[r] - pos[l])
        const nz = -(pos[d + 1] - pos[u + 1]) / (pos[d + 2] - pos[u + 2])
        const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz)
        out[o] = nx * inv
        out[o + 1] = inv
        out[o + 2] = nz * inv
      }
    }
  }

  /** One normal pass after every corridor in the tile has been lowered. */
  private finishTerrain(): void {
    if (!this.terrainCarved || !this.terrainAttr) return
    const { cols, rows } = this.terrainDims()
    const i0 = Math.max(0, this.carve.i0 - 1)
    const i1 = Math.min(cols - 1, this.carve.i1 + 1)
    const j0 = Math.max(0, this.carve.j0 - 1)
    const j1 = Math.min(rows - 1, this.carve.j1 + 1)
    const pos = this.terrainAttr.position
    const normals = this.terrainAttr.normal
    this.terrainNormals(pos.array as Float32Array, normals.array as Float32Array, i0, i1, j0, j1)
    // Only the rows this tile touched go back to the GPU.
    for (const attr of [pos, normals]) {
      attr.addUpdateRange(j0 * cols * 3, (j1 - j0 + 1) * cols * 3)
      attr.needsUpdate = true
    }
    this.carve = { i0: Infinity, i1: -1, j0: Infinity, j1: -1 }
    this.terrainCarved = false
  }

  /** Centerline and both edges sit on the heightfield. Lift is only a z-fight bias. */
  private groundRibbon(
    out: MeshBuilder,
    pts: { x: number; y: number; z: number }[],
    width: number,
    color: THREE.Color,
    lift: number,
  ): void {
    appendRibbon(out, pts, width, color, lift, (x, z) => this.height.sample(x, z))
  }

  /** Mature trees over the beds between the buildings, which is what makes the town look green from above. */
  private shadeTrees(left: number, near: number, side: number, fronts: Front[]): BlvdTree[] {
    const out: BlvdTree[] = []
    const step = 11
    for (let j = 0; j * step < side; j++) {
      for (let i = 0; i * step < side; i++) {
        const salt = i * 131 + j * 17 + Math.round(left)
        if (hash01(salt) > 0.45) continue
        const x = left + (i + 0.15 + hash01(salt + 5) * 0.7) * step
        const z = near + (j + 0.15 + hash01(salt + 9) * 0.7) * step
        if (!inDowntown(x, z) || openView(x, z) || this.onFreeway(x, z)) continue
        if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([dx, dz]) => (this.height.flag(x + dx, z + dz) & (F_ROAD | F_BUILDING | F_PARKING | F_WATER)) !== 0)) continue
        if ([[0, 0], [2.6, 0], [-2.6, 0], [0, 2.6], [0, -2.6]].some(([dx, dz]) => this.blockers.roofAt(x + dx, z + dz) != null)) continue
        const road = this.nearestRoad(x, z, 30)
        if (road && Math.hypot(road.x - x, road.z - z) < road.w / 2 + 4.5) continue
        // Keep the shopfronts and the pavement before them clear.
        if (fronts.some((f) => {
          const len = Math.hypot(f.x2 - f.x1, f.z2 - f.z1)
          const s = ((x - f.x1) * (f.x2 - f.x1) + (z - f.z1) * (f.z2 - f.z1)) / len
          const d = (x - f.x1) * f.nx + (z - f.z1) * f.nz
          return s > -2 && s < len + 2 && d > -1 && d < 9
        })) continue
        out.push({ x, z, kind: hash01(salt + 3) > 0.55 ? 'plane' : 'gum' })
      }
    }
    return out
  }

  /** Paving from a shopfront out to the pavement, so nothing downtown stands in bare ground. Streets are laid over it. */
  private apron(out: MeshBuilder, front: Pick<Front, 'x1' | 'z1' | 'x2' | 'z2' | 'nx' | 'nz'>, depth = 0): void {
    const len = Math.hypot(front.x2 - front.x1, front.z2 - front.z1)
    let deep = depth
    if (!deep) {
      const mx = (front.x1 + front.x2) / 2
      const mz = (front.z1 + front.z2) / 2
      const road = this.nearestRoad(mx + front.nx * 2, mz + front.nz * 2, 30)
      if (!road) return
      const away = (road.x - mx) * front.nx + (road.z - mz) * front.nz
      deep = Math.min(9, away - (coreBoulevard(this.roadName(road.x, road.z), road.x, road.z) ? 9.2 : road.w / 2 + 0.6))
      if (deep < 0.4) return
    }
    const steps = Math.max(1, Math.ceil(len / 4))
    const at = (s: number, d: number) => {
      const x = front.x1 + ((front.x2 - front.x1) * s) / steps + front.nx * d
      const z = front.z1 + ((front.z2 - front.z1) * s) / steps + front.nz * d
      return [x, this.height.sample(x, z) + 0.045, z] as const
    }
    const rows = Math.max(1, Math.ceil(deep / 4))
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < rows; j++) {
        const near = (deep * j) / rows
        const far = (deep * (j + 1)) / rows
        out.tri(...at(i, near), ...at(i, far), ...at(i + 1, near), WHITE)
        out.tri(...at(i, far), ...at(i + 1, far), ...at(i + 1, near), WHITE)
      }
    }
  }

  private *addRoads(
    group: THREE.Group,
    rows: unknown[][],
    rich: boolean,
    street: { trees: BlvdTree[]; pavers: MeshBuilder; median: { x: number; z: number }[] },
  ): Work {
    const casing = new MeshBuilder()
    const asphalt = new MeshBuilder()
    const walk = new MeshBuilder()
    const trail = new MeshBuilder()
    const paint = new MeshBuilder()
    const freewayCasing = new MeshBuilder()
    const freewayAsphalt = new MeshBuilder()
    const freewayPaint = new MeshBuilder()
    const curb = new THREE.Color(town.curb)
    const paved = new THREE.Color(town.asphalt)
    const pavedAlt = new THREE.Color(town.asphaltAlt)
    const walkColor = new THREE.Color(town.sidewalk)
    const trailColor = new THREE.Color(town.dirt)
    const white = new THREE.Color(town.laneWhite)
    const yellow = new THREE.Color(town.laneYellow)
    const named: { name: string; cls: string; pts: { x: number; y: number; z: number }[]; len: number }[] = []
    for (const raw of rows) {
      if (!Array.isArray(raw) || raw.length < 10) continue
      const cls = String(raw[0])
      const name = String(raw[1] ?? '')
      const width = Number(raw[2])
      const flags = Number(raw[3])
      let lanes = 0
      let coordAt = 4
      const laneField = Number(raw[4])
      if (Number.isFinite(laneField) && laneField >= 0 && laneField <= 12 && Math.abs(Number(raw[5])) > 30) {
        lanes = laneField
        coordAt = 5
      }
      const rawPts: { x: number; y: number; z: number }[] = []
      for (let i = coordAt; i + 2 < raw.length; i += 3) {
        rawPts.push({ x: Number(raw[i]), y: Number(raw[i + 1]), z: Number(raw[i + 2]) })
      }
      if (rawPts.length < 2 || !Number.isFinite(width)) continue
      const pts = drapePath(rawPts, (x, z) => this.height.sample(x, z), 4)
      const minorTrail = /^(path|track|footway|steps|cycleway)$/.test(cls)
      const dirtRibbon = (flags & 2) !== 0 || minorTrail
      if (dirtRibbon && pts.some((p) => this.hwyValley(p.x, p.z))) continue
      const shorePath = /lakeside nature trail|dock trail/i.test(name)
      const dirt = (flags & 2) !== 0 && !shorePath
      let sidewalk = (flags & 1) !== 0 && !dirt
      const oneway = (flags & 8) !== 0
      const big = /^(motorway|trunk|primary|secondary)/.test(cls)
      const freeway = /^(motorway|trunk)/.test(cls)
      const boulevard = [pts[0], pts[pts.length >> 1], pts[pts.length - 1]].some((p) => coreBoulevard(name, p.x, p.z))
      const salt = ((pts[0].x * 3 + pts[0].z) | 0) & 1
      const asphaltColor = salt ? pavedAlt : paved
      const moragaFour = /^moraga road$/i.test(name) && pts.some((p) => p.x > 420 && p.z < 760 && p.z > -520)
      const deerWalk = /^deer hill road$/i.test(name) && pts.some((p) => p.x < 500 && p.z < -640 && p.z > -900)
      const deerEast = /^deer hill road$/i.test(name) && pts.some((p) => p.x > 900)
      const hillCampus = /^pleasant hill road$/i.test(name) && pts.some((p) => p.x > 2100 && p.z < -1500)
      let drawWidth = width
      let laneCount = lanes > 0 ? lanes : dirt ? 0 : Math.max(1, Math.round(width / 3.3))
      if (moragaFour) {
        drawWidth = 14.6
        laneCount = 4
        sidewalk = true
      } else if (deerEast) {
        drawWidth = Math.max(width, 12.4)
        laneCount = Math.max(laneCount, 3)
        sidewalk = true
      } else if (deerWalk) {
        sidewalk = true
      } else if (hillCampus) {
        drawWidth = Math.max(width, 16.2)
        laneCount = 4
        sidewalk = true
      }
      const paired = !dirt && !freeway && cls !== 'service' && big ? this.pairSide(pts, name) : 0
      const trailWidth = dirt ? Math.max(width, cls === 'steps' ? 2.05 : 2.65) : drawWidth
      if (shorePath) {
        this.carveCorridor(pts, 3.6, 0.08)
        this.groundRibbon(asphalt, pts, 3.6, asphaltColor, 0.08)
      } else if (dirt) {
        this.carveCorridor(pts, trailWidth, 0.05)
        this.groundRibbon(trail, pts, trailWidth, trailColor, 0.05)
      } else if (paired) {
        this.dividedRoad(pts, name, paired, { walk: boulevard ? street.pavers : walk, soil: walk, casing, asphalt, paint }, { asphalt: asphaltColor, walk: boulevard ? WHITE : walkColor, curb, white }, boulevard ? street : null)
      } else if (freeway) {
        this.carveCorridor(pts, width + 1.15, 0.05)
        this.groundRibbon(freewayCasing, pts, width + 1.15, curb, 0.05)
        this.groundRibbon(freewayAsphalt, pts, width, asphaltColor, 0.1)
        this.lanePaint(freewayPaint, pts, width, laneCount, oneway || big, white, yellow)
      } else {
        const outer = sidewalk ? drawWidth + 3.4 : drawWidth + 0.85
        this.carveCorridor(pts, outer, sidewalk ? 0.04 : 0.065)
        // Brick underfoot on the streets round the plaza too.
        const bricked = sidewalk && inPaved(pts[pts.length >> 1].x, pts[pts.length >> 1].z)
        // Strips along each side. One wide ribbon under the road rises through the asphalt wherever the ground dips.
        for (const side of [-1, 1]) {
          if (sidewalk) this.offsetRibbon(bricked ? street.pavers : walk, pts, 1.9, bricked ? WHITE : walkColor, 0.04, side * (drawWidth / 2 + 0.75))
          this.offsetRibbon(casing, pts, 0.6, curb, 0.065, side * (drawWidth / 2 + 0.125))
        }
        this.groundRibbon(asphalt, pts, drawWidth, asphaltColor, 0.1)
        if (cls !== 'service' && drawWidth >= 3.2) {
          for (const run of this.betweenJunctions(pts, name, 1.4)) this.lanePaint(paint, run, drawWidth, laneCount, oneway, white, yellow)
        }
        if (/^school street$/i.test(name)) {
          const lot = this.shiftLine(pts, drawWidth * 0.5 + 2.8)
          this.carveCorridor(lot, 3.05, 0.08)
          this.groundRibbon(asphalt, lot, 3.05, asphaltColor, 0.08)
        }
      }
      if (name.length > 2) {
        let len = 0
        for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z)
        named.push({ name, cls, pts, len })
      }
      yield
    }
    this.addMesh(group, walk, this.walkMat, false, true)
    this.addMesh(group, street.pavers, this.paverMat, false, true)
    this.addMesh(group, casing, this.walkMat, false, true)
    this.addMesh(group, asphalt, this.roadMat, false, true)
    this.addMesh(group, trail, this.trailMat, false, true)
    this.addMesh(group, paint, this.lineMat, false)
    const belt = new THREE.Group()
    belt.name = 'freeway-era'
    this.addMesh(belt, freewayCasing, this.walkMat, false)
    this.addMesh(belt, freewayAsphalt, this.roadMat, false)
    this.addMesh(belt, freewayPaint, this.lineMat, false)
    if (belt.children.length > 0) {
      group.add(belt)
      this.tagSpan(belt, 1957, null)
    }
    named.sort((a, b) => b.len - a.len)
    const painted: { name: string; x: number; z: number }[] = []
    for (const road of named) {
      const minor = /^(service|footway|path|track|steps|cycleway)$/.test(road.cls)
      if (road.cls === 'service' || minor) continue
      if (!rich && !/^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)/.test(road.cls)) continue
      this.paintStreetNames(group, road.name, road.pts, road.cls, painted)
      yield
    }
    this.finishTerrain()
  }

  /** Repeat the painted name along the roadway so a high camera still has one in frame. */
  private paintStreetNames(
    group: THREE.Group,
    name: string,
    pts: { x: number; y: number; z: number }[],
    cls: string,
    painted: { name: string; x: number; z: number }[],
  ): void {
    const step = 56
    let acc = 0
    let next = 18
    let dropped = 0
    const place = (x: number, z: number, y: number, dx: number, dz: number) => {
      if (painted.some((p) => p.name === name && Math.hypot(p.x - x, p.z - z) < 42)) return
      let px = x
      let pz = z
      if (coreBoulevard(name, x, z)) {
        const span = Math.hypot(dx, dz) || 1
        px += (-dz / span) * 3.6
        pz += (dx / span) * 3.6
      }
      const decal = this.addStreetName(group, name, px, pz, px + dx, pz + dz, y)
      if (/^(motorway|trunk)/.test(cls)) this.tagSpan(decal, 1957, null)
      painted.push({ name, x: px, z: pz })
      dropped += 1
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const seg = Math.hypot(dx, dz)
      if (seg < 0.4) continue
      while (acc + seg >= next) {
        const t = (next - acc) / seg
        place(a.x + dx * t, a.z + dz * t, a.y + (b.y - a.y) * t, dx, dz)
        next += step
      }
      acc += seg
    }
    if (dropped === 0 && pts.length >= 2) {
      const i = Math.min(pts.length - 1, Math.floor(pts.length / 2))
      const a = pts[Math.max(0, i - 1)]
      const b = pts[i]
      place(b.x, b.z, b.y, b.x - a.x, b.z - a.z)
    }
  }

  private shiftLine(pts: { x: number; y: number; z: number }[], offset: number): { x: number; y: number; z: number }[] {
    return pts.map((p, i) => {
      const prev = pts[Math.max(0, i - 1)]
      const next = pts[Math.min(pts.length - 1, i + 1)]
      let dx = next.x - prev.x
      let dz = next.z - prev.z
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
      const x = p.x - dz * offset
      const z = p.z + dx * offset
      return { x, y: this.height.sample(x, z), z }
    })
  }

  /** Planes down the median, sweetgums on the pavers, pears at the grey crossings [S, SIMP]. */
  /** Which side the other carriageway is on, -1 or 1, when most of this road has one. */
  private pairSide(pts: { x: number; y: number; z: number }[], name: string): number {
    let votes = 0
    for (let i = 0; i < pts.length; i++) {
      const [dx, dz] = heading(pts, i)
      votes += Math.sign(this.sibling(pts[i].x, pts[i].z, dx, dz, name))
    }
    return Math.abs(votes) > pts.length * 0.55 ? Math.sign(votes) : 0
  }

  /**
   * One direction of a divided street: two lanes, parking at the outer curb, a sidewalk, and
   * this side's half of the planted median. The other carriageway draws the rest.
   */
  private dividedRoad(
    pts: { x: number; y: number; z: number }[],
    name: string,
    inward: number,
    out: { walk: MeshBuilder; soil: MeshBuilder; casing: MeshBuilder; asphalt: MeshBuilder; paint: MeshBuilder },
    colors: { asphalt: THREE.Color; walk: THREE.Color; curb: THREE.Color; white: THREE.Color },
    planted: { trees: BlvdTree[]; median: { x: number; z: number }[] } | null,
  ): void {
    const inner = 3.35
    const outer = 5.65
    const mid = (outer - inner) / 2
    this.carveCorridor(this.shiftLine(pts, -inward * 2.2), 16.5, 0.04)
    this.groundRibbon(out.walk, this.shiftLine(pts, -inward * (outer + 2)), 4, colors.walk, 0.05)
    this.groundRibbon(out.casing, this.shiftLine(pts, -inward * mid), inner + outer + 0.5, colors.curb, 0.075)
    this.groundRibbon(out.asphalt, this.shiftLine(pts, -inward * mid), inner + outer, colors.asphalt, 0.1)
    const bed = new THREE.Color(planted ? 0x6a5540 : 0x76804f)
    let carry = 5
    for (const run of this.betweenJunctions(pts, name, 3.2)) {
      this.offsetRibbon(out.paint, run, 0.12, colors.white, 0.16, inward * (inner - 0.25))
      this.offsetRibbon(out.paint, run, 0.12, colors.white, 0.16, -inward * (inner + 0.05))
      this.dashes(out.paint, run, colors.white, 0)
      // Parking bays along the outer curb.
      for (let i = 1; i < run.length; i += 2) {
        const [dx, dz] = heading(run, i)
        const at = (o: number, s: number) => ({ x: run[i].x - dz * o + dx * s, z: run[i].z + dx * o + dz * s })
        const a = at(-inward * (inner + 0.05), -0.05)
        const b = at(-inward * (outer - 0.1), -0.05)
        const y = this.height.sample(a.x, a.z) + 0.16
        const y2 = this.height.sample(b.x, b.z) + 0.16
        out.paint.tri(a.x, y, a.z, b.x, y2, b.z, a.x + dx * 0.1, y, a.z + dz * 0.1, colors.white)
        out.paint.tri(b.x, y2, b.z, b.x + dx * 0.1, y2, b.z + dz * 0.1, a.x + dx * 0.1, y, a.z + dz * 0.1, colors.white)
      }
      const rim: { x: number; y: number; z: number }[] = []
      const heart: { x: number; y: number; z: number }[] = []
      const flush = () => {
        if (rim.length > 1) {
          this.band(out.soil, rim, heart, bed, 0.085)
          this.groundRibbon(out.casing, rim, 0.3, colors.curb, 0.12)
        }
        rim.length = 0
        heart.length = 0
      }
      for (let i = 0; i < run.length; i++) {
        const [dx, dz] = heading(run, i)
        const gap = this.sibling(run[i].x, run[i].z, dx, dz, name)
        if (Math.sign(gap) !== inward || Math.abs(gap) / 2 < inner + 0.45) {
          flush()
          continue
        }
        rim.push({ x: run[i].x - dz * inward * (inner + 0.15), y: 0, z: run[i].z + dx * inward * (inner + 0.15) })
        heart.push({ x: run[i].x - (dz * gap) / 2, y: 0, z: run[i].z + (dx * gap) / 2 })
      }
      flush()
      if (!planted) continue
      for (let i = 1; i < run.length; i++) {
        const [dx, dz] = heading(run, i)
        const p = run[i]
        const gap = this.sibling(p.x, p.z, dx, dz, name)
        // The two halves share a median, so only the northern one plants it.
        if (!gap || dx * gap <= 0) continue
        const half = Math.abs(gap) / 2 - inner - 0.55
        if (half < 0.15) continue
        const step = Math.hypot(p.x - run[i - 1].x, p.z - run[i - 1].z)
        for (let d = 0; d < step; d += 1.25) {
          const k = planted.median.length
          const off = gap / 2 + (hash01(k * 13) - 0.5) * 2 * half
          planted.median.push({ x: p.x - dx * d - dz * off, z: p.z - dz * d + dx * off })
        }
      }
      for (let i = 1; i < run.length; i++) {
        const [dx, dz] = heading(run, i)
        const step = Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z)
        carry -= step
        if (carry > 0) continue
        carry += 15
        const { trees } = planted
        const p = run[i]
        const side = -inward * (outer + 1.1)
        const x = p.x - dz * side
        const z = p.z + dx * side
        if (!openView(x, z)) trees.push({ x, z, kind: greyIntersection(x, z) ? 'pear' : 'gum' })
        // The two halves share a median, so only the northern one plants it.
        const gap = this.sibling(p.x, p.z, dx, dz, name)
        if (gap && Math.abs(gap) / 2 > inner + 0.8 && dx * gap > 0 && !openView(p.x - (dz * gap) / 2, p.z + (dx * gap) / 2)) trees.push({ x: p.x - (dz * gap) / 2, z: p.z + (dx * gap) / 2, kind: 'plane' })
      }
    }
  }

  /** Ground between two lines with matching points. */
  private band(out: MeshBuilder, a: { x: number; z: number }[], b: { x: number; z: number }[], color: THREE.Color, lift: number): void {
    const y = (p: { x: number; z: number }) => this.height.sample(p.x, p.z) + lift
    for (let i = 1; i < a.length; i++) {
      const [p, q, r, s] = [a[i - 1], b[i - 1], a[i], b[i]]
      out.tri(p.x, y(p), p.z, q.x, y(q), q.z, r.x, y(r), r.z, color)
      out.tri(q.x, y(q), q.z, s.x, y(s), s.z, r.x, y(r), r.z, color)
    }
  }

  /** Bold lane paint: white edges, yellow center, white dividers from the lane count. */
  private lanePaint(
    paint: MeshBuilder,
    pts: { x: number; y: number; z: number }[],
    width: number,
    lanes: number,
    oneway: boolean,
    white: THREE.Color,
    yellow: THREE.Color,
  ): void {
    const edge = Math.max(0.55, width * 0.5 - 0.28)
    this.offsetRibbon(paint, pts, 0.16, white, 0.16, edge)
    this.offsetRibbon(paint, pts, 0.16, white, 0.16, -edge)
    const count = Math.max(1, lanes)
    if (count >= 2 && !oneway) {
      this.offsetRibbon(paint, pts, 0.14, yellow, 0.17, 0.16)
      this.offsetRibbon(paint, pts, 0.14, yellow, 0.17, -0.16)
    } else if (count >= 2) {
      this.dashes(paint, pts, white, 0)
    }
    if (count >= 3) {
      const span = width * 0.5 - 0.7
      for (let lane = 1; lane < count; lane++) {
        const off = -span + (span * 2 * lane) / count
        if (Math.abs(off) < 0.35) continue
        this.dashes(paint, pts, white, off)
      }
    }
  }

  private offsetRibbon(
    builder: MeshBuilder,
    pts: { x: number; y: number; z: number }[],
    width: number,
    color: THREE.Color,
    lift: number,
    offset: number,
  ): void {
    const ground = (x: number, z: number) => this.height.sample(x, z)
    if (Math.abs(offset) < 0.02) {
      appendRibbon(builder, pts, width, color, lift, ground)
      return
    }
    const shifted = pts.map((p, i) => {
      const prev = pts[Math.max(0, i - 1)]
      const next = pts[Math.min(pts.length - 1, i + 1)]
      let dx = next.x - prev.x
      let dz = next.z - prev.z
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
      const x = p.x + -dz * offset
      const z = p.z + dx * offset
      return { x, y: ground(x, z), z }
    })
    appendRibbon(builder, shifted, width, color, lift, ground)
  }

  private addStreetName(group: THREE.Group, name: string, x: number, z: number, bx: number, bz: number, y: number): THREE.Mesh {
    const dx = bx - x
    const dz = bz - z
    const h = 4.3
    const geo = new THREE.PlaneGeometry(h * (1024 / 160), h)
    const mat = new MeshBasicNodeMaterial({
      map: streetNameTexture(name),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -12,
      polygonOffsetUnits: -12,
      opacity: 0,
    })
    mat.opacityNode = this.streetFade
    mat.transparent = true
    mat.depthWrite = false
    const span = Math.hypot(dx, dz) || 1
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(x, y + 0.58, z)
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    mesh.userData.unique = true
    mesh.userData.along = { x: dx / span, z: dz / span }
    mesh.renderOrder = 6
    group.add(mesh)
    this.streetNames.push(mesh)
    return mesh
  }

  /** Tops of the letters point up the screen, on the camera-facing side of the road. */
  orientStreetNames(camera: THREE.Camera): void {
    const ground = this.height.sample(camera.position.x, camera.position.z)
    const agl = camera.position.y - ground
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const down = Math.max(0, -forward.y)
    // Half-size names stay for the overhead view and drop out once the camera is down at the street.
    const aloft = THREE.MathUtils.smoothstep(agl, 34, 72)
    const overview = THREE.MathUtils.smoothstep(down, 0.4, 0.66)
    const fade = aloft * overview
    this.streetFade.value = fade
    const hidden = fade <= 0.001
    const screenRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
    const screenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    const normal = new THREE.Vector3(0, 1, 0)
    const score = (tx: number, tz: number, ux: number, uz: number) =>
      ux * screenUp.x + uz * screenUp.z + 0.45 * (tx * screenRight.x + tz * screenRight.z)
    for (const mesh of this.streetNames) {
      const mat = mesh.material as THREE.Material
      mat.opacity = fade
      mesh.visible = !hidden
      if (hidden) {
        mesh.matrix.makeScale(0, 0, 0)
        continue
      }
      const along = mesh.userData.along as { x: number; z: number }
      let tx = along.x
      let tz = along.z
      let ux = tz
      let uz = -tx
      if (score(-tx, -tz, -ux, -uz) > score(tx, tz, ux, uz)) {
        tx = -tx
        tz = -tz
        ux = -ux
        uz = -uz
      }
      right.set(tx, 0, tz)
      up.set(ux, 0, uz)
      mesh.matrix.makeBasis(right, up, normal)
      mesh.matrix.setPosition(mesh.position.x, mesh.position.y, mesh.position.z)
    }
  }

  private dashes(builder: MeshBuilder, pts: { x: number; y: number; z: number }[], color: THREE.Color, offset = 0): void {
    const dash = 3
    const gap = 6
    let carry = 0
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < 0.3) continue
      const ux = dx / len
      const uz = dz / len
      const rx = -uz
      const rz = ux
      let d = carry
      while (d < len) {
        const t0 = d
        const t1 = Math.min(len, d + dash)
        if (t1 - t0 > 0.45) {
          const c0x = a.x + ux * t0 + rx * offset
          const c0z = a.z + uz * t0 + rz * offset
          const c1x = a.x + ux * t1 + rx * offset
          const c1z = a.z + uz * t1 + rz * offset
          const y0 = this.height.sample(c0x, c0z) + 0.2
          const y1 = this.height.sample(c1x, c1z) + 0.2
          const hw = 0.06
          builder.tri(c0x - rx * hw, y0, c0z - rz * hw, c0x + rx * hw, y0, c0z + rz * hw, c1x - rx * hw, y1, c1z - rz * hw, color)
          builder.tri(c0x + rx * hw, y0, c0z + rz * hw, c1x + rx * hw, y1, c1z + rz * hw, c1x - rx * hw, y1, c1z - rz * hw, color)
        }
        d += dash + gap
      }
      carry = Math.max(0, d - len)
    }
  }

  private addLanduse(group: THREE.Group, rows: unknown[][]): void {
    const pads = new MeshBuilder()
    const color = new THREE.Color(0x5f7d38)
    for (const raw of rows) {
      if (!Array.isArray(raw) || raw.length < 8) continue
      if (String(raw[0]) !== 'park') continue
      const poly: number[] = []
      for (let i = 2; i < raw.length; i++) poly.push(Number(raw[i]))
      const contour: THREE.Vector2[] = []
      for (let i = 0; i < poly.length; i += 2) contour.push(new THREE.Vector2(poly[i], poly[i + 1]))
      let faces: number[][] = []
      try {
        faces = THREE.ShapeUtils.triangulateShape(contour, [])
      } catch {
        faces = []
      }
      for (const face of faces) {
        const pts = face.map((idx) => {
          const x = poly[idx * 2]
          const z = poly[idx * 2 + 1]
          return { x, y: this.height.sample(x, z) + 0.03, z }
        })
        if (pts.length < 3) continue
        pads.tri(pts[0].x, pts[0].y, pts[0].z, pts[1].x, pts[1].y, pts[1].z, pts[2].x, pts[2].y, pts[2].z, color)
      }
    }
    this.addMesh(group, pads, this.skinMats.turf, false, true)
  }

  /** Continental crosswalks: bars along the lane, from curb to curb. */
  private addCrossings(group: THREE.Group, rows: number[][]): void {
    const stripe = new MeshBuilder()
    const white = new THREE.Color(town.crosswalk)
    for (const cross of rows) {
      if (cross.length < 3) continue
      const [x, z, ang] = cross
      const fx = Math.sin(ang)
      const fz = -Math.cos(ang)
      const rx = Math.cos(ang)
      const rz = Math.sin(ang)
      const half = Math.min(8, (this.nearestRoad(x, z, 12)?.w ?? 9) * 0.5) - 0.35
      const count = Math.max(3, Math.floor((half * 2) / 1.15))
      const at = (across: number, along: number) => {
        const px = x + rx * across + fx * along
        const pz = z + rz * across + fz * along
        return [px, this.height.sample(px, pz) + 0.17, pz] as const
      }
      for (let k = 0; k < count; k++) {
        const c = -half + ((k + 0.5) * half * 2) / count
        const a = at(c - 0.26, -1.5)
        const b = at(c + 0.26, -1.5)
        const d = at(c - 0.26, 1.5)
        const e = at(c + 0.26, 1.5)
        stripe.tri(...a, ...b, ...d, white)
        stripe.tri(...b, ...e, ...d, white)
      }
    }
    this.addMesh(group, stripe, this.lineMat, false)
  }

  private addLabels(group: THREE.Group, data: VectorTile, rich: boolean, signs: SignBoard, fronts: Front[]): void {
    const seen = new Set<string>()
    const pois = (data.poi ?? []).filter((raw) => Array.isArray(raw) && raw.length >= 4)
    const ranked = pois
      .map((raw) => ({ n: String(raw[0]), k: String(raw[1]), x: Number(raw[2]), z: Number(raw[3]) }))
      .filter((p) => p.n.length > 1 && !/^\d+$/.test(p.n.trim()))
      .sort((a, b) => (a.k === 'place' ? -1 : 0) - (b.k === 'place' ? -1 : 0))
    for (const poi of ranked) {
      const id = poi.n.toLowerCase()
      if (seen.has(id)) continue
      seen.add(id)
      const station = this.bartAt()
      const nearStation = Math.hypot(poi.x - station.x, poi.z - station.z) < 75
      if (inDowntown(poi.x, poi.z)) {
        // These have their own lettering.
        if (/park theater|lafayette library|community hall|^postino$|^sideboard$/i.test(poi.n)) continue
        signs.add(poi.n, poi.x, poi.z, fronts, this.height.sample(poi.x, poi.z), this.nearestRoad(poi.x, poi.z))
        continue
      }
      if (poi.k === 'place') {
        const label = this.addLabel(group, poi.n, poi.x, poi.z, 'place')
        if (nearStation) this.tagSpan(label, 1973, null)
        continue
      }
      if (!rich) continue
      if (seen.size > 36) continue
      const accent = poiAccent(poi.k)
      const landmark = /station|park|civic|worship|townhall|library/.test(poi.k) || poi.n.length > 18
      const label = this.addLabel(group, poi.n, poi.x, poi.z, 'poi', accent)
      const pin = this.addPin(group, poi.x, poi.z, accent, landmark)
      if (nearStation) {
        this.tagSpan(label, 1973, null)
        this.tagSpan(pin, 1973, null)
      }
    }
  }

  /** Shops the map leaves out, on whichever fronts of this tile are closest. */
  private addTenants(group: THREE.Group, signs: SignBoard, fronts: Front[]): void {
    const { x: cx, z: cz } = group.userData.center as { x: number; z: number }
    const half = this.tileset.tileMeters / 2
    for (const [name, x, z] of TENANTS) {
      if (Math.abs(x - cx) > half || Math.abs(z - cz) > half) continue
      signs.add(name, x, z, fronts, this.height.sample(x, z), this.nearestRoad(x, z))
    }
  }

  private addLabel(group: THREE.Group, text: string, x: number, z: number, kind: 'street' | 'poi' | 'place', accent = ''): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({ map: pillTexture(text, accent), transparent: true, depthWrite: false })
    const sprite = new THREE.Sprite(mat)
    const lift = kind === 'place' ? 36 : kind === 'poi' ? 18 : 13
    sprite.position.set(x, this.height.sample(x, z) + lift, z)
    const w = kind === 'place' ? 42 : Math.min(40, 12 + text.length * 0.95)
    sprite.scale.set(w, kind === 'place' ? 9.2 : 5.4, 1)
    sprite.center.set(0.5, 0)
    sprite.renderOrder = 20
    mat.depthTest = false
    sprite.userData.label = kind
    group.add(sprite)
    this.labels.push(sprite)
    return sprite
  }

  /** A small blade sign on the street side, readable looking along the boulevard. */

  private addPin(group: THREE.Group, x: number, z: number, accent: string, landmark = false): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({
      map: badgeTexture(accent, landmark),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    })
    const sprite = new THREE.Sprite(mat)
    const size = landmark ? 2.15 : 1.2
    sprite.position.set(x, this.height.sample(x, z) + (landmark ? 3.1 : 2.3), z)
    sprite.scale.set(size, size, 1)
    sprite.center.set(0.5, 0)
    sprite.renderOrder = 18
    sprite.userData.label = landmark ? 'place' : 'pin'
    sprite.userData.base = size
    sprite.userData.landmark = landmark
    group.add(sprite)
    this.labels.push(sprite)
    return sprite
  }

  private roofOf(poly: number[], height: number): number {
    let maxY = -Infinity
    const n = poly.length / 2
    for (let i = 0; i < n; i++) {
      const y = this.height.sample(poly[i * 2], poly[i * 2 + 1])
      if (y > maxY) maxY = y
    }
    return maxY + height
  }

  private extrude(
    poly: number[],
    height: number,
    kind: string,
    walls: MeshBuilder,
    roofs: MeshBuilder,
    rich: boolean,
    roofShape = '',
    wallHex: number | null = null,
    roofHex: number | null = null,
    look: Look | null = null,
  ): void {
    const n = poly.length / 2
    const contour: THREE.Vector2[] = []
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2]
      const z = poly[i * 2 + 1]
      contour.push(new THREE.Vector2(x, z))
      const y = this.height.sample(x, z)
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    const y0 = minY - 0.2
    const y1 = maxY + height
    const yTop = rich ? y1 + 0.42 : y1
    const salt = (poly[0] * 10 + poly[1] * 3) | 0
    let cx = 0
    let cz = 0
    for (let i = 0; i < n; i++) {
      cx += poly[i * 2]
      cz += poly[i * 2 + 1]
    }
    cx /= n
    cz /= n
    const custom = look ? null : this.shopWall(cx, cz)
    const picked = look?.wall ?? custom ?? wallHex ?? (rich && (kind === 'c' || kind === 's') ? 0xfff3e4 : town.paper[((salt % town.paper.length) + town.paper.length) % town.paper.length])
    // Downtown paint is chosen by hand. The rest is held back so no map tag turns a wall neon.
    const wallColor = look ? new THREE.Color(picked) : tint(picked, salt)
    const pitched = Boolean(roofShape) && roofShape !== 'flat'
    const roofColor = tint(roofHex ?? (pitched ? town.roof : town.roofAlt), salt + 2)
    const aoColor = (look ? new THREE.Color(look.base) : wallColor).clone().multiplyScalar(look ? 0.95 : 0.86)
    const cornerColor = wallColor.clone().multiplyScalar(0.9)
    let faces: number[][] = []
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, [])
    } catch {
      faces = []
    }
    for (const face of faces) {
      const pts = face.map((idx) => ({ x: poly[idx * 2], z: poly[idx * 2 + 1] }))
      if (pts.length < 3) continue
      roofs.tri(pts[0].x, y1, pts[0].z, pts[1].x, y1, pts[1].z, pts[2].x, y1, pts[2].z, roofColor)
    }
    if (roofShape === 'none') {
      // Something else has roofed it.
    } else if (roofShape && roofShape !== 'flat') this.raiseRoof(roofs, poly, y1, cx, cz, roofShape, roofColor)
    else this.dressRoof(roofs, poly, y1, cx, cz, roofColor, salt)
    let u = 0
    for (let i = 0; i < n; i++) {
      const x1 = poly[i * 2]
      const z1 = poly[i * 2 + 1]
      const x2 = poly[((i + 1) % n) * 2]
      const z2 = poly[((i + 1) % n) * 2 + 1]
      const len = Math.hypot(x2 - x1, z2 - z1)
      if (len < 0.15) continue
      const u2 = u + len / 3.2
      const contact = wallColor.clone().multiplyScalar(0.72)
      const contactTop = Math.min(y0 + 0.45, yTop - 0.3)
      const aoTop = look ? Math.min(Math.max(contactTop, y0 + 3.2), yTop - 0.35) : contactTop
      const vContact = (contactTop - y0) / 3.2
      const vAo = (aoTop - y0) / 3.2
      const vTop = (yTop - y0) / 3.2
      const inset = Math.min(0.55, len * 0.22)
      const ux = (x2 - x1) / len
      const uz = (z2 - z1) / len
      const ix1 = x1 + ux * inset
      const iz1 = z1 + uz * inset
      const ix2 = x2 - ux * inset
      const iz2 = z2 - uz * inset
      const paintWall = (xa: number, za: number, xb: number, zb: number, ua: number, ub: number, color: THREE.Color) => {
        walls.tri(xa, y0, za, xa, contactTop, za, xb, y0, zb, contact, [ua, 0, ua, vContact, ub, 0])
        walls.tri(xa, contactTop, za, xb, contactTop, zb, xb, y0, zb, contact, [ua, vContact, ub, vContact, ub, 0])
        if (aoTop - contactTop > 0.15) {
          walls.tri(xa, contactTop, za, xa, aoTop, za, xb, contactTop, zb, aoColor, [ua, vContact, ua, vAo, ub, vContact])
          walls.tri(xa, aoTop, za, xb, aoTop, zb, xb, contactTop, zb, aoColor, [ua, vAo, ub, vAo, ub, vContact])
        }
        walls.tri(xa, aoTop, za, xa, yTop, za, xb, aoTop, zb, color, [ua, vAo, ua, vTop, ub, vAo])
        walls.tri(xa, yTop, za, xb, yTop, zb, xb, aoTop, zb, color, [ua, vTop, ub, vTop, ub, vAo])
      }
      paintWall(x1, z1, ix1, iz1, u, u + inset / 3.2, cornerColor)
      paintWall(ix1, iz1, ix2, iz2, u + inset / 3.2, u2 - inset / 3.2, wallColor)
      paintWall(ix2, iz2, x2, z2, u2 - inset / 3.2, u2, cornerColor)
      u = u2
    }
  }

  /** Parapet, a low ridge, and a roof box so a flat top is not a blank slab. */
  private dressRoof(roofs: MeshBuilder, poly: number[], y1: number, cx: number, cz: number, color: THREE.Color, salt: number): void {
    const n = poly.length / 2
    if (n < 3) return
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2]
      const z = poly[i * 2 + 1]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
    const spanX = maxX - minX
    const spanZ = maxZ - minZ
    const span = Math.max(spanX, spanZ)
    if (span < 2.4) return
    const lip = color.clone().multiplyScalar(0.86)
    const chamfer = 0.1
    for (let i = 0; i < n; i++) {
      const x1 = poly[i * 2]
      const z1 = poly[i * 2 + 1]
      const x2 = poly[((i + 1) % n) * 2]
      const z2 = poly[((i + 1) % n) * 2 + 1]
      if (Math.hypot(x2 - x1, z2 - z1) < 0.35) continue
      const mx = (x1 + x2) / 2
      const mz = (z1 + z2) / 2
      let px = -(z2 - z1)
      let pz = x2 - x1
      if (px * (cx - mx) + pz * (cz - mz) < 0) {
        px = -px
        pz = -pz
      }
      const plen = Math.hypot(px, pz) || 1
      px = (px / plen) * chamfer
      pz = (pz / plen) * chamfer
      roofs.tri(x1, y1, z1, x2, y1, z2, x1 + px, y1 + chamfer, z1 + pz, lip)
      roofs.tri(x2, y1, z2, x2 + px, y1 + chamfer, z2 + pz, x1 + px, y1 + chamfer, z1 + pz, lip)
    }
    const alongX = spanX >= spanZ
    const ridge = color.clone().multiplyScalar(0.72)
    const rise = Math.min(1.05, Math.max(0.32, span * 0.07))
    const ax = alongX ? minX + spanX * 0.2 : cx
    const az = alongX ? cz : minZ + spanZ * 0.2
    const bx = alongX ? maxX - spanX * 0.2 : cx
    const bz = alongX ? cz : maxZ - spanZ * 0.2
    const px = alongX ? 0 : spanX * 0.14
    const pz = alongX ? spanZ * 0.14 : 0
    roofs.tri(ax - px, y1 + 0.08, az - pz, bx - px, y1 + 0.08, bz - pz, ax, y1 + rise, az, ridge)
    roofs.tri(bx - px, y1 + 0.08, bz - pz, bx, y1 + rise, bz, ax, y1 + rise, az, ridge)
    const shade = ridge.clone().multiplyScalar(0.86)
    roofs.tri(ax + px, y1 + 0.08, az + pz, ax, y1 + rise, az, bx + px, y1 + 0.08, bz + pz, shade)
    roofs.tri(bx + px, y1 + 0.08, bz + pz, ax, y1 + rise, az, bx, y1 + rise, bz, shade)
    if (span > 7.5) {
      const hx = cx + (hash01(salt) - 0.5) * Math.min(5.5, span * 0.18)
      const hz = cz + (hash01(salt + 4) - 0.5) * Math.min(5.5, span * 0.18)
      this.roofBox(roofs, hx, y1 + 0.5, hz, 1.55, 0.4, 1.1, color.clone().multiplyScalar(0.7))
    }
  }

  /** Air handlers and a hatch, standing on a flat shop roof. */
  private roofPlant(roofs: MeshBuilder, poly: number[], y: number): void {
    const n = poly.length / 2
    const salt = (poly[0] * 7 + poly[1]) | 0
    const color = new THREE.Color(0x9b9c99)
    const xs = poly.filter((_, i) => i % 2 === 0)
    const zs = poly.filter((_, i) => i % 2 === 1)
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    const count = Math.min(7, Math.floor(((x1 - x0) * (z1 - z0)) / 170))
    for (let i = 0; i < count; i++) {
      const x = x0 + (x1 - x0) * (0.2 + hash01(salt + i * 7) * 0.6)
      const z = z0 + (z1 - z0) * (0.2 + hash01(salt + i * 13) * 0.6)
      const inside = [[-2, -2], [2, -2], [2, 2], [-2, 2]].every(([dx, dz]) => pointInPoly(x + dx, z + dz, poly))
      if (n < 3 || !inside) continue
      this.roofBox(roofs, x, y - 0.42, z, 1.6 + hash01(salt + i) * 1.2, 1 + hash01(salt + i * 3) * 0.5, 1.4, color)
    }
  }

  private roofBox(roofs: MeshBuilder, x: number, y: number, z: number, w: number, h: number, d: number, color: THREE.Color): void {
    const x0 = x - w / 2
    const x1 = x + w / 2
    const y0 = y
    const y1 = y + h
    const z0 = z - d / 2
    const z1 = z + d / 2
    const side = color.clone().multiplyScalar(0.82)
    roofs.tri(x0, y1, z0, x1, y1, z0, x0, y1, z1, color)
    roofs.tri(x1, y1, z0, x1, y1, z1, x0, y1, z1, color)
    roofs.tri(x0, y0, z0, x1, y0, z0, x0, y1, z0, side)
    roofs.tri(x1, y0, z0, x1, y1, z0, x0, y1, z0, side)
    roofs.tri(x0, y0, z1, x0, y1, z1, x1, y0, z1, side)
    roofs.tri(x1, y0, z1, x0, y1, z1, x1, y1, z1, side)
    roofs.tri(x0, y0, z0, x0, y1, z0, x0, y0, z1, side)
    roofs.tri(x0, y1, z0, x0, y1, z1, x0, y0, z1, side)
    roofs.tri(x1, y0, z0, x1, y0, z1, x1, y1, z0, side)
    roofs.tri(x1, y0, z1, x1, y1, z1, x1, y1, z0, side)
  }

  /** A toy roof only when OSM recorded a shape. Missing tags stay flat. */
  private raiseRoof(roofs: MeshBuilder, poly: number[], y1: number, cx: number, cz: number, shape: string, color: THREE.Color): void {
    const n = poly.length / 2
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2]
      const z = poly[i * 2 + 1]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
    const span = Math.min(maxX - minX, maxZ - minZ)
    const rise = Math.min(3.2, Math.max(1.2, span * 0.32))
    const peakY = y1 + rise
    const alongX = maxX - minX >= maxZ - minZ
    const peaked = shape === 'pyramidal' || shape === 'dome' || shape === 'round'
    const hip = shape === 'hip'
    const inset = peaked ? 0 : hip ? 0.34 : 0.08
    const ax = peaked ? cx : alongX ? minX + (maxX - minX) * inset : cx
    const az = peaked ? cz : alongX ? cz : minZ + (maxZ - minZ) * inset
    const bx = peaked ? cx : alongX ? maxX - (maxX - minX) * inset : cx
    const bz = peaked ? cz : alongX ? cz : maxZ - (maxZ - minZ) * inset
    const shade = color.clone().multiplyScalar(0.78)
    for (let i = 0; i < n; i++) {
      const x1 = poly[i * 2]
      const z1 = poly[i * 2 + 1]
      const x2 = poly[((i + 1) % n) * 2]
      const z2 = poly[((i + 1) % n) * 2 + 1]
      const face = i % 2 === 0 ? color : shade
      const ex = Math.abs(x2 - x1)
      const ez = Math.abs(z2 - z1)
      const end = !peaked && !hip && (alongX ? ez > ex : ex > ez)
      if (peaked || shape === 'skillion') {
        const py = shape === 'skillion' ? y1 + rise * 0.65 : peakY
        const px = shape === 'skillion' ? cx + (maxX - minX) * 0.15 : cx
        const pz = shape === 'skillion' ? cz : cz
        roofs.tri(x1, y1, z1, x2, y1, z2, px, py, pz, face)
      } else if (end) {
        const midX = (x1 + x2) / 2
        const midZ = (z1 + z2) / 2
        const useB = Math.hypot(midX - bx, midZ - bz) < Math.hypot(midX - ax, midZ - az)
        roofs.tri(x1, y1, z1, x2, y1, z2, useB ? bx : ax, peakY, useB ? bz : az, shade)
      } else {
        roofs.tri(x1, y1, z1, x2, y1, z2, ax, peakY, az, face)
        roofs.tri(x2, y1, z2, bx, peakY, bz, ax, peakY, az, shade)
      }
    }
  }

  /** A few round live oaks on each open slope. No cone shrubs. */
  private *addHillCover(): Work {
    const group = new THREE.Group()
    group.name = 'hill-cover'
    const h = this.height
    const oaks: Oak[] = []
    const keep = (x: number, z: number, n: number, roadPad: number, scale = 1) => {
      if (oaks.length >= 700) return
      if (inDowntown(x, z) || this.onFreeway(x, z)) return
      if (!h.inBounds(x, z, 4)) return
      const f = h.flag(x, z)
      if (f & (F_ROAD | F_WATER | F_BUILDING | F_PARKING)) return
      const road = this.nearestRoad(x, z, 16)
      if (road && Math.hypot(road.x - x, road.z - z) < road.w * 0.5 + roadPad) return
      oaks.push({ x, z, n, s: scale })
    }
    // The station bowl first, so the cap is not spent on the north rises the drone barely sees.
    const sow = (x0: number, x1: number, z0: number, z1: number, lo: number, hi: number, cap: number, skip: number, scale: number) => {
      for (let j = 4; j < h.rows - 4 && oaks.length < cap; j += 5) {
        for (let i = 4; i < h.cols - 4 && oaks.length < cap; i += 5) {
          const idx = j * h.cols + i
          const elev = h.heights[idx]
          if (elev < lo || elev > hi) continue
          const x = h.originX + (i / (h.cols - 1)) * h.sizeX
          const z = h.originZ + (j / (h.rows - 1)) * h.sizeZ
          if (x < x0 || x > x1 || z < z0 || z > z1) continue
          const n = hash01(i * 19 + j * 7)
          if (n > skip) continue
          const jx = x + (hash01(i * 3 + j) - 0.5) * 22
          const jz = z + (hash01(i + j * 11) - 0.5) * 22
          if (h.sample(jx, jz) < lo - 2) continue
          keep(jx, jz, n, 8, scale)
        }
      }
    }
    sow(-120, 760, -880, -360, 100, 158, 32, 0.8, 1.7)
    sow(-280, 820, -980, -280, 104, 168, 62, 0.66, 1.45)
    yield
    // Oak woodland around the reservoir, down to the rim trail.
    const woodland = oaks.splice(0)
    for (let j = 3; j < h.rows - 3; j += 3) {
      for (let i = 3; i < h.cols - 3; i += 3) {
        const x = h.originX + (i / (h.cols - 1)) * h.sizeX
        const z = h.originZ + (j / (h.rows - 1)) * h.sizeZ
        const n = hash01(i * 23 + j * 5)
        // Groves, not an orchard: the slower noise opens glades between them.
        if (n > 0.18 + 0.5 * hash01(Math.floor(x / 130) * 7 + Math.floor(z / 130) * 3) || !this.unwatered(x, z)) continue
        const jx = x + (hash01(i * 3 + j) - 0.5) * 30
        const jz = z + (hash01(i + j * 11) - 0.5) * 30
        if (h.sample(jx, jz) < h.waterLevel + 2.5) continue
        keep(jx, jz, n, 3, 0.8 + hash01(i * 5 + j) * 0.5)
      }
      yield
    }
    // A mesh of their own, so the whole wood can be skipped from town.
    yield* this.plantOaks(group, oaks.splice(0))
    oaks.push(...woodland)
    const step = 8
    for (let j = step; j < h.rows - step; j += step) {
      for (let i = step; i < h.cols - step; i += step) {
        const idx = j * h.cols + i
        if (h.heights[idx] < h.waterLevel + 36) continue
        const f = h.flags[idx]
        if (f & (F_ROAD | F_WATER | F_BUILDING | F_PARKING | F_URBAN)) continue
        const x = h.originX + (i / (h.cols - 1)) * h.sizeX
        const z = h.originZ + (j / (h.rows - 1)) * h.sizeZ
        if (inDowntown(x, z)) continue
        const n = hash01(i * 19 + j * 7)
        if (n > 0.42 || oaks.length >= 650) continue
        const jx = x + (hash01(i * 3 + j) - 0.5) * 28
        const jz = z + (hash01(i + j * 11) - 0.5) * 28
        if (!h.inBounds(jx, jz, 4)) continue
        const jf = h.flag(jx, jz)
        if (jf & (F_ROAD | F_WATER | F_BUILDING | F_PARKING | F_URBAN)) continue
        if (h.sample(jx, jz) < h.waterLevel + 34) continue
        const road = this.nearestRoad(jx, jz, 16)
        if (road && Math.hypot(road.x - jx, road.z - jz) < road.w * 0.5 + 6) continue
        oaks.push({ x: jx, z: jz, n, s: 1 })
      }
      yield
    }
    // Larger oaks on the outer banks of the station freeway, where the drone sees bare straw.
    const spine: [number, number][] = [
      [-180, -510],
      [0, -568],
      [180, -622],
      [400, -676],
      [720, -745],
    ]
    const shoulderCap = oaks.length + 22
    for (let s = 1; s < spine.length && oaks.length < shoulderCap; s++) {
      const ax = spine[s - 1][0]
      const az = spine[s - 1][1]
      const bx = spine[s][0]
      const bz = spine[s][1]
      const len = Math.hypot(bx - ax, bz - az)
      const px = -(bz - az) / len
      const pz = (bx - ax) / len
      const steps = Math.max(1, Math.round(len / 48))
      for (let k = 0; k <= steps && oaks.length < shoulderCap; k++) {
        const t = k / steps
        const x = ax + (bx - ax) * t
        const z = az + (bz - az) * t
        for (const side of [1, -1]) {
          if (oaks.length >= shoulderCap) break
          const n = hash01(s * 17 + k * 5 + side * 3)
          const jx = x + px * side * 58 + (hash01(s * 9 + k) - 0.5) * 14
          const jz = z + pz * side * 58 + (hash01(k * 13 + s * side) - 0.5) * 14
          keep(jx, jz, n, 10, 2.2)
        }
      }
    }
    if (oaks.length) yield* this.plantOaks(group, oaks)
    if (group.children.length) this.finished.push(group)
  }

  /** Plant oaks in square districts, so a hillside out of view or far away can be skipped or drawn light. */
  private *plantOaks(group: THREE.Group, spots: Oak[]): Work {
    const plots = new Map<string, Oak[]>()
    for (const spot of spots) {
      const key = `${Math.floor(spot.x / 700)},${Math.floor(spot.z / 700)}`
      const plot = plots.get(key)
      if (plot) plot.push(spot)
      else plots.set(key, [spot])
    }
    for (const plot of plots.values()) {
      this.plantWood(group, plot)
      yield
    }
  }

  private plantWood(group: THREE.Group, spots: Oak[]): void {
    const count = spots.length
    const trunkGeo = this.trunkGeo.clone()
    const canopyGeo = this.canopyGeo.clone()
    const trunkFade = this.fadeBuffer(trunkGeo, count)
    const canopyFade = this.fadeBuffer(canopyGeo, count)
    assignPhase(canopyGeo, count, 61)
    const trunks = new Instances(trunkGeo, this.trunkMat, count)
    const canopy = new Instances(canopyGeo, this.canopyMat, count)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    for (let i = 0; i < count; i++) {
      const spot = spots[i]
      const y = this.height.sample(spot.x, spot.z)
      const trunkSY = 0.85 + hash01(i * 5) * 0.35
      dummy.position.set(spot.x, y, spot.z)
      dummy.rotation.set(0, spot.n * Math.PI * 2, 0)
      dummy.scale.set(0.9 + spot.n * 0.3, trunkSY, 0.9 + spot.n * 0.3)
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
      color.setRGB(0.96, 0.94, 0.9)
      trunks.setColorAt(i, color)
      const crown = (2.5 + hash01(i * 9) * 1.15) * spot.s
      const canopySY = crown * 0.82
      const lift = crownLift(trunkSY, canopySY)
      dummy.position.set(spot.x, y + lift, spot.z)
      dummy.scale.set(crown * 1.4, canopySY, crown * 1.4)
      dummy.updateMatrix()
      canopy.setMatrixAt(i, dummy.matrix)
      // Vertex foliage is brighter than #4f5e36. This multiplier keeps the crown on that oak in shade.
      color.setRGB(0.72, 0.8, 0.62)
      canopy.setColorAt(i, color)
      this.noteTree(group, spot.x, spot.z, y, 0.22, crown * 1.3, y + lift, i, trunkFade, canopyFade)
    }
    trunks.castShadow = true
    canopy.castShadow = true
    canopy.receiveShadow = true
    canopy.userData.canopy = true
    this.woods.push(canopy)
    group.add(trunks, canopy)
  }

  private addTrees(group: THREE.Group, flat: number[]): void {
    // Narrow crowns on open slopes read as cone pines. Keep a few and make them round live oaks.
    const kept: number[] = []
    for (let i = 0; i < flat.length; i += 3) {
      const x = flat[i]
      const z = flat[i + 1]
      const variant = flat[i + 2]
      if (this.homes.touches(x, z, 1.6)) continue
      const y = this.height.sample(x, z)
      const openHill =
        variant !== 1 &&
        !inDowntown(x, z) &&
        y > this.waterLevel + 18 &&
        (this.height.flag(x, z) & (F_URBAN | F_BUILDING | F_ROAD | F_PARKING | F_WATER)) === 0
      if (openHill) {
        if (hash01(i * 5 + 11) > 0.1) continue
        kept.push(x, z, 2)
      } else kept.push(x, z, variant)
    }
    const count = kept.length / 3
    if (!count) return
    const trunkGeo = this.trunkGeo.clone()
    const canopyGeo = this.canopyGeo.clone()
    const trunkFade = this.fadeBuffer(trunkGeo, count)
    const canopyFade = this.fadeBuffer(canopyGeo, count)
    assignPhase(canopyGeo, count, 29)
    const trunks = new Instances(trunkGeo, this.trunkMat, count)
    const canopy = new Instances(canopyGeo, this.canopyMat, count)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    const bark = new THREE.Color(0x5a4a3a)
    for (let i = 0; i < count; i++) {
      const x = kept[i * 3]
      const z = kept[i * 3 + 1]
      const variant = kept[i * 3 + 2]
      const oak = variant === 2
      const wide = variant === 1 || oak
      const y = this.height.sample(x, z)
      const bulk = 0.68 + hash01(i * 17 + 1) * 0.92
      const trunkSY = 0.9 + hash01(i) * 0.2
      dummy.position.set(x, y, z)
      dummy.rotation.set(0, hash01(i * 11) * Math.PI, 0)
      dummy.scale.set(0.9 + hash01(i + 2) * 0.25, trunkSY, 0.9 + hash01(i + 2) * 0.25)
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
      bark.setRGB(1, 1, 1)
      bark.multiplyScalar(0.94 + hash01(i * 3) * 0.1)
      trunks.setColorAt(i, bark)
      const crown = (wide ? 1.45 : 1.15) * bulk
      const canopySY = oak ? crown * 0.55 : wide ? crown * 0.72 : crown * 1.2
      const lift = crownLift(trunkSY, canopySY)
      dummy.position.set(x, y + lift, z)
      dummy.rotation.set(0, hash01(i * 13) * Math.PI, 0)
      if (oak) dummy.scale.set(crown * 1.7, canopySY, crown * 1.7)
      else if (wide) dummy.scale.set(canopySY * 1.6, canopySY, canopySY * 1.6)
      else dummy.scale.set(crown * 0.9, canopySY, crown * 0.9)
      dummy.updateMatrix()
      canopy.setMatrixAt(i, dummy.matrix)
      color.setRGB(oak ? 0.72 : 1, oak ? 0.82 : 1, oak ? 0.48 : 1)
      canopy.setColorAt(i, color)
      this.noteTree(group, x, z, y, 0.28, crown * 1.45, y + lift, i, trunkFade, canopyFade)
    }
    trunks.castShadow = true
    canopy.castShadow = true
    canopy.receiveShadow = true
    canopy.userData.canopy = true
    this.canopies.push(canopy)
    group.add(trunks, canopy)
  }

  private paintCanopy(mesh: Instances): void {
    const color = new THREE.Color(1, 1, 1)
    for (let i = 0; i < mesh.shown; i++) mesh.setColorAt(i, color)
    mesh.touch()
  }

  private addReeds(group: THREE.Group, flat: number[]): void {
    const count = flat.length / 2
    if (!count) return
    const mesh = new Instances(this.reedGeo.clone(), this.reedMat, count)
    const dummy = new THREE.Object3D()
    for (let i = 0; i < count; i++) {
      const x = flat[i * 2]
      const z = flat[i * 2 + 1]
      dummy.position.set(x, this.waterLevel - 0.1, z)
      dummy.scale.set(1, 0.7 + hash01(i) * 0.8, 1)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    group.add(mesh)
  }

  private addParking(group: THREE.Group, lots: number[][]): void {
    const b = new MeshBuilder()
    const lines = new MeshBuilder()
    const color = new THREE.Color(town.asphalt)
    const paint = new THREE.Color(town.laneWhite)
    const spots: { x: number; z: number }[] = []
    const boxes: number[][] = []
    for (const lot of lots) {
      if (lot.length < 6) continue
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      let sx = 0
      let sz = 0
      const n = lot.length / 2
      for (let i = 0; i < n; i++) {
        const x = lot[i * 2]
        const z = lot[i * 2 + 1]
        sx += x
        sz += z
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
      }
      sx /= n
      sz /= n
      const inset = 0
      const shaped: number[] = []
      for (let i = 0; i < n; i++) {
        const x = lot[i * 2]
        const z = lot[i * 2 + 1]
        shaped.push(sx + (x - sx) * (1 - inset), sz + (z - sz) * (1 - inset))
      }
      const contour: THREE.Vector2[] = []
      let sMinX = Infinity
      let sMaxX = -Infinity
      let sMinZ = Infinity
      let sMaxZ = -Infinity
      for (let i = 0; i < shaped.length; i += 2) {
        const x = shaped[i]
        const z = shaped[i + 1]
        contour.push(new THREE.Vector2(x, z))
        if (x < sMinX) sMinX = x
        if (x > sMaxX) sMaxX = x
        if (z < sMinZ) sMinZ = z
        if (z > sMaxZ) sMaxZ = z
      }
      let faces: number[][] = []
      try {
        faces = THREE.ShapeUtils.triangulateShape(contour, [])
      } catch {
        faces = []
      }
      for (const face of faces) {
        const pts = face.map((idx) => {
          const x = shaped[idx * 2]
          const z = shaped[idx * 2 + 1]
          return { x, y: this.height.sample(x, z) + 0.07, z }
        })
        if (pts.length < 3) continue
        b.tri(pts[0].x, pts[0].y, pts[0].z, pts[1].x, pts[1].y, pts[1].z, pts[2].x, pts[2].y, pts[2].z, color)
      }
      this.stallLines(lines, sMinX, sMaxX, sMinZ, sMaxZ, paint, lot)
      const w = sMaxX - sMinX
      const d = sMaxZ - sMinZ
      if (Math.max(w, d) >= 14 && Math.min(w, d) >= 8) boxes.push(lot)
      if (w * d > 240 && Math.min(w, d) > 9) {
        const count = Math.min(5, Math.max(2, Math.floor((w * d) / 420)))
        for (let t = 0; t < count; t++) {
          const fx = 0.2 + hash01(sx * 3 + t * 5) * 0.6
          const fz = 0.2 + hash01(sz * 5 + t * 7) * 0.6
          spots.push({ x: sMinX + w * fx, z: sMinZ + d * fz })
        }
      }
    }
    const geo = b.geometry()
    if (!geo) return
    const mesh = new THREE.Mesh(geo, this.roadMat)
    mesh.receiveShadow = true
    mesh.userData.unique = true
    group.add(mesh)
    const stalls = lines.geometry()
    if (stalls) {
      const paintMesh = new THREE.Mesh(stalls, this.lineMat)
      paintMesh.userData.unique = true
      paintMesh.renderOrder = 2
      group.add(paintMesh)
    }
    if (spots.length) this.addLotTrees(group, spots)
    if (boxes.length) this.addLotCars(group, boxes)
    let pins = 0
    for (const lot of lots) {
      if (lot.length < 6 || pins >= 4) continue
      let sx = 0
      let sz = 0
      const n = lot.length / 2
      for (let i = 0; i < n; i++) {
        sx += lot[i * 2]
        sz += lot[i * 2 + 1]
      }
      this.addPin(group, sx / n, sz / n, poiAccent('parking'))
      pins += 1
    }
  }

  /** Contact darkening in the vertex color. Lower ground under an eave, and slopes facing away from the afternoon sun. */
  private vertexShade(i: number, j: number, flag: number): number {
    let shade = 1
    if ((flag & F_BUILDING) !== 0 || this.buildingNear(i, j)) shade = 0.94
    const h = this.height
    const spanX = h.sizeX / Math.max(1, h.cols - 1)
    const spanZ = h.sizeZ / Math.max(1, h.rows - 1)
    const i0 = Math.max(0, i - 1)
    const i1 = Math.min(h.cols - 1, i + 1)
    const j0 = Math.max(0, j - 1)
    const j1 = Math.min(h.rows - 1, j + 1)
    const dx = (h.heights[j * h.cols + i1] - h.heights[j * h.cols + i0]) / Math.max(0.01, (i1 - i0) * spanX)
    const dz = (h.heights[j1 * h.cols + i] - h.heights[j0 * h.cols + i]) / Math.max(0.01, (j1 - j0) * spanZ)
    const nx = -dx
    const ny = 1
    const nz = -dz
    const len = Math.hypot(nx, ny, nz) || 1
    const sun = (nx * 0.2 + ny * 0.8 + nz * -0.3) / len
    if (sun < 0.35) shade *= 0.84
    return Math.min(1, Math.max(0.7, shade))
  }

  private buildingNear(i: number, j: number): boolean {
    const h = this.height
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ii = i + di
        const jj = j + dj
        if (ii < 0 || jj < 0 || ii >= h.cols || jj >= h.rows) continue
        if (h.flags[jj * h.cols + ii] & F_BUILDING) return true
      }
    }
    return false
  }

  private insideLot(x: number, z: number, lot: number[]): boolean {
    const n = lot.length / 2
    let inside = false
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = lot[i * 2]
      const zi = lot[i * 2 + 1]
      const xj = lot[j * 2]
      const zj = lot[j * 2 + 1]
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi) inside = !inside
    }
    return inside
  }

  private stallLines(lines: MeshBuilder, minX: number, maxX: number, minZ: number, maxZ: number, color: THREE.Color, lot: number[]): void {
    const w = maxX - minX
    const d = maxZ - minZ
    if (Math.max(w, d) < 14 || Math.min(w, d) < 8) return
    const alongX = w >= d
    const span = alongX ? w : d
    const cross = alongX ? d : w
    const gap = 8.2
    const depth = Math.min(7.2, cross * 0.26)
    const count = Math.floor((span - 4) / gap)
    if (count < 2) return
    const mark = (x0: number, z0: number, x1: number, z1: number) => {
      const mx = (x0 + x1) / 2
      const mz = (z0 + z1) / 2
      if (!this.insideLot(mx, mz, lot)) return
      const dx = x1 - x0
      const dz = z1 - z0
      const len = Math.hypot(dx, dz) || 1
      const half = 0.06
      const px = (-dz / len) * half
      const pz = (dx / len) * half
      const y0 = this.height.sample(x0, z0) + 0.16
      const y1 = this.height.sample(x1, z1) + 0.16
      lines.tri(x0 - px, y0, z0 - pz, x0 + px, y0, z0 + pz, x1 - px, y1, z1 - pz, color)
      lines.tri(x0 + px, y0, z0 + pz, x1 + px, y1, z1 + pz, x1 - px, y1, z1 - pz, color)
    }
    for (let s = 0; s < count; s++) {
      const t = 3 + s * gap
      if (alongX) {
        const x = minX + t
        mark(x, minZ + 1.2, x, minZ + 1.2 + depth)
        if (cross > 18) mark(x, maxZ - 1.2, x, maxZ - 1.2 - depth)
      } else {
        const z = minZ + t
        mark(minX + 1.2, z, minX + 1.2 + depth, z)
        if (cross > 18) mark(maxX - 1.2, z, maxX - 1.2 - depth, z)
      }
    }
  }

  /** A few cars in the stalls, so a lot is not only paint. */
  private addLotCars(group: THREE.Group, lots: number[][]): void {
    const cars: CarState[] = []
    for (const lot of lots) {
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      for (let i = 0; i < lot.length; i += 2) {
        minX = Math.min(minX, lot[i])
        maxX = Math.max(maxX, lot[i])
        minZ = Math.min(minZ, lot[i + 1])
        maxZ = Math.max(maxZ, lot[i + 1])
      }
      const w = maxX - minX
      const depth = maxZ - minZ
      if (w * depth < 280 || Math.min(w, depth) < 9) continue
      // Rows of stalls along the long side, about half of them taken.
      const long = w >= depth
      const run = long ? w : depth
      const across = long ? depth : w
      let placed = 0
      for (let row = 3; row < across - 2.5 && placed < 26; row += row % 2 === 1 ? 5.4 : 11.6) {
        for (let s = 1.8; s < run - 1.4 && placed < 26; s += 2.85) {
          const x = long ? minX + s : minX + row
          const z = long ? minZ + row : minZ + s
          const seed = Math.round(x * 7 + z * 13)
          if (hash01(seed) > 0.5) continue
          if (!this.insideLot(x, z, lot) || Math.hypot(x - 452, z + 426) < 12 || this.blockers.roofAt(x, z) != null) continue
          const nose = (long ? 0 : Math.PI / 2) + (hash01(seed + 5) > 0.7 ? Math.PI : 0)
          cars.push(parkedCar(x, this.height.sample(x, z) + 0.08, z, nose + (hash01(seed + 9) - 0.5) * 0.05, seed))
          placed += 1
        }
      }
    }
    if (cars.length) this.parkedCars.set(group.name, [...(this.parkedCars.get(group.name) ?? []), ...cars])
  }

  private addLotTrees(group: THREE.Group, spots: { x: number; z: number }[]): void {
    const count = spots.length
    const trunkGeo = this.trunkGeo.clone()
    const canopyGeo = this.canopyGeo.clone()
    const trunkFade = this.fadeBuffer(trunkGeo, count)
    const canopyFade = this.fadeBuffer(canopyGeo, count)
    assignPhase(canopyGeo, count, 47)
    const trunks = new Instances(trunkGeo, this.trunkMat, count)
    const canopy = new Instances(canopyGeo, this.canopyMat, count)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    const bark = new THREE.Color(0x5a4a3a)
    for (let i = 0; i < count; i++) {
      const { x, z } = spots[i]
      const y = this.height.sample(x, z)
      const bulk = 0.7 + hash01(i * 19 + x) * 0.7
      dummy.position.set(x, y, z)
      dummy.rotation.set(0, hash01(i * 3) * Math.PI, 0)
      dummy.scale.set(1, 0.95, 1)
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
      bark.setRGB(1, 1, 1)
      trunks.setColorAt(i, bark)
      const crown = 1.2 * bulk
      const canopySY = crown * 0.72
      const lift = crownLift(0.95, canopySY)
      dummy.position.set(x, y + lift, z)
      dummy.scale.set(canopySY * 1.6, canopySY, canopySY * 1.6)
      dummy.updateMatrix()
      canopy.setMatrixAt(i, dummy.matrix)
      color.setRGB(1, 1, 1)
      canopy.setColorAt(i, color)
      this.noteTree(group, x, z, y, 0.25, crown * 1.15, y + lift, i, trunkFade, canopyFade)
    }
    trunks.castShadow = true
    canopy.castShadow = true
    canopy.receiveShadow = true
    trunks.userData.unique = true
    canopy.userData.unique = true
    group.add(trunks, canopy)
  }
}

/** Unit direction of travel at a point of a line. */
function heading(pts: { x: number; z: number }[], i: number): [number, number] {
  const a = pts[Math.max(0, i - 1)]
  const b = pts[Math.min(pts.length - 1, i + 1)]
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
  return [(b.x - a.x) / len, (b.z - a.z) / len]
}
