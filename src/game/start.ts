import { headingFromForward } from './math.ts'

const theater = { x: 638, z: -399 }
const x = 621.8
const z = -427.1

/** Where the walk begins: by Plaza Park, looking across Golden Gate Way at the Park Theater. */
export const START = {
  x,
  z,
  heading: headingFromForward(theater.x - x, theater.z - z),
  bike: { x: 625.6, z: -427.4 },
  clock: { x: 598.5, z: -440 },
  wagon: { x: 594, z: -413.4 },
  /** At the park's own curb on the boulevard, facing with the traffic. */
  car: { x: 584, z: -444.1, h: headingFromForward(0.988, -0.155) },
  vintage: { x: 575.6, z: -442.8, h: headingFromForward(0.988, -0.155) },
}
