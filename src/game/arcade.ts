import { MILE, far } from './units.ts'

const GEMS_KEY = 'lafayette-days-gems'
const BADGES_KEY = 'lafayette-days-badges'
const DIST_KEY = 'lafayette-days-distance'

/** Something worth a cheer. `amount` is seconds in the air, spins, drift tier, or how hard the pound was. */
export interface Feat {
  kind: 'air' | 'spin' | 'drift' | 'pound' | 'smash' | 'borrow' | 'return'
  amount: number
}

/** Tells whoever listens about the fun things a player just did. */
export class Feats {
  private readonly ears: ((feat: Feat) => void)[] = []

  on(ear: (feat: Feat) => void): void {
    this.ears.push(ear)
  }

  tell(kind: Feat['kind'], amount = 1): void {
    for (const ear of this.ears) ear({ kind, amount })
  }
}

/** The next distance worth a word: half a mile, then every mile. */
function milestone(distance: number): number {
  return distance < MILE / 2 ? MILE / 2 : (Math.floor(distance / MILE) + 1) * MILE
}

/** Distance, gems, and Explorer notes. Nothing here can be lost. */
export class Rewards {
  gems = 0
  distance = 0
  private readonly badges = new Set<string>()
  private lastX = Number.NaN
  private lastZ = Number.NaN
  private nextMark = milestone(0)
  private saving = false

  constructor() {
    try {
      this.gems = Math.max(0, Number(localStorage.getItem(GEMS_KEY)) || 0)
      this.distance = Math.max(0, Number(localStorage.getItem(DIST_KEY)) || 0)
      this.nextMark = milestone(this.distance)
      const raw = localStorage.getItem(BADGES_KEY)
      if (raw) {
        const list = JSON.parse(raw) as unknown
        if (Array.isArray(list)) for (const id of list) if (typeof id === 'string') this.badges.add(id)
      }
    } catch {
      /* private mode keeps the session tally */
    }
  }

  gemsLabel(): string {
    return `${this.gems} gems`
  }

  distanceLabel(): string {
    return far(this.distance)
  }

  step(x: number, z: number, places: number): void {
    if (Number.isNaN(this.lastX)) {
      this.lastX = x
      this.lastZ = z
      return
    }
    const moved = Math.hypot(x - this.lastX, z - this.lastZ)
    this.lastX = x
    this.lastZ = z
    if (moved > 80) return
    this.distance += moved
    if (this.distance >= this.nextMark) {
      const miles = this.nextMark / MILE
      this.nextMark = milestone(this.distance)
      this.pop(`${miles === 0.5 ? 'Half a mile' : miles === 1 ? 'A whole mile' : `${Math.round(miles)} miles`} explored`)
      this.save()
    }
    if (this.distance >= 500) this.badge('explorer-walk')
    if (places >= 3) this.badge('explorer-places')
  }

  grant(gems: number, text: string): void {
    this.gems += gems
    this.pop(text)
    this.save()
  }

  /** Put gems away without a word. Written down a moment later, however many come at once. */
  add(gems: number): void {
    this.gems += gems
    if (this.saving) return
    this.saving = true
    window.setTimeout(() => {
      this.saving = false
      this.save()
    }, 1500)
  }

  /** False when there are not enough. */
  spend(gems: number): boolean {
    if (this.gems < gems) return false
    this.gems -= gems
    this.save()
    return true
  }

  badge(id: string): void {
    if (this.badges.has(id)) return
    this.badges.add(id)
    this.gems += 3
    this.pop('Explorer')
    this.save()
  }

  pop(text: string): void {
    const host = document.getElementById('pops')
    if (!host) return
    const el = document.createElement('p')
    el.className = 'notice pop'
    el.textContent = text
    host.append(el)
    window.setTimeout(() => el.remove(), 2500)
  }

  private save(): void {
    try {
      localStorage.setItem(GEMS_KEY, String(this.gems))
      localStorage.setItem(DIST_KEY, String(Math.floor(this.distance)))
      localStorage.setItem(BADGES_KEY, JSON.stringify([...this.badges]))
    } catch {
      /* ignore */
    }
  }
}
