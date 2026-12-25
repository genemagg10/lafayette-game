/** The bytes of a file we ship zipped. Some hosts unzip it on the way, so look before unzipping. */
export async function unpack(res: Response): Promise<ArrayBuffer> {
  if (!res.ok) throw new Error(`${res.url} ${res.status}`)
  const raw = await res.arrayBuffer()
  const head = new Uint8Array(raw, 0, 2)
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw
  if (typeof DecompressionStream === 'function') {
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  }
  const { gunzipSync } = await import('three/addons/libs/fflate.module.js')
  return (gunzipSync(new Uint8Array(raw)) as Uint8Array).slice().buffer
}
