/** Small helpers for the shared look in src/ui.css. docs/interface.md says when to use which. */

/** For canvases: labels over the town, the map. Same family as the page. */
export const UI_FONT = 'Overpass, "Avenir Next", system-ui, sans-serif'

/** The same colors as src/ui.css, for things drawn on a canvas. */
export const UI = {
  paper: '#ffffff',
  mist: '#edf2f0',
  line: '#d3dcd8',
  ink: '#12231d',
  inkSoft: '#4b5d56',
  sign: '#00694b',
  poppy: '#ff8a1f',
  water: '#2380c3',
  gem: '#ffc93c',
  stop: '#d23b2c',
} as const

/** An icon from the sheet at the top of index.html, such as `icon('gem')`. */
export function icon(name: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(NS, 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.append(use)
  return svg
}

/**
 * A canvas draws with whatever is loaded at that moment and never redraws, so labels and shop
 * signs wait for their lettering. Gives up after a while rather than hold the town back.
 */
export function lettering(wait = 2500): Promise<unknown> {
  if (!document.fonts) return Promise.resolve()
  const faces = ['700 20px Overpass', '600 20px Outfit', '600 20px Fraunces']
  return Promise.race([
    Promise.all(faces.map((face) => document.fonts.load(face).catch(() => undefined))),
    new Promise((done) => window.setTimeout(done, wait)),
  ])
}
