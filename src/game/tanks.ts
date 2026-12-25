/** A water tank on its hill. Places and sizes are the open map's, heights the laser scan's. */
export interface Tank {
  x: number
  z: number
  r: number
  h: number
  color: number
}

export const TANKS: Tank[] = [
  { x: -1353.7, z: -159.6, r: 7.6, h: 9.2, color: 0x66746a },
  { x: -1272.8, z: -279.8, r: 7.6, h: 4.9, color: 0x66746a },
  { x: -3.9, z: -1721.6, r: 7, h: 5, color: 0xb9b9b0 },
  { x: 985.5, z: -2127.6, r: 8.6, h: 10.6, color: 0xc3c5bd },
  { x: 1544.8, z: 1523.7, r: 8.4, h: 4.3, color: 0xb4b5a9 },
  { x: 2820.3, z: 658.8, r: 20.3, h: 12.4, color: 0xb3b294 },
]

/** Whether a spot is on one, or right beside it. */
export function onTank(x: number, z: number): boolean {
  return TANKS.some((tank) => Math.hypot(tank.x - x, tank.z - z) < tank.r + 2)
}
