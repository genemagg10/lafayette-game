import type { Kind } from './colors.ts'
import type { Box } from './plan.ts'

/** What public/data/atlas.json holds, unpacked. scripts/map/atlas.py writes it. */
export interface AtlasFile {
  places: Place[]
  grounds: { kind: Ground; ring: number[]; box: Box }[]
  /** Buildings that neither homes.json nor shops.json has. */
  extras: { ring: number[]; box: Box }[]
}

export type Ground = 'park' | 'school' | 'vines' | 'farm' | 'court' | 'track' | 'field' | 'play'

/** Somewhere with a name. */
export interface Place {
  name: string
  kind: Kind
  icon: string
  /** How early it shows: 1 with the whole town in view, 4 only from close up. */
  rank: number
  x: number
  z: number
}

interface Raw {
  places: [string, Kind, string, number, number, number][]
  grounds: [Ground, number[]][]
  extras: [number, number[]][]
}

function ring(decimetres: number[]): { ring: number[]; box: Box } {
  const points = decimetres.map((v) => v / 10)
  const [xs, zs] = [points.filter((_, k) => k % 2 === 0), points.filter((_, k) => k % 2 === 1)]
  return { ring: points, box: { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) } }
}

export async function loadAtlas(base: string): Promise<AtlasFile> {
  const raw = (await (await fetch(`${base}data/atlas.json`)).json()) as Raw
  return {
    places: raw.places.map(([name, kind, icon, rank, x, z]) => ({ name, kind, icon, rank, x, z })),
    grounds: raw.grounds.map(([kind, points]) => ({ kind, ...ring(points) })),
    extras: raw.extras.map(([, points]) => ring(points)),
  }
}
