/** Distances and speeds in the units on the signs around here. The game itself counts in metres. */

const FOOT = 0.3048
export const MILE = 1609.344

/** "350 ft", "0.4 mi", "12 mi". */
export function far(metres: number): string {
  const feet = metres / FOOT
  if (feet < 950) return `${Math.round(feet / (feet < 100 ? 10 : 50)) * (feet < 100 ? 10 : 50)} ft`
  const miles = metres / MILE
  return `${miles < 9.95 ? miles.toFixed(1) : Math.round(miles)} mi`
}

/** Whole feet, for heights and jumps. */
export function feet(metres: number): string {
  return `${Math.round(metres / FOOT)} ft`
}

/** For the length of a fish. */
export function inches(centimetres: number): string {
  return `${Math.round(centimetres / 2.54)} in`
}

/** Miles an hour. */
export function mph(metresPerSecond: number): number {
  return Math.round((metresPerSecond * 3600) / MILE)
}
