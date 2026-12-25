/**
 * Simplify one mesh for form.py. Reads and writes raw numbers on the standard streams: the Python package of the
 * same library is too old to merge corners across an edge between two surfaces.
 */
import { readFileSync, writeSync } from 'node:fs'
import { MeshoptSimplifier } from 'meshoptimizer'

await MeshoptSimplifier.ready
const [target, off, extra, ...rest] = process.argv.slice(2)
const flags = rest.filter((v) => /[A-Z]/.test(v))
const weights = rest.filter((v) => !/[A-Z]/.test(v)).map(Number)
const file = readFileSync(0)
const at = (from, count, Type) => new Type(file.buffer.slice(file.byteOffset + from, file.byteOffset + from + count * 4))
const [points, corners] = at(0, 2, Uint32Array)
const pos = at(8, points * 3, Float32Array)
const looks = at(8 + points * 12, points * Number(extra), Float32Array)
const index = at(8 + points * (12 + Number(extra) * 4), corners, Uint32Array)
// Corners marked 1 stay where they are.
const held = new Uint8Array(at(8 + points * (12 + Number(extra) * 4) + corners * 4, points, Uint32Array))
const [out] = MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, looks, Number(extra), weights, held, Number(target) * 3, Number(off), flags)
const bytes = Buffer.from(out.buffer, out.byteOffset, out.byteLength)
for (let sent = 0; sent < bytes.length; ) sent += writeSync(1, bytes, sent)
