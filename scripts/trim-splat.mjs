/**
 * Cut an .spz capture down to the splats the game will draw, so nobody downloads the rest.
 *
 *   node scripts/trim-splat.mjs <in.spz> <out.spz> [count]
 *
 * Keeps an even spread of the visible splats, the same way `budgetGeometry` in src/game/splats.ts
 * does at run time, and drops the spherical harmonics it ignores. What is kept is copied byte for byte.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'

const [, , from, to, want = '48000'] = process.argv
const max = Number(want)
if (!from || !to || !Number.isInteger(max) || max < 1) {
  console.error('usage: node scripts/trim-splat.mjs <in.spz> <out.spz> [count]')
  process.exit(1)
}

const HEADER = 16
const packed = readFileSync(from)
if (packed[0] !== 0x1f || packed[1] !== 0x8b) throw new Error('Only gzipped .spz files (versions 1 to 3) can be trimmed.')
const raw = gunzipSync(packed)
const version = raw.readUInt32LE(4)
if (raw.readUInt32LE(0) !== 0x5053474e || version < 1 || version > 3) throw new Error(`Not an .spz this can read (version ${version}).`)
const count = raw.readUInt32LE(8)

// Bytes per splat of each block, in file order. Spherical harmonics follow and are left out.
const blocks = [version === 1 ? 6 : 9, 1, 3, 3, version === 3 ? 4 : 3]
const alphaAt = HEADER + count * blocks[0]
let keep = []
for (let i = 0; i < count; i++) if (raw[alphaAt + i] >= 10) keep.push(i)
if (keep.length < max) keep = Array.from({ length: count }, (_, i) => i)
const out = Math.min(max, keep.length)
const step = keep.length / out
const picked = Array.from({ length: out }, (_, k) => keep[Math.min(keep.length - 1, Math.floor(k * step))])

// The game sizes a capture by its bounds, so the outermost splats have to stay or it changes size.
const wide = blocks[0] / 3
const axis = (i, a) => {
  const at = HEADER + i * blocks[0] + a * wide
  if (wide === 3) return raw.readIntLE(at, 3)
  const half = raw.readUInt16LE(at)
  const size = (half & 0x7c00 ? ((half & 0x3ff) + 1024) * 2 ** ((half >> 10) & 31) : (half & 0x3ff) * 2)
  return half & 0x8000 ? -size : size
}
const edges = new Set()
for (let a = 0; a < 3; a++) {
  let low = 0
  let high = 0
  for (let i = 1; i < count; i++) {
    if (axis(i, a) < axis(low, a)) low = i
    if (axis(i, a) > axis(high, a)) high = i
  }
  edges.add(low).add(high)
}
const missing = [...edges].filter((i) => !picked.includes(i))
if (out > 12) missing.forEach((i, n) => (picked[Math.floor(((n + 0.5) * out) / missing.length)] = i))

const header = Buffer.from(raw.subarray(0, HEADER))
header.writeUInt32LE(out, 8)
header[12] = 0 // no spherical harmonics
header[14] &= ~0x80 // no level-of-detail block
const parts = [header]
let offset = HEADER
for (const size of blocks) {
  const block = Buffer.alloc(out * size)
  picked.forEach((i, k) => raw.copy(block, k * size, offset + i * size, offset + (i + 1) * size))
  parts.push(block)
  offset += count * size
}
const result = gzipSync(Buffer.concat(parts), { level: 9 })
writeFileSync(to, result)
console.log(`${count} splats, ${packed.length} bytes -> ${out} splats, ${result.length} bytes`)
