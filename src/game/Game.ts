import { lettering } from './pieces.ts'
import * as THREE from 'three'
import { F_BUILDING, F_WATER, Heightfield } from './height.ts'
import type { HomeRow } from './homes.ts'
import type { HallRow } from './halls.ts'
import { Sights } from './sights.ts'
import type { ShopRow } from './shops.ts'
import { whereabouts } from './whereabouts.ts'
import { unpack } from './unpack.ts'
import { World } from './world.ts'
import { Ambience, type Underfoot } from './ambience.ts'
import { Fauna } from './animals/fauna.ts'
import type { Dog } from './animals/dog.ts'
import { Neighbors } from './animals/notes.ts'
import { Cover } from './ground.ts'
import { Walker, type FlightInput } from './actor.ts'
import { Bike, Car, Helicopter, NO_HANDS, Wagon, type VehicleInput } from './vehicles.ts'
import { ChaseCamera, type Motion } from './camera.ts'
import { Input } from './input.ts'
import type { Doing } from './controls.ts'
import { AudioBus } from './audio.ts'
import { Atmosphere } from './atmosphere.ts'
import type { Bus, Buses, Call } from './buses.ts'
import { BusSeat } from './passenger.ts'
import { Traffic, type Mover } from './traffic.ts'
import { Collectibles } from './collectibles.ts'
import { Discover, type ViewSpot } from './discover.ts'
import { loadStories } from './stories.ts'
import { loadStorefronts } from './storefronts.ts'
import { Hud } from './ui.ts'
import { blurAmount, createTextures, eraFilm, gradeGolden, loadWear } from './materials.ts'
import { castGlow } from './people.ts'
import { lookOften } from './mirror.ts'
import { Picture, prefersMobile, type Quality } from './pipeline.ts'
import { Meadow } from './meadow.ts'
import { Forest, loadBeyond, loadForest } from './forest.ts'
import { Horizon, loadFarPhoto, loadHorizon } from './horizon.ts'
import { streamSurfaces } from './cc0.ts'
import { loadCover, loadGround } from './ground.ts'
import { spanCreeks } from './bridges.ts'
import { digConcourse } from './concourse.ts'
import { loadFreeway } from './freeway.ts'
import { layer } from './fog.ts'
import { rainfall, wetness } from './wet.ts'
import { murk, projectSun, shaftGain } from './wind.ts'
import { Feel } from './feel.ts'
import { Garage, CAR_NAMES } from './garage.ts'
import { Litter } from './litter.ts'
import { forwardFromHeading, rightFromHeading } from './math.ts'
import type { TileSet } from './tiles.ts'
import { carGlints, headlamps, loadCar, loadCraft } from './cars.ts'
import { KIDS, loadKid, loadKids, saveKid, type KidId } from './kids.ts'
import { MemoryPortals, loadSplatManifest } from './splats.ts'
import { ERA_BY_ID, asToday, loadEra, loadEraCopy, saveEra, type EraId, type EraSpec, type ThenNow } from './eras.ts'
import { loadHistory } from './history.ts'
import { Feats, Rewards } from './arcade.ts'
import { Activities } from './beams.ts'
import { Deliveries } from './deliveries.ts'
import type { PostsFile } from './posts.ts'
import { layRoads, type RoadRow } from './roads.ts'
import { Router } from './route.ts'
import { Chevrons } from './chevrons.ts'
import { TownMap } from './map/map.ts'
import type { Spot } from './map/spots.ts'
import { Tour } from './tour.ts'
import { going, type Find, type Going, type Lead } from './trip.ts'
import { feet, mph } from './units.ts'
import { Colors } from './fun/colors.ts'
import type { FixturesFile } from './fixtures.ts'
import { loadDoors } from './numbers.ts'
import { Rain } from './rain.ts'
import { Rainbow } from './rainbow.ts'
import { Fun } from './fun/fun.ts'
import type { Who } from './fun/types.ts'
import { finish, frameDone, lendScheduler, rest, type Work } from './slices.ts'
import { createTownClock } from './period.ts'
import { START } from './start.ts'
import { StreetAtlas } from './streets.ts'
import type { CamKind, CamMode, Meta, RideKind, Road, WaterFile } from './types.ts'

type Mount = Bike | Car | Wagon | Helicopter | BusSeat

/** When a bus gets to a stop, as the board there puts it. */
const when = ({ seconds, left }: { seconds: number; left: number }) =>
  left < 1 ? 'here now' : left < 60 ? 'pulling in' : seconds < 45 ? 'coming up the road' : `${Math.round(seconds / 60) || 1} min away`

let softenedNoted = false

/** What to give up, in order, when frames run slow. */
const PACE = [
  { scale: 1, trim: false, drop: false },
  { scale: 0.84, trim: false, drop: false },
  { scale: 0.7, trim: false, drop: false },
  { scale: 0.7, trim: true, drop: false },
  { scale: 0.7, trim: true, drop: true },
]

/** Metres around the start that are built before the title comes alive. */
const NEIGHBOURS = 300
/** Milliseconds a finished street waits for its shaders before it is shown regardless. */
const PATIENCE = 2500
/** The taller of the two, hat included, in metres. */
const KID_HEIGHT = 1.5

