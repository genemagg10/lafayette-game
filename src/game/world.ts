import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Blockers, MeshBuilder, Outlines, drapePath, tint } from './geom.ts'
import { Heightfield, F_BUILDING, F_WATER } from './height.ts'
import { facadeMaterial, foliageMaterial, glassMaterial, pavingMaterial, hillDry, roadMaterial, roadPaintMaterial, flatworkMaterial, streetMaterial, streetNameTexture, structureMaterial, townLeafMaterial, type Textures } from './materials.ts'
import { dressTown } from './dress.ts'
import { dressFacade, runsOf, type Front } from './facades.ts'
import { SignBoard } from './signs.ts'
import { Terrain } from './terrain.ts'
import { BART_YEAR } from './concourse.ts'
import { CROSSES_YEAR, raiseCrosses } from './crosses.ts'
import { dressDistricts } from './districts.ts'
import { raiseHall, type HallRow, type Roads } from './halls.ts'
import { Bart } from './bart.ts'
import { spanVisible } from './eras.ts'
import { BUSES_SINCE } from './buses.ts'
import { Fixtures, type FixturesFile } from './fixtures.ts'
import { Freeway, GIRDERS, type FreewayFile } from './freeway.ts'
import { dressFifties } from './period.ts'
import { clamp, forwardFromHeading, hash01, headingFromForward, lerp, wrapAngle } from './math.ts'
import { Homes, type HomeRow, type Neighborhood } from './homes.ts'
import { parseOsmColor, town } from './palette.ts'
import { DECK_FLOORS } from './deck.ts'
import type { Bridge } from './bridges.ts'
import { Creeks } from './creeks.ts'
import { Guard } from './guard.ts'
import { raiseGuides } from './guides.ts'
import { coreBoulevard, inDowntown, plantBushes, plantClumps, type Bush } from './downtown.ts'
import type { Forest } from './forest.ts'
import { Cover, type GroundCover, wetBank } from './ground.ts'
import { TENANTS, lookFor, type Look } from './blocks.ts'
import { Shops, coverOf, raiseShop, type ShopRow } from './shops.ts'
import { partOf } from './whereabouts.ts'
import { SKINS, makeSkins, type SkinName, type Skins } from './kit.ts'
import { landmarkAt, looseLandmarks } from './landmarks.ts'
import { Pavement, type Edging, type PavingMaterials } from './pavement.ts'
import { bends } from './roads.ts'
import { area, drape, faces, heart, share, toEdge, within, type Ring } from './paving.ts'
import { plantIsland } from './planting.ts'
import { layPaint, symbolSheet } from './paint.ts'
import { layTrails, trailMaterial } from './trails.ts'
import { Lettering, neonMaterial, paverMaterial, seamMaterial, shingleMaterial, sidingMaterial, stoneMaterial, tileMaterial } from './skins.ts'
import type { Site } from './site.ts'
import { tileKey, tileOf, type TileSet, type VectorTile } from './tiles.ts'
import { CarPark } from './carpark.ts'
import { parkedCar, type CarState } from './cars.ts'
import { Instances } from './instances.ts'
import { UI_FONT } from './pieces.ts'
import { buildShore, deckTop, toBank, type Deck } from './shore.ts'
import { rest, type Work } from './slices.ts'
import { START } from './start.ts'
import { Posts, type PostsFile, type Signal } from './posts.ts'
import { Halos, dusk } from './halos.ts'
import { Glints } from './glints.ts'
import { Lamplight, throughGlass, type Shine } from './lamplight.ts'
import { StreetLamps } from './lamps.ts'
import { STRINGS_SINCE, Strings } from './strings.ts'
import { onTank } from './tanks.ts'
import { MirrorLake, sound, waterMaterial } from './water.ts'
import { Wires } from './wires.ts'
import type { Meta, Road, Season, WaterFile } from './types.ts'
import type { Quality } from './pipeline.ts'

const WHITE = new THREE.Color(0xffffff)
/** When Highway 24 opened as a freeway through town. */
const FREEWAY_YEAR = 1957
/** When the station opened. */
/** Signals on mast arms, and these signs. */
const SIGNAL_YEAR = 1958
/** When a scout put up signs at the creeks. */
const CREEK_SIGNS_YEAR = 2024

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
interface Upright {
  x: number
  z: number
  y: number
  r: number
}

