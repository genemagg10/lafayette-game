import type { CarState } from './cars.ts'

const TILE = 512
/** Cars are filed by squares this wide, eight to the side of a map tile. */
const SQUARE = 64
const SIDE = TILE / SQUARE
/** A car that was pushed can stand this far outside its square. */
const STRAY = 12

/** Cars standing still, filed by where they stand, because most questions are about the few close by. */
export class CarPark {
  private readonly tiles = new Map<string, { x: number; z: number; squares: CarState[][] }>()

  /** `x` and `z` are the corner of the tile. */
  set(key: string, x: number, z: number, cars: Iterable<CarState>): void {
    const squares: CarState[][] = Array.from({ length: SIDE * SIDE }, () => [])
    const cell = (v: number) => Math.max(0, Math.min(SIDE - 1, Math.floor(v / SQUARE)))
    for (const car of cars) squares[cell(car.z - z) * SIDE + cell(car.x - x)].push(car)
    this.tiles.set(key, { x, z, squares })
  }

  delete(key: string): void {
    this.tiles.delete(key)
  }

  /** Every car, or those that may stand within `reach` of a spot. */
  *near(x = 0, z = 0, reach = Infinity): Iterable<CarState> {
    const far = reach + STRAY
    for (const tile of this.tiles.values()) {
      const [dx, dz] = [x - tile.x, z - tile.z]
      if (dx < -far || dz < -far || dx > TILE + far || dz > TILE + far) continue
      const from = (v: number) => Math.max(0, Math.floor((v - far) / SQUARE))
      const to = (v: number) => Math.min(SIDE - 1, Math.floor((v + far) / SQUARE))
      for (let j = from(dz); j <= to(dz); j++) for (let i = from(dx); i <= to(dx); i++) yield* tile.squares[j * SIDE + i]
    }
  }
}
