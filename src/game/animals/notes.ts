import type { KindName } from './kinds.ts'

const MET_KEY = 'lafayette-days-neighbors'

/** What there is to know about the animals in town. */
const NOTES = {
  turkey: { name: 'Wild turkeys', line: 'They were let go in the hills around here in the 1960s and 70s. The flocks liked the front lawns better.' },
  deer: { name: 'Black-tailed deer', line: 'They come down out of the hills early and late. They have opinions about your roses.' },
  mallard: { name: 'Mallards', line: 'The bright one is the drake. The brown one does all the loud quacking.' },
  goose: { name: 'Canada geese', line: 'These never fly south. They live here all year and act like they own the lake.' },
  crow: { name: 'Crows', line: 'A crow can remember a face for years. Be nice to this one.' },
  pigeon: { name: 'Pigeons', line: 'Take one hundreds of miles away and it still finds its way home.' },
  squirrel: { name: 'Fox squirrel', line: 'Its great-great-grandparents came from back East, about a hundred years ago.' },
  hawk: { name: 'Red-tailed hawk', line: 'Whenever an eagle screams in a movie, you are really hearing one of these.' },
  vulture: { name: 'Turkey vultures', line: 'Wings in a V and always a little wobbly. They find lunch by smell.' },
} as const
type Note = keyof typeof NOTES

const WHO: Partial<Record<KindName, Note>> = {
  tom: 'turkey', hen: 'turkey', doe: 'deer', buck: 'deer', fawn: 'deer', drake: 'mallard', duck: 'mallard', duckling: 'mallard',
  goose: 'goose', crow: 'crow', pigeon: 'pigeon', squirrel: 'squirrel', hawk: 'hawk', vulture: 'vulture',
}

/** The animals and dogs you have met. Nothing here can be lost. */
export class Neighbors {
  readonly total = Object.keys(NOTES).length
  private readonly met = new Set<string>()

  constructor() {
    try {
      const list = JSON.parse(localStorage.getItem(MET_KEY) ?? '[]') as unknown
      if (Array.isArray(list)) for (const name of list) if (typeof name === 'string') this.met.add(name)
    } catch {
      /* private mode keeps this session's */
    }
  }

  /** Wild ones met so far. */
  get wild(): number {
    return Object.keys(NOTES).filter((note) => this.met.has(note)).length
  }

  /** What to say about an animal seen for the first time, or null when it is an old friend. */
  meet(kind: KindName): { name: string; line: string } | null {
    const note = WHO[kind]
    return note && this.add(note) ? NOTES[note] : null
  }

  knows(kind: KindName): boolean {
    const note = WHO[kind]
    return !note || this.met.has(note)
  }

  /** Whether this is the first time. */
  add(name: string): boolean {
    if (this.met.has(name)) return false
    this.met.add(name)
    try {
      localStorage.setItem(MET_KEY, JSON.stringify([...this.met]))
    } catch {
      /* ignore */
    }
    return true
  }
}
