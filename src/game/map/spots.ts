import type { FunMark } from '../fun/fun.ts'
import type { Place } from './atlas.ts'
import type { Kind } from './colors.ts'

/** Anything with a badge on the map. */
export interface Spot extends Place {
  /** Tells spots apart, also those with the same name. */
  key: string
  /** A landmark that has been found, or an activity with all its stars. */
  done?: boolean
  /** A sentence to go with the name. */
  line?: string
  /** What it is, where the kind says too little. */
  word?: string
  /** What else somebody might type to find it. */
  also?: string
}

export interface Landmark {
  id: string
  name: string
  x: number
  z: number
  found: boolean
  line?: string
}

/** A bus stop, on its own side of the road. */
export interface Stop {
  name: string
  /** Where the buses that stop here are headed. */
  bound: string
  x: number
  z: number
}

/** Icon, how early the name shows, and a name that fits on a map. The rest is worked out from the name. */
const LANDMARKS: Record<string, [icon: string, rank: number, name?: string]> = {
  reservoir: ['bird', 4, 'Lafayette Reservoir'],
  cross: ['cross', 1, 'Crosses of Lafayette'],
  bart: ['train-front', 1, 'Lafayette Station'],
  theater: ['clapperboard', 2],
  library: ['library', 1, 'Lafayette Library'],
  plaza: ['tree-deciduous', 1],
  'gem-betsy': ['flame', 4],
  'gem-sun': ['palette', 4],
  'gem-seaborg': ['sprout', 4],
  'gem-deck': ['book-open', 4],
  'gem-columns': ['palette', 4],
  'gem-play': ['slide', 3],
  'gem-piers': ['fish-symbol', 3, 'Fishing piers'],
  'gem-pedal': ['sailboat', 3],
  'gem-tower': ['droplets', 3],
  'gem-rim': ['binoculars', 2],
  'gem-garden': ['sprout', 3, 'Community Garden'],
  'gem-steps': ['footprints', 3],
  'gem-jakovina': ['footprints', 3],
  'gem-trail-bridge': ['footprints', 3, 'Old railway footbridge'],
  'gem-leigh': ['trees', 3],
  'gem-mural': ['palette', 3, 'Unity in Diversity mural'],
  'gem-boxes': ['scroll-text', 4, 'Early Downtown history box'],
  'gem-mercantile': ['droplets', 3],
  'gem-bronze': ['droplets', 3],
  'lafayette-historical-society': ['scroll-text', 4, 'Historical Society'],
  'lafayette-reservoir-visitor-center-boat-rental': ['signpost', 3, 'Reservoir Visitor Center'],
  'lafayette-reservoir-rim-trail': ['footprints', 2, 'Rim Trail'],
  'veterans-memorial-center': ['flag', 2],
  'pioneer-store-benjamin-shreve-s-store': ['store', 4],
  'lafayette-united-methodist-church': ['church', 3, 'Methodist Church'],
  'stanley-middle-school': ['graduation-cap', 2],
  'acalanes-high-school': ['graduation-cap', 2],
  'lafayette-chamber-of-commerce': ['landmark', 4, 'Chamber of Commerce'],
  'lafayette-moraga-regional-trail-lafayette-segment': ['footprints', 2, 'Lafayette-Moraga Trail'],
  'lafayette-water-treatment-plant': ['droplets', 3, 'Water treatment plant'],
  'wayside-inn': ['bed-double', 4],
  'starks-lafayette-meat-market': ['scroll-text', 4, 'Starks’ Meat Market'],
  'clarence-brown-s-hardware': ['hammer', 4],
}

const BY_NAME: [RegExp, string][] = [
  [/hotel|\binn\b/i, 'bed-double'],
  [/school/i, 'graduation-cap'],
  [/church/i, 'church'],
  [/station/i, 'train-front'],
  [/post office/i, 'mail'],
  [/trail/i, 'footprints'],
  [/cemetery/i, 'flower-2'],
  [/theat|town hall/i, 'drama'],
  [/reservoir/i, 'droplets'],
  [/plaza|park/i, 'tree-deciduous'],
]

const ACTIVITIES: Record<string, string> = {
  papers: 'bike',
  fishing: 'fish-symbol',
  kick: 'volleyball',
  trail: 'bike',
  valley: 'car',
  sky: 'bird',
}

const RIDES: Record<FunMark['kind'], string> = { bike: 'bike', car: 'car', fly: 'bird', foot: 'footprints' }

export const KIND_OF_LANDMARK: Kind = 'find'

/** The places to find, two at the same spot set side by side. */
export function landmarks(list: Landmark[]): Spot[] {
  const out: Spot[] = []
  for (const { id, name, x, z, found, line } of list) {
    const [icon, rank, short] = LANDMARKS[id] ?? [BY_NAME.find(([pattern]) => pattern.test(name))?.[1] ?? 'scroll-text', 4]
    let east = x
    while (out.some((other) => Math.hypot(other.x - east, other.z - z) < 7)) east += 9
    out.push({ key: `find ${id}`, kind: KIND_OF_LANDMARK, icon, rank, name: short ?? tidy(name), x: east, z, done: found, line })
  }
  return out
}

export function activities(list: FunMark[]): Spot[] {
  return list.map(({ id, name, x, z, kind, stars }) => ({ key: `do ${id}`, kind: 'do', icon: ACTIVITIES[id] ?? RIDES[kind], rank: 2, name, x, z, done: stars === 3 }))
}

export function stops(list: Stop[]): Spot[] {
  return list.map(({ name, bound, x, z }, k) => ({ key: `stop ${k}`, kind: 'go', icon: 'bus-front', rank: 4, name, x, z, word: `Bus 6 to ${bound}`, also: 'bus stop 6 county connection' }))
}

export function places(list: Place[]): Spot[] {
  return list.map((place, k) => ({ key: `place ${k}`, ...place }))
}

/** Without what is in brackets or after a slash, and with proper apostrophes. */
export function tidy(name: string): string {
  return name
    .replace(/\s*\(.*?\)/g, '')
    .replace(/\s+\/.*$/, '')
    .replace(/'/g, '’')
    .trim()
}
