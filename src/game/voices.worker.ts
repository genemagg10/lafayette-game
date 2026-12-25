import { sing, type Voice } from './voices.ts'

/** Writes sounds on a thread of its own, so the picture never waits for a bird. */
addEventListener('message', ({ data: { voice, take } }: MessageEvent<{ voice: Voice; take: number }>) => {
  const data = sing(voice, take)
  postMessage({ voice, take, data }, { transfer: [data.buffer] })
})
