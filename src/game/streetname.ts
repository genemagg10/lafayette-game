/** How a sign or a map shortens the first and the last word of a street name. */
const FIRST: Record<string, string> = { Mount: 'Mt', North: 'N', Saint: 'St', South: 'S' }
const LAST: Record<string, string> = {
  Avenue: 'Ave', Boulevard: 'Blvd', Circle: 'Cir', Court: 'Ct', Drive: 'Dr', Highway: 'Hwy', Lane: 'Ln', Parkway: 'Pkwy',
  Place: 'Pl', Road: 'Rd', Street: 'St', Terrace: 'Ter',
}

/** The words that say what kind of street it is. */
export const ENDINGS = new Set([...Object.values(LAST), 'Way'])

/** "Mount Diablo Boulevard" as "Mt Diablo Blvd". */
export function shorten(name: string): string {
  const words = name.replace(/'/g, '’').split(' ')
  const end = words.length - 1
  if (end < 1) return words[0]
  words[0] = FIRST[words[0]] ?? words[0]
  words[end] = LAST[words[end]] ?? words[end]
  return words.join(' ')
}
