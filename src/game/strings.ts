import * as THREE from 'three'
import { float, sin } from 'three/tsl'
import type { Forest } from './forest.ts'
import { Halos, dusk, glareMaterial } from './halos.ts'
import type { Shine } from './lamplight.ts'
import type { Work } from './slices.ts'
import { windTime } from './wind.ts'

/** The redwood in front of Diablo Foods has had lights since about then. */
export const STRINGS_SINCE = 1989

/** Small LEDs, a little warm. */
const WHITE = [3.4, 2.9, 2.05] as const
/** On the plaza's tree they come in colors. */
const PLAZA = [564.8, -419.1]
const COLORS = [[4.2, 0.4, 0.24], [0.5, 3, 0.6], [3.8, 2.3, 0.4], [0.5, 1.2, 4.6], WHITE] as const

/**
 * The lights that hang in the boulevard's trees from Thanksgiving to New Year's. Which trees wear them is in
 * fixtures.json. Each light sits on a limb or among the leaves of the tree it belongs to.
 */
export class Strings {
  readonly root = new THREE.Group()
  readonly shines: Shine[] = []
  readonly halos: Halos
  private readonly spots: number[]
  private readonly forest: Forest

  constructor(spots: number[], forest: Forest) {
    this.root.name = 'strings'
    this.spots = spots
    this.forest = forest
    // A faint shimmer, as when leaves move in front of them.
    const twinkle = glareMaterial(({ lot }) => dusk.mul(sin(windTime.mul(lot.mul(1.7).add(0.9)).add(lot.mul(80))).mul(0.22).add(float(0.78))), 1.3)
    this.halos = new Halos((spots.length / 2) * 420, twinkle)
    this.root.add(this.halos.mesh)
  }

  *hang(): Work {
    const { spots, forest, halos, shines } = this
    for (let k = 0; k < spots.length; k += 2) {
      const tree = forest.nearest(spots[k], spots[k + 1])
      if (!tree) continue
      const { x, y, z, tall, conifer } = tree
      const bright = Math.hypot(x - PLAZA[0], z - PLAZA[1]) < 1
      const many = Math.min(420, Math.round(tall * (conifer ? 21 : bright ? 40 : 15) + 30))
      let n = 0
      for (const [px, py, pz] of forest.perches(tree.id, many, conifer ? 0.94 : 0.4)) {
        const [r, g, b] = bright ? COLORS[n++ % COLORS.length] : WHITE
        halos.put(px, py, pz, 0.085, r, g, b)
      }
      shines.push({ x, y: y + Math.min(tall * 0.45, 5), z, color: [1.5, 1.24, 0.86], reach: 9 + tall * 0.35, kind: 'globe', since: STRINGS_SINCE, winter: true })
      if (k % 8 === 0) yield
    }
    halos.send()
  }
}