/** Side of a square of `stood`, in metres, and the widest reach it answers for. */
const STAND = 6
const NARROW = 2
/** Square metres of the largest hole in a street that is taken for a gap in the survey. */
const LARGEST_GAP = 120
/** Side of a square of `wheels`, in metres. */
const LANE_CELL = 32
/** Side of a square of `World.deckGrid`, in metres. */
const DECK_CELL = 32
const NO_DECKS: Deck[] = []
/** Whoever is this far below a bridge, in metres, walks under it. The freeway's have girders. */
const HEADROOM = 1.7
const BELOW = 2.1
/** As steep as a parked car stands. Where it would be more, the stall was traced over a bank or a curb. */
const STEEP = 0.26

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
  /** What they, the shop windows and the headlamps light up. */
  readonly lamplight: Lamplight
  readonly glints = new Glints()
  /** Glare that goes on and off with the street lamps. */
  private readonly glare: Halos[] = []
  /** Lights in the boulevard's trees around the holidays. */
  private strings: Strings | null = null
  private winter = false
  private readonly meta: Meta
  private readonly tileset: TileSet
  private readonly present = new Set<string>()
  private readonly richTiles = new Set<string>()
  private readonly pavedTiles = new Set<string>()
  /** The streets as surveyed. */
  readonly pavement: Pavement
  private readonly built = new Map<string, THREE.Group>()
  /** Tiles whose windows are among the lights. */
  private readonly lit = new Set<string>()
  private readonly empty = new Set<string>()
  private readonly inflight = new Map<string, Promise<void>>()
  private readonly fails = new Map<string, number>()
  private readonly retryAt = new Map<string, number>()
  private readonly ready: { key: string; tile: VectorTile }[] = []
  private readonly streetNames: THREE.Mesh[] = []
  private namesHidden = false
  /** Shared by every painted name, including the dark stroke baked into the texture. */
  private readonly streetFade = uniform(0)
  private baseUrl = ''
  private readonly segGrid = new Map<string, Seg[]>()
  /** Answers of `segsAround`. Streets never move. */
  private readonly segsNear = new Map<number, Seg[]>()
  private readonly shops: { x: number; z: number; wall: number }[] = []
  private readonly postsFile: PostsFile
  private posts: Posts | null = null
  private terrain: Terrain | null = null
  /** Below 1, hills coarsen closer to the camera. */
  private terrainReach = 1
  /** What the ground is made of, from the aerial survey. */
  cover: GroundCover | null = null
  /** Every tree in town. Null if its files did not load. */
  forest: Forest | null = null
  private segCell = 40
  /** Null until the water is in. */
  creeks: Creeks | null = null
  /** Over the creeks, and what keeps people from walking off them. */
  private readonly bridges: Bridge[]
  private readonly railings = new Guard()
  /** Highway 24, and the tracks down the middle of it. Null until their file is in. */
  freeway: Freeway | null = null
  bart: Bart | null = null
  /** Poles and wires, and what else stands by the road. Null until their file is in. */
  wires: Wires | null = null
  private fixtures: Fixtures | null = null
  private readonly poles: { x: number; z: number; r: number }[] = []
  private readonly drives = new Outlines()
  /** Paths to the front doors. */
  private readonly walks = new Outlines()
  /** Where traffic drives, a point every few metres, x and z in turn. */
  private wheels = new Map<string, number[]>()
  /** Beds, lawns and paving laid by hand, tile by tile, each with the box around it as west, north, east, south. */
  private readonly laid = new Map<string, { ring: Ring; box: [number, number, number, number] }[]>()
  /** Squares of `STAND` metres with what stands in or near them, and what they were worked out from. */
  private readonly stood = new Map<number, Upright[]>()
  private stoodFor: unknown[] = []
  /** Tiles whose driveways and front paths are known. */
  private readonly driven = new Set<string>()
  readonly homes: Homes
  /** Downtown, as measured. */
  private readonly blocks: Shops
  private readonly halls: HallRow[]
  /** Metres around the camera where houses have their doors, trim and planting. */
  private yardReach = 220
  private readonly reedGeo = reedClump()
  private readonly bushMat: THREE.Material
  private reedMat: THREE.Material
  private reservoir: THREE.Mesh | null = null
  private reflective: MirrorLake | null = null
  /** The reservoir is close by and has no mirror of its own, so it needs the last picture. */
  lakeside = false
  private readonly paperMat: THREE.Material
  /** One material for each skin a downtown building can wear. */
  private readonly skinMats: Record<SkinName, THREE.Material>
  private readonly roofMat: THREE.Material
  private readonly walkMat: MeshStandardNodeMaterial
  private readonly trailMat = trailMaterial()
  private eraYear = 2026
  /** Rings of 512 m tiles kept around the player. */
  private tileReach = 2
  private readonly parkedCars = new CarPark()
  readonly townGlassMat: MeshStandardNodeMaterial
  private readonly paverMat: MeshStandardNodeMaterial
  private readonly streetMats: PavingMaterials
  private readonly paintMat = roadPaintMaterial(symbolSheet(UI_FONT))
  private readonly edging: Edging = { bricked: inPaved, drive: (x, z) => this.drives.has(x, z) }
  private readonly waterMat: MeshStandardNodeMaterial
  private eraBits: { obj: THREE.Object3D; startYear: number | null; endYear: number | null }[] = []

  /** Built, and waiting for whoever owns the renderer to `show` it. */
  readonly finished: THREE.Object3D[] = []
  /** Scenery still to build, in order. */
  private readonly chores: Work[] = []
  /** The tile under construction. */
  private site: { key: string; work: Work } | null = null

  constructor(scene: THREE.Scene, meta: Meta, height: Heightfield, roads: Road[], tileset: TileSet, homes: HomeRow[], shops: ShopRow[], halls: HallRow[], posts: PostsFile, textures: Textures, baseUrl: string, bridges: Bridge[]) {
    this.meta = meta
    this.postsFile = posts
    this.height = height
    this.roads = roads
    this.tileset = tileset
    this.baseUrl = baseUrl
    for (const pair of tileset.present) this.present.add(tileKey(pair[0], pair[1]))
    for (const pair of tileset.rich) this.richTiles.add(tileKey(pair[0], pair[1]))
    for (const pair of tileset.paved) this.pavedTiles.add(tileKey(pair[0], pair[1]))
    this.pavement = new Pavement(height)
    this.waterLevel = height.waterLevel
    this.lamplight = new Lamplight(height, this.blockers)
    scene.add(this.lamplight)
    this.blockers.posts = (x, z, reach) => this.uprights(x, z, reach)
    this.bridges = bridges
    for (const bridge of bridges) {
      this.decks.push(...bridge.decks())
      bridge.fence(this.railings)
    }
    this.blockers.rails = (x, z, radius, y) => {
      if (this.memoryFloor !== null) return null
      const own = this.railings.push(x, z, radius, y) ?? (this.freewayOpen ? this.freeway?.guard.push(x, z, radius, y) : null)
      return own ?? (this.eraYear < BART_YEAR ? null : this.bart?.guard.push(x, z, radius, y)) ?? null
    }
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
    this.waterMat = waterMaterial()
    this.streetMats = { asphalt: streetMaterial(), concrete: flatworkMaterial(), brick: this.paverMat }
    this.roofMat = pavingMaterial('concrete', 0.92, 0.25)
    this.walkMat = pavingMaterial('concrete', 0.92, 0.3)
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
    this.halls = halls
    const neighborhood: Neighborhood = {
      nearestRoad: (x, z, max) => this.nearestRoad(x, z, max),
      access: (x, z, max) => this.access(x, z, max),
      onStreet: (x, z) => this.pavement.asphalt(x, z) !== null,
      onTrail: (x, z) => this.onTrail(x, z),
      inCreek: (x, z) => (this.creeks?.shore(x, z) ?? 9) < 0.6 || this.height.filled(x, z) - this.height.sample(x, z) > 0.3,
    }
    this.homes = new Homes(homes.filter(([x, z]) => !onTank(x, z)), height, neighborhood, this.finished)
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
    yield* this.addPosts(this.postsFile)
    const crosses = raiseCrosses(this.height)
    this.root.add(crosses)
    this.tagSpan(crosses, CROSSES_YEAR, null)
  }

  /** Highway 24 and BART, on their bridges. */
  *openFreeway(file: FreewayFile): Work {
    const freeway = new Freeway(file, this.height)
    const group = new THREE.Group()
    group.name = 'freeway'
    const structure = structureMaterial()
    yield* freeway.build(group, { asphalt: this.streetMats.asphalt, paint: this.paintMat, structure })
    const tops = yield* raiseGuides(group, freeway, this.height)
    this.decks.push(...tops.map((deck) => ({ ...deck, perch: FREEWAY_YEAR })))
    this.root.add(group)
    this.tagSpan(group, FREEWAY_YEAR, null)
    this.freeway = freeway
    const bart = new Bart(file, this.height)
    yield
    yield* bart.build(structure)
    this.root.add(bart.root)
    this.tagSpan(bart.root, BART_YEAR, null)
    this.lamplight.kindle(bart.station.shines)
    this.glare.push(bart.station.halos)
    yield
    const { lid, plugs } = bart.concourse((poly, top) => this.blockers.add('concourse', poly, top, BART_YEAR), (poly, top) => this.blockers.cover('concourse', poly, top, BART_YEAR), this.decks)
    this.root.add(lid, plugs)
    this.tagSpan(plugs, null, BART_YEAR - 1)
    this.bart = bart
    const shut = (since: number) => (poly: number[], top: number) => this.blockers.add('freeway', poly, top, since)
    yield* freeway.shut(shut(FREEWAY_YEAR))
    yield* bart.shut(shut(BART_YEAR))
  }

  plant(forest: Forest, quality: Quality): void {
    this.forest = forest
    forest.setQuality(quality)
    this.root.add(forest.root)
  }

  /** Trunks and poles near a spot, for whoever might walk into one. */
  private uprights(x: number, z: number, reach: number): Iterable<Upright> {
    if (reach > NARROW) return this.allUprights(x, z, reach)
    // Everybody on the sidewalk asks this in every frame, and what stands there hardly ever changes.
    const sources = [this.forest, this.posts, this.wires, this.fixtures, this.freewayOpen ? this.freeway : null, this.eraYear]
    if (sources.some((source, i) => source !== this.stoodFor[i]) || this.stood.size > 6000) {
      this.stoodFor = sources
      this.stood.clear()
    }
    const [i, j] = [Math.floor(x / STAND), Math.floor(z / STAND)]
    const key = (i + 5000) * 10000 + j + 5000
    let list = this.stood.get(key)
    if (!list) this.stood.set(key, (list = [...this.allUprights((i + 0.5) * STAND, (j + 0.5) * STAND, STAND * 0.71 + NARROW)]))
    return list
  }

  private *allUprights(x: number, z: number, reach: number): Iterable<Upright> {
    if (this.forest) yield* this.forest.trunks(x, z, reach)
    if (this.posts) yield* this.posts.near(x, z, reach)
    if (this.wires) yield* this.wires.around(x, z, reach)
    if (this.fixtures) yield* this.fixtures.around(x, z, reach)
    if (this.freeway && this.freewayOpen) yield* this.freeway.columns(x, z, reach)
  }

  /** Benches and planters along the boulevard. */
  dressStreets(): void {
    dressTown(this.root, this.postsFile, this.height, this.bushMat)
  }

  /** Scenery for the slack in later frames. */
  furnish(): void {
    const { spawn } = this.meta
    this.chores.push(this.raiseHomes(spawn.x, spawn.z), this.lamplight.prepare())
    this.later((stage) => {
      dressDistricts(stage, this.height)
      this.poles.push({ x: 1124, z: 130, r: 1.15 }, { x: 1140, z: 118, r: 1.15 })
    })
    this.later((stage) => dressFifties(this, stage))
  }

  /** Overhead lines, hydrants, bus stops, water tanks, the docks and the tower of the reservoir, and the holiday lights. */
  *equip(file: FixturesFile): Work {
    const wires = new Wires(file, this.height)
    yield
    yield* wires.build()
    this.finished.push(wires.root)
    this.wires = wires
    for (const pole of wires.poles) this.poles.push({ x: pole.x, z: pole.z, r: 0.85 })
    yield
    const fixtures = new Fixtures(file, this.height, (x, z, max) => this.nearestRoad(x, z, max))
    yield* fixtures.build((poly, top, since) => this.blockers.add('fixtures', poly, top, since), (poly, top, since) => this.blockers.cover('fixtures', poly, top, since))
    this.tagSpan(fixtures.stops, BUSES_SINCE, null)
    this.finished.push(fixtures.root)
    this.fixtures = fixtures
    this.decks.push(...fixtures.slabs)
    yield
    const shore = new THREE.Group()
    shore.name = 'shore'
    yield* buildShore(shore, file.shore, this.height, this.decks)
    this.blockers.add('fixtures', Array.from({ length: 12 }, (_, i) => [file.shore.tower[0] + Math.cos((i / 6) * Math.PI) * 2.2, file.shore.tower[1] + Math.sin((i / 6) * Math.PI) * 2.2]).flat(), this.waterLevel + 11)
    this.finished.push(shore)
    if (!this.forest) return
    const strings = new Strings(file.strings, this.forest)
    yield* strings.hang()
    this.lamplight.kindle(strings.shines)
    this.glare.push(strings.halos)
    this.strings = strings
    this.decorate()
    this.root.add(strings.root)
  }

  /** Get something done in quiet moments, a slice at a time. */
  chore(work: Work): void {
    this.chores.push(work)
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

  /** The houses, and then the glare of the lanterns at their doors. */
  private *raiseHomes(x: number, z: number): Work {
    const lit: Shine[] = []
    yield* this.homes.raise(x, z, (shines) => {
      lit.push(...shines)
      this.lamplight.kindle(shines)
    })
    const halos = new Halos(lit.length)
    for (const { x, y, z, color } of lit) halos.put(x, y, z, 0.42, color[0] * 0.3, color[1] * 0.3, color[2] * 0.3)
    halos.send()
    this.glare.push(halos)
    this.root.add(halos.mesh)
  }

  /** Switch the lamps of the town on, or off. */
  light(power: number): void {
    dusk.value = power
    for (const halos of this.glare) halos.show(power > 0.01)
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
    this.decorate()
  }

  /** Put up the holiday lights, or take them down. */
  private decorate(): void {
    this.lamplight.setTime(this.eraYear, this.winter)
    if (this.strings) this.strings.root.visible = this.winter && this.eraYear >= STRINGS_SINCE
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
        this.insertSeg(this.segGrid, seg)
      }
    }
    this.segsNear.clear()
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

  signals(): readonly Signal[] {
    return this.posts?.signals ?? []
  }

  /** Start on the streaks that lamps leave on a wet street, with everything that never moves. */
  glisten(eye: THREE.Vector3, ahead: THREE.Vector3, lit: number, show: number, time: number): void {
    this.glints.begin(eye, ahead, lit, show)
    if (show && this.posts?.root.visible) this.posts.lenses.shining(time, eye, 150, (...spark) => this.glints.offer(...spark))
  }

  /** Where traffic halts for a sign, and the way it is going. */
  halts(): readonly { x: number; z: number; dx: number; dz: number }[] {
    return this.posts?.stops ?? []
  }

  private insertSeg(grid: Map<string, Seg[]>, seg: Seg): void {
    const cell = (v: number) => Math.floor(v / this.segCell)
    const i1 = cell(Math.max(seg.ax, seg.bx))
    const j1 = cell(Math.max(seg.az, seg.bz))
    for (let j = cell(Math.min(seg.az, seg.bz)); j <= j1; j++) {
      for (let i = cell(Math.min(seg.ax, seg.bx)); i <= i1; i++) {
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
    const key = ((i + 500) * 1000 + j + 500) * 8 + radius
    const known = this.segsNear.get(key)
    if (known) return known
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
    this.segsNear.set(key, out)
    return out
  }

  /** Floors above the ground or the water, such as a pier. Only ever add to them. */
  readonly decks: Deck[] = [...DECK_FLOORS]
  /** The same by squares of `DECK_CELL` metres, and how many of them are in there. */
  private readonly deckGrid = new Map<number, Deck[]>()
  private decksFiled = 0

  private decksBy(x: number, z: number): Deck[] {
    const key = (i: number, j: number) => (i + 2048) * 4096 + j + 2048
    for (; this.decksFiled < this.decks.length; this.decksFiled++) {
      const deck = this.decks[this.decksFiled]
      const far = Math.hypot(deck.w, deck.d) / 2
      const [i0, i1, j0, j1] = [deck.x - far, deck.x + far, deck.z - far, deck.z + far].map((v) => Math.floor(v / DECK_CELL))
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const list = this.deckGrid.get(key(i, j))
          if (list) list.push(deck)
          else this.deckGrid.set(key(i, j), [deck])
        }
      }
    }
    return this.deckGrid.get(key(Math.floor(x / DECK_CELL), Math.floor(z / DECK_CELL))) ?? NO_DECKS
  }

  /** Height of the highest deck at a place, or -Infinity. Someone at height `refY` may be under a bridge. */
  private deckAt(x: number, z: number, refY: number | null = null): number {
    let y = -Infinity
    for (const deck of this.decksBy(x, z)) {
      const top = deckTop(deck, x, z)
      if (deck.perch && (refY === null || refY < top - 0.9 || this.eraYear < deck.perch)) continue
      if (top > y && !(deck.over && refY !== null && refY < top - HEADROOM)) y = top
    }
    return y
  }

  /** Flat floor while a memory portal has moved the walker off the heightfield. */
  memoryFloor: number | null = null

  /**
   * What holds up someone at height `refY`: the ground, the street, or the freeway if they are not under
   * it. Without a height, a bridge does not count.
   */
  surface(x: number, z: number, refY: number | null): number {
    if (this.memoryFloor !== null) return this.memoryFloor
    const low = this.height.sample(x, z)
    const street = this.pavement.at(x, z)
    // In a creek, with the street overhead.
    const beneath = street !== null && refY !== null && Math.max(refY, low) < street - HEADROOM
    const deck = this.deckAt(x, z, refY)
    let ground = Math.max(street === null || beneath ? low : street, deck)
    const over = this.bart?.over(x, z) ?? null
    // Before the station came, there was no hall to stand in.
    if (over !== null && this.eraYear < BART_YEAR) ground = over
    const road = this.highway(x, z) ?? over
    if (road === null) return ground
    return (refY === null ? road <= ground + 2.4 : refY > road - BELOW) ? Math.max(road, deck) : ground
  }

  /** The underside of a bridge over someone at height `y`, or Infinity in the open. */
  soffit(x: number, z: number, y: number): number {
    if (this.memoryFloor !== null) return Infinity
    const deck = this.height.span(x, z)
    if (deck !== null && y < deck - HEADROOM) return deck - 0.8
    const road = this.overhead(x, z)
    // Where the road lies on the ground, nobody is under it.
    return road !== null && Math.max(y, this.height.sample(x, z)) < road - BELOW ? road - GIRDERS : Infinity
  }

  /** Where a raindrop ends: on the street, a roof, a bridge or the water. */
  topAt(x: number, z: number): { y: number; water: boolean } {
    const y = Math.max(this.surface(x, z, Infinity), this.blockers.lidAt(x, z))
    const water = this.memoryFloor === null && y < this.waterline && (this.height.flag(x, z) & F_WATER) !== 0
    return { y: water ? this.waterline : y, water }
  }

  /** Asphalt under someone at height `y`, on the ground or on a bridge. */
  onPaved(x: number, z: number, y: number): boolean {
    const street = this.pavement.asphalt(x, z)
    if (street !== null && Math.abs(street - y) < 2.2) return true
    if (Math.abs(this.deckAt(x, z) - y) < 2.2) return true
    const road = this.highway(x, z)
    return road !== null && Math.abs(road - y) < 2.2
  }

  /** On the planks of a pier or a dock. */
  onBoards(x: number, z: number, y: number): boolean {
    return this.decksBy(x, z).some((deck) => deck.boards && Math.abs(deckTop(deck, x, z) - y) < 0.6)
  }

  /** Whether Highway 24 has been built yet, and is where you are. */
  get freewayOpen(): boolean {
    return this.eraYear >= FREEWAY_YEAR && this.memoryFloor === null
  }

  /** Height of the freeway, a bridge of BART or the station platform at a place, in the years it was there. */
  private highway(x: number, z: number): number | null {
    if (this.eraYear < FREEWAY_YEAR) return null
    return (this.eraYear < BART_YEAR ? null : this.bart?.at(x, z)) ?? this.freeway?.at(x, z) ?? null
  }

  /** The same without the platform, which has a ceiling of its own below it. */
  private overhead(x: number, z: number): number | null {
    if (this.eraYear < FREEWAY_YEAR) return null
    return this.freeway?.at(x, z) ?? (this.eraYear < BART_YEAR ? null : this.bart?.decks.at(x, z)) ?? null
  }

  /** On the freeway or the tracks, or right under them, where no animal goes. */
  barred(x: number, z: number): boolean {
    return this.highway(x, z) !== null
  }

  /** Closest paved approach, used to keep a house off the asphalt. */
  nearestRoad(x: number, z: number, max = 72): { x: number; z: number; dx: number; dz: number; w: number } | null {
    return this.closestRoad(x, z, max, 2, () => true)
  }

  /** Where something from a house joins the street, which is not on a bridge or beside the walls at its ends. */
  private access(x: number, z: number, max: number): ReturnType<World['nearestRoad']> {
    const road = this.nearestRoad(x, z, max)
    if (!road) return null
    const bridge = (d: number) => this.height.span(road.x + road.dx * d, road.z + road.dz * d) !== null
    if (![-5, -2.5, 0, 2.5, 5].some(bridge)) return road
    let best = road
    let least = Infinity
    for (const way of [-1, 1]) {
      let d = 0
      for (let ahead = 0; ahead < 45; ahead++) if (bridge(way * ahead)) d = ahead + 6
      const at = this.nearestRoad(road.x + road.dx * way * d, road.z + road.dz * way * d, 6)
      const far = at ? Math.hypot(at.x - x, at.z - z) : Infinity
      if (at && far < least) [best, least] = [at, far]
    }
    return best
  }

  /** Note where the wheels of every car in town go, for `drivenOver`. */
  private *noteWheels(): Work {
    if (this.wheels.size) return
    const wheels = new Map<string, number[]>()
    for (const [n, road] of this.roads.entries()) {
      if (n % 60 === 0) yield
      if (road.d || road.w < 6 || /service|motorway|trunk|_link/.test(road.t)) continue
      const line = bends(road)
      // Where no lane was measured, cars keep a quarter of the street from its middle.
      const guess = clamp(road.w * 0.25, 1.55, 3.1)
      for (let i = 0; i + 1 < line.length; i++) {
        const { x, z, lanes = road.o ? [0] : [guess, guess, guess, guess] } = line[i]
        const [dx, dz] = [line[i + 1].x - x, line[i + 1].z - z]
        const len = Math.hypot(dx, dz) || 1
        // Onward first, then back, each to the right of its own way. Every five metres is often enough.
        for (const [k, off] of lanes.entries()) {
          for (let d = 0; d < len; d += 5) {
            const side = lerp(off, line[i + 1].lanes?.[k] ?? off, d / len) * (k < 2 ? 1 : -1)
            const [px, pz] = [x + (dx * d - dz * side) / len, z + (dz * d + dx * side) / len]
            const key = `${Math.floor(px / LANE_CELL)},${Math.floor(pz / LANE_CELL)}`
            const list = wheels.get(key)
            if (list) list.push(px, pz)
            else wheels.set(key, [px, pz])
          }
        }
      }
    }
    this.wheels = wheels
  }

  /** Whether a lane of traffic runs over a ring, or too close beside it for a car. */
  private drivenOver(ring: Ring): boolean {
    const xs = ring.map((p) => p[0])
    const zs = ring.map((p) => p[1])
    const cell = (v: number) => Math.floor(v / LANE_CELL)
    for (let i = cell(Math.min(...xs) - 1); i <= cell(Math.max(...xs) + 1); i++) {
      for (let j = cell(Math.min(...zs) - 1); j <= cell(Math.max(...zs) + 1); j++) {
        const list = this.wheels.get(`${i},${j}`) ?? []
        for (let k = 0; k < list.length; k += 2) if (within(ring, list[k], list[k + 1]) || toEdge(ring, list[k], list[k + 1]) < 0.8) return true
      }
    }
    return false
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

  /** Asphalt, a sidewalk, the paving of a house, the freeway or a creek. Grass tufts stay off these. */
  paved(x: number, z: number): boolean {
    return this.pavement.at(x, z) !== null || this.drives.has(x, z) || this.walks.has(x, z) || this.highway(x, z) !== null || this.height.before(x, z) !== null || this.height.span(x, z) !== null || (this.creeks?.shore(x, z) ?? 1) < 0.2
  }

  /** On a bed, a lawn or paving that was laid by hand. */
  planted(x: number, z: number): boolean {
    const i = Math.floor((x - this.tileset.originX) / this.tileset.tileMeters)
    const j = Math.floor((z - this.tileset.originZ) / this.tileset.tileMeters)
    return this.laid.get(`${i},${j}`)?.some(({ ring, box }) => x > box[0] && x < box[2] && z > box[1] && z < box[3] && within(ring, x, z)) ?? false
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

  useReflections(scale: number): void {
    if (!this.reservoir || this.reflective) return
    this.reflective = new MirrorLake(this.reservoir, scale)
    this.reflective.visible = false
    this.reservoir.parent?.add(this.reflective)
  }

  /** The mirror draws the scene a second time, so it only runs beside the reservoir. */
  private pickWater(eye: THREE.Vector3): void {
    const mesh = this.reservoir
    if (!mesh) return
    mesh.geometry.boundingSphere ?? mesh.geometry.computeBoundingSphere()
    const ball = mesh.geometry.boundingSphere
    const near = ball !== null && Math.hypot(eye.x - ball.center.x, eye.z + ball.center.y) < ball.radius + 120 && eye.y < mesh.position.y + 90
    this.lakeside = near && !this.reflective
    if (!this.reflective) return
    this.reflective.visible = near
    mesh.visible = !near
  }

  /** Drop the mirror and put the plain water back. */
  clearReflections(): void {
    this.reflective?.dispose()
    this.reflective = null
    if (this.reservoir) this.reservoir.visible = true
  }

  /** True when the tile under this point is already built, or there is no tile to build. */
  settled(x: number, z: number): boolean {
    const [tx, tz] = tileOf(x, z, this.tileset.originX, this.tileset.originZ, this.tileset.tileMeters)
    return this.resident(tileKey(tx, tz))
  }

  private resident(key: string): boolean {
    return this.built.has(key) || this.empty.has(key)
  }

  /** Whether somebody up at `y` is down by the ground, and not on a bridge over it. */
  private below(x: number, z: number, y: number, room: number): boolean {
    const deck = this.height.span(x, z)
    return y < this.height.sample(x, z) + room && (deck === null || y < deck - 0.4)
  }

  /** Whether feet or wheels are in the water of a creek. */
  wading(x: number, z: number, y: number): boolean {
    return this.memoryFloor === null && (this.creeks?.shore(x, z) ?? 1) < -0.1 && this.below(x, z, y, 0.5)
  }

  placeName(x: number, z: number, y: number): string {
    const creek = this.creeks?.name(x, z)
    if (creek && this.below(x, z, y, 3)) return creek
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
    const part = partOf(x, z)
    if (part) return part
    if (this.height.sample(x, z) > this.waterLevel + 40) return 'The hills'
    return 'Lafayette'
  }

  setSeason(season: Season): void {
    hillDry.value = season === 'summer' ? 1 : season === 'spring' ? 0.12 : 0
    this.winter = season === 'winter'
    this.decorate()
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

  /** Last step of the rig: never render from inside a wall or a pole, or from under the floor. */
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
    const floor = this.surface(px, pz, y) + 0.55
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
    this.wires?.update(camera.position)
    this.fixtures?.update(camera.position)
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
    this.posts?.tick(time)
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
    this.blockers.clear(key)
    this.parkedCars.delete(key)
    this.laid.delete(key)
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
      if (mesh.userData.label === 'sign') {
        const mat = mesh.material as THREE.MeshStandardMaterial
        mat.map?.dispose()
        mat.dispose()
      }
    })
    this.built.delete(key)
  }

  /** Height of the water you see on the reservoir. */
  get waterline(): number {
    return this.reservoir?.position.y ?? this.waterLevel
  }

  /** What grows at a point. See `Cover`. */
  coverAt(x: number, z: number): number {
    return this.cover?.at(x, z) ?? Cover.straw
  }

  private buildWater(water: WaterFile): THREE.Group {
    const group = new THREE.Group()
    let widest = 0
    for (const body of water.bodies) {
      if (body.p.length < 6) continue
      const level = (body.level || this.waterLevel) + 0.12
      const rim = toBank(body.p, level, this.height)
      // Drawn flat in x and y, then laid down by the mesh, which is how the mirror finds its plane.
      const shape = new THREE.Shape()
      for (const [i, [x, z]] of rim.entries()) i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.waterMat)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.y = level
      mesh.name = 'water'
      if (body.p.length > widest) {
        widest = body.p.length
        this.reservoir = mesh
        wetBank(level, rim)
        sound(level, rim, this.height)
      }
      group.add(mesh)
    }
    this.creeks = new Creeks(water.creeks)
    group.add(this.creeks.mesh)
    return group
  }

  /** Lamps, signals and signs. */
  private *addPosts(file: PostsFile): Work {
    const posts = new Posts(file, this.height)
    this.posts = posts
    this.lamps = new StreetLamps(this.root, posts.lamps, this.height, this.lampMat)
    this.glare.push(this.lamps.halos)
    this.lamplight.kindle(this.lamps.shines())
    this.glints.stand(this.lamps.shines(), (x, z) => this.height.top(x, z))
    for (const lamp of posts.lamps) if (!lamp.hung) this.poles.push({ x: lamp.x, z: lamp.z, r: lamp.acorn ? 0.5 : 0.8 })
    yield* posts.build(file, this.height)
    this.root.add(posts.root)
    this.tagSpan(posts.root, SIGNAL_YEAR, null)
    if (posts.brooks) this.tagSpan(posts.brooks, CREEK_SIGNS_YEAR, null)
    if (posts.halos) this.glare.push(posts.halos)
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
    const sod = new MeshBuilder()
    const sheets = { paver: pavers, slab: slabs, sod }
    const bushes: Bush[] = []
    const clumps: Bush[] = []
    const laid: { ring: Ring; box: [number, number, number, number] }[] = []
    this.laid.set(key, laid)
    const ground = (x: number, z: number) => this.height.top(x, z)
    const site: Site = {
      skins,
      text: lettering,
      ground,
      block: (poly, top) => this.blockers.add(key, poly, top, null),
      cover: (poly, top) => this.blockers.cover(key, poly, top),
      // The survey already has every tree in town, in its own spot.
      bush: (x, y, z, wide, tall, tint) => bushes.push({ x, y, z, wide, tall, tint }),
      clump: (x, y, z, wide, tall, tint) => clumps.push({ x, y, z, wide, tall, tint }),
      lay: (what, ring, color, { lift = 0.02, holes = [], tris = faces(ring, holes), street = false } = {}) => {
        const under = street ? (x: number, z: number) => Math.max(ground(x, z), this.pavement.asphalt(x, z) ?? -Infinity) : ground
        drape(sheets[what], [ring, ...holes].flat(), tris, (x, z) => under(x, z) + lift, color)
        const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
        laid.push({ ring, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] })
      },
      pave: (x1, z1, x2, z2) => {
        const len = Math.hypot(x2 - x1, z2 - z1)
        this.apron(pavers, { x1, z1, x2, z2, nx: -(z2 - z1) / len, nz: (x2 - x1) / len }, 12)
      },
    }
    yield* this.settle(group, key)
    yield
    yield* this.noteWheels()
    this.pavement.mend(tx, tz, (hole, curbed) => {
      if (Math.abs(area(hole)) > LARGEST_GAP) return false
      if (this.drivenOver(hole)) return true
      // Without a curb it is nothing anybody built, unless a tree stands in it.
      const [x, z] = heart(hole)
      const reach = Math.max(...hole.map((p) => Math.hypot(p[0] - x, p[1] - z)))
      return !curbed && !this.forest?.trunks(x, z, reach).some((trunk) => within(hole, trunk.x, trunk.z))
    })
    yield
    yield* this.pavement.build(tx, tz, group, this.streetMats, this.edging)
    const paint = this.pavement.paint(tx, tz)
    if (paint) {
      const corner = [this.tileset.originX + tx * meters, this.tileset.originZ + tz * meters] as const
      yield* layPaint(paint, ...corner, this.pavement, ground, group, this.paintMat)
      if (paint.trails) layTrails(paint.trails, ...corner, this.height, group, this.trailMat)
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
      const measured = later ? undefined : this.blocks.find(sx, sz)
      const look = lookFor(sx, sz, (sx * 10 + sz) | 0, measured && coverOf(measured))
      if (look && measured) {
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
      // Outside downtown, houses come from homes.json and everything else from halls.json.
      if (!inDowntown(sx, sz) && !later) continue
      const wallPaint = look ? look.wall : wallHex
      const roofPaint = look ? 0xaaa59b : roofHex
      this.blockers.add(key, poly, this.roofOf(poly, builtHeight), later ? 1973 : null)
      const shop = kind === 'c' || kind === 's' || (name.length > 2 && height > 4)
      let target = look ? skins[look.skin] : later ? (rich ? (shop ? bartShops : bartWalls) : bartPaper) : rich ? (shop ? shops : walls) : paper
      if (look && later) target = bartPaper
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
    const lanes: Roads = {
      any: (x, z, max) => this.nearestRoad(x, z, max),
      street: (x, z, max = 72) => this.closestRoad(x, z, max, 4, (seg) => /^(primary|secondary|tertiary|residential|unclassified)$/.test(seg.cls)),
    }
    // The station's car park got its panels long after the trains came.
    const recent: Site = { ...site, skins: Object.fromEntries(SKINS.map((name) => [name, bartPaper])) as Skins }
    for (const row of this.halls) {
      if (row.x < left || row.x >= left + side || row.z < near || row.z >= near + side) continue
      raiseHall(row.look === 'solar' ? recent : site, row, facing, lanes)
      yield
    }
    for (const place of looseLandmarks(left, near, left + side, near + side)) {
      place.build(site)
      yield
    }
    for (const bridge of this.bridges) {
      if (bridge.x < left || bridge.x >= left + side || bridge.z < near || bridge.z >= near + side) continue
      bridge.build(site)
      yield
    }
    for (const rim of this.pavement.islands(tx, tz)) {
      // The plaza lays its own, and what stands under a station's canopy is no garden. A few islands were
      // measured where cars drive, so they stay bare.
      const taken = (x: number, z: number) => laid.some(({ ring }) => within(ring, x, z)) || (this.height.flag(x, z) & F_BUILDING) !== 0
      if (share(rim, taken) > 0.5 || this.drivenOver(rim)) continue
      plantIsland(site, rim)
      yield
    }
    yield
    this.addMesh(group, walls, this.windowMat, true)
    this.addMesh(group, shops, this.storeMat, true)
    yield
    this.addMesh(group, paper, this.paperMat, true)
    this.addMesh(group, roofs, this.roofMat, true)
    yield
    this.addMesh(group, joinery, this.skinMats.trim, false, true)
    for (const name of SKINS) {
      yield
      this.addMesh(group, skins[name], this.skinMats[name], name !== 'glass' && name !== 'neon', name !== 'glass')
    }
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
    yield
    this.addMesh(group, slabs, this.walkMat, false, true)
    this.addMesh(group, sod, this.skinMats.turf, false, true)
    yield* this.addRoads(group, data.transportation ?? [], rich)
    yield
    plantBushes(group, bushes, this.bushMat)
    yield
    plantClumps(group, clumps, this.bushMat)
    yield
    this.addSigns(data, signs, fronts)
    this.addTenants(group, signs, fronts)
    yield
    const board = lettering.mesh()
    if (board) group.add(board)
    yield
    if (data.reed?.length) this.addReeds(group, data.reed)
    this.built.set(key, group)
    this.finished.push(group)
    if (!this.lit.has(key)) this.lamplight.kindle(throughGlass(skins.glass, ground))
    this.lit.add(key)
    this.lamplight.redo(left, near, left + side, near + side)
  }

  /** What a tile owes its houses: solid walls, driveways, front paths and cars. The houses themselves are in `homes`. */
  private *settle(group: THREE.Group, key: string): Work {
    const { center } = group.userData as { center: { x: number; z: number } }
    const half = this.tileset.tileMeters / 2
    const area = [center.x - half, center.z - half, center.x + half, center.z + half] as const
    let count = 0
    for (const { poly, roof } of this.homes.walls(...area)) {
      this.blockers.add(key, poly, roof, null)
      if (++count % 8 === 0) yield
    }
    yield
    const { drives, walks, cars } = yield* this.homes.gardens(...area)
    if (!this.driven.has(key)) {
      for (const outline of drives) this.drives.add(outline)
      for (const outline of walks) this.walks.add(outline)
    }
    this.driven.add(key)
    const [tx, tz] = key.split(',').map(Number)
    const seen = this.pavement.paint(tx, tz)?.cars.map(([x, z, h]) => ({ x: area[0] + x / 100, z: area[1] + z / 100, heading: (h * Math.PI) / 180 })) ?? []
    // The player's own cars wait by the park.
    const kept = [START.car, START.vintage, START.wagon]
    const all = [...cars, ...seen].filter((car) => !kept.some((own) => Math.hypot(own.x - car.x, own.z - car.z) < 5))
    const level: CarState[] = []
    for (const [i, { x, z, heading }] of all.entries()) {
      if (i % 40 === 0) yield
      const car = this.parkedAt(x, z, heading)
      if (Math.abs(car.pitch) < STEEP && Math.abs(car.roll) < STEEP * 0.6) level.push(car)
    }
    this.parkedCars.set(key, area[0], area[1], level)
  }

  /** A car standing square on whatever ground it is on. */
  private parkedAt(x: number, z: number, heading: number): CarState {
    const [fx, fz] = [Math.sin(heading), -Math.cos(heading)]
    const at = (along: number, across: number) => {
      const [px, pz] = [x + fx * along - fz * across, z + fz * along + fx * across]
      return Math.max(this.pavement.asphalt(px, pz) ?? this.height.sample(px, pz) + 0.03, this.deckAt(px, pz))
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

  /** The street names painted for whoever flies over. */
  private *addRoads(group: THREE.Group, rows: unknown[][], rich: boolean): Work {
    const named: { name: string; cls: string; pts: { x: number; y: number; z: number }[]; len: number }[] = []
    for (const raw of rows) {
      if (!Array.isArray(raw) || raw.length < 10) continue
      const cls = String(raw[0])
      const name = String(raw[1] ?? '')
      const flags = Number(raw[3])
      // Some rows give a number of lanes before the first point.
      const lanes = Number(raw[4])
      const coordAt = lanes >= 0 && lanes <= 12 && Math.abs(Number(raw[5])) > 30 ? 5 : 4
      if (name.length < 3 || cls === 'service') continue
      if ((flags & 2) !== 0 || /^(path|track|footway|steps|cycleway)$/.test(cls)) continue
      const rawPts: { x: number; y: number; z: number }[] = []
      for (let i = coordAt; i + 2 < raw.length; i += 3) {
        rawPts.push({ x: Number(raw[i]), y: Number(raw[i + 1]), z: Number(raw[i + 2]) })
      }
      if (rawPts.length < 2) continue
      const high = /^(motorway|trunk)/.test(cls)
      const pts = drapePath(rawPts, (x, z) => (high ? this.freeway?.at(x, z) : null) ?? this.height.top(x, z), 4)
      let len = 0
      for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z)
      named.push({ name, cls, pts, len })
      yield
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
      if (/^(motorway|trunk)/.test(cls)) this.tagSpan(decal, FREEWAY_YEAR, null)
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
    this.namesHidden = false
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
    if (hidden && this.namesHidden) return
    this.namesHidden = hidden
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

  /** What the shops downtown are called, on their fronts. Elsewhere halls.json has the lettering. */
  private addSigns(data: VectorTile, signs: SignBoard, fronts: Front[]): void {
    const seen = new Set<string>()
    for (const raw of data.poi ?? []) {
      if (!Array.isArray(raw) || raw.length < 4) continue
      const [name, x, z] = [String(raw[0]), Number(raw[2]), Number(raw[3])]
      // A painting indoors has no sign outside.
      if (raw[1] === 'artwork') continue
      if (name.length < 2 || /^\d+$/.test(name.trim()) || seen.has(name.toLowerCase()) || !inDowntown(x, z)) continue
      seen.add(name.toLowerCase())
      // These have their own lettering.
      if (/park theater|lafayette library|community hall|^postino$|^sideboard$/i.test(name)) continue
      signs.add(name, x, z, fronts, this.height.sample(x, z), this.nearestRoad(x, z))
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
}
