import { bannerBoard, historyBoxes, mercantileArch, mercantileCourt, unityMural, waterSculpture } from './art.ts'
import { clocktower, fiestaTower, garrett, pillar, safeway } from './boulevard.ts'
import { parkingDeck } from './deck.ts'
import { communityHall, library, townHall } from './civic.ts'
import { communityGarden } from './garden.ts'
import { highlandsSign, vistaPark } from './highlands.ts'
import {
  birdRow, blossoms, brant, cemetery, donsField, fireFlag, komorebi, memorialGazebo, methodistTower, overEasy, parkHotel,
  perpetuaCross, schoolPlay, shell, veteransHall, welcomeAcalanes, welcomeOakHill, welcomePleasantHill,
} from './marks.ts'
import { plazaPark, plazaRow } from './plaza.ts'
import { pathFence } from './railfence.ts'
import type { Site } from './site.ts'
import { boulevard76, plazaChevron, stanleyShell, westChevron } from './stations.ts'
import { parkTheater } from './theater.ts'
import { boatingCourt } from './visitors.ts'

interface Landmark {
  /** The middle of its map outline, which is how the building is recognised in a tile. */
  x: number
  z: number
  /** Stands in for the plain building. Without this, `accent` is added on top of it. */
  build?: (site: Site, poly: number[]) => void
  accent?: (site: Site, top: number) => void
}

const nothing = () => {}

/** Buildings the map has an outline for. */
const KNOWN: Landmark[] = [
  { x: 640.9, z: -382.1, build: parkTheater },
  { x: 621.1, z: -389.6, build: plazaRow },
  // The rest of the row is built with it.
  { x: 607.2, z: -389.9, build: nothing },
  { x: 580.3, z: -388.1, build: nothing },
  { x: 818, z: -436.1, build: library },
  { x: 777.6, z: -456.5, build: communityHall },
  { x: 630.1, z: -437, build: plazaChevron },
  { x: 715, z: -502.6, build: boulevard76 },
  { x: 286.5, z: -365, accent: clocktower },
  { x: 440, z: -387.7, accent: fiestaTower },
  { x: 675.5, z: -424.3, accent: pillar },
  { x: 486.2, z: -537.7, accent: safeway },
  { x: 358.1, z: -448.6, accent: unityMural },
  { x: 151.6, z: -351.9, build: mercantileArch },
]

/** Places the map has no outline for. Each belongs to the tile its middle falls in. */
const LOOSE: { x: number; z: number; build: (site: Site) => void }[] = [
  { x: 584, z: -427, build: plazaPark },
  { x: 911, z: -430, build: parkingDeck },
  { x: 152, z: -364, build: mercantileCourt },
  { x: 1011.2, z: -545.8, build: waterSculpture },
  { x: 534, z: -463.6, build: bannerBoard },
  ...historyBoxes,
  { x: 331, z: -376, build: garrett },
  { x: 624, z: 20, build: townHall },
  // Outside downtown, where an outline would come up as a house. scripts/roofs leaves it out of homes.json.
  { x: -92.4, z: -376.3, build: westChevron },
  { x: 2110, z: -890, build: parkHotel },
  { x: 2225, z: -914, build: cemetery },
  { x: 1181.5, z: -543, build: memorialGazebo },
  { x: 351.5, z: -702, build: welcomeOakHill },
  { x: 2526, z: -1131.5, build: welcomePleasantHill },
  { x: -2571.5, z: -283.5, build: welcomeAcalanes },
  { x: 2546.5, z: -911.5, build: overEasy },
  { x: -268.8, z: -323.4, build: brant },
  { x: -583, z: -237.6, build: highlandsSign },
  { x: -623.6, z: -277.2, build: vistaPark },
  { x: -799, z: -100.6, build: komorebi },
  { x: 1299.5, z: -635.8, build: birdRow },
  { x: -845.6, z: -41, build: blossoms },
  { x: -841, z: -43, build: veteransHall },
  { x: 1737.5, z: -836.5, build: fireFlag },
  { x: 1657.6, z: -801.5, build: shell },
  { x: 2421, z: -1580.8, build: stanleyShell },
  { x: 547.6, z: -207.4, build: methodistTower },
  { x: 640.8, z: -153.2, build: schoolPlay },
  { x: 1025.6, z: 749, build: perpetuaCross },
  { x: 2547.5, z: -1779, build: donsField },
  { x: -1560, z: 443, build: boatingCourt },
  { x: -1465, z: -140, build: communityGarden },
  { x: 2128, z: -2162, build: pathFence },
]

export function landmarkAt(x: number, z: number): Landmark | undefined {
  return KNOWN.find((item) => Math.hypot(item.x - x, item.z - z) < 1.5)
}

export function looseLandmarks(x0: number, z0: number, x1: number, z1: number) {
  return LOOSE.filter((item) => item.x >= x0 && item.x < x1 && item.z >= z0 && item.z < z1)
}
