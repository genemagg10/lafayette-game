import { headingFromForward } from './math.ts'

const theater = { x: 642, z: -399 }
const x = 637.5
const z = -427.5

/** Where the walk begins: across Golden Gate Way from the Park Theater, with nothing in the way of its tower. */
export const START = {
  x,
  z,
  heading: headingFromForward(theater.x - x, theater.z - z),
  bike: { x: 634.2, z: -425.2 },
  clock: { x: 598.5, z: -440 },
  wagon: { x: 594, z: -413.4 },
  /** At the park's own curb on the boulevard, facing with the traffic. */
  car: { x: 584, z: -444.1, h: headingFromForward(0.988, -0.155) },
  vintage: { x: 575.6, z: -442.8, h: headingFromForward(0.988, -0.155) },
}
