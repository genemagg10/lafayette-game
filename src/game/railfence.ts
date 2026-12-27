import { Frame } from './kit.ts'
import { hash01 } from './math.ts'
import { hex, type Site } from './site.ts'

/**
 * The fence between Pleasant Hill Road and the path that the city laid in 2025 from Springhill Elementary School to the
 * parking lot at Briones: 300 feet of it, says the city, to keep the cars away from the children. That its rails are
 * split wood is a guess.
 */

const LINE: [number, number][] = [
  [2136.1, -2116.8], [2135.1, -2122.8], [2133.9, -2128.8], [2132.6, -2134.8], [2131.3, -2140.7], [2130, -2146.7], [2128.7, -2152.6], [2127.5, -2158.6],
  [2126.4, -2164.6], [2125.7, -2170.6], [2125.2, -2176.7], [2124.9, -2182.8], [2124.6, -2188.9], [2124.3, -2195], [2124, -2201.1], [2123.9, -2207.1],
]

/** A panel is ten feet long. */
const PANEL = 3.05
const TALL = 1.15
const RAILS = [0.36, 0.68, 1]
const WOOD = [0x9c8466, 0x8d7a60, 0xa89071, 0x93826b]

export function pathFence(site: Site): void {
  // The places of the posts: on the line, one panel apart.
  const posts: [number, number][] = [LINE[0]]
  let left = PANEL
  for (let i = 0; i < LINE.length - 1; i++) {
    const [[ax, az], [bx, bz]] = [LINE[i], LINE[i + 1]]
    const long = Math.hypot(bx - ax, bz - az)
    for (; left <= long; left += PANEL) posts.push([ax + ((bx - ax) * left) / long, az + ((bz - az) * left) / long])
    left -= long
  }
  const wood = (k: number) => hex(WOOD[Math.floor(hash01(k) * WOOD.length)], 0.9 + hash01(k + 0.5) * 0.2)
  posts.forEach(([x, z], i) => {
    const [nx, nz] = posts[i + 1] ?? posts[i - 1]
    const turn = i + 1 < posts.length ? 1 : -1
    const long = Math.hypot(nx - x, nz - z)
    const f = new Frame(site.skins, x, z, (turn * (nx - x)) / long, (turn * (nz - z)) / long, site.ground(x, z))
    f.box('trim', -0.07, 0.07, -0.4, TALL + hash01(i * 3) * 0.05, -0.06, 0.06, wood(i * 7))
    if (turn < 0) return
    const rise = site.ground(nx, nz) - f.y
    RAILS.forEach((up, k) => {
      // The ends of two rails lie past each other in the hole of the post.
      const aside = (i % 2 ? 1 : -1) * 0.018
      const sag = (hash01(i * 11 + k) - 0.5) * 0.04
      f.bar('trim', [-0.13, up + sag, aside], [long + 0.13, up + rise - sag, aside], 0.075 + hash01(i * 5 + k) * 0.025, wood(i * 13 + k))
    })
    site.block(f.plot(0, long, -0.08, 0.08), f.y + Math.max(0, rise) + TALL)
  })
}
