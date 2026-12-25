/**
 * Which part of town a point is in, and what well-known thing it is next to. The parts are the ones
 * people here use; none has an official edge, so each is a box round the streets that carry its name.
 */
const PARTS: [name: string, x0: number, z0: number, x1: number, z1: number][] = [
  ['Downtown', -60, -640, 1060, -230],
  ['Deer Hill', -60, -900, 1060, -640],
  ['Silver Springs', 400, 640, 1120, 1180],
  ['The Reservoir', -2150, 90, -480, 1350],
  ['Burton Valley', 1400, 600, 2899, 2226],
  ['Hidden Valley', -2899, -430, -2640, 300],
  ['West end', -2640, -470, -60, 90],
  ['Springhill', 900, -2226, 2899, -1060],
  ['East end', 1060, -1060, 2620, -380],
  ['The Trails', -200, -230, 1500, 640],
]

/** Things you would give directions by: name, where it is, and how far off it still counts. */
const BY: [name: string, x: number, z: number, near: number][] = [
  ['the Park Hotel', 2110, -890, 130],
  ['Pleasant Hill Road', 2560, -925, 110],
  ['Ace Hardware', 1960, -900, 85],
  ['Fire Station 15', 1750, -859, 75],
  ['the Hideout Kitchen', 1350, -658, 80],
  ['the Memorial Gazebo', 1181, -543, 90],
  ['the library', 818, -436, 90],
  ['Whole Foods', 683, -622, 70],
  ['the Park Theater', 641, -390, 55],
  ['Plaza Park', 584, -427, 45],
  ['Safeway', 486, -537, 70],
  ['La Fiesta Square', 440, -390, 70],
  ['the Clocktower', 286, -365, 60],
  ['the Mercantile', 155, -350, 60],
  ['the BART station', 32, -577, 120],
  ['the crosses', 130, -790, 130],
  ['Trader Joe’s', -150, -250, 100],
  ['Diablo Foods', -5, -300, 70],
  ['the Veterans Hall', -808, -70, 110],
  ['the reservoir dam', -1190, 416, 180],
  ['Orchard Nursery', -2371, -283, 100],
  ['Oakwood', -2143, -254, 80],
  ['Bentley School', -2212, -461, 130],
  ['Town Hall Theatre', 624, 20, 60],
  ['Lafayette Elementary', 660, -100, 90],
  ['Stanley Middle School', 950, 140, 150],
  ['Saint Perpetua', 1027, 764, 110],
  ['Acalanes High School', 2400, -1810, 220],
  ['Springhill Elementary', 2020, -2160, 130],
  ['Happy Valley Elementary', -1500, -1850, 130],
]

export function partOf(x: number, z: number): string {
  for (const [name, x0, z0, x1, z1] of PARTS) if (x >= x0 && x < x1 && z >= z0 && z < z1) return name
  // Everything west of town on the far side of the freeway.
  return x < 700 && z < -640 ? 'Happy Valley' : ''
}

/** True when the sign already names the thing: "Lafayette Station" by the BART station, "The Crosses" by the crosses. */
function says(sign: string, name: string): boolean {
  const last = name.toLowerCase().split(' ').pop()!
  return sign.toLowerCase().includes(last === 'station' || last === 'reservoir' ? last : name.toLowerCase().replace(/^the /, ''))
}

/** One line for under the street's name. `today` is false in the years before most of these stood. */
export function whereabouts(x: number, z: number, today: boolean, street: string): string {
  const part = says(street, partOf(x, z)) ? '' : partOf(x, z)
  if (!today) return part
  let best = 1
  let by = ''
  for (const [name, px, pz, near] of BY) {
    const d = Math.hypot(px - x, pz - z) / near
    if (d < best) [best, by] = [d, name]
  }
  if (by && says(street, by)) by = ''
  return part && by ? `${part}, by ${by}` : part || (by && `By ${by}`)
}
