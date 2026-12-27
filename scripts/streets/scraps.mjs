/**
 * Lays every curb and sidewalk the way the game does and prints their triangles, for scraps.py.
 *
 *   node scripts/streets/scraps.mjs FOLDER   # the folder with the tiles; Node 22.18 or later, which reads TypeScript
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Group } from 'three/webgpu'
import { Pavement } from '../../src/game/pavement.ts'

const [folder] = process.argv.slice(2)
globalThis.fetch = async (path) => new Response(readFileSync(path))

// Only the plan matters here, so the ground is flat, and no driveway cuts into a walk.
const pavement = new Pavement({ originX: 0, originZ: 0, top: () => 0, sample: () => 0, spansIn: () => [] })
const edging = { bricked: () => false, drive: () => false }
const out = {}
for (const name of readdirSync(folder)) {
  const [i, j] = name.match(/^(\d+)_(\d+)\.lft$/)?.slice(1).map(Number) ?? []
  if (j === undefined) continue
  await pavement.load(join(folder, name), i, j)
  pavement.paint(i, j).scraps = []
  for (const _ of pavement.build(i, j, new Group(), {}, edging));
  const { walks, x0, z0 } = pavement.tiles.get(j * 64 + i)
  if (walks?.index.length) out[`${i}_${j}`] = { x: Array.from(walks.x, (v) => Math.round((v - x0) * 1000)), z: Array.from(walks.z, (v) => Math.round((v - z0) * 1000)), index: Array.from(walks.index) }
}
process.stdout.write(JSON.stringify(out))
