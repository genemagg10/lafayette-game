import { deer, dog, squirrel } from './beasts.ts'
import { duckling, goose, mallard, perching, raptor, turkey } from './birds.ts'
import type { Flesh } from './flesh.ts'
import { crouch, settle, type Pose } from './poses.ts'

/** Every animal there is a shape for. */
interface Kind {
  shape: (body: Flesh) => Flesh
  /** The pose it stands in. */
  rest: (pose: Pose) => void
  /** How big it is drawn, where the shape is not in metres. */
  size: number
  /** From how many metres away it is drawn in full. */
  full: number
  /** How much finer its feathers are than a turkey's. */
  fine?: number
}

export const KINDS = {
  tom: { shape: (body) => turkey(body, true), rest: settle, size: 1, full: 26 },
  hen: { shape: (body) => turkey(body, false), rest: settle, size: 0.82, full: 24 },
  drake: { shape: (body) => mallard(body, true), rest: settle, size: 1.15, full: 15, fine: 1.7 },
  duck: { shape: (body) => mallard(body, false), rest: settle, size: 1.08, full: 15, fine: 1.7 },
  duckling: { shape: duckling, rest: settle, size: 1.1, full: 8 },
  goose: { shape: goose, rest: settle, size: 1.85, full: 24, fine: 1.9 },
  crow: { shape: (body) => perching(body, { body: 0x17171b, wing: 0x1a1a20, belly: 0x141418, head: 0x15151a, gleam: 0.35, tail: 0x131317, bill: 0x111114, feet: 0x151517, beak: [0.13, 0.038] }), rest: settle, size: 0.44, full: 14 },
  pigeon: { shape: (body) => perching(body, { body: 0x9aa1aa, wing: 0xa9afb6, belly: 0x858d98, head: 0x5c6675, gleam: 0.8, tail: 0x4a515c, bill: 0x33302f, feet: 0xb0564e, beak: [0.07, 0.024], bars: 0x33363d, big: 0.86, stout: 1.12, eye: 0x7a2a12, tailLong: 0.26 }), rest: settle, size: 0.33, full: 10 },
  /** Any small bird. The tint says which. */
  small: { shape: (body) => perching(body, { body: 0xb9b2a8, wing: 0x9a938a, belly: 0xe6e0d6, head: 0xb9b2a8, gleam: 0, tail: 0x857e76, bill: 0x4d463e, feet: 0x4d463e, beak: [0.085, 0.032], big: 1.18, stout: 1.1, tailLong: 0.32 }), rest: settle, size: 0.17, full: 6 },
  hawk: { shape: (body) => raptor(body, 'hawk'), rest: settle, size: 1.25, full: 20 },
  vulture: { shape: (body) => raptor(body, 'vulture'), rest: settle, size: 1.75, full: 20 },
  doe: { shape: (body) => deer(body, 'doe'), rest: crouch, size: 1, full: 34 },
  buck: { shape: (body) => deer(body, 'buck'), rest: crouch, size: 1.1, full: 36 },
  fawn: { shape: (body) => deer(body, 'fawn'), rest: crouch, size: 0.58, full: 22 },
  golden: { shape: (body) => dog(body, { fur: 0xc08a4e, belly: 0xdcb67e, shaggy: 1, ear: 'drop', collar: 0x2f6fb0 }), rest: crouch, size: 1, full: 28 },
  lab: { shape: (body) => dog(body, { fur: 0x3a3431, belly: 0x423a35, shaggy: 0, ear: 'drop', collar: 0xc23b32 }), rest: crouch, size: 0.98, full: 28 },
  shepherd: { shape: (body) => dog(body, { fur: 0x9c7346, belly: 0xcbaa7a, shaggy: 0.6, ear: 'up', collar: 0xb8452f, saddle: 0x322a24, mask: 0x2c2520 }), rest: crouch, size: 1.02, full: 28 },
  squirrel: { shape: squirrel, rest: crouch, size: 1.05, full: 12 },
} satisfies Record<string, Kind>
export type KindName = keyof typeof KINDS