export class Game {
  private picture!: Picture
  private meadow: Meadow | null = null
  private fauna: Fauna | null = null
  private ambience: Ambience | null = null
  private readonly look = new THREE.Vector3()
  private readonly scene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly input: Input
  private readonly audio = new AudioBus()
  private readonly hud = new Hud()
  private readonly cam = new ChaseCamera()
  private readonly focus = new THREE.Vector3()
  private world!: World
  private atmo!: Atmosphere
  private rain!: Rain
  private rainbow!: Rainbow
  private walker!: Walker
  private bike!: Bike
  private car!: Car
  private vintage!: Car
  private wagon!: Wagon
  private heli!: Helicopter
  private eraId: EraId = 'today'
  private eraLines = new Map<string, ThenNow>()
  private eraAnim: { t: number; phase: 'in' | 'hold' | 'out'; next: EraId; told: boolean } | null = null
  private townClock: THREE.Group | null = null
  private clock = new THREE.Vector3()
  private hoof = 0
  /** Metres until the wheels in a creek throw up water again. */
  private spray = 0
  private traffic!: Traffic
  private collect!: Collectibles
  private discover!: Discover
  private portals: MemoryPortals | null = null
  readonly feats = new Feats()
  private feel!: Feel
  private litter!: Litter
  private readonly eye = new THREE.Vector3()
  private readonly gaze = new THREE.Vector3()
  private busSeat!: BusSeat
  private garage!: Garage
  /** Slowing down to hop out. */
  private leaving = false
  /** The ride somebody just left, while its springs settle. */
  private settling: { ride: Mount; t: number } | null = null
  private rewards!: Rewards
  private activities!: Activities
  private readonly tour = new Tour()
  private deliveries!: Deliveries
  private fun: Fun | null = null
  private map: TownMap | null = null
  private router: Router | null = null
  private chevrons: Chevrons | null = null
  /** Read before the kids load, so they turn up in what they were wearing. */
  private readonly colors = new Colors()
  private meta!: Meta
  private ride: RideKind = 'foot'
  private active: Mount | null = null
  private mode: 'boot' | 'title' | 'play' | 'pause' = 'boot'
  private milo!: Walker
  private juniper!: Walker
  private hover: KidId | null = null
  private readonly sights = new Sights()
  private waveUntil: Record<KidId, number> = { milo: 0, juniper: 0 }
  private kidId: KidId = loadKid()
  private titleTime = 0
  private last = 0
  private fps = 60
  private ema = 16.7
  /** Rung of the PACE ladder. */
  private pace = 0
  /** The phone holds the screen to 30 frames a second, so there is nothing to win. */
  private lowPower = false
  private asking = false
  /** Seconds after a step before it is worth another `askScreen`. */
  private askAfter = 0
  private fastFor = 0
  /** Seconds of smooth frames before the picture gets something back. */
  private patience = 6
  /** The last step was up. */
  private raised = false
  private sinceStep = 0
  private qualityLock = false
  private sawPresent = 0
  private halted = false
  private sunBucket = ''
  private edgeNote = false
  private photo = false
  private photoRate = 0
  private photoCam: CamMode = 'chase'
  private photoView: ViewSpot | null = null
  private photoHudWasHidden = false
  private travelTakeoff = false
  private travelSettle = false
  private frameStand: { x: number; z: number; lookX: number; lookZ: number } | null = null
  private pendingFace: { x: number; z: number } | null = null
  private step = 0
  private readonly coarse = matchMedia('(pointer: coarse)').matches
  private readonly pocket = prefersMobile()
  private quality: Quality = prefersMobile() ? 'medium' : 'high'
  /** The tier before any slow frames pulled it down. */
  private chosen: Quality = this.quality
  private streets: StreetAtlas | null = null
  private readonly dev = new URLSearchParams(location.search).has('debug')
  private filmFrom = 0
  private filmTo = 0
  private filmClock = 1
  constructor() {
    const canvas = document.querySelector('#view') as HTMLCanvasElement
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.25, 15000)
    this.input = new Input(canvas)
    if (this.dev) (window as unknown as { lafayette: Game }).lafayette = this
    window.addEventListener('resize', () => this.resize())
    const params = new URLSearchParams(window.location.search)
    const raw = [params.get('x'), params.get('z'), params.get('lx'), params.get('lz')]
    if (raw.every((value) => value != null && value !== '')) {
      const [sx, sz, lx, lz] = raw.map(Number)
      if ([sx, sz, lx, lz].every((n) => Number.isFinite(n))) this.frameStand = { x: sx, z: sz, lookX: lx, lookZ: lz }
    }
    this.hud.onPlay = () => {
      if (this.mode === 'pause') this.resume()
      else this.play()
    }
    this.hud.onTitle = () => this.openPicker()
    this.hud.onPause = () => this.togglePause()
    this.hud.onKid = (id) => this.chooseKid(id)
    this.hud.onHoverKid = (id) => this.hoverKid(id)
    this.hud.onMute = () => {
      this.audio.ensure()
      this.hud.setMuteLabel(this.audio.toggleMute())
    }
    this.hud.onTravel = (x, z, name) => this.travel(x, z, name)
    this.hud.onMap = (open) => this.toggleMap(open)
    this.hud.onWeather = (id) => this.atmo?.setWeather(id)
    this.hud.onSeason = (pick) => {
      if (!this.atmo || !this.world || pick === this.atmo.season) return
      if (pick) this.atmo.season = pick
      const season = pick ?? this.atmo.toggleSeason()
      this.world.setSeason(season)
      this.meadow?.setSeason(season)
      this.hud.setSeasonLabel(season)
    }
    this.hud.onHour = (h) => {
      if (this.atmo) this.atmo.minutes = h * 60
    }
    this.hud.onRate = (r) => {
      if (this.atmo) this.atmo.rate = r
    }
    this.hud.onTeleport = (id) => {
      const stand = this.portals?.stand(id)
      if (stand) {
        this.pendingFace = { x: stand.lookX, z: stand.lookZ }
        this.travel(stand.x, stand.z)
        return
      }
      const place = this.meta?.places.find((p) => p.id === id)
      if (!place) return
      const spot = id === 'reservoir' ? { x: this.heli.x, z: this.heli.z } : id === 'bart' ? { x: 29, z: -623 } : place
      const look: Record<string, { x: number; z: number }> = {
        downtown: { x: place.x - 180, z: place.z + 10 },
        reservoir: { x: place.x - 400, z: place.z },
        rim: { x: place.x + 420, z: place.z - 40 },
        overlook: { x: 480, z: -420 },
        bart: { x: 34, z: -590 },
      }
      const at = look[id]
      if (at) this.pendingFace = { x: at.x, z: at.z }
      this.travel(spot.x, spot.z)
    }
    this.hud.onBloom = (on) => this.picture?.setBloom(on)
    this.hud.onQuality = (quality) => {
      this.qualityLock = true
      this.chosen = quality
      this.pace = 0
      this.picture?.setEconomy(false)
      this.applyQuality(quality)
    }
    this.hud.onPhoto = () => this.togglePhoto()
    this.hud.onTravelKind = (kind) => this.input.pickTravel(kind)
    this.hud.onEra = (id) => this.beginEra(id)
    this.hud.onTrain = () => this.toyTrain()
    this.hud.onTour = () => this.takeTour(!this.tour.on)
    const { controls } = this.hud
    controls.touch = () => this.input.usingTouch
    controls.doing = () => this.doing()
    controls.onOpen = () => {
      if (document.pointerLockElement) document.exitPointerLock()
    }
    this.hud.setKid(this.kidId)
    // The title is up before this code arrives. See the script in index.html.
    if (document.body.dataset.early) this.openPicker()
  }

  async start(): Promise<void> {
    try {
      lendScheduler()
      const base = import.meta.env.BASE_URL
      const canvas = document.querySelector('#view') as HTMLCanvasElement
      const gpu = new URLSearchParams(window.location.search).get('gpu')
      const textures = createTextures()
      this.atmo = new Atmosphere(this.scene)
      this.picture = new Picture(canvas, this.scene, this.camera, this.atmo.sun, this.quality, gpu)
      this.picture.onCanvas = (next) => this.input.retarget(next)
      this.picture.onRecovered = (away) => {
        this.portals?.releaseGpu()
        // A phone takes the graphics card back while you are in another app. Otherwise running out
        // of its memory is the usual reason, so come back asking for less.
        if (!away) this.chosen = this.quality === 'high' ? 'medium' : 'low'
        this.pace = 0
        this.picture.setEconomy(false)
        this.applyQuality(this.chosen)
        const n = Number(document.body.dataset.recover || 0) + 1
        document.body.dataset.recover = String(n)
      }
      this.picture.onTerminal = () => {
        this.halted = true
        document.exitPointerLock?.()
        this.hud.loading(null)
        this.hud.holdToast('The graphics stopped. Tap here to start again.', () => location.reload())
      }
      const pictureReady = this.picture.init(this.atmo.sky)
      const kids = loadKids(base)
      // Awaited further down. A failure before then is not a stray one.
      kids.catch(() => undefined)
      const cover = loadCover(base).catch((err) => {
        console.warn(err)
        return null
      })
      const hills = loadHorizon(base).catch((err) => {
        console.warn(err)
        return null
      })
      const freeway = loadFreeway(base).catch((err) => {
        console.warn(err)
        return null
      })
      const woods = loadForest(base, this.quality === 'low', pictureReady.then(() => this.picture.renderer)).catch((err) => {
        console.warn(err)
        return null
      })
      const [meta, rows, water, tileset, homes, shops, halls, stories, storefronts, ground, splats, posts, eraLines, history] = await Promise.all([
        this.getJSON<Meta>(`${base}data/meta.json`),
        this.getJSON<RoadRow[]>(`${base}data/roads.json`),
        this.getJSON<WaterFile>(`${base}data/water.json`),
        this.getJSON<TileSet>(`${base}data/tileset.json`),
        this.getJSON<HomeRow[]>(`${base}data/homes.json`),
        this.getJSON<ShopRow[]>(`${base}data/shops.json`),
        this.getJSON<HallRow[]>(`${base}data/halls.json`),
        loadStories(base),
        loadStorefronts(base),
        fetch(`${base}assets/land/height.lft`).then(unpack),
        loadSplatManifest(base),
        this.getJSON<PostsFile>(`${base}data/posts.json`),
        loadEraCopy(base),
        loadHistory(base),
        lettering(),
      ])
      this.hud.building(0.3)
      this.eraLines = eraLines
      this.meta = meta
      const height = new Heightfield(ground)
      digConcourse(height)
      const bridges = spanCreeks(height, water)
      const roads = layRoads(rows, height)
      this.world = new World(this.scene, meta, height, roads, tileset, homes, shops, halls, posts, textures, base, bridges)
      this.rain = new Rain(this.scene, this.world, prefersMobile() || this.quality === 'low')
      this.rainbow = new Rainbow(this.scene)
      this.world.setQuality(this.quality)
      this.world.setStorefronts(storefronts)
      this.world.fetchAround(START.x, START.z, NEIGHBOURS)
      await pictureReady
      if (this.picture.terminal) return
      const land = loadGround(this.picture.renderer, base, 'small')
      this.world.cover = await cover
      await finish(this.world.raise(water))
      const roadway = await freeway
      if (roadway) await finish(this.world.openFreeway(roadway))
      const far = await hills
      const country = far && new Horizon(this.scene, far)
      const trees = await woods
      if (trees) this.world.plant(new Forest(trees, height, (x, z) => this.world.creeks?.bank(x, z, 0.8) ?? [x, z]), this.quality)
      await land
      this.hud.building(0.45)
      await this.world.preload(START.x, START.z, 0)
      this.world.dressStreets()
      this.hud.building(0.55)
      this.sunBucket = this.lightBucket()
      const rigs = await kids
      this.walker = new Walker(rigs, this.kidId)
      this.scene.add(this.walker.group)
      this.milo = new Walker(await loadKids(base), 'milo')
      this.juniper = new Walker(await loadKids(base), 'juniper')
      this.milo.group.visible = false
      this.juniper.group.visible = false
      this.scene.add(this.milo.group, this.juniper.group)
      this.hud.setKid(this.kidId)
      await rest()
      this.walker.place(START.x, this.world.surface(START.x, START.z, null), START.z, START.heading)
      this.cam.snap(START.heading)
      this.bike = new Bike()
      this.car = new Car()
      this.vintage = new Car({ name: 'vintage car', eraRide: 'vintage' })
      this.wagon = new Wagon()
      this.heli = new Helicopter()
      this.bike.place(START.bike.x, START.bike.z, START.heading, this.world)
      this.car.place(START.car.x, START.car.z, START.car.h, this.world)
      this.vintage.place(START.vintage.x, START.vintage.z, START.vintage.h, this.world)
      this.wagon.place(START.wagon.x, START.wagon.z, START.car.h, this.world)
      this.heli.place(meta.vehicles.heli.x, meta.vehicles.heli.z, meta.vehicles.heli.h, this.world)
      this.scene.add(this.bike.group, this.car.group, this.vintage.group, this.wagon.group, this.heli.group)
      await rest()
      const clockAt = this.world.blockers.resolve(START.clock.x, START.clock.z, 0.45)
      const clockY = this.world.surface(clockAt.x, clockAt.z, null)
      this.clock.set(clockAt.x, clockY, clockAt.z)
      this.townClock = createTownClock()
      this.townClock.position.set(clockAt.x, clockY, clockAt.z)
      this.scene.add(this.townClock)
      this.traffic = new Traffic(this.scene, roads, this.world, this.camera, base)
      this.traffic.setQuality(this.quality)
      this.traffic.onHorn = (distance) => {
        this.audio.passingHorn(distance)
        if (distance < 15) this.walker.manner.feel('wow', 0.9)
      }
      this.audio.onCheer = () => this.rejoice()
      this.traffic.onChirp = (distance) => {
        if (distance < 60) this.audio.chirpChirp()
      }
      this.busSeat = new BusSeat((bus, dt) => this.traffic.driveBus(bus, dt, null))
      this.scene.add(this.busSeat.group)
      this.traffic.onDoors = (bus, open, distance) => {
        if (distance < 70) this.audio.doors(open, distance)
        if (bus.ridden && !open) this.hud.toast(`Next stop: ${this.nextStop(bus)}`)
      }
      this.garage = new Garage(this.scene, this.traffic, this.world, base)
      this.traffic.onHome = () => {
        this.audio.chirpChirp()
        this.feats.tell('return')
        this.hud.toast('Two chirps. The car you borrowed is driving itself home.')
      }
      await rest()
      this.collect = new Collectibles(this.scene, meta.collectibles, this.world)
      this.discover = new Discover(this.world, meta)
      this.discover.useStories(stories, meta.origin)
      this.discover.useHistory(history, meta.origin)
      const spotAt = (id: string, x: number, z: number) => this.discover.places.find((p) => p.id === id) ?? { x, z }
      await rest()
      this.feel = new Feel(this.scene, this.world, this.audio, this.cam, this.feats)
      this.litter = new Litter(this.scene, this.world)
      this.litter.onHit = (kind, power, x, y, z) => {
        this.audio.bonk(kind, power)
        if (kind === 'box') this.feel.fx.puff('dust', x, y, z, 3, 1.5, 0, 0, 0.5)
        this.feats.tell('smash')
      }
      this.rewards = new Rewards()
      this.activities = new Activities(this.world, spotAt('plaza', 584, -428))
      this.deliveries = new Deliveries(this.scene, this.world, this.way, meta.pois)
      await rest()
      this.feats.on((feat) => {
        if (feat.kind === 'smash' || feat.kind === 'pound') this.walker.manner.feel('wince', 0.32)
        else if (feat.kind !== 'return') this.walker.manner.feel('glad', 2.2)
        if (feat.kind === 'drift') {
          this.rewards.grant(feat.amount, `${['', 'Drift', 'Nice drift', 'Super drift'][feat.amount]} +${feat.amount}`)
          this.rewards.badge('explorer-drift')
        } else if (feat.kind === 'spin') this.rewards.grant(2, '360 spin +2')
        else if (feat.kind === 'air') this.rewards.grant(1, `${feat.amount.toFixed(1)}s in the air +1`)
      })
      this.portals = new MemoryPortals(this.scene, base, splats)
      this.portals.onSwap = (swap) => this.swapMemory(swap)
      this.portals.prepare = (what) => this.prepare(what)
      this.portals.anchor(
        this.discover.places,
        meta.origin,
        (x, z) => this.world.surface(x, z, null),
        (x, z) => (this.world.height.flag(x, z) & (F_BUILDING | F_WATER)) !== 0,
      )
      this.streets = new StreetAtlas(roads)
      void this.streets.recall(base).catch((err) => console.warn('older walks unavailable', err))
      await rest()
      const edge = { x0: height.originX, z0: height.originZ, x1: height.originX + height.sizeX, z1: height.originZ + height.sizeZ }
      this.map = this.openMap({ base, edge, roads, water, homes, shops: [...shops, ...halls], paved: tileset.paved, streets: this.streets, freeway: roadway, forest: this.world.forest })
      this.hud.setQualityLabel(this.quality)
      this.parkOnShore(this.heli)
      this.applyEra(loadEra(), false)
      this.walker.group.visible = false
      this.input.allowLock = false
      this.focus.set(START.x, 160, START.z)
      this.furnish(height)
      this.ambience = this.listen(water)
      void this.getJSON<FixturesFile>(`${base}data/fixtures.json`)
        .then((file) => {
          this.world.chore(this.world.equip(file))
          this.traffic.runBuses(file.bus, file.stops)
        })
        .catch((err) => console.warn('poles, docks and buses unavailable', err))
      void loadDoors(base)
        .then((doors) => this.world.homes.address(doors))
        .catch((err) => console.warn('house numbers unavailable', err))
      this.world.chore(this.weave(roads))
      this.world.later((stage) => this.openFun(stage, roads))
      this.hud.building(0.65)
      // The flyover sees the next blocks too. Somebody already waiting to play does not need them yet.
      await this.world.preload(START.x, START.z, NEIGHBOURS, () => this.eager)
      await this.raiseCurtain()
      // Finer maps and models. The town is already playable, so nothing waits for them.
      void this.map.load().catch((err) => console.warn('map details unavailable', err))
      void streamSurfaces(this.picture.renderer, base)
      if (this.quality !== 'low') void loadGround(this.picture.renderer, base, 'full')
      void loadWear(base)
      void loadFarPhoto(this.picture.renderer, base)
      const { forest } = this.world
      if (country && forest) void loadBeyond(base).then((file) => this.world.chore(forest.surround(file, (x, z) => country.at(x, z)))).catch((err) => console.warn('the woods around the map are unavailable', err))
      for (const [car, kind, paint] of [[this.car, 'suv', 0x2f5a4d], [this.vintage, 'classic', 0x6fa9a0]] as const) {
        void loadCar(base, kind).then((model) => car.dress(kind, model, new THREE.Color(paint)), (err) => console.warn('car unavailable', err))
      }
      void loadCraft(base, 'helicopter', ['body', 'glass', 'rotor', 'tail']).then((parts) => this.heli.dress(parts), (err) => console.warn('helicopter unavailable', err))
      void loadCraft(base, 'wagon', ['body', 'pole', 'front', 'rear']).then((parts) => this.wagon.dress(parts), (err) => console.warn('wagon unavailable', err))
    } catch (err) {
      console.error(err)
      this.hud.building(null)
      this.hud.loading('The map didn’t load. Check your connection and reload the page.')
    }
  }

  /** Scenery that can turn up after the streets. The world builds it between frames, in this order. */
  private furnish(height: Heightfield): void {
    const { world } = this
    world.furnish()
    world.later((stage) => {
      this.meadow = new Meadow(stage, height, this.quality)
      this.meadow.keepOff = (x, z) => world.paved(x, z) || world.planted(x, z)
      this.meadow.cover = (x, z) => world.coverAt(x, z)
      this.meadow.setSeason(this.atmo.season)
    })
    world.chore(this.stock())
  }

  /** Let the animals live a moment further. There are none in a memory. */
  private stir(dt: number, { x, y, z }: { x: number; y: number; z: number }): void {
    const { fauna, atmo } = this
    if (!fauna) return
    if (this.portals?.inside) {
      fauna.clear()
      return
    }
    const { vx, vz } = this.mover()
    fauna.update(dt, { sunAlt: atmo.sunAlt, season: atmo.season, rain: atmo.rain, year: ERA_BY_ID[this.eraId].year, time: atmo.time, you: { x, y, z, vx, vz, speed: Math.hypot(vx, vz) } })
  }

  /** Bring in the animals. */
  private *stock(): Work {
    const { world } = this
    const fauna = new Fauna(world, this.camera, (voice, at, loud) => this.ambience?.call(voice, at, loud))
    yield* fauna.build()
    world.finished.push(fauna.root)
    fauna.setQuality(this.quality)
    this.traffic.beasts = (x, z, reach) => fauna.underfoot(x, z, reach)
    fauna.keepers = () => this.traffic.keepers()
    fauna.cars = (x, z, reach) => this.traffic.rolling(x, z, reach)
    this.fauna = fauna
  }

  private readonly neighbors = new Neighbors()
  /** Seconds until the next look for an animal you have not met. */
  private lookout = 4

  /** Say who that is, the first time you see one well. */
  private introduce(dt: number, pos: { x: number; z: number; speed: number }): void {
    const { fauna, neighbors } = this
    this.lookout -= dt
    if (this.lookout > 0 || !fauna) return
    this.lookout = 0.4
    if (pos.speed > 6 || this.portals?.inside || this.fun?.busy || neighbors.wild === neighbors.total) return
    const kind = fauna.meeting(pos, (it) => neighbors.knows(it))
    const note = kind && neighbors.meet(kind)
    if (!note) return
    // One at a time.
    this.lookout = 14
    this.hud.showStory({ kicker: `Wild neighbors, ${neighbors.wild} of ${neighbors.total}`, title: note.name, line: note.line })
    this.rewards.add(1)
  }

  /** A dog within reach of somebody on foot. */
  private dogHere(): Dog | null {
    const { walker } = this
    if (this.ride !== 'foot' || walker.flying || walker.swimming || this.portals?.inside || walker.manner.patting) return null
    return this.fauna?.dogAt(walker.x, walker.y, walker.z) ?? null
  }

  private pet(dog: Dog): void {
    const { name } = dog.keeper.pet
    dog.pat()
    this.walker.manner.pat(dog)
    if (this.neighbors.add(name)) {
      this.hud.toast(`This is ${name}. ${name} is a very good dog.`)
      this.rewards.grant(1, 'New friend +1')
    } else this.hud.toast([`${name} remembers you.`, `${name} leans on your leg.`, `${name}’s tail is going very fast.`][Math.floor(Math.random() * 3)], 3)
  }

  /** A splash at the top of the water that somebody is in. */
  private wet({ x, y, z }: { x: number; y: number; z: number }, size: number): void {
    this.feel.fx.puff('drop', x, y + 0.24, z, Math.round(5 + size * 12), 0.9 + size * 2.4, 0, 0, 0.6 + size * 0.5)
    this.audio.splash(size)
  }

  /** What the kid is walking on. */
  private underfoot(): Underfoot {
    const { world } = this
    const { x, y, z } = this.walker
    if (this.portals?.inside) return 'pave'
    if (world.onBoards(x, z, y)) return 'plank'
    if (world.onPaved(x, z, y) || world.paved(x, z)) return 'pave'
    const cover = world.coverAt(x, z)
    return cover === Cover.lawn ? 'grass' : cover === Cover.paved ? 'pave' : 'crunch'
  }

  /** What the ear can ask about the town. */
  private listen(water: WaterFile): Ambience {
    const { world, traffic } = this
    return new Ambience({
      water,
      cover: (x, z) => (world.height.flag(x, z) & F_WATER ? null : world.coverAt(x, z)),
      floor: (x, z) => world.height.sample(x, z),
      perch: (x, z, near, far) => world.forest?.perch(x, z, near, far) ?? null,
      trees: (x, z, reach) => world.forest?.count(x, z, reach) ?? 0,
      freeway: () => traffic.beside,
      train: () => (world.bart?.root.visible ? world.bart.noise : null),
      rolling: (x, z, reach) => traffic.rolling(x, z, reach),
      towers: () => world.wires?.towers ?? [],
    })
  }

  /** Things to do around town. See fun/fun.ts. */
  private openFun(stage: THREE.Object3D, roads: Road[]): void {
    const { world, audio, rewards } = this
    const fun = new Fun(
      stage,
      {
        world,
        roads,
        audio,
        rewards,
        season: () => this.atmo.season,
        hour: () => this.atmo.minutes / 60,
        touch: () => this.input.usingTouch,
        lend: (kind, x, z, heading) => this.lend(kind, x, z, heading),
        toast: (text) => this.hud.toast(text),
      },
      this.way,
      [
        {
          id: 'food',
          name: 'Food runs',
          where: 'The nearest kitchen',
          pitch: 'Real Lafayette kitchens have orders for real front doors. On time tips more, and late still pays.',
          spot: (x, z) => this.deliveries.kitchenNear(x, z),
        },
      ],
      this.colors,
    )
    fun.ready = () => this.mode === 'play' && !this.mapped && !this.photo && !this.eraAnim && !this.portals?.inside && !this.hud.controls.open
    fun.setLive(this.eraId === 'today')
    this.fun = fun
    this.chevrons = new Chevrons(stage, world)
  }

  /** The streets and trails as one network. Until it is there, the way is a straight line. */
  private *weave(roads: Road[]): Work {
    this.router = yield* Router.weave(roads)
  }

  private readonly way: Find = (ax, az, bx, bz, by, heading) => this.router?.find(ax, az, bx, bz, by, ERA_BY_ID[this.eraId].year > 1957, heading) ?? null

  private openMap(town: ConstructorParameters<typeof TownMap>[0]): TownMap {
    return new TownMap(town, {
      scene: () => {
        const { x, z, heading } = this.position()
        const inside = this.portals?.inside ? this.portals : null
        const rides = [
          { icon: 'bike', ride: this.bike },
          { icon: 'car', ride: this.car.group.visible ? this.car : this.vintage },
          { icon: 'helicopter', ride: this.heli },
        ].filter(({ ride }) => ride.group.visible && ride !== this.active)
        return {
          x: inside?.holdX ?? x,
          z: inside?.holdZ ?? z,
          heading,
          look: this.cam.mode === 'cine' ? heading : this.cam.yaw,
          rides: rides.map(({ icon, ride }) => ({ icon, x: ride.x, z: ride.z })),
          buses: this.traffic.buses?.all.filter((bus) => !bus.ridden) ?? [],
          afoot: this.ride === 'foot' || this.active instanceof BusSeat,
          year: ERA_BY_ID[this.eraId].year,
        }
      },
      reach: () => {
        const { speed } = this.position()
        const by = going(this.who())
        return by === 'fly' ? 600 : by === 'car' ? 220 + Math.min(120, speed * 4) : by === 'bike' ? 165 : 120
      },
      lead: () => this.lead,
      course: () => this.fun?.running?.way ?? null,
      landmarks: () => this.discover.openPlaces(),
      stops: () => this.traffic.buses?.calls ?? [],
      due: ({ x, z }) => {
        const line = this.traffic.buses
        const stop = line?.stopAt(x, z, 1)
        return line && stop ? `The next one is ${when(line.due(stop))}.` : ''
      },
      busWay: () => this.traffic.buses?.way() ?? [],
      activities: () => this.fun?.marks() ?? [],
      hall: () => this.discover.hall(),
      riding: () => this.going,
      way: (spot, by) => {
        const { x, z } = this.position()
        return this.way(x, z, spot.x, spot.z, by)
      },
      go: (spot, by) => this.setOff(spot, by),
      stop: () => {
        this.takeTour(false)
        this.fun?.trip.stop()
      },
      jump: (spot) => this.travel(spot.x, spot.z, spot.key.startsWith('street ') ? spot.key.slice(7) : spot.name),
      onCorner: () => this.audio.corner(),
    })
  }

  /** The big map covers the screen. */
  private get mapped(): boolean {
    return this.map?.sheet.open ?? false
  }

  private toggleMap(open = !this.mapped): void {
    if (open && document.pointerLockElement) document.exitPointerLock()
    this.map?.toggle(open)
  }

  /** How the player would set off from here. Somebody on the bus walks the rest. */
  private get going(): Going {
    return this.active instanceof BusSeat ? 'foot' : going(this.who())
  }

  /** What the player is being led to: a food run gives way to a place they picked themselves. */
  private get lead(): Lead | null {
    if (this.fun?.running || this.portals?.inside) return null
    return this.fun?.trip.lead ?? this.deliveries?.lead ?? null
  }

  private takeTour(on: boolean): void {
    if (on === this.tour.on) return
    this.tour.toggle(on)
    this.hud.setTour(on)
    if (!on) this.fun?.trip.stop()
  }

  /** On a tour, lead on to the next landmark. */
  private guide(dt: number): void {
    if (!this.tour.on || !this.map || !this.fun) return
    const { x, z } = this.position()
    const next = this.tour.next(dt, this.lead !== null || this.fun.running !== undefined, this.map.spots, x, z)
    if (next) this.fun.go(next)
    else if (!this.tour.on) {
      this.hud.setTour(false)
      this.hud.toast('That was the whole tour.')
    }
  }

  /** Set off for a place picked on the map. */
  private setOff(spot: Spot, by: Going): void {
    this.toggleMap(false)
    if (this.portals?.inside || this.portals?.locked) this.portals.forceExit()
    if (this.mode === 'pause') this.resume()
    const called = by !== this.going
    if (called) this.chooseTravel(by === 'foot' ? 'walk' : by)
    this.faceAlong(spot, by, called)
    this.fun?.go(spot)
  }

  /** Look the way a trip starts. A ride that was only just called also stands in its lane, pointing there. */
  private faceAlong(spot: Spot, by: Going, called: boolean): void {
    const { x, z } = this.who()
    const ride = this.active
    if (ride && !called) return
    const route = by === 'fly' ? null : this.way(x, z, spot.x, spot.z, by)
    if (!route) {
      this.cam.turnTo(Math.atan2(spot.x - x, z - spot.z))
      return
    }
    const { points, at, side } = route
    const near = Math.hypot(points[0] - x, points[1] - z) < 30
    const k = near ? Math.max(1, at.findIndex((v) => v > 9)) : 0
    const heading = Math.atan2(points[k * 2] - x, z - points[k * 2 + 1])
    if (!ride) this.cam.turnTo(heading)
    else if (near) {
      const [dx, dz] = [points[k * 2] - points[0], points[k * 2 + 1] - points[1]]
      const size = Math.hypot(dx, dz) || 1
      const along = Math.atan2(dx, -dz)
      ride.place(points[0] - (dz / size) * side[1], points[1] + (dx / size) * side[1], along, this.world)
      this.cam.cut(along)
    }
  }

  private lend(kind: 'bike' | 'car' | 'fly' | 'walk', x: number, z: number, heading: number): void {
    // A borrowed car stays borrowed.
    const mine = this.active instanceof Car ? this.active : this.car
    if (this.ride !== 'foot') this.dismount()
    if (kind === 'bike' || kind === 'car') {
      const ride = kind === 'bike' ? this.bike : mine
      ride.place(x, z, heading, this.world)
      this.audio.whoosh(0.7)
      this.mount(ride, true)
      return
    }
    this.walker.place(x, this.world.surface(x, z, null), z, heading)
    this.cam.cut(heading)
    if (kind === 'fly') this.travelTakeoff = true
  }

  private who(): Who {
    return { ...this.position(), ride: this.ride, flying: this.walker.flying, body: this.walker.group, rig: this.active?.group ?? this.walker.group }
  }

  /** Draw the first frame behind the picture on the title screen, then take the picture away. */
  private async raiseCurtain(): Promise<void> {
    const { picture } = this
    this.resize()
    this.syncWater()
    if (this.eager) this.play(true)
    else this.mode = 'title'
    // One turn of the game puts the camera, the light and the cars where the first frame will have them.
    picture.held = true
    this.unveiling = true
    this.tickFrame(performance.now())
    while (this.world.finished.length) this.world.show(this.world.finished.shift()!)
    this.meadow?.bump()
    await picture.warm(this.scene, true, (share) => this.hud.building(0.75 + share * 0.24))
    picture.held = false
    this.last = 0
    requestAnimationFrame(this.frame)
    while (!picture.presented && !picture.terminal) await new Promise(requestAnimationFrame)
    this.hud.building(null)
    this.hud.unveil()
    this.backstage = this.scene.children.flatMap((child) => (child === this.world.root ? child.children : [child]))
    void this.unveil()
  }

  /**
   * Get finished streets and scenery ready to draw, and put them on show one at a time. In between,
   * do the same for what was out of sight in the first frame, so turning round is smooth.
   */
  private async unveil(): Promise<void> {
    this.unveiling = true
    const { finished } = this.world
    while (finished.length || this.backstage.length) {
      const piece = finished.shift()
      if (piece) {
        if (this.world.dropped(piece)) continue
        await this.prepare(piece)
        this.world.show(piece)
        // Wild grass keeps off whatever the tile has laid on the ground.
        if (piece.userData.center) this.meadow?.bump()
        continue
      }
      const old = this.backstage.shift()!
      // A tile left behind in the meantime is gone for good.
      if (old.parent) await this.prepare(old)
    }
    this.unveiling = false
  }

  /**
   * Compile something, within reason. A busy graphics card can sit on one shader for a long time,
   * and a street that fills in bit by bit is better than a gap.
   */
  private prepare(what: THREE.Object3D): Promise<unknown> {
    return Promise.race([this.picture.warm(what), new Promise((resolve) => setTimeout(resolve, PATIENCE))])
  }

  private async getJSON<T>(url: string): Promise<T> {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url} ${res.status}`)
    return (await res.json()) as T
  }

  private picking = false
  /** Play was pressed before the street was ready. */
  private eager = false
  /** Something is being compiled for its first showing. */
  private unveiling = false
  /** In the scene from the start, and not compiled unless the first frame showed it. */
  private backstage: THREE.Object3D[] = []

  private openPicker(): void {
    if ((this.mode !== 'title' && this.mode !== 'boot') || this.picking) return
    this.picking = true
    this.hud.openPicker()
  }

  /** `ready` is only for the end of loading. Until then this notes that somebody is waiting. */
  private play(ready = false): void {
    if (this.mode === 'play') return
    if (this.mode === 'boot' && !ready) {
      this.eager = true
      this.hud.waiting()
      // A phone only lets sound start inside the tap itself.
      this.audio.ensure()
      return
    }
    this.picking = false
    this.mode = 'play'
    this.input.allowLock = true
    this.walker.group.visible = true
    this.milo.group.visible = false
    this.juniper.group.visible = false
    castGlow.value = 0
    this.hud.beginPlay()
    this.input.setTouchVisible(true)
    this.cam.snap(this.walker.heading)
    if (this.frameStand) {
      const stand = this.frameStand
      this.frameStand = null
      this.pendingFace = { x: stand.lookX, z: stand.lookZ }
      this.travel(stand.x, stand.z)
    }
    queueMicrotask(() => this.audio.ensure())
  }

  private resize(): void {
    if (!this.picture) return
    const w = window.innerWidth
    const h = window.innerHeight
    const long = Math.max(w, h)
    // A phone packs three pixels into each of ours. Past these edges the eye gains nothing.
    const [cap, edge] = { high: [2, 1920], medium: [1.75, 1440], low: [1.25, 1024] }[this.quality]
    const pr = Math.min(window.devicePixelRatio || 1, cap, edge / Math.max(1, long)) * PACE[this.pace].scale
    this.picture.renderer.setPixelRatio(pr)
    this.picture.renderer.setSize(w, h, false)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }

  private applyQuality(quality: Quality): void {
    this.quality = quality
    this.atmo.shadows = quality !== 'low' && !this.picture.economy
    this.meadow?.setQuality(quality)
    this.traffic?.setQuality(quality)
    this.fauna?.setQuality(quality)
    this.world?.setQuality(quality)
    this.picture.setQuality(quality)
    lookOften(quality === 'high' ? 11 : 8)
    if (this.world) this.world.glints.most = quality === 'high' ? 14 : 8
    this.syncWater()
    this.resize()
    this.hud.setQualityLabel(quality)
  }

  /** Reservoir reflections stay on desktop Vivid. Phones and Balanced skip the extra pass. */
  private syncWater(): void {
    if (this.quality === 'high' && !prefersMobile()) this.world?.useReflections(0.45)
    else this.world?.clearReflections()
  }

  /** The sky is looked at afresh, for the light in the shade, whenever this changes. */
  private lightBucket(): string {
    const { overcast, under, night, sunAlt } = this.atmo
    const light = night > 0.62 ? (sunAlt < -0.17 ? 'dark' : 'night') : String(Math.round(Math.min(0.45, sunAlt) * 11))
    return `${light} ${Math.round(overcast * 3)} ${Math.round(under * 3)}`
  }

  private position(): { x: number; y: number; z: number; heading: number; speed: number; agl: number } {
    if (this.active) {
      return {
        x: this.active.x,
        y: this.active.y,
        z: this.active.z,
        heading: this.active.heading,
        speed: Math.abs(this.active.speed),
        agl: this.active.agl,
      }
    }
    return {
      x: this.walker.x,
      y: this.walker.y,
      z: this.walker.z,
      heading: this.walker.heading,
      speed: this.walker.flying ? this.walker.airSpeed : this.walker.speed,
      agl: this.walker.agl,
    }
  }

  private frame = (now: number): void => {
    if (this.halted) return
    // A phone that asks for 120 pictures a second gets warm, and then slow. Every other one is smooth, and lasts.
    if (this.pocket && now - this.last < 10.5) {
      requestAnimationFrame(this.frame)
      return
    }
    try {
      this.tickFrame(now)
    } catch (err) {
      console.error(err)
    }
    if (this.halted || this.picture?.terminal) {
      this.halted = true
      return
    }
    frameDone()
    requestAnimationFrame(this.frame)
  }

  private tickFrame(now: number): void {
    const raw = this.last ? (now - this.last) / 1000 : 0.016
    const dt = Math.min(0.05, raw)
    this.last = now
    this.fps = this.fps * 0.92 + (1 / Math.max(dt, 0.001)) * 0.08
    this.easeFilm(dt)
    this.input.update()
    this.press()
    const playing = this.mode === 'play' && !this.mapped && !this.photo && !this.fun?.panel.open && !this.hud.controls.open
    this.audio.dim(!playing && !this.photo)
    if (this.mode === 'play' || this.mode === 'pause') this.tickEra(Math.min(0.35, raw))
    if (playing && this.input.travel) this.chooseTravel(this.input.travel)
    if (playing) this.simulate(dt)
    else if (this.mode === 'title') {
      this.titleTime += dt
      this.fly(this.titleTime)
    }
    const pos = this.position()
    if (this.mode === 'title') this.focus.copy(this.camera.position)
    else this.focus.set(pos.x, pos.y + 1.5, pos.z)
    this.atmo.update(dt, !playing, this.focus, this.world, this.picture.renderer)
    this.picture.setShadows(this.atmo.shadowDepth)
    const bucket = this.lightBucket()
    if (bucket !== this.sunBucket) {
      this.sunBucket = bucket
      try {
        this.picture.refreshEnvironment(this.atmo.sky)
      } catch (err) {
        console.warn(err)
      }
    }
    const portals = this.portals
    const memory = portals?.inside === true
    // The weather stays outside of a memory.
    if (memory) wetness.value = rainfall.value = layer.value = murk.value = shaftGain.value = 0
    const streamX = this.mode === 'title' ? this.camera.position.x : memory && portals ? portals.holdX : pos.x
    const streamZ = this.mode === 'title' ? this.camera.position.z : memory && portals ? portals.holdZ : pos.z
    const airborne = this.mode === 'title' || this.ride === 'heli' || this.walker.flying
    this.world.update(streamX, streamZ, airborne, this.camera, this.atmo.time)
    if (!this.unveiling && this.world.finished.length) void this.unveil()
    // The patch under your own feet fades as you leave the ground.
    const near = this.portals?.inside ? 0 : Math.max(0, 1 - pos.agl / 2.5)
    if (this.ride === 'foot') this.traffic.shade.put(pos.x, pos.y - pos.agl, pos.z, pos.heading, 0.62, 0.62, near * 0.55)
    for (const car of [this.car, this.vintage]) this.traffic.shade.put(car.x, car.y, car.z, car.heading, car.wide + 0.6, car.long + 0.55, this.portals?.inside ? 0 : 0.72, car.pitch)
    const { lamplight } = this.world
    lamplight.update(this.camera.position, this.atmo.lamps)
    lamplight.begin(this.camera.position)
    this.world.glisten(this.camera.position, this.camera.getWorldDirection(this.gaze), this.atmo.lamps, memory ? 0 : this.atmo.sheen, this.atmo.time)
    if (this.active instanceof Car) {
      headlamps(lamplight, this.active, this.active.long / 2)
      carGlints(this.world.glints, this.active, this.camera.position, this.active.model, this.active.braking)
    }
    this.traffic.hour = this.atmo.minutes / 60
    if (this.mode === 'play') this.traffic.update(dt, this.atmo.time, pos.x, pos.z, pos.y, this.ride === 'foot', this.mover())
    else this.traffic.hold()
    lamplight.send()
    this.world.glints.send()
    if (playing) {
      this.stir(dt, pos)
      this.introduce(dt, pos)
    }
    if (this.mode === 'title' && !this.picking) {
      this.milo.group.visible = false
      this.juniper.group.visible = false
    } else if (this.mode === 'title' || this.mode === 'pause') this.stageCast(dt)
    if (playing) {
      const camKind: CamKind = this.walker.flying ? 'fly' : this.ride
      const ride = this.active
      const motion: Motion = {
        course: ride?.course ?? pos.heading,
        turbo: ride ? ride.turbo : this.walker.turbo,
        airborne: ride?.airborne ?? false,
        long: ride instanceof Car || ride instanceof BusSeat ? ride.long : undefined,
      }
      if (this.cam.mode === 'first') {
        motion.eye = ride?.eye ? ride.group.localToWorld(this.eye.copy(ride.eye)) : this.walker.eyes(this.eye, pos.heading)
        motion.rise = ride ? -ride.group.matrixWorld.elements[9] : 0
      }
      this.cam.update(dt, this.input, this.camera, this.world, { x: pos.x, y: pos.y, z: pos.z }, pos.heading, camKind, pos.speed, this.walker.bank, motion)
      this.feel.fx.update(dt, this.camera, this.atmo.night)
      this.hud.setLetterbox(this.cam.mode === 'cine')
      this.greet(this.discover.update(pos.x, pos.z))
      this.collect.update(dt, pos.x, pos.y, pos.z, (note, done) => {
        this.audio.found()
        this.rejoice()
        this.hud.toast(done ? `${note} That’s every keepsake.` : note)
      })
      this.lookAbout(dt, pos)
      this.mixAudio(dt, pos)
      this.present(pos)
      this.maybeAdapt(dt)
    } else if (this.photo) {
      this.holdPhoto(pos)
      this.hud.setLetterbox(true)
    }
    this.hud.tickToast(dt, this.photo)
    const flying = this.walker?.flying ?? false
    blurAmount.value = this.quality === 'low' ? 0 : Math.min(flying ? 0.085 : 0.05, pos.speed * (flying ? 0.0025 : 0.0018))
    const lines = document.getElementById('speedlines')
    const fringe = document.getElementById('fringe')
    const turbo = this.active ? this.active.turbo : (this.walker?.turbo ?? 0)
    const kicked = this.active instanceof Car && this.active.boost > 0
    const quick = flying ? (pos.speed - 6) * 0.018 : this.ride === 'foot' ? 0 : (pos.speed - 10) * 0.016
    const streak = playing ? Math.min(0.85, Math.max(0, quick) + turbo * 0.4 + (kicked ? 0.35 : 0)) : 0
    if (lines) lines.style.opacity = String(streak)
    if (fringe) fringe.style.opacity = turbo > 0.4 || kicked ? String(Math.min(0.6, streak * 0.8)) : '0'
    const anchorX = this.mode === 'title' ? this.look.x : memory && portals ? portals.holdX : pos.x
    const anchorZ = this.mode === 'title' ? this.look.z : memory && portals ? portals.holdZ : pos.z
    const ground = this.world.height.sample(anchorX, anchorZ)
    const agl = this.mode === 'title' ? this.camera.position.y - ground : pos.agl
    projectSun(this.camera, this.atmo.sunDir)
    this.world.forest?.update(this.camera, this.atmo.keyDir, this.mode === 'play' && !this.photo ? this.cam.subject : null)
    const watch = this.townClock?.getObjectByName('watch')
    if (watch) watch.rotation.y = Math.sin(now / 900) * 0.35
    if (!this.picture.busy) {
      this.meadow?.update(anchorX, anchorZ, agl)
      if (this.portals && this.mode !== 'boot') {
        const view = this.mode === 'title' ? this.camera.position : pos
        this.portals.update(dt, view.x, view.y, view.z, this.mode === 'play' || this.mode === 'pause', this.picture.renderer, this.camera, this.quality)
        // Enter was pressed a moment too early. Go now if the door is open.
        if (playing && this.portals.waiting && this.portals.tryUse(this.ride === 'foot' && !this.walker.flying) === 'go') this.audio.portal()
      }
    }
    this.picture.syncBloom(gradeGolden.value)
    this.world.orientStreetNames(this.camera)
    this.rain.update(dt, this.camera.position, memory ? 0 : this.atmo.rain, this.atmo.air, this.atmo.gust, this.active)
    this.rainbow.update(this.camera.position, this.atmo.sunDir, memory ? 0 : this.atmo.bow)
    this.world.bart?.update(dt, this.camera.position)
    this.chevrons?.update(dt, this.lead?.progress ?? null, pos.y)
    if (this.mode === 'play' || this.mapped) this.map?.update(dt)
    this.picture.wet = (this.atmo.wet > 0.01 || this.world.lakeside) && !memory
    // Nothing of the town shows behind the big map.
    if (!this.mapped) this.picture.render()
    this.input.endFrame()
    document.body.dataset.mode = this.mode
    document.body.dataset.backend = this.picture.webgpu ? 'webgpu' : 'webgl'
    document.body.dataset.presented = String(this.picture.presented)
    document.body.dataset.px = pos.x.toFixed(1)
    document.body.dataset.pz = pos.z.toFixed(1)
  }

  /** The part of the controls that matters this minute. The wagon drives like a car. */
  private doing(): Doing {
    if (!this.active) return this.walker.flying ? 'fly' : 'foot'
    if (this.active instanceof BusSeat) return 'bus'
    if (this.active === this.bike) return 'bike'
    return this.active === this.heli ? 'heli' : 'car'
  }

  /** The keys that open and close things. */
  private press(): void {
    const { controls } = this.hud
    if (controls.open) {
      if (this.input.pauseEdge || this.input.controlsEdge) controls.toggle(false)
      return
    }
    if (this.input.pauseEdge) {
      if (this.photo) this.exitPhoto()
      else this.togglePause()
    }
    if (this.input.confirmEdge) {
      if (this.mode === 'title' && !this.picking) this.openPicker()
      else if (this.mode === 'title') this.play()
      else if (this.mode === 'pause') this.resume()
    }
    if (this.input.photoEdge) this.togglePhoto()
    if (this.input.wheelEdge && this.mode === 'play' && !this.photo) this.hud.toggleWheel()
    if (this.input.mapEdge && this.mode === 'play' && !this.photo) this.toggleMap()
    if (this.input.debugEdge && this.mode !== 'pause' && !this.photo) this.hud.toggleDebug()
    if (this.input.hudEdge && !this.photo) this.hud.setHudHidden(this.hudHidden())
    if (this.input.controlsEdge && (this.mode === 'play' || this.mode === 'pause') && !this.photo && !this.mapped && !this.fun?.panel.open) controls.toggle(true)
  }

  private hudHidden(): boolean {
    const hud = document.getElementById('hud')
    const hidden = hud ? !hud.hidden : false
    return hidden
  }

  private simulate(dt: number): void {
    if (this.eraAnim) return
    if (this.input.useEdge) this.use()
    if (this.portals?.locked) return
    if (this.input.hornEdge && !(this.active instanceof BusSeat)) this.horn()
    if (this.ride === 'foot') {
      const f = forwardFromHeading(this.cam.yaw)
      const r = rightFromHeading(this.cam.yaw)
      let wx = f.x * this.input.moveY + r.x * this.input.moveX
      let wz = f.z * this.input.moveY + r.z * this.input.moveX
      const mag = Math.hypot(wx, wz)
      if (mag > 1) {
        wx /= mag
        wz /= mag
      }
      let takeoff = (this.input.flyEdge || this.input.flyHoldEdge || this.travelTakeoff) && !this.walker.flying && !this.portals?.inside
      const settle = (this.input.flyEdge && this.walker.flying) || this.travelSettle
      this.travelTakeoff = false
      this.travelSettle = false
      const wasFlying = this.walker.flying
      const wasGrounded = this.walker.onGround && !wasFlying
      // A run that is held turns into a dash.
      const pace = this.walker.flying || takeoff ? 1 : this.input.sprint ? 6.5 + 6 * this.walker.turbo : 2.45
      let ascend = this.input.ascend
      if (this.walker.flying && this.input.usingTouch && this.input.moveY < -0.15) {
        ascend = Math.max(-1, Math.min(1, ascend + this.input.moveY))
      }
      const flight: FlightInput = {
        takeoff,
        settle,
        ascend,
        steer: this.input.moveX,
        boost: this.input.sprint,
        turbo: this.input.turbo && !this.portals?.inside,
      }
      this.walker.update(dt, wx * pace, wz * pace, this.input.jumpEdge && !takeoff, this.world, flight)
      if (!wasFlying && this.walker.flying) {
        this.audio.whoosh(1)
        this.audio.blip('fly', this.walker.kid.bright)
        navigator.vibrate?.(16)
        this.hud.noteCoach()
      } else if (this.walker.landFx === 'pound') {
        this.audio.thud()
        this.feel.shout('Ground pound')
        this.traffic.quake(this.walker.x, this.walker.z, 13, 4.6)
        this.litter.blast(this.walker.x, this.walker.z, 11, 9)
      } else if (this.walker.landFx === 'soft') this.audio.whoosh(0.45)
      else if (wasGrounded && !this.walker.onGround && !this.walker.flying) this.audio.blip('jump', this.walker.kid.bright)
      const { steps, speed } = this.walker
      const down = this.walker.onGround && !this.walker.flying && !this.walker.swimming
      const wet = down && this.world.wading(this.walker.x, this.walker.z, this.walker.y)
      if (wet && !wasGrounded) this.wet(this.walker, 0.9)
      else if (steps !== this.step && down && speed > 0.8) {
        if (wet) this.wet(this.walker, 0.2 + speed * 0.03)
        else this.ambience?.step(this.underfoot(), Math.min(0.17, 0.08 + speed * 0.012))
      }
      this.step = steps
    } else if (this.active) {
      this.active.update(dt, this.hands(this.active), this.world)
      if (this.active instanceof BusSeat) this.rideBus(this.active)
      if (!this.active.airborne && this.world.wading(this.active.x, this.active.z, this.active.y)) {
        this.spray -= dt * Math.abs(this.active.speed)
        if (this.spray < 0) {
          this.wet(this.active, Math.min(1, 0.4 + Math.abs(this.active.speed) * 0.05))
          this.spray = 1.1
        }
      }
      if (this.leaving && this.active && !this.active.airborne && Math.abs(this.active.speed) < 2.2) this.dismount()
      this.walker.animate(dt)
      if (this.active === this.wagon && Math.abs(this.wagon.speed) > 0.8) {
        this.hoof -= dt * (0.6 + Math.abs(this.wagon.speed) * 0.09)
        if (this.hoof <= 0) {
          this.audio.clop()
          this.hoof = 0.42
        }
      }
    }
    if (this.settling) {
      const { ride } = this.settling
      this.settling.t -= dt
      if (ride !== this.active && ride.group.visible) ride.update(dt, NO_HANDS, this.world)
      if (this.settling.t <= 0 || ride === this.active) this.settling = null
    }
    if (this.active !== this.heli && this.settling?.ride !== this.heli) this.heli.coast(dt)
    if (!this.portals?.inside) {
      this.bumpCars()
      this.nudgeLitter(dt)
    }
    const { x, z } = this.position()
    this.feel.update(dt, this.active, this.walker, this.input, this.portals?.inside ? [] : this.traffic.rolling(x, z, 45))
    this.garage.update(dt, x, z)
    if (this.activities && this.rewards && !this.portals?.inside) {
      const here = this.position()
      const dusk = this.atmo.sunAlt < 0.22 && this.atmo.sunAlt > -0.12
      if (this.eraId !== 'today') this.deliveries.clear()
      const run = this.eraId === 'today' ? this.deliveries.update(dt, this.who(), this.world, this.fun?.busy) : null
      const note = this.activities.update(here.x, here.y, here.z, this.world, dusk)
      for (const item of [note, run]) {
        if (!item) continue
        if (item.gems > 0) this.rewards.grant(item.gems, item.text)
        else this.hud.toast(item.text)
      }
      this.rewards.step(here.x, here.z, this.discover.placeCount().found)
      const { input } = this
      this.guide(dt)
      this.fun?.update(dt, this.who(), { use: input.useEdge && !(this.active instanceof BusSeat), held: input.using, move: Math.min(1, Math.hypot(input.moveX, input.moveY)) }, this.kidId)
    }
    if (this.portals?.inside) this.portals.contain(this.walker.x, this.walker.z, (dx, dz) => this.walker.ease(dx, dz))
    else this.softenEdge(dt)
  }

  /** Said once a session for each kind of ride. */
  private coach(ride: Mount): void {
    const touch = this.input.usingTouch
    if (ride instanceof BusSeat) {
      this.hud.toast(`The 6 to ${this.busBound(ride.bus)}. ${touch ? 'Tap Turbo' : 'Hold Shift'} and the driver hurries.`)
      return
    }
    if (this.coached.has(ride.kind)) return
    this.coached.add(ride.kind)
    const turbo = touch ? 'Tap Turbo to keep getting faster.' : 'Hold Shift for turbo.'
    const trick = ride instanceof Car
      ? touch ? 'Hold Drift in a bend, then let go for a boost.' : 'Hold Space in a bend to drift, then let go for a boost.'
      : ride instanceof Bike
        ? touch ? 'Hold Hop, then let go. Steer as you leave the ground to spin.' : 'Hold Space, then let go to hop. Steer as you leave the ground to spin.'
        : ''
    this.hud.toast(`${turbo} ${trick}`.trim())
  }

  private readonly coached = new Set<string>()

  /** What the player is asking of the ride. */
  private hands(ride: Mount): VehicleInput {
    const { input } = this
    let { throttle } = input
    if (input.cruise && throttle > -0.3) throttle = 1
    // One thumb cannot hold two pedals, so sliding keeps the gas on.
    if (input.usingTouch && input.handbrake && ride instanceof Car && ride.speed > 7 && throttle >= 0) throttle = 1
    if (this.leaving) {
      if (throttle > 0.3) this.leaving = false
      else throttle = ride.speed > 0.5 ? -1 : 0
    }
    return {
      throttle,
      steer: input.steer,
      handbrake: input.handbrake && (ride instanceof Car || ride instanceof Bike),
      ascend: ride === this.heli ? input.ascend : 0,
      turbo: input.turbo,
    }
  }

  /** The player as something that runs into things. */
  private mover(): Mover {
    const { active, walker } = this
    return active ? { vx: active.vx, vz: active.vz, mass: active.mass } : { vx: walker.vx, vz: walker.vz, mass: 0.12 }
  }

  /** Cars are solid, whether they are parked or driving. Hit hard enough, they slide. */
  private bumpCars(): void {
    const ride = this.active
    if (ride instanceof BusSeat) return
    if (ride === this.heli && this.heli.agl > 2) return
    // A car is tested at its nose and its tail.
    for (const end of ride instanceof Car || ride === this.wagon ? [1.25, -1.25] : [0]) {
      const at = this.position()
      const f = forwardFromHeading(at.heading)
      const push = this.traffic.collide(at.x + f.x * end, at.z + f.z * end, at.y, ride ? (end ? 0.85 : 0.45) : 0.32, this.mover())
      if (!push.hit) continue
      if (!ride) {
        this.walker.ease(push.dx, push.dz)
        continue
      }
      ride.x += push.dx
      ride.z += push.dz
      ride.shove(push.dvx, push.dvz)
      if (push.force > 1.5) this.feel.crash(at.x + f.x * end, at.y, at.z + f.z * end, push.force)
    }
  }

  private nudgeLitter(dt: number): void {
    const at = this.position()
    const feet = this.active ? at.y : this.walker.y
    this.litter.update(dt, at.x, feet, at.z, this.mover(), this.active instanceof Car || this.active === this.wagon ? 1.35 : this.active ? 0.5 : 0.3)
    if (this.active === this.heli && this.heli.agl < 7 && this.heli.power > 0.8) this.litter.blast(at.x, at.z, 9, (7 - this.heli.agl) * 0.9)
  }

  private nearestRide(reach = 3.5): Mount | null {
    const ox = this.active ? this.active.x : this.walker.x
    const oz = this.active ? this.active.z : this.walker.z
    const oy = this.active ? this.active.y : this.walker.y
    let best: Mount | null = null
    let bestD = reach
    for (const ride of [this.bike, this.wagon, this.vintage, this.car, this.heli]) {
      if (!ride.group.visible || ride === this.active) continue
      const d = Math.hypot(ride.x - ox, ride.z - oz)
      if (d < bestD && Math.abs(ride.y - oy) < 3) {
        best = ride
        bestD = d
      }
    }
    return best
  }

  private nearClock(): boolean {
    if (!this.townClock) return false
    return Math.hypot(this.clock.x - this.walker.x, this.clock.z - this.walker.z) < 2.4 && Math.abs(this.clock.y - this.walker.y) < 3
  }

  private rideName(ride: Mount): string {
    if (this.garage.isLoan(ride)) return (ride as Car).name
    if (ride === this.heli) return 'helicopter'
    if (ride === this.bike) return 'bike'
    if (ride === this.wagon) return 'wagon'
    if (ride === this.vintage) return 'vintage car'
    return 'car'
  }

  private chooseTravel(kind: string): void {
    if (kind === 'drone') {
      this.cam.setDrone(true)
      this.hud.toast('Drone view.')
      this.hud.toggleWheel(false)
      return
    }
    this.cam.setDrone(false)
    this.hud.toggleWheel(false)
    if (kind === 'walk') {
      if (this.ride !== 'foot') this.dismount()
      this.travelSettle = this.walker.flying
      return
    }
    if (kind === 'fly') {
      if (this.ride !== 'foot') this.dismount()
      this.travelTakeoff = true
      return
    }
    const ride = kind === 'bike' ? this.bike : kind === 'heli' ? this.heli : this.car.group.visible ? this.car : this.vintage
    if (!ride) return
    const heading = this.walker.heading
    const right = rightFromHeading(heading)
    const x = this.walker.x + Math.sin(heading) * 3.2 + right.x * 1.6
    const z = this.walker.z - Math.cos(heading) * 3.2 + right.z * 1.6
    if (this.walker.flying) this.travelSettle = true
    if (this.ride !== 'foot') this.dismount()
    ride.place(x, z, heading, this.world)
    if (this.coached.has(ride.kind)) this.hud.poof(kind === 'bike' ? 'Bike' : kind === 'heli' ? 'Helicopter' : 'Car')
    this.audio.whoosh(0.7)
    this.mount(ride, true)
  }

  private use(): void {
    const portal = this.portals?.tryUse(this.ride === 'foot' && !this.walker.flying) ?? null
    if (portal === 'go') {
      this.audio.portal()
      return
    }
    if (portal === 'wait') {
      this.hud.toast('Still gathering. You’ll step in as soon as it’s ready.')
      return
    }
    if (portal === 'error') {
      this.hud.toast('This memory couldn’t be opened.')
      return
    }
    if (this.active instanceof BusSeat) {
      this.ring(this.active)
      return
    }
    if (!this.portals?.inside && this.fun?.use()) return
    const bus = this.busHere()
    if (bus) {
      this.busSeat.board(bus)
      this.mount(this.busSeat, true)
      return
    }
    if (this.ride === 'foot' && !this.walker.flying && !this.nearestRide() && this.nearClock()) {
      this.pause()
      this.hud.toast('Wind the town clock.')
      return
    }
    if (this.ride !== 'foot') {
      const swap = this.nearestRide(8)
      if (swap) {
        this.mount(swap, false)
        return
      }
      if (this.ride === 'heli' && this.heli.agl > 3.4) {
        this.hud.toast('Set the helicopter down before you hop out.')
        return
      }
      // Moving too fast to step off: pull up first.
      if (this.ride !== 'heli' && (this.active?.airborne || Math.abs(this.active?.speed ?? 0) > 2.2)) {
        this.leaving = !this.leaving
        return
      }
      this.dismount()
      return
    }
    if (this.walker.flying) return
    const ride = this.nearestRide()
    if (ride) {
      this.mount(ride, true)
      return
    }
    const dog = this.dogHere()
    if (dog) {
      this.pet(dog)
      return
    }
    const offer = this.garage.offer(this.walker.x, this.walker.z, this.walker.y)
    const loan = offer && this.garage.borrow(offer)
    if (!loan) return
    const fresh = !this.coached.has('car')
    this.mount(loan.car, true)
    this.feats.tell('borrow')
    if (loan.first) {
      this.hud.showStory({
        kicker: 'A gift from the town',
        title: 'The Key to the City',
        history: 'The town gave you a big brass key for being such good neighbors. It turns out it starts every car in Lafayette.',
        line: `${loan.line} Leave the car anywhere. It knows its own way home.`,
      })
    } else if (!fresh) this.hud.toast(loan.line)
  }

  /** The bus that somebody on foot could step onto. */
  private busHere(): Bus | null {
    if (this.ride !== 'foot' || this.walker.flying || this.portals?.inside) return null
    const { x, y, z } = this.walker
    const line = this.traffic.buses
    const bus = line?.boarding(x, z, y, 2.7) ?? null
    return bus && line?.last(bus) ? null : bus
  }

  private busBound(bus: Bus | null): string {
    return (bus && this.traffic.buses?.calls[bus.next].bound) ?? ''
  }

  private nextStop(bus: Bus): string {
    return this.traffic.buses?.calls[bus.next].name ?? ''
  }

  /** Get off if the doors are open. Otherwise ring the bell, or think better of it. */
  private ring(seat: BusSeat): void {
    if (!seat.bus) return
    if (seat.bus.open > 0) {
      this.dismount()
      return
    }
    seat.rung = !seat.rung
    if (seat.rung) this.audio.stopBell()
    this.hud.toast(seat.rung ? `Stop requested: ${this.nextStop(seat.bus)}` : 'Staying on.')
  }

  /** Let the player off where they asked, and at the last stop whether they did or not. */
  private rideBus(seat: BusSeat): void {
    const { bus } = seat
    const line = this.traffic.buses
    if (!bus || !line || bus.open <= 0 || bus.v > 0) return
    const last = line.last(bus)
    if (!(seat.rung || last) || line.standing(bus) < 1) return
    this.dismount()
    if (last) this.hud.toast('End of the line. The 6 back to town leaves from across the road.')
  }

  private mount(ride: Mount, cutCam: boolean): void {
    const last = this.active
    if (last && last !== ride) {
      this.settling = { ride: last, t: 2 }
      if (this.garage.isLoan(last)) this.garage.giveBack()
    }
    this.leaving = false
    this.input.cruise = false
    this.ride = ride.kind
    this.active = ride
    ride.dip(ride instanceof Bike ? 0.5 : 0.9)
    if (ride instanceof Car) this.audio.door()
    this.coach(ride)
    this.walker.sit(true, ride instanceof Bike ? ride.pedals : null)
    ride.seat.add(this.walker.group)
    // A saddle comes up to the hips. On a seat they are a hand above the cushion and forward of the back.
    if (ride instanceof Bike) this.walker.group.position.set(0, -this.walker.hipY, 0)
    else this.walker.group.position.set(0, 0.09 - this.walker.hipY, -0.11)
    this.walker.group.visible = true
    this.walker.group.rotation.set(0, 0, 0)
    if (cutCam) this.cam.snap(ride.heading)
  }

  private dismount(): void {
    const ride = this.active
    if (!ride) return
    const right = rightFromHeading(ride.heading)
    const { side, ahead } = ride.out
    let x = ride.x + right.x * side + right.z * ahead
    let z = ride.z + right.z * side - right.x * ahead
    if (this.world.isDeep(x, z)) {
      x = ride.x - right.x * side
      z = ride.z - right.z * side
    }
    // Set down on a roof, you step out onto the roof, on whichever side has some.
    const roof = ride === this.heli ? this.world.blockers.roofAt(ride.x, ride.z) : null
    const up = roof != null && Math.abs(ride.y - roof) < 1.5
    const resolved = up ? this.roofBeside(ride, roof) : this.world.blockers.resolve(x, z, 0.4, ride.y)
    this.scene.add(this.walker.group)
    this.walker.group.visible = true
    this.walker.sit(false)
    this.walker.place(resolved.x, up ? roof : this.world.surface(resolved.x, resolved.z, ride.y + 0.5), resolved.z, ride.heading)
    // Step off with some of the speed still in the legs.
    this.walker.vx = ride.vx * 0.8
    this.walker.vz = ride.vz * 0.8
    this.ride = 'foot'
    this.active = null
    this.leaving = false
    this.input.cruise = false
    ride.dip(-0.8)
    if (ride instanceof Car) this.audio.door()
    if (ride instanceof BusSeat) ride.leave()
    else if (this.garage.isLoan(ride)) this.garage.giveBack()
    else this.settling = { ride, t: 2.5 }
    this.cam.snap(ride.heading)
  }

  /** Clear of the cabin and still on this roof. */
  private roofBeside(ride: Mount, roof: number): { x: number; z: number } {
    for (const turn of [0.5, -0.5, 0, 1]) {
      const a = ride.heading + turn * Math.PI
      const x = ride.x + Math.sin(a) * 2
      const z = ride.z - Math.cos(a) * 2
      const there = this.world.blockers.roofAt(x, z)
      if (there != null && Math.abs(there - roof) < 0.6) return { x, z }
    }
    return { x: ride.x, z: ride.z }
  }

  private horn(): void {
    const pos = this.position()
    if (this.ride === 'bike') this.audio.bell()
    else if (this.active === this.wagon) this.audio.clop()
    else if (this.ride === 'car') this.audio.horn()
    else if (this.ride === 'heli') this.audio.horn()
    this.traffic.honk(pos.x, pos.z)
    this.fauna?.startle(pos.x, pos.z)
  }

  /** Both arms in the air for something won or found. */
  private rejoice(): void {
    const { manner } = this.walker
    manner.away()
    manner.feel('glad', 2.6)
    manner.do('hooray')
  }

  /** What the kid you are playing turns to look at. */
  private lookAbout(dt: number, pos: { x: number; y: number; z: number; heading: number; speed: number }): void {
    const { walker } = this
    const first = this.cam.mode === 'first'
    walker.watching = first
    if (first || this.portals?.inside) return
    this.sights.update(dt, walker.manner, { ...pos, busy: this.ride !== 'foot' || walker.flying || walker.swimming }, this.camera.position, (into) => {
      this.collect.sights(pos.x, pos.z, into)
      this.traffic.sights(pos.x, pos.z, into)
      this.fauna?.sights(pos.x, pos.z, into)
    })
  }

  private greet(arrived: { id: string; kind: 'place' | 'view'; name: string; line: string; history: string; people: { name: string; role: string; contribution: string; source: string }[]; approximate: boolean }[]): void {
    if (arrived.length === 0) return
    this.audio.chime()
    const place = arrived.find((spot) => spot.kind === 'place')
    const view = arrived.find((spot) => spot.kind === 'view')
    const keep = this.coarse ? 'Tap Keep this view.' : 'Press V to keep the view.'
    const spot = this.discover.places.find((each) => each.id === place?.id)
    if (spot) this.walker.manner.look({ at: { x: spot.x, y: this.world.height.sample(spot.x, spot.z), z: spot.z }, lift: 5 }, 2.6, 'wow')
    if (place) {
      const lines = this.eraId === 'fifties' ? this.linesFor(place.id) : undefined
      this.hud.showStory({
        kicker: lines ? '1955' : 'Found',
        title: place.name,
        history: lines?.then || place.history,
        now: lines ? asToday(lines.now) : '',
        people: place.people,
        approximate: place.approximate,
        line: view ? keep : '',
      })
    } else if (view) {
      const lines = this.eraId === 'fifties' ? this.linesFor(view.id) : undefined
      this.hud.showStory({
        kicker: lines ? '1955' : 'A view',
        title: view.name,
        history: lines?.then || '',
        now: lines ? asToday(lines.now) : '',
        line: lines ? `${view.line} ${keep}` : `${view.line} ${keep}`,
      })
    }
  }

  private linesFor(id: string): ThenNow | undefined {
    const key = id === 'reservoir-rim' ? 'reservoir' : id
    const sourced = this.discover.lineFor(key)
    const baked = this.eraLines.get(key)
    if (!sourced && !baked) return undefined
    return { then: sourced?.then || baked?.then || '', now: sourced?.now || baked?.now || '' }
  }

  private togglePhoto(): void {
    if (this.photo) {
      this.exitPhoto()
      return
    }
    if (this.mode !== 'play' || this.mapped) return
    const pos = this.position()
    const view = this.discover.viewHere(pos.x, pos.z)
    if (!view) return
    this.photo = true
    this.photoView = view
    this.photoRate = this.atmo.rate
    this.atmo.rate = 0
    this.photoCam = this.cam.mode
    this.photoHudWasHidden = document.getElementById('hud')?.hidden === true
    this.cam.mode = 'cine'
    this.input.allowLock = false
    if (document.pointerLockElement) document.exitPointerLock()
    this.hud.setHudHidden(true)
    this.hud.setLetterbox(true)
    this.audio.shutter()
    this.hud.showStory({ kicker: 'Kept', title: view.name, line: view.line })
  }

  private exitPhoto(): void {
    if (!this.photo) return
    this.photo = false
    this.atmo.rate = this.photoRate
    this.cam.mode = this.photoCam
    this.cam.cut(this.position().heading)
    this.input.allowLock = this.mode === 'play'
    this.hud.setHudHidden(this.photoHudWasHidden)
    this.hud.setLetterbox(this.cam.mode === 'cine')
    this.hud.hideCard()
    this.photoView = null
  }

  private holdPhoto(pos: { x: number; y: number; z: number }): void {
    const view = this.photoView
    if (!view) return
    const heading = Math.atan2(view.lookX - pos.x, -(view.lookZ - pos.z))
    const back = 11
    const x = pos.x - Math.sin(heading) * back
    const z = pos.z + Math.cos(heading) * back
    const y = Math.max(pos.y + 2.2, this.world.height.sample(x, z) + 1.1)
    this.camera.position.set(x, y, z)
    const lookY = this.world.height.sample(view.lookX, view.lookZ) + 6
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(view.lookX, lookY, view.lookZ)
    this.camera.fov = 36
    this.camera.updateProjectionMatrix()
  }

  private softenEdge(dt: number): void {
    const h = this.world.height
    const pos = this.position()
    const soft = 64
    const hard = 12
    const minX = h.originX + soft
    const maxX = h.originX + h.sizeX - soft
    const minZ = h.originZ + soft
    const maxZ = h.originZ + h.sizeZ - soft
    let dx = 0
    let dz = 0
    if (pos.x < minX) dx = minX - pos.x
    else if (pos.x > maxX) dx = maxX - pos.x
    if (pos.z < minZ) dz = minZ - pos.z
    else if (pos.z > maxZ) dz = maxZ - pos.z
    if (dx === 0 && dz === 0) return
    const pull = 1 - Math.exp(-1.7 * dt)
    dx *= pull
    dz *= pull
    const hx0 = h.originX + hard
    const hx1 = h.originX + h.sizeX - hard
    const hz0 = h.originZ + hard
    const hz1 = h.originZ + h.sizeZ - hard
    const nx = pos.x + dx
    const nz = pos.z + dz
    if (nx < hx0) dx = hx0 - pos.x
    else if (nx > hx1) dx = hx1 - pos.x
    if (nz < hz0) dz = hz0 - pos.z
    else if (nz > hz1) dz = hz1 - pos.z
    if (this.ride === 'foot') this.walker.ease(dx, dz)
    else this.active?.ease(dx, dz)
    if (!this.edgeNote) {
      this.edgeNote = true
      this.hud.toast('The mapped hills ease you back. The real ones keep going.')
    }
  }

  private parkOnShore(vehicle: { x: number; z: number; heading: number; place: (x: number, z: number, h: number, world: World) => void }): void {
    if (!this.world.isDeep(vehicle.x, vehicle.z)) return
    for (let i = 1; i <= 36; i++) {
      const x = vehicle.x + i * 14
      if (!this.world.isDeep(x, vehicle.z)) {
        vehicle.place(x, vehicle.z, vehicle.heading, this.world)
        return
      }
    }
  }

  private travel(x: number, z: number, street?: string): void {
    if (this.portals?.inside || this.portals?.locked) this.portals.forceExit()
    if (this.ride !== 'foot') this.dismount()
    if (this.world.isDeep(x, z)) {
      this.pendingFace = null
      this.hud.toast('That’s open water. Pick a spot on the shore.')
      return
    }
    if (this.mode === 'pause') this.resume()
    void this.arrive(x, z, street)
  }

  /** Keep the veil up until the destination tile exists, then set the walker down. */
  private async arrive(x: number, z: number, street?: string): Promise<void> {
    if (!this.world.settled(x, z)) {
      this.hud.loading('Coming in over the hills…')
      try {
        await this.world.preload(x, z, 120)
      } finally {
        this.hud.loading(null)
      }
    }
    const spot = this.world.landing(x, z, street)
    const sx = spot?.x ?? x
    const sz = spot?.z ?? z
    const y = this.world.surface(sx, sz, null)
    const face = this.pendingFace
    this.pendingFace = null
    const prefer = face ? Math.atan2(face.x - sx, -(face.z - sz)) : this.walker.heading
    const heading = face && Math.hypot(sx - 32, sz + 577) < 80 ? prefer : this.world.streetHeading(sx, sz, prefer)
    if (face && Math.hypot(sx - 32, sz + 577) < 80) this.cam.dist = 28
    this.walker.place(sx, y, sz, heading)
    this.walker.heading = heading
    this.cam.cut(heading)
    this.meadow?.bump()
    this.toggleMap(false)
    if (this.mode === 'title') this.play()
  }

  private readonly ear = new THREE.Vector3()

  private mixAudio(dt: number, pos: { x: number; y: number; z: number; speed: number }): void {
    const { audio, atmo, camera, walker } = this
    const rush = walker.flying ? Math.min(1.8, walker.airSpeed / 22) : Math.min(1, pos.speed / 34)
    audio.wind(0.15 + atmo.wind * 0.6 + (this.ride === 'heli' ? 0.35 : 0) + rush)
    audio.rotor(0.7, this.heli.rpm())
    camera.getWorldDirection(this.ear)
    audio.hear(camera.position, this.ear, this.heli, this.active ?? this.car)
    if (audio.bed) this.ambience?.open(audio.bed)
    const inside = this.active instanceof BusSeat || (this.cam.mode === 'first' && (this.active instanceof Car || this.active === this.heli))
    this.ambience?.update(dt, {
      ear: camera.position,
      you: pos,
      sunAlt: atmo.sunAlt,
      hour: atmo.minutes / 60,
      season: atmo.season,
      rain: atmo.rain,
      wet: atmo.wet,
      wind: atmo.wind,
      shut: inside,
      drowned: this.ride === 'heli' ? 0.8 : Math.min(1, rush * 0.8),
      away: this.portals?.inside === true,
    })
  }

  private swapMemory(swap: { kind: 'enter' | 'exit'; x: number; y: number; z: number; heading: number; title: string; blurb: string; credit: string }): void {
    this.world.memoryFloor = swap.kind === 'enter' ? swap.y : null
    const y = swap.kind === 'enter' ? swap.y : this.world.surface(swap.x, swap.z, null)
    if (this.ride !== 'foot') this.dismount()
    this.walker.place(swap.x, y, swap.z, swap.heading)
    this.cam.cut(swap.heading)
    if (swap.kind === 'enter' && swap.title) {
      this.hud.showStory({
        kicker: 'Memory',
        title: swap.title,
        history: swap.blurb,
        line: swap.credit,
      })
    }
  }

  /** What a passenger needs to know. */
  private busNote({ rung }: BusSeat, bus: Bus, touch: boolean): string {
    const name = this.nextStop(bus)
    if (bus.open > 0) return touch ? name : `Press E to get off at ${name}`
    return rung ? `Stopping at ${name}` : touch ? `Next stop: ${name}` : `Press E to get off at ${name}`
  }

  /** What the board at a real stop says. */
  private stopNote(stop: Call, line: Buses): string {
    if (stop === line.calls.at(-1)) return 'From here the 6 goes on to Moraga. Back to town, it leaves from across the road'
    return `The 6 to ${stop.bound} is ${when(line.due(stop))}`
  }

  private present(pos: { x: number; y: number; z: number; speed: number; agl: number; heading: number }): void {
    const flying = this.ride === 'foot' && this.walker.flying
    const near = this.ride === 'foot' && !flying && !this.portals?.inside ? this.nearestRide() : null
    const swap = this.ride !== 'foot' && !this.portals?.inside ? this.nearestRide(8) : null
    const clock = this.ride === 'foot' && !flying && !near && !this.portals?.inside && this.nearClock()
    const touch = this.input.usingTouch
    const portal = this.portals?.hint(this.ride === 'foot' && !flying, touch) ?? { prompt: null, use: null }
    const aboard = this.active instanceof BusSeat ? this.active : null
    const todo = !portal.use && !this.portals?.inside && !aboard ? (this.fun?.offer() ?? null) : null
    const line = this.portals?.inside ? null : this.traffic.buses
    const bus = !todo && !portal.use ? this.busHere() : null
    const stop = this.ride === 'foot' && !flying && !bus && !near && !todo ? (line?.stopAt(pos.x, pos.z, 5) ?? null) : null
    const dog = !todo && !portal.use && !bus && !near && !clock ? this.dogHere() : null
    const offer = this.ride === 'foot' && !flying && !bus && !stop && !near && !clock && !dog && !this.walker.manner.patting && !this.portals?.inside ? this.garage.offer(pos.x, pos.z, pos.y) : null
    const pill = portal.use ?? todo ?? (aboard?.bus ? (aboard.bus.open > 0 ? 'Get off' : aboard.rung ? 'Stay on' : 'Ring the bell') : bus ? 'Ride the bus' : dog ? `Pet ${dog.keeper.pet.name}` : offer ? `Borrow this ${CAR_NAMES[offer.kind]}` : clock ? 'Town clock' : near ? `Hop on ${this.rideName(near)}` : swap ? 'Hop out' : this.ride !== 'foot' ? 'Hop out' : null)
    this.hud.setUseLabel(pill)
    const wheels = this.ride !== 'foot' && this.ride !== 'heli' && !aboard
    this.hud.setContext(flying || this.ride === 'heli' ? 'Up' : this.active instanceof Car ? 'Drift' : this.ride === 'bike' ? 'Hop' : wheels || aboard ? null : 'Jump')
    this.hud.setTurbo(this.active ? this.active.turbo : this.walker.turbo, this.input.cruise, this.ride === 'bike' || (this.ride === 'car' && !aboard))
    this.hud.setPedals(wheels ? 'Go' : null, wheels ? 'Brake' : flying || this.ride === 'heli' ? 'Down' : null)
    const prompt = portal.prompt
      ? portal.prompt
      : todo
      ? touch || this.fun?.panel.speaking
        ? ''
        : `Press E: ${todo}`
      : aboard?.bus
      ? this.busNote(aboard, aboard.bus, touch)
      : bus
      ? `${touch ? 'The' : 'Press E to ride the'} 6 to ${this.busBound(bus)}`
      : dog
      ? touch
        ? ''
        : `Press E to pet ${dog.keeper.pet.name}`
      : stop && line
      ? this.stopNote(stop, line)
      : near
      ? touch
        ? ''
        : `Press E to ride the ${this.rideName(near)}`
      : offer
      ? touch
        ? ''
        : `Press E to borrow this ${CAR_NAMES[offer.kind]}`
      : clock
        ? touch
          ? ''
          : 'Press E. The town clock can change the year.'
      : this.ride !== 'foot'
        ? ''
        : ''
    const crossing = this.portals?.inside === true || this.portals?.locked === true
    const hint = crossing ? (touch ? 'Walk to the door' : 'E at the door steps back') : this.hud.coachLine(touch)
    const speed = flying
      ? `${mph(pos.speed)} mph · ${feet(pos.agl)} up`
      : this.ride === 'heli'
        ? `${mph(pos.speed)} mph · ${feet(pos.agl)} up`
        : this.ride === 'foot'
          ? this.walker.swimming
            ? 'Swimming'
            : ''
          : `${mph(pos.speed)} mph`
    const places = this.discover.placeCount()
    const keeps = this.collect.keepsakes
    const viewHere = this.discover.viewHere(pos.x, pos.z)
    this.hud.setPhotoOffer(viewHere ? 'Keep this view' : null)
    if (this.streets && pos.agl < 25) {
      const { fresh, done } = this.streets.walk(pos.x, pos.z)
      if (fresh) this.audio.scratch()
      for (const name of done) this.hud.stamp(name)
    }
    if (this.streets) {
      const share = this.streets.share()
      const mark = Math.floor(share * 20)
      if (this.mile < 0) this.mile = mark
      else if (mark > this.mile) {
        this.mile = mark
        this.hud.stamp(`${mark * 5}%`)
        this.audio.thump()
      }
    }
    this.map?.guide(pos.speed, this.cam.yaw)
    const weather = this.atmo.rain > 0.45 ? 'Rain' : this.atmo.marine > 0.45 ? 'Fog on the hills' : this.atmo.overcast > 0.45 ? 'Overcast' : 'Clear'
    const where = this.portals?.label || this.world.placeName(pos.x, pos.z, pos.y)
    const place = this.eraId === 'today' || this.portals?.label ? where : `${where} · ${ERA_BY_ID[this.eraId].short}`
    this.hud.update({
      minutes: this.atmo.minutes,
      weather: `${weather}${this.atmo.season === 'summer' ? '' : this.atmo.season === 'winter' ? ' · winter hills' : ' · spring hills'}`,
      place,
      area: this.portals?.label ? '' : whereabouts(pos.x, pos.z, this.eraId === 'today', where),
      found: `Places ${places.found}/${places.total} · Keepsakes ${keeps.found}/${keeps.total} · Wild neighbors ${this.neighbors.wild}/${this.neighbors.total}`,
      prompt,
      hint,
      speed,
      fps: this.dev && this.hud.debugOpen ? `${Math.round(this.fps)} fps · ${this.picture.gpuLine}` : '',
      gems: this.rewards?.gemsLabel() ?? '0 gems',
      distance: this.rewards?.distanceLabel() ?? '0 ft',
      activity: this.fun?.label() || this.deliveries?.label() || '',
    })
  }

  /**
   * Hold the frame rate by giving up sharpness first, then shadows and glow, then a tier.
   * A phone in low power mode draws 30 frames whatever we do, and one that needs a little longer
   * than a sixtieth of a second for each of ours looks just the same. `askScreen` tells them apart.
   */
  private maybeAdapt(dt: number): void {
    if (this.photo || this.qualityLock || !this.picture || this.asking) return
    const presented = this.picture.presented
    if (presented === this.sawPresent) return
    this.sawPresent = presented
    if (presented < 120) return
    const ms = Math.min(80, Math.max(1, dt * 1000))
    this.sinceStep += dt
    // The first frames after a step pay for new buffers and say nothing about the new pace.
    if (this.sinceStep < 0.6) return
    this.ema = this.ema ? this.ema * 0.94 + ms * 0.06 : ms
    if (this.sinceStep < 2.2) return
    const fps = 1000 / this.ema
    if (this.lowPower) {
      // The screen runs at its own speed again.
      if (fps > 45) {
        this.lowPower = false
        this.askAfter = 0
      }
      return
    }
    const step = PACE[this.pace + 1]
    // Losing a little sharpness is hardly seen. The rest waits until it is worth it.
    if (step && fps < (step.trim ? 38 : 50)) {
      if (Math.abs(fps - 30) < 1.6 && this.sinceStep > this.askAfter) {
        void this.askScreen()
        return
      }
      // It was not as smooth up here as it looked, so wait longer before the next try.
      if (this.raised) this.patience = Math.min(120, this.patience * 2)
      this.raised = false
      this.fastFor = 0
      this.askAfter = Infinity
      this.setPace(this.pace + 1)
      if (this.pace >= 3) this.noteSoftened()
    } else if (fps > 56 && this.pace > 0) {
      this.fastFor += dt
      if (this.fastFor > this.patience) {
        this.fastFor = 0
        this.raised = true
        this.askAfter = 0
        this.setPace(this.pace - 1)
      }
    } else {
      this.fastFor = 0
    }
  }

  /** Leave the picture standing for a few frames, and see how often the screen asks for one. */
  private async askScreen(): Promise<void> {
    const { picture } = this
    if (picture.held) return
    this.asking = true
    picture.held = true
    const gaps: number[] = []
    let last = 0
    // What was already on its way to the screen comes out in the first few.
    for (let i = 0; i < 11; i++) {
      const now = await new Promise<number>(requestAnimationFrame)
      if (i > 4) gaps.push(now - last)
      last = now
    }
    picture.held = false
    this.asking = false
    gaps.sort((a, b) => a - b)
    this.lowPower = gaps[gaps.length >> 1] > 28
    this.askAfter = Infinity
    if (this.lowPower) this.setPace(0)
  }

  private setPace(pace: number): void {
    this.pace = pace
    this.sinceStep = 0
    this.ema = 0
    const step = PACE[pace]
    const lower = this.chosen === 'high' ? 'medium' : 'low'
    const tier = step.drop ? lower : this.chosen
    if (this.picture.economy !== step.trim) this.picture.setEconomy(step.trim)
    if (this.quality !== tier) this.applyQuality(tier)
    this.atmo.shadows = this.quality !== 'low' && !step.trim
    this.resize()
  }

  private toldSoft = false
  private mile = -1

  private noteSoftened(): void {
    if (this.toldSoft || softenedNoted) return
    let seen = false
    try {
      seen = sessionStorage.getItem('ld-soft') === '1'
      sessionStorage.setItem('ld-soft', '1')
    } catch {
      /* still once this run */
    }
    this.toldSoft = true
    softenedNoted = true
    this.hud.showEase()
    if (!seen) this.hud.toast('Softened the picture so the town stays smooth.', 2.4)
  }

  private chooseKid(id: KidId): void {
    const changed = id !== this.kidId
    this.kidId = id
    saveKid(id)
    this.hud.setKid(id)
    if (this.mode === 'boot') {
      this.walker?.swap(id)
      return
    }
    this.walker.swap(id)
    this.waveUntil[id] = performance.now() + 1500
    if (changed) {
      this.audio.ensure()
      this.audio.blip('pick', KIDS[id].bright)
      this.hud.toast(`${KIDS[id].name}’s turn.`)
    }
  }

  private hoverKid(id: KidId | null): void {
    if (id === this.hover) return
    this.hover = id
    if (!id) return
    this.waveUntil[id] = performance.now() + 1500
    this.audio.ensure()
    this.audio.blip('hello', KIDS[id].bright)
  }

  private showEraRides(spec: EraSpec): void {
    const allowed = (ride: Mount): boolean => {
      if (ride === this.wagon) return spec.rides.includes('wagon')
      if (ride === this.vintage) return spec.rides.includes('vintage')
      if (ride === this.car) return spec.rides.includes('car')
      return true
    }
    if (this.active && !allowed(this.active)) this.dismount()
    this.wagon.group.visible = spec.rides.includes('wagon')
    this.vintage.group.visible = spec.rides.includes('vintage')
    this.car.group.visible = spec.rides.includes('car')
  }

  private applyEra(id: EraId, announce: boolean): void {
    const spec = ERA_BY_ID[id]
    if (!spec.playable) return
    this.eraId = id
    saveEra(id)
    if (this.mode === 'play' || this.mode === 'pause') {
      this.filmFrom = eraFilm.value
      this.filmTo = spec.grade
      this.filmClock = 0
    } else {
      eraFilm.value = spec.grade
      this.filmFrom = spec.grade
      this.filmTo = spec.grade
      this.filmClock = 1
    }
    this.discover.setYear(spec.year)
    this.world.setEra(spec.year)
    this.fun?.setLive(id === 'today')
    if (this.active && (this.garage.isLoan(this.active) || this.active instanceof BusSeat)) this.dismount()
    this.garage.clear()
    this.traffic.setYear(spec.year)
    this.litter.setYear(spec.year)
    this.showEraRides(spec)
    this.audio.setEraBed(id === 'fifties')
    this.hud.setEra(id, spec.id === 'today' ? 'Today' : `${spec.short} · ${spec.label}`)
    if (announce) this.announceEra(spec)
  }

  private beginEra(id: EraId): void {
    if (this.mode === 'boot' || this.mode === 'title') return
    this.audio.ensure()
    if (id === 'settlement') {
      this.hud.waddleQuail()
      this.audio.tick()
      return
    }
    const spec = ERA_BY_ID[id]
    if (!spec.playable) {
      this.audio.tick()
      this.hud.toast('That year is in the record, and the walkable town is still ahead. The clock can reach today and 1955.')
      return
    }
    if (id === this.eraId || this.eraAnim) return
    if (this.portals?.inside || this.portals?.locked) {
      this.hud.toast('Step back outside before you change the year.')
      return
    }
    if (this.mode === 'pause') this.resume()
    this.audio.tick()
    if (id === 'fifties') this.audio.bellSoft()
    this.audio.eraShift()
    this.hud.setEraVeil(spec.year)
    this.eraAnim = { t: 0, phase: 'in', next: id, told: false }
  }

  private easeFilm(dt: number): void {
    if (this.filmClock >= 1) return
    this.filmClock = Math.min(1, this.filmClock + dt / 0.8)
    const u = 1 - (1 - this.filmClock) * (1 - this.filmClock)
    eraFilm.value = this.filmFrom + (this.filmTo - this.filmFrom) * u
  }

  private tickEra(dt: number): void {
    const anim = this.eraAnim
    if (!anim) return
    anim.t += dt
    if (anim.phase === 'in' && anim.t > 0.62) {
      this.applyEra(anim.next, false)
      anim.phase = 'hold'
      anim.t = 0
    } else if (anim.phase === 'hold' && anim.t > 0.42) {
      this.hud.setEraVeil(null)
      if (!anim.told) {
        anim.told = true
        this.announceEra(ERA_BY_ID[anim.next])
      }
      anim.phase = 'out'
      anim.t = 0
    } else if (anim.phase === 'out' && anim.t > 0.7) this.eraAnim = null
  }

  private announceEra(spec: EraSpec): void {
    const pos = this.position()
    const spot = spec.id === 'fifties' ? this.discover.nearestUnfound(pos.x, pos.z) : null
    const lines = spot ? this.linesFor(spot.id) : undefined
    if (spot && lines) {
      const story = this.discover.claim(spot.id)
      this.hud.showStory({
        kicker: '1955',
        title: story?.name || spot.name,
        history: lines.then,
        now: asToday(lines.now),
        people: story?.people ?? [],
        approximate: story?.approximate === true,
      })
      return
    }
    this.hud.showStory({
      kicker: spec.short,
      title: spec.label,
      history: spec.arrival,
      now: asToday(spec.todayLine),
    })
  }

  private togglePause(): void {
    if (this.eraAnim) return
    if (this.fun?.panel.open) {
      this.fun.panel.toggle(false)
      return
    }
    if (this.mode === 'boot' || this.mode === 'title') return
    if (this.mapped) {
      if (!this.map?.sheet.back()) this.toggleMap(false)
      return
    }
    if (this.hud.debugOpen) {
      this.hud.toggleDebug(false)
      return
    }
    if (this.mode === 'pause') this.resume()
    else this.pause()
  }

  private pause(): void {
    this.audio.engine(0, 0, 0)
    this.audio.tires(0, true, 0)
    this.mode = 'pause'
    this.input.allowLock = false
    if (document.pointerLockElement) document.exitPointerLock()
    this.walker.group.visible = false
    this.input.setTouchVisible(false)
    this.hud.setTravelList(this.discover.openPlaces().filter((place) => place.found))
    this.hud.showCast('pause')
  }

  private resume(): void {
    this.mode = 'play'
    this.input.allowLock = true
    this.walker.group.visible = true
    this.milo.group.visible = false
    this.juniper.group.visible = false
    castGlow.value = 0
    this.hud.hideCast()
    this.input.setTouchVisible(true)
  }

  private stageCast(dt: number): void {
    this.camera.updateMatrixWorld()
    const now = performance.now()
    const buttons = document.querySelectorAll<HTMLButtonElement>('#cast [data-kid]')
    const pause = this.mode === 'pause'
    const w = Math.max(1, window.innerWidth)
    const h = Math.max(1, window.innerHeight)
    const dist = 4.4
    const metresPerPx = (2 * dist * Math.tan((this.camera.fov * Math.PI) / 360)) / h
    // On the way in, both stand full length on the space above the cards, side by side.
    const floor = (document.getElementById('cast-kicker')?.getBoundingClientRect().top ?? h * 0.7) - 34
    const tall = Math.max(60, Math.min(floor - Math.max(18, h * 0.06), w * 0.92))
    const apart = Math.max(172, tall * 0.56)
    let shown = 0
    buttons.forEach((button) => {
      const id = (button.dataset.kid || 'milo') as KidId
      const kid = id === 'juniper' ? this.juniper : this.milo
      const x = w / 2 + (id === 'juniper' ? apart / 2 : -apart / 2)
      const y = floor
      const scale = (tall * metresPerPx) / KID_HEIGHT
      // The pause sheet has portraits of its own.
      const show = !pause
      kid.stand(this.camera, (x / w) * 2 - 1, 1 - (y / h) * 2, dist, scale)
      kid.group.visible = show
      if (show) shown += 1
      const turn = Math.sin((now / 1000) * ((Math.PI * 2) / 8)) * ((3 * Math.PI) / 180)
      kid.group.rotateY(turn)
      kid.setChosen(id === this.kidId)
      const [friend, theirs] = id === 'juniper' ? [this.milo, this.waveUntil.milo] : [this.juniper, this.waveUntil.juniper]
      kid.preview(dt, now < this.waveUntil[id], friend, now < theirs)
    })
    castGlow.value = shown > 0 ? 1 : 0
    if (pause) document.body.dataset.cast = String(shown)
  }

  /** Five taps on the station: the next train hurries in and says hello. */
  private toyTrain(): void {
    const { bart } = this.world
    if (this.eraId !== 'today' || !bart) return
    bart.summon()
    this.audio.ensure()
    this.audio.toot()
    this.hud.toast('Ding-dong! A train is pulling in at Lafayette Station.')
  }

  private fly(t: number): void {
    const place = (id: string) => this.meta.places.find((p) => p.id === id) ?? this.meta.places[0]
    const d = place('downtown')
    const r = place('reservoir')
    const o = place('overlook')
    const keys = [
      // Over the boulevard to Plaza Park, the old row and the Park Theater, then west to the clock tower.
      { p: [566, 121, -486], l: [622, 93, -408] },
      { p: [d.x - 18, 111, d.z - 6], l: [330, 93, -402] },
      { p: [o.x + 24, 168, o.z + 70], l: [o.x, 145, o.z] },
      { p: [r.x + 160, 180, r.z - 10], l: [r.x - 30, 142, r.z] },
      { p: [r.x - 240, 210, r.z + 80], l: [r.x, 140, r.z] },
      { p: [d.x - 10, 175, d.z - 90], l: [d.x + 20, 96, d.z] },
    ]
    const span = 9
    const u = (t % (keys.length * span)) / span
    const i = Math.floor(u) % keys.length
    const f = u - Math.floor(u)
    const s = f * f * (3 - 2 * f)
    const a = keys[i]
    const b = keys[(i + 1) % keys.length]
    const mix = (k: number) => a.p[k] + (b.p[k] - a.p[k]) * s
    const look = (k: number) => a.l[k] + (b.l[k] - a.l[k]) * s
    const x = mix(0)
    const z = mix(2)
    this.look.set(look(0), look(1), look(2))
    const y = Math.max(mix(1), this.world.height.sample(x, z) + 18)
    this.camera.position.set(x, y, z)
    this.camera.lookAt(look(0), look(1), look(2))
    this.camera.fov = 52
    this.camera.updateProjectionMatrix()
  }
}
