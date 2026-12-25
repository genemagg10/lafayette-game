import type * as THREE from 'three'
import type { AudioBus } from '../audio.ts'
import type { Rewards } from '../arcade.ts'
import type { RideKind, Road, Season } from '../types.ts'
import type { World } from '../world.ts'
import type { Burst } from './burst.ts'

/** Where the player is this frame, whatever they are riding. */
export interface Who {
  x: number
  y: number
  z: number
  heading: number
  speed: number
  /** Height above the ground. */
  agl: number
  ride: RideKind
  flying: boolean
  /** The kid, seated or not. */
  body: THREE.Object3D
  /** The whole of what is moving: the ride with the kid on it, or the kid. */
  rig: THREE.Object3D
}

/** What the player pressed. */
export interface Hands {
  /** Went down this frame. */
  use: boolean
  /** Is down. */
  held: boolean
  /** How hard they are pushing to move, 0 to 1. */
  move: number
}

/** What an activity may ask of the game. */
export interface Host {
  world: World
  roads: Road[]
  audio: AudioBus
  rewards: Rewards
  burst: Burst
  season(): Season
  /** Hours, 0 to 24. */
  hour(): number
  touch(): boolean
  /** Put the player on a ride at a spot. `fly` takes off from there. */
  lend(kind: 'bike' | 'car' | 'fly' | 'walk', x: number, z: number, heading: number): void
  toast(text: string): void
  /** A word or two across the middle of the screen. */
  shout(text: string, tone?: Tone): void
  /** A bar under the shout. Null puts it away. */
  meter(value: number | null, label?: string): void
  result(result: Result): void
}

export type Tone = 'good' | 'great' | 'plain'

export interface Result {
  id: string
  title: string
  /** 0 to 3. */
  stars: number
  lines: string[]
  /** Beat what was there before. */
  best: boolean
}

/** Something to do, with a place in town where it starts. */
export interface Pastime {
  readonly id: string
  readonly name: string
  readonly where: string
  /** One line on what it is. */
  readonly pitch: string
  readonly kind: 'bike' | 'car' | 'fly' | 'foot'
  /** Where it starts. */
  readonly x: number
  readonly z: number
  /** Stars earned so far, 0 to 3. */
  readonly stars: number
  /** The best so far, in words. Empty before the first go. */
  readonly record: string
  /** What the next star takes. Empty when there is none left. */
  readonly next: string
  /** Under way, so nothing else should start. */
  readonly busy: boolean
  /** Things standing in the world. Built once, away from the frame. */
  build(stage: THREE.Object3D): void
  /** What E does here, or null when it does nothing. */
  offer(who: Who): string | null
  /** E was pressed while there was an offer. */
  use(who: Who): void
  update(dt: number, who: Who, hands: Hands): void
  /** The way to go while busy, for the map: x, z, x, z. */
  readonly way?: number[] | null
  /** One line for the top of the screen while busy. */
  label(): string
  stop(): void
}

/** Best scores and small counts, kept in this browser. */
export class Book<T extends object> {
  readonly data: T
  private readonly key: string

  constructor(id: string, blank: T) {
    this.key = `lafayette-days-fun-${id}`
    this.data = blank
    try {
      const saved = localStorage.getItem(this.key)
      if (saved) Object.assign(this.data, JSON.parse(saved))
    } catch {
      /* private mode keeps it for this visit */
    }
  }

  save(): void {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.data))
    } catch {
      /* same */
    }
  }
}

/** A bone of whichever kid is showing. */
export function limb(body: THREE.Object3D, name: string): THREE.Object3D | null {
  for (const child of body.children) {
    if (!child.visible) continue
    const found = child.getObjectByName(name)
    if (found) return found
  }
  return null
}
