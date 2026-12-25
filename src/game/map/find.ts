import { shorten } from '../streetname.ts'
import type { Doors } from '../numbers.ts'
import type { Spot } from './spots.ts'

const LONG: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', boulevard: 'blvd', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', circle: 'cir', place: 'pl',
  terrace: 'ter', highway: 'hwy', mount: 'mt', saint: 'st', north: 'n', south: 's', and: '', the: '', of: '',
}

/** A name as somebody in a hurry would type it: no accents, no dots, short words. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f’'.]/g, '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .map((word) => LONG[word] ?? word)
    .filter(Boolean)
    .join(' ')
}

interface Entry {
  spot: Spot
  words: string[]
  all: string
}

/** Finds places, streets and house numbers from the first few letters. */
export class Finder {
  private entries: Entry[] = []
  private doors: { street: string; words: string[]; at: number[] }[] = []

  fill(spots: Spot[]): void {
    this.entries = spots.map((spot) => {
      const all = plain(spot.name)
      return { spot, all, words: `${all} ${spot.also ?? ''}`.split(' ') }
    })
  }

  number(doors: Doors[]): void {
    this.doors = doors.map(({ street, at }) => ({ street, at, words: plain(street).split(' ') }))
  }

  /** The best matches, near ones first where the names fit equally well. */
  find(query: string, x: number, z: number, most = 24): Spot[] {
    const typed = plain(query)
    if (!typed) return []
    const words = typed.split(' ')
    const found: { spot: Spot; score: number }[] = []
    const far = (spot: Spot) => Math.hypot(spot.x - x, spot.z - z)
    for (const { spot, words: have, all } of this.entries) {
      if (!words.every((word) => have.some((other) => other.startsWith(word)))) continue
      const score = (all === typed ? 6 : 0) + (all.startsWith(typed) ? 3 : 0) + (spot.kind === 'do' ? 1.2 : 0) + (4 - spot.rank) * 0.4 - far(spot) / 2500
      found.push({ spot, score })
    }
    const [number, ...street] = words
    if (/^\d+$/.test(number) && street.length) {
      for (const door of this.doors) {
        if (!street.every((word) => door.words.some((other) => other.startsWith(word)))) continue
        for (let i = 0; i < door.at.length; i += 3) {
          const text = String(door.at[i])
          if (!text.startsWith(number)) continue
          const spot: Spot = { key: `home ${text} ${door.street}`, kind: 'home', icon: 'house', rank: 4, name: `${text} ${shorten(door.street)}`, x: door.at[i + 1], z: door.at[i + 2] }
          found.push({ spot, score: (text === number ? 5 : 2) - far(spot) / 2500 })
        }
      }
    }
    return found
      .sort((a, b) => b.score - a.score)
      .slice(0, most)
      .map(({ spot }) => spot)
  }

  /** The house number closest to a spot, if there is one within reach. */
  door(x: number, z: number, reach = 40): Spot | null {
    let best = reach
    let spot: Spot | null = null
    for (const { street, at } of this.doors) {
      for (let i = 0; i < at.length; i += 3) {
        const d = Math.hypot(at[i + 1] - x, at[i + 2] - z)
        if (d >= best) continue
        best = d
        spot = { key: `home ${at[i]} ${street}`, kind: 'home', icon: 'house', rank: 4, name: `${at[i]} ${shorten(street)}`, x: at[i + 1], z: at[i + 2] }
      }
    }
    return spot
  }
}
