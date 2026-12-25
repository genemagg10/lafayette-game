import { GLYPHS } from './icons.ts'

/** What the map is painted with. Badges follow the signs along the road: brown for outdoors, blue for services. */
export const INKS = {
  ground: '#eeebd6',
  water: '#8fcbef',
  shallows: '#b9e0f7',
  shore: '#5fa9da',
  creek: '#83c3ec',
  park: 'rgba(170, 212, 146, 0.38)',
  school: 'rgba(244, 226, 196, 0.72)',
  vines: '#d3dea6',
  farm: '#eadfbf',
  court: '#a3ccc0',
  track: '#e3ab92',
  field: '#b9df9d',
  play: '#f0d9a6',
  crown: '#a9d08f',
  crownLight: '#bfdfa7',
  crownShade: 'rgba(62, 92, 52, 0.2)',
  house: '#e4ded1',
  shop: '#ead9c0',
  edge: '#c3bbaa',
  shade: 'rgba(58, 56, 40, 0.16)',
  casing: '#c2c7bb',
  lane: '#e6e8e1',
  street: '#ffffff',
  main: '#fff3c9',
  mainCasing: '#d9c17a',
  freeway: '#ffc661',
  freewayCasing: '#cf8f2a',
  // From close up, where white paint has to show.
  lot: '#e9ebe7',
  asphalt: '#d5d9da',
  mainAsphalt: '#e9e2ca',
  freewayDeck: '#f6d698',
  freewayRim: '#c39a55',
  curb: '#b4bab4',
  walk: '#f6f4ee',
  brick: '#dcb7a2',
  yellow: '#e0a91b',
  white: '#ffffff',
  trail: '#96683a',
  rail: '#55636c',
  bed: '#c9cdc9',
  platform: '#dfe6ea',
  walked: '#00694b',
  route: '#2380c3',
  routeCasing: '#ffffff',
  bus: '#0b7d4e',
  halo: 'rgba(255, 255, 255, 0.94)',
  name: '#46524c',
  mainName: '#2e3a34',
  waterName: '#1f6fae',
  areaName: '#6d6a52',
  number: '#8b8676',
} as const

export type Kind = 'eat' | 'shop' | 'go' | 'town' | 'faith' | 'stage' | 'out' | 'find' | 'do' | 'street' | 'home'

/** Badge colour, and what a place of this kind is called. */
export const KINDS: Record<Kind, { color: string; word: string }> = {
  eat: { color: '#c9492d', word: 'Food and drink' },
  shop: { color: '#b0700e', word: 'Shop' },
  go: { color: '#2566a8', word: 'Getting around' },
  town: { color: '#4a5a86', word: 'Around town' },
  faith: { color: '#6b6472', word: 'Place of worship' },
  stage: { color: '#8a4595', word: 'Theater and music' },
  out: { color: '#7a4f28', word: 'Outdoors' },
  find: { color: '#00694b', word: 'Landmark' },
  do: { color: '#ffc93c', word: 'Something to do' },
  street: { color: '#4b5d56', word: 'Street' },
  home: { color: '#4b5d56', word: 'Address' },
}

const paths = new Map<string, Path2D>()

/** An icon as something a canvas can stroke, on a 24 by 24 grid. */
export function glyph(name: string): Path2D {
  let path = paths.get(name)
  if (!path) paths.set(name, (path = new Path2D(GLYPHS[name] ?? GLYPHS['map-pin'])))
  return path
}

/** The same badge for the page. Hollow for a landmark nobody has found yet. */
export function badge(name: string, kind: Kind, hollow = false): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = kind === 'do' ? 'badge round' : hollow ? 'badge hollow' : 'badge'
  span.style.setProperty('--of', KINDS[kind].color)
  span.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${GLYPHS[name] ?? GLYPHS['map-pin']}"/></svg>`
  return span
}
