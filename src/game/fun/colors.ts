import { KIDS, dyeCloth, type KidId } from '../kids.ts'
import { Book } from './types.ts'

export interface Color {
  id: string
  name: string
  /** Null is what the kid came with. */
  hex: number | null
  price: number
}

/** Colors for Milo's cape and the end of Juniper's scarf. The only thing gems buy, and nothing needs them. */
export const COLORS: Color[] = [
  { id: 'own', name: 'Classic', hex: null, price: 0 },
  { id: 'poppy', name: 'Poppy', hex: 0xf08a1c, price: 25 },
  { id: 'oak', name: 'Valley oak', hex: 0x3f7a3a, price: 25 },
  { id: 'lake', name: 'The Res', hex: 0x1f6fae, price: 40 },
  { id: 'plum', name: 'Sunset plum', hex: 0x7a3f8f, price: 40 },
  { id: 'rose', name: 'Rose Lane', hex: 0xe0688f, price: 60 },
  { id: 'night', name: 'Midnight', hex: 0x1d2440, price: 60 },
  { id: 'gold', name: 'Golden hill', hex: 0xe6b422, price: 120 },
]

export class Colors {
  private readonly book = new Book<{ owned: string[]; milo: string; juniper: string }>('colors', { owned: ['own'], milo: 'own', juniper: 'own' })

  constructor() {
    this.wear('milo', this.worn('milo'))
    this.wear('juniper', this.worn('juniper'))
  }

  owns(id: string): boolean {
    return this.book.data.owned.includes(id)
  }

  worn(kid: KidId): string {
    return this.book.data[kid]
  }

  own(id: string): void {
    this.book.data.owned.push(id)
    this.book.save()
  }

  wear(kid: KidId, id: string): void {
    const color = COLORS.find((item) => item.id === id) ?? COLORS[0]
    this.book.data[kid] = color.id
    dyeCloth(kid, color.hex ?? KIDS[kid].cloth)
    this.book.save()
  }
}
