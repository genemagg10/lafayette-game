import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { WaterMesh } from 'three/addons/objects/WaterMesh.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Blockers, MeshBuilder, appendRibbon, drapePath, pointInPoly, tint } from './geom.ts'
import { Heightfield, F_ROAD, F_WATER } from './height.ts'
import { badgeTexture, facadeMaterial, foliageMaterial, glassMaterial, waterMaterial, pavingMaterial, hillDry, makeSignTexture, pillTexture, poiAccent, roadMaterial, roadPaintMaterial, flatworkMaterial, streetMaterial, streetNameTexture, townLeafMaterial, type Textures } from './materials.ts'
import { dressTown } from './dress.ts'
import { dressFacade, runsOf, type Front } from './facades.ts'
import { SignBoard } from './signs.ts'
import { Terrain } from './terrain.ts'
import { addClassroomRows, dressDistricts, footprintSize, schoolDress } from './districts.ts'
import { spanVisible } from './eras.ts'
import { dressFifties } from './period.ts'
import { forwardFromHeading, hash01, headingFromForward, wrapAngle } from './math.ts'
import { Homes, type HomeRow } from './homes.ts'
import { parseOsmColor, town } from './palette.ts'
import { coreBoulevard, inDowntown, plantBushes, type Bush } from './downtown.ts'
import type { Forest } from './forest.ts'
import { Cover, type GroundCover } from './ground.ts'
import { TENANTS, lookFor, type Look } from './blocks.ts'
import { Shops, coverOf, raiseShop, type ShopRow } from './shops.ts'
import { SKINS, makeSkins, type SkinName } from './kit.ts'
import { landmarkAt, looseLandmarks } from './landmarks.ts'
import { Pavement, type Edging, type PavingMaterials } from './pavement.ts'
import { drawSymbols, layPaint } from './paint.ts'
import { Lettering, neonMaterial, paverMaterial, seamMaterial, shingleMaterial, sidingMaterial, stoneMaterial, tileMaterial } from './skins.ts'
import type { Site } from './site.ts'
import { tileKey, tileOf, type TileSet, type VectorTile } from './tiles.ts'
import { CarPark } from './carpark.ts'
import { parkedCar, type CarState } from './cars.ts'
import { Instances } from './instances.ts'
import { UI_FONT } from './pieces.ts'
import { rest, type Work } from './slices.ts'
import { START } from './start.ts'
import { signalGreen } from './traffic.ts'
import { StreetLamps, type Lamp } from './lamps.ts'
import type { Meta, Road, Season, WaterFile } from './types.ts'
import type { Quality } from './pipeline.ts'

const WHITE = new THREE.Color(0xffffff)

