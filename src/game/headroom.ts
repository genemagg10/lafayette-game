import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, type Node } from 'three/webgpu'
import { float, texture } from 'three/tsl'
import type { Heightfield } from './height.ts'
import type { Pavement } from './pavement.ts'

/**
 * How low a branch may hang. The town keeps fourteen feet clear over a street, for trucks, and eight over a sidewalk or a trail.
 * This is a map of the blocks around the player with the lowest place for a leaf in each cell, as a height in the
 * world: the ground there and what stays free above it. The trees' shader looks it up.
 */
const STREET = 4.3
const WALK = 2.4
/** Beside them leaves may reach the ground, as they do. */
const OPEN = -1
/** Four looks at each cell, and how much of the full height each of them asks for: at the very edge a crown comes down again. */
const LOOKS = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
const ASKS = 0.4

/** Metres to a cell, cells on a side of a tile of town, and tiles on a side of the map, which begins again past them. */
const CELL = 4
const SIDE = 128
const TILES = 4
const WIDE = SIDE * TILES

/** Zero where nothing is known yet, which is below every tree. */
const cells = new Uint16Array(WIDE * WIDE)
const map = new DataTexture(cells, WIDE, WIDE, RedFormat, HalfFloatType)
map.wrapS = map.wrapT = RepeatWrapping
map.minFilter = map.magFilter = LinearFilter
map.needsUpdate = true

/** The lowest height for a leaf at a place, given from the corner of the map of the town. For the vertex stage. */
export const lowestLeaf = (at: Node<'vec2'>) => texture(map, at.div(CELL * WIDE)).level(float(0)).r

/** A tile of the town that goes into the map, row by row. */
interface Patch {
  i: number
  j: number
  row: number
}

/** The tiles around a place, its own first. */
const AROUND = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]

export class Headroom {
  private readonly pavement: Pavement
  private readonly height: Heightfield
  private readonly built: (i: number, j: number) => boolean
  private readonly trail: (x: number, z: number) => boolean
  /** Which tile each part of the map shows. */
  private readonly shown = new Map<number, string>()
  private wanted: Patch[] = []
  private here = ''

  /** `built` says whether the streets of a tile are laid, and `trail` whether one runs past a place. */
  constructor(pavement: Pavement, height: Heightfield, built: (i: number, j: number) => boolean, trail: (x: number, z: number) => boolean) {
    this.pavement = pavement
    this.height = height
    this.built = built
    this.trail = trail
  }

  /** Fill in the tile at (i, j) and those around it, for about `ms` milliseconds. */
  tend(i: number, j: number, ms: number): void {
    if (this.here !== nameOf({ i, j })) this.move(i, j)
    const next = this.wanted.find((patch) => this.built(patch.i, patch.j))
    if (!next) return
    const until = performance.now() + ms
    do this.fill(next)
    while (next.row < SIDE && performance.now() < until)
    if (next.row < SIDE) return
    this.wanted.splice(this.wanted.indexOf(next), 1)
    this.shown.set(partOf(next), nameOf(next))
    map.needsUpdate = true
  }

  /** Come to another tile. Whatever the map still shows of places far from here is wiped. */
  private move(i: number, j: number): void {
    this.here = nameOf({ i, j })
    this.wanted = AROUND.map(([a, b]) => ({ i: i + a, j: j + b, row: 0 })).filter((patch) => this.shown.get(partOf(patch)) !== nameOf(patch))
    for (const patch of this.wanted) {
      this.shown.delete(partOf(patch))
      for (let row = 0; row < SIDE; row++) cells.fill(0, startOf(patch, row), startOf(patch, row) + SIDE)
    }
    if (this.wanted.length) map.needsUpdate = true
  }

  /** The next row of a tile. */
  private fill(patch: Patch): void {
    const { pavement, height } = this
    const row = patch.row++
    const start = startOf(patch, row)
    const z = height.originZ + (patch.j * SIDE + row + 0.5) * CELL
    for (let k = 0; k < SIDE; k++) {
      const x = height.originX + (patch.i * SIDE + k + 0.5) * CELL
      let [free, most] = [0, 0]
      const trail = this.trail(x, z)
      for (const [a, b] of LOOKS) {
        const needs = pavement.asphalt(x + a, z + b) !== null ? STREET : trail || pavement.at(x + a, z + b) !== null ? WALK : 0
        free += needs * ASKS
        most = Math.max(most, needs)
      }
      cells[start + k] = DataUtils.toHalfFloat(height.top(x, z) + (most ? Math.min(free, most) : OPEN))
    }
  }
}

type Place = Pick<Patch, 'i' | 'j'>

const nameOf = ({ i, j }: Place) => `${i},${j}`
const wrap = (i: number) => ((i % TILES) + TILES) % TILES
const partOf = ({ i, j }: Place) => wrap(j) * TILES + wrap(i)
/** Where a row of a tile begins in the map. */
const startOf = ({ i, j }: Place, row: number) => (wrap(j) * SIDE + row) * WIDE + wrap(i) * SIDE
