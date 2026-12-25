/** Work cut into pieces. At each `yield` the page may draw a frame or answer a tap before the next one. */
export type Work = Generator<void, void, void>

type Scheduler = { yield?: () => Promise<void> }

const waiting: (() => void)[] = []
const channel = new MessageChannel()
channel.port1.onmessage = () => waiting.shift()?.()

/**
 * Hand the page back to the browser for a moment. A message comes back right after whatever was
 * waiting. A timer would add 4 ms to every turn, and an animation frame up to 16.
 */
export function breathe(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve)
    channel.port2.postMessage(0)
  })
}

/** Milliseconds of preparing shaders that a running game puts up with after each frame. */
const SHARE = 6
const parked: (() => void)[] = []
let frameEnd = -Infinity

/** The game calls this at the end of every frame, which is when parked work may carry on. */
export function frameDone(): void {
  frameEnd = performance.now()
  while (parked.length) {
    waiting.push(parked.shift()!)
    channel.port2.postMessage(0)
  }
}

/** Breathe, or once this frame's share is used up, wait for the next one. */
function turn(): Promise<void> {
  const spent = performance.now() - frameEnd
  // With no frame for half a second the game is not running, so nothing is there to stutter.
  if (spent < SHARE || spent > 500) return breathe()
  return new Promise((resolve) => parked.push(resolve))
}

/**
 * Three gives way between shaders with `scheduler.yield`. Chrome runs what comes after that ahead
 * of timers and downloads, for as long as it lasts, and Safari has no such thing, so Three waits
 * for a whole animation frame each time. Take turns our way in both.
 */
export function lendScheduler(): void {
  const scope = globalThis as { scheduler?: Scheduler }
  if (scope.scheduler) scope.scheduler.yield = turn
  else scope.scheduler = { yield: turn }
}

let since = performance.now()

/** Breathe, if the page has been held for longer than `ms`. */
export async function rest(ms = 12): Promise<void> {
  if (performance.now() - since < ms) return
  await breathe()
  since = performance.now()
}

/** Do all of it, resting on the way. */
export async function finish(work: Work): Promise<void> {
  while (!work.next().done) await rest()
}