/** The blocks with brick pavements and black acorn lamps: the boulevard's core and the streets round the plaza. */
function inPaved(x: number, z: number): boolean {
  return x > 150 && x < 960 && z > -560 && z < -372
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
  private readonly pavedTiles = new Set<string>()
  /** The streets as surveyed. */
  private readonly pavement: Pavement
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
  private terrain: Terrain | null = null
  /** Below 1, hills coarsen closer to the camera. */
  private terrainReach = 1
  /** What the ground is made of, from the aerial survey. */
  cover: GroundCover | null = null
  /** Every tree in town. Null if its files did not load. */
  forest: Forest | null = null
  private segCell = 40
  /** Pieces of road held up in the air, by cell. */
  private readonly bridges = new Map<string, Seg[]>()
  private readonly poles: { x: number; z: number; r: number }[] = []
  private readonly drivePolys: number[][] = []
  private readonly driveGrid = new Map<string, number[]>()
  /** Tiles whose driveways are in `drivePolys`. */
  private readonly driven = new Set<string>()
  readonly homes: Homes
  /** Downtown, as measured. */
  private readonly blocks: Shops
  /** Metres around the camera where houses have their doors, trim and planting. */
  private yardReach = 220
  private readonly tmpColor = new THREE.Color()
  private readonly reedGeo = reedClump()
  private readonly bushMat: THREE.Material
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
  private readonly parkedCars = new CarPark()
  readonly townGlassMat: MeshStandardNodeMaterial
  private readonly paverMat: MeshStandardNodeMaterial
  private readonly streetMats: PavingMaterials
  private readonly paintMat = roadPaintMaterial(new THREE.CanvasTexture(drawSymbols(UI_FONT)))
  private readonly edging: Edging = { bricked: inPaved, drive: (x, z) => this.onDrive(x, z) }
  private readonly waterMat: MeshStandardNodeMaterial
  private eraBits: { obj: THREE.Object3D; startYear: number | null; endYear: number | null }[] = []

  /** Built, and waiting for whoever owns the renderer to `show` it. */
  readonly finished: THREE.Object3D[] = []
  /** Scenery still to build, in order. */
  private readonly chores: Work[] = []
  /** The tile under construction. */
  private site: { key: string; work: Work } | null = null

  constructor(scene: THREE.Scene, meta: Meta, height: Heightfield, roads: Road[], tileset: TileSet, homes: HomeRow[], shops: ShopRow[], textures: Textures, baseUrl: string) {
    this.meta = meta
    this.height = height
    this.roads = roads
    this.tileset = tileset
    this.baseUrl = baseUrl
    for (const pair of tileset.present) this.present.add(tileKey(pair[0], pair[1]))
    for (const pair of tileset.rich) this.richTiles.add(tileKey(pair[0], pair[1]))
    for (const pair of tileset.paved) this.pavedTiles.add(tileKey(pair[0], pair[1]))
    this.pavement = new Pavement(height)
    this.waterLevel = height.waterLevel
    scene.add(this.root)

    this.roadMat = roadMaterial()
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
    this.streetMats = { asphalt: streetMaterial(), concrete: flatworkMaterial(), brick: this.paverMat }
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
    this.bushMat = townLeafMaterial()
    this.reedMat = foliageMaterial(0x6a8f45, 0.9, 0.85)
    this.blocks = new Shops(shops)
    this.homes = new Homes(homes, height, (x, z, max) => this.nearestRoad(x, z, max), (x, z) => this.pavement.asphalt(x, z) !== null, (x, z) => this.onTrail(x, z), this.finished)

  }

  /** The ground, the water, and what stands on every street. Run it before anything asks for a height or a road. */
  *raise(water: WaterFile): Work {
    this.indexRoads()
    yield
    this.terrain = new Terrain(this.height)
    this.root.add(this.terrain.root)
    yield
    this.root.add(this.buildWater(water))
    yield
    this.addLamps()
    this.signalColor = this.addSignals()
    this.addMemorial()
  }

  plant(forest: Forest, quality: Quality): void {
    this.forest = forest
    forest.setQuality(quality)
    this.blockers.posts = (x, z, reach) => forest.trunks(x, z, reach)
    this.root.add(forest.root)
  }

  /** Benches and planters along the boulevard. */
  dressStreets(): void {
    dressTown(this.root, this.roads, this.height, this.meta.spawn, (x, z, dx, dz, name) => this.sibling(x, z, dx, dz, name))
  }

  /** Scenery for the slack in later frames. */
  furnish(water: WaterFile): void {
    const { spawn } = this.meta
    this.chores.push(this.homes.raise(spawn.x, spawn.z))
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
        this.insertSeg(this.segGrid, seg, 0)
        const over = (t: number) => seg.ay + (seg.by - seg.ay) * t > this.height.sample(seg.ax + (seg.bx - seg.ax) * t, seg.az + (seg.bz - seg.az) * t) + 5
        if (over(0) || over(0.5) || over(1)) this.insertSeg(this.bridges, seg, seg.w / 2 + 0.3)
      }
    }
  }

  /** How far the hills stay fine and the town stays built, by quality tier. */
  setQuality(quality: Quality): void {
    this.terrainReach = quality === 'high' ? 1 : quality === 'medium' ? 0.7 : 0.45
    this.tileReach = quality === 'low' ? 1 : 2
    this.yardReach = quality === 'high' ? 220 : quality === 'medium' ? 140 : 90
    this.forest?.setQuality(quality)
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

  /** Cars standing in lots, driveways and along the curb: in every loaded tile, or only around a spot. */
  parked(x?: number, z?: number, reach?: number): Iterable<CarState> {
    return this.parkedCars.near(x, z, reach)
  }

  signals(): readonly { x: number; z: number; dx: number; dz: number }[] {
    return this.signalPos
  }

  private insertSeg(grid: Map<string, Seg[]>, seg: Seg, pad: number): void {
    const cell = (v: number) => Math.floor(v / this.segCell)
    const i1 = cell(Math.max(seg.ax, seg.bx) + pad)
    const j1 = cell(Math.max(seg.az, seg.bz) + pad)
    for (let j = cell(Math.min(seg.az, seg.bz) - pad); j <= j1; j++) {
      for (let i = cell(Math.min(seg.ax, seg.bx) - pad); i <= i1; i++) {
        const id = `${i},${j}`
        const list = grid.get(id)
        if (list) list.push(seg)
        else grid.set(id, [seg])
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

  /** Level floors above the ground or the water, such as a pier. Square to the map. */
  readonly decks: { x: number; z: number; w: number; d: number; y: number }[] = []

  private deckAt(x: number, z: number): number {
    let y = -Infinity
    for (const deck of this.decks) if (Math.abs(x - deck.x) <= deck.w / 2 && Math.abs(z - deck.z) <= deck.d / 2) y = Math.max(y, deck.y)
    return y
  }

  /** Flat floor while a memory portal has moved the walker off the heightfield. */
  memoryFloor: number | null = null

  surface(x: number, z: number, refY: number | null): number {
    if (this.memoryFloor !== null) return this.memoryFloor
    const ground = Math.max(this.pavement.at(x, z) ?? this.height.sample(x, z), this.deckAt(x, z))
    const bridge = this.bridgeAt(x, z, ground)
    if (bridge === null) return ground
    return (refY === null ? bridge <= ground + 2.4 : Math.abs(bridge - refY) < 2.1) ? bridge : ground
  }

  /** Asphalt under someone at height `y`, on the ground or on a bridge. */
  onPaved(x: number, z: number, y: number): boolean {
    const street = this.pavement.asphalt(x, z)
    if (street !== null && Math.abs(street - y) < 2.2) return true
    const bridge = this.bridgeAt(x, z, this.height.sample(x, z))
    return bridge !== null && Math.abs(bridge - y) < 2.2
  }

  /** The highest bridge over a point, or null. */
  private bridgeAt(x: number, z: number, ground: number): number | null {
    let best: number | null = null
    for (const seg of this.bridges.get(`${Math.floor(x / this.segCell)},${Math.floor(z / this.segCell)}`) ?? []) {
      const abx = seg.bx - seg.ax
      const abz = seg.bz - seg.az
      const t = Math.max(0, Math.min(1, ((x - seg.ax) * abx + (z - seg.az) * abz) / (abx * abx + abz * abz || 1)))
      if (Math.hypot(x - seg.ax - abx * t, z - seg.az - abz * t) > seg.w * 0.5 + 0.3) continue
      const y = seg.ay + (seg.by - seg.ay) * t
      if (y > ground + 6 && (best === null || y > best)) best = y
    }
    return best
  }

  /** Closest paved approach, used to keep a house off the asphalt. */
  nearestRoad(x: number, z: number, max = 72): { x: number; z: number; dx: number; dz: number; w: number } | null {
    return this.closestRoad(x, z, max, 2, () => true)
  }

  /** On a footpath or a cycle path, or right beside one. */
  private onTrail(x: number, z: number): boolean {
    return this.segsAround(x, z, 1).some((seg) => seg.trail && (this.segDistance(x, z, seg)?.dist ?? Infinity) < seg.w / 2 + 1.8)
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

  /** Asphalt, a sidewalk, or a house driveway. Grass tufts stay off these. */
  paved(x: number, z: number): boolean {
    return this.pavement.at(x, z) !== null || this.onDrive(x, z)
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
    return (this.height.flag(x, z) & F_WATER) !== 0 && this.height.sample(x, z) < this.waterLevel - 0.6 && this.deckAt(x, z) === -Infinity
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
    hillDry.value = season === 'summer' ? 1 : season === 'spring' ? 0.12 : 0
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
        for (const trunk of this.forest?.trunks(px, pz, 0.6) ?? []) if (y < trunk.y + 5) keep(trunk.x, trunk.z, trunk.r + 0.6)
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
    for (const tree of this.forest?.trunks((fromX + toX) / 2, (fromZ + toZ) / 2, Math.sqrt(len2) / 2) ?? []) {
      const u = ((tree.x - fromX) * dx + (tree.z - fromZ) * dz) / len2
      if (u < 0.08 || u > 0.98) continue
      const d = Math.hypot(tree.x - (fromX + dx * u), tree.z - (fromZ + dz * u))
      // A slim one hides nobody, and swinging in for each would make a row of them seasick.
      if (tree.r > 0.32 && d < tree.r + 0.2 && u < best) best = Math.max(0.15, u - 0.12)
    }
    return best
  }

  update(x: number, z: number, airborne: boolean, camera: THREE.Camera, time: number): void {
    this.terrain?.update(camera, this.terrainReach)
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
      if (Math.abs(ix - cx) > radius + 1 || Math.abs(iz - cz) > radius + 1) this.unloadTile(key, group)
    }
    const camX = camera.position.x
    const camZ = camera.position.z
    const ranked = this.labels.map((sprite) => ({
      sprite,
      dist: Math.hypot(sprite.position.x - camX, sprite.position.z - camZ),
      kind: sprite.userData.label as string,
    }))
    ranked.sort((a, b) => a.dist - b.dist)
    // From the street a name is for what is close by. From the air it is how you find your way.
    const aloft = THREE.MathUtils.smoothstep(camera.position.y - this.height.sample(camX, camZ), 20, 70)
    const shown = { poi: 0, street: 0, pin: 0, place: 0 }
    const cap = { poi: 12, street: 7, pin: 16, place: 4 }
    for (const item of ranked) {
      const kind = item.kind === 'poi' || item.kind === 'street' || item.kind === 'pin' || item.kind === 'place' ? item.kind : 'poi'
      const far = kind === 'place' ? 280 + aloft * 1600 : kind === 'street' ? 520 : kind === 'pin' ? 280 : 260
      const near = kind === 'place' ? 28 : kind === 'pin' ? 18 : 8
      let visible = this.labelled && item.dist > near && item.dist < far
      if (visible && shown[kind] >= cap[kind]) visible = false
      if (visible) shown[kind] += 1
      item.sprite.visible = visible
      // Far names grow, so they stay large enough to read.
      if (visible && kind === 'place' && !item.sprite.userData.base) {
        const k = THREE.MathUtils.clamp(item.dist / 330, 0.45, 5)
        item.sprite.scale.set(42 * k, 9.2 * k, 1)
      }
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
      const get = async () => {
        const res = await fetch(`${this.baseUrl}data/tiles/${this.tileset.zoom}/${tx}/${tz}.json`)
        if (!res.ok) throw new Error(String(res.status))
        return (await res.json()) as VectorTile
      }
      const streets = this.pavedTiles.has(key) ? this.pavement.load(`${this.baseUrl}assets/streets/${tx}_${tz}.lft`, tx, tz) : null
      const [tile] = await Promise.all([get(), streets])
      this.ready.push({ key, tile })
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
    group.removeFromParent()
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

  /** What grows at a point. See `Cover`. */
  coverAt(x: number, z: number): number {
    return this.cover?.at(x, z) ?? Cover.straw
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
          const off = road.w * 0.5 + (acorn ? 0.9 : 1.5)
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
    const pavers = new MeshBuilder()
    const slabs = new MeshBuilder()
    const bushes: Bush[] = []
    const ground = (x: number, z: number) => this.height.sample(x, z)
    const site: Site = {
      skins,
      text: lettering,
      ground,
      block: (poly, top) => this.blockers.add(key, poly, top, null),
      // The survey already has every tree in town, in its own spot.
      bush: (x, y, z, wide, tall, tint) => bushes.push({ x, y, z, wide, tall, tint }),
      pave: (x1, z1, x2, z2) => {
        const len = Math.hypot(x2 - x1, z2 - z1)
        this.apron(pavers, { x1, z1, x2, z2, nx: -(z2 - z1) / len, nz: (x2 - x1) / len }, 12)
      },
    }
    this.settle(group, key)
    yield
    yield* this.pavement.build(tx, tz, group, this.streetMats, this.edging)
    const paint = this.pavement.paint(tx, tz)
    if (paint) yield* layPaint(paint, this.tileset.originX + tx * meters, this.tileset.originZ + tz * meters, this.pavement, ground, group, this.paintMat)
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
      const measured = later ? undefined : this.blocks.find(sx, sz)
      const look = lookFor(sx, sz, (sx * 10 + sz) | 0, measured && coverOf(measured))
      const dress = schoolDress(name, sx, sz, footprintSize(poly), height)
      if (dress?.rows) {
        addClassroomRows(paper, later ? bartRoofs : roofs, poly, (x, z) => this.height.sample(x, z))
        this.blockers.add(key, poly, this.roofOf(poly, dress.height), null)
        continue
      }
      if (look && measured && !dress) {
        const { fronts: lay, top } = raiseShop(site, measured, look, facing, (poly[0] * 10 + poly[1] * 3) | 0, (x, z) => this.nearestRoad(x, z, 40))
        for (const front of lay) {
          fronts.push(front)
          this.apron(pavers, front)
        }
        landmark?.accent?.(site, top)
        yield
        continue
      }
      // The scan has every downtown building there was in 2018. Anything since is one storey until it is measured.
      let builtHeight = look ? 4.6 : height
      if (later) builtHeight = Math.min(16, Math.max(builtHeight, height))
      let wallPaint = look ? look.wall : wallHex
      let roofPaint = look ? 0xaaa59b : roofHex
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
      this.extrude(poly, builtHeight, kind, target, later ? bartRoofs : roofs, rich, look ? '' : roofShape, wallPaint, roofPaint, look)
      const style = {
        wall: wallPaint ?? 0xe6dccb,
        base: look?.base ?? 0xc5beb4,
        awning: look?.cloth ?? (shop ? 0x7a4a36 : 0),
        salt: ((poly[0] * 10 + poly[1] * 3) | 0),
      }
      fronts.push(...dressFacade(facing, runsOf(poly, yTop), style, ground, (x, z) => this.nearestRoad(x, z, 40)))
      landmark?.accent?.(site, yTop)
      yield
    }
    const side = this.tileset.tileMeters
    const [left, near] = [this.tileset.originX + tx * side, this.tileset.originZ + tz * side]
    for (const place of looseLandmarks(left, near, left + side, near + side)) {
      place.build(site)
      yield
    }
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
    this.addMesh(group, pavers, this.paverMat, false, true)
    this.addMesh(group, slabs, this.walkMat, false, true)
    yield* this.addRoads(group, data.transportation ?? [], rich)
    plantBushes(group, bushes, this.bushMat, true)
    yield
    this.addLanduse(group, data.landuse ?? [])
    this.addLabels(group, data, rich, signs, fronts)
    this.addTenants(group, signs, fronts)
    yield
    const board = lettering.mesh()
    if (board) group.add(board)
    yield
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
    const { drives, cars } = this.homes.gardens(...area, 0)
    if (!this.driven.has(key)) this.noteDrives(drives)
    this.driven.add(key)
    const [tx, tz] = key.split(',').map(Number)
    const seen = this.pavement.paint(tx, tz)?.cars.map(([x, z, h]) => ({ x: area[0] + x / 100, z: area[1] + z / 100, heading: (h * Math.PI) / 180 })) ?? []
    // The player's own cars wait by the park.
    const kept = [START.car, START.vintage, START.wagon]
    const all = [...cars, ...seen].filter((car) => !kept.some((own) => Math.hypot(own.x - car.x, own.z - car.z) < 5))
    this.parkedCars.set(key, area[0], area[1], all.map((car) => this.parkedAt(car.x, car.z, car.heading)))
  }

  /** A car standing square on whatever ground it is on. */
  private parkedAt(x: number, z: number, heading: number): CarState {
    const [fx, fz] = [Math.sin(heading), -Math.cos(heading)]
    const at = (along: number, across: number) => {
      const [px, pz] = [x + fx * along - fz * across, z + fz * along + fx * across]
      return this.pavement.asphalt(px, pz) ?? this.height.sample(px, pz) + 0.03
    }
    const [front, back, right, left] = [at(1.4, 0), at(-1.4, 0), at(0, 0.8), at(0, -0.8)]
    const car = parkedCar(x, (front + back) / 2, z, heading, x * 0.37 + z, this.eraYear)
    return Object.assign(car, { pitch: Math.atan2(front - back, 2.8), roll: Math.atan2(right - left, 1.6) })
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

  /** Paving from a shopfront out to the sidewalk or street, so nothing downtown stands in bare ground. */
  private apron(out: MeshBuilder, front: Pick<Front, 'x1' | 'z1' | 'x2' | 'z2' | 'nx' | 'nz'>, depth = 0): void {
    const len = Math.hypot(front.x2 - front.x1, front.z2 - front.z1)
    const steps = Math.max(1, Math.ceil(len / 2.5))
    const at = (s: number, d: number) => {
      const x = front.x1 + ((front.x2 - front.x1) * s) / steps + front.nx * d
      const z = front.z1 + ((front.z2 - front.z1) * s) / steps + front.nz * d
      return [x, this.height.sample(x, z) + 0.02, z] as const
    }
    const most = depth || 9
    const reach: number[] = []
    for (let s = 0; s <= steps; s++) {
      let d = 0.2
      const paved = () => {
        const [x, , z] = at(s, d)
        return this.pavement.at(x, z) !== null
      }
      while (d < most && !paved()) d += 0.3
      // Nothing to walk out to, unless the caller knows how far it goes.
      reach.push(d < most ? d : depth)
    }
    for (let s = 0; s < steps; s++) {
      const rows = Math.max(1, Math.ceil(Math.max(reach[s], reach[s + 1]) / 3))
      if (!reach[s] || !reach[s + 1]) continue
      for (let j = 0; j < rows; j++) {
        const [a, b] = [j / rows, (j + 1) / rows]
        out.tri(...at(s, reach[s] * a), ...at(s, reach[s] * b), ...at(s + 1, reach[s + 1] * a), WHITE)
        out.tri(...at(s, reach[s] * b), ...at(s + 1, reach[s + 1] * b), ...at(s + 1, reach[s + 1] * a), WHITE)
      }
    }
  }

  /** Dirt trails, the freeway, and the street names painted for whoever flies over. */
  private *addRoads(group: THREE.Group, rows: unknown[][], rich: boolean): Work {
    const trail = new MeshBuilder()
    const shore = new MeshBuilder()
    const casing = new MeshBuilder()
    const asphalt = new MeshBuilder()
    const paint = new MeshBuilder()
    const curb = new THREE.Color(town.curb)
    const paved = new THREE.Color(town.asphalt)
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
      const freeway = /^(motorway|trunk)/.test(cls)
      const path = (flags & 2) !== 0 || /^(path|track|footway|steps|cycleway)$/.test(cls)
      const pts = drapePath(rawPts, (x, z) => this.height.sample(x, z), 4)
      if (path) {
        if (pts.some((p) => p.x > -500 && p.x < 1100 && p.z > -1100 && p.z < -200)) continue
        if (/lakeside nature trail|dock trail/i.test(name)) this.groundRibbon(shore, pts, 3.6, paved, 0.08)
        else this.groundRibbon(trail, pts, Math.max(width, cls === 'steps' ? 2.05 : 2.65), trailColor, 0.05)
      } else if (freeway) {
        this.groundRibbon(casing, pts, width + 1.15, curb, 0.05)
        this.groundRibbon(asphalt, pts, width, paved, 0.1)
        this.lanePaint(paint, pts, width, lanes > 0 ? lanes : Math.max(1, Math.round(width / 3.3)), true, white, yellow)
      }
      if (name.length > 2 && !path && cls !== 'service') {
        let len = 0
        for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z)
        named.push({ name, cls, pts, len })
      }
      yield
    }
    this.addMesh(group, trail, this.trailMat, false, true)
    this.addMesh(group, shore, this.roadMat, false, true)
    const belt = new THREE.Group()
    belt.name = 'freeway-era'
    this.addMesh(belt, casing, this.walkMat, false)
    this.addMesh(belt, asphalt, this.roadMat, false)
    this.addMesh(belt, paint, this.lineMat, false)
    if (belt.children.length > 0) {
      group.add(belt)
      this.tagSpan(belt, 1957, null)
    }
    named.sort((a, b) => b.len - a.len)
    const painted: { name: string; x: number; z: number }[] = []
    for (const road of named) {
      if (!rich && !/^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)/.test(road.cls)) continue
      this.paintStreetNames(group, road.name, road.pts, road.cls, painted)
      yield
    }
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
    if (roofShape && roofShape !== 'flat') this.raiseRoof(roofs, poly, y1, cx, cz, roofShape, roofColor)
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

  /** A pin over each of the bigger lots. */
  private addParking(group: THREE.Group, lots: number[][]): void {
    for (const lot of lots.filter((shape) => shape.length >= 6).slice(0, 4)) {
      const n = lot.length / 2
      let [sx, sz] = [0, 0]
      for (let i = 0; i < n; i++) {
        sx += lot[i * 2] / n
        sz += lot[i * 2 + 1] / n
      }
      this.addPin(group, sx, sz, poiAccent('parking'))
    }
  }
}
