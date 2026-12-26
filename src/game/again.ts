/**
 * Once a picture is on the graphics card, the page does not need its own copy, and a phone has no
 * room for both. Whoever lets go of one leaves a way to make it again here, because a new graphics
 * device starts out empty.
 */
const ways = new Set<() => unknown>()

/** Returns a function that takes the promise back, for when the picture is no longer wanted. */
export function makeAgain(way: () => unknown): () => void {
  ways.add(way)
  return () => ways.delete(way)
}

/** The graphics device was lost. Have every picture ready for the next one. */
export async function allAgain(): Promise<void> {
  await Promise.all([...ways].map(async (way) => way()))
}
