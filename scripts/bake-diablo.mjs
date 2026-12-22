/**
 * Bake a Mount Diablo height grid from AWS Terrain Tiles (Terrarium).
 * Those tiles composite public-domain sources including USGS 3DEP / SRTM.
 * Output: public/data/diablo.json — a compact east-horizon mesh source.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { PNG } from 'pngjs'

const Z = 12
const WEST = -122.02
const EAST = -121.84
const SOUTH = 37.82
const NORTH = 37.94
const COLS = 96
const ROWS = 80

function lon2tile(lon, z) {
  return ((lon + 180) / 360) * 2 ** z
}
function lat2tile(lat, z) {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z
}

async function loadTile(x, y) {
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  return PNG.sync.read(buf)
}

function elevAt(tile, px, py) {
  const i = (tile.width * py + px) << 2
  const r = tile.data[i]
  const g = tile.data[i + 1]
  const b = tile.data[i + 2]
  return r * 256 + g + b / 256 - 32768
}

const tiles = new Map()
async function sample(lat, lon) {
  const tx = lon2tile(lon, Z)
  const ty = lat2tile(lat, Z)
  const x = Math.floor(tx)
  const y = Math.floor(ty)
  const key = `${x}/${y}`
  if (!tiles.has(key)) tiles.set(key, await loadTile(x, y))
  const tile = tiles.get(key)
  const px = Math.min(tile.width - 1, Math.max(0, Math.floor((tx - x) * tile.width)))
  const py = Math.min(tile.height - 1, Math.max(0, Math.floor((ty - y) * tile.height)))
  return elevAt(tile, px, py)
}

const heights = []
let min = Infinity
let max = -Infinity
let peak = { lat: 0, lon: 0, elev: -Infinity, col: 0, row: 0 }
for (let row = 0; row < ROWS; row++) {
  const lat = NORTH - (row / (ROWS - 1)) * (NORTH - SOUTH)
  for (let col = 0; col < COLS; col++) {
    const lon = WEST + (col / (COLS - 1)) * (EAST - WEST)
    const elev = await sample(lat, lon)
    heights.push(Math.round(elev * 10) / 10)
    if (elev < min) min = elev
    if (elev > max) max = elev
    if (elev > peak.elev) peak = { lat, lon, elev, col, row }
  }
  process.stdout.write(`row ${row + 1}/${ROWS}\n`)
}

mkdirSync('public/data', { recursive: true })
const out = {
  attribution: 'Elevation: Mapzen/AWS Terrain Tiles (Terrarium), compositing USGS 3DEP, SRTM, and other public-domain sources.',
  west: WEST,
  east: EAST,
  south: SOUTH,
  north: NORTH,
  cols: COLS,
  rows: ROWS,
  minElev: min,
  maxElev: max,
  peak,
  heights,
}
writeFileSync('public/data/diablo.json', JSON.stringify(out))
console.log('peak', peak, 'min', min, 'max', max, 'tiles', tiles.size)
