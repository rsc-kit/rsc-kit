/**
 * Whether a version is in a range, as npm reads the ranges a package writes:
 *
 *     0.65.2        exactly that
 *     0.65  0       any 0.65.x, any 0.x.y
 *     ^0.65.1       >=0.65.1 <0.66.0 - a 0.x caret holds the minor, as npm's does
 *     ^1.2.3        >=1.2.3 <2.0.0
 *     ~0.65.1       >=0.65.1 <0.66.0
 *     >=0.65.0      and >, <, <=; several apart by spaces must all hold
 *     ^0.65 || ^1   either
 *     *             any
 *
 * Small on purpose, and the same on Node and Bun: no dependency, no
 * Bun.semver. A range itself has no prerelease. A version with one counts
 * as below its release, and is in a range only where its release is too:
 * 0.66.0-rc.1 is in `>=0.65.0`, and in neither `^0.66` (it is short of
 * 0.66.0) nor `^0.65` (0.66.0 is not). Two prereleases of one version are
 * not told apart. npm keeps a prerelease out of any range that does not name
 * one; this lets one into an open-ended range its release is in.
 */

type Triple = [number, number, number]
type Comparator = { op: '>=' | '>' | '<' | '<=' | '='; at: Triple }

/** A version as three numbers and whether it is a prerelease, or null when it is not one. */
function versionOf(text: string): { at: Triple; pre: boolean } | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim())

  return match ? { at: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] !== undefined } : null
}

/** 1, 1.2 or 1.2.3, each part a number or x/*: how many parts are numbers, and those numbers. */
function partialOf(text: string): number[] | null {
  if (text === '*' || text === 'x' || text === 'X') return []

  const match = /^v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(text)

  if (!match) return null

  const parts: number[] = []

  for (const part of match.slice(1)) {
    if (part === undefined || /^[xX*]$/.test(part)) break
    parts.push(Number(part))
  }

  return parts
}

const filled = (parts: number[]): Triple => [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]

/** The version after every one a partial names: 0.65 -> 0.66.0, 1 -> 2.0.0. */
function past(parts: number[]): Triple {
  const at = filled(parts)
  const last = parts.length - 1

  at[last]!++
  for (let i = last + 1; i < 3; i++) at[i] = 0

  return at
}

/** One comparator, or the pair a caret, tilde or partial stands for; null for what is not one. */
function comparatorsOf(token: string): Comparator[] | null {
  const operator = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(token)!
  const op = operator[1] ?? ''
  const parts = partialOf(operator[2]!)

  if (parts === null) return null
  if (parts.length === 0) return op === '' || op === '=' || op === '>=' ? [] : null

  const from = filled(parts)

  switch (op) {
    case '^': {
      // The first part that is not zero is held, or the last one written.
      const held = parts.findIndex((part) => part !== 0)
      const upto = held === -1 ? parts.length - 1 : held

      return [
        { op: '>=', at: from },
        { op: '<', at: past(parts.slice(0, upto + 1)) },
      ]
    }
    case '~':
      return [
        { op: '>=', at: from },
        { op: '<', at: past(parts.slice(0, Math.min(parts.length, 2))) },
      ]
    case '>=':
    case '<':
      return [{ op, at: from }]
    case '>':
      return parts.length === 3 ? [{ op, at: from }] : [{ op: '>=', at: past(parts) }]
    case '<=':
      return parts.length === 3 ? [{ op, at: from }] : [{ op: '<', at: past(parts) }]
    default:
      return parts.length === 3
        ? [{ op: '=', at: from }]
        : [
            { op: '>=', at: from },
            { op: '<', at: past(parts) },
          ]
  }
}

/** A range's alternatives, each the comparators that must all hold; null when it is not a range. */
function rangeOf(range: string): Comparator[][] | null {
  const alternatives = range.split('||').map((part) => part.trim())
  const out: Comparator[][] = []

  for (const alternative of alternatives) {
    // `>= 0.65` is one comparator, written with a space.
    const tokens = alternative
      .replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1')
      .split(/\s+/)
      .filter(Boolean)

    // An empty range, or an empty side of ||, is more likely a slip than "any": that is *.
    if (tokens.length === 0) return null

    const comparators: Comparator[] = []

    for (const token of tokens) {
      const found = comparatorsOf(token)

      if (!found) return null
      comparators.push(...found)
    }

    out.push(comparators)
  }

  return out
}

/** Below zero, zero or above, with a prerelease just below its release. */
function compare(version: { at: Triple; pre: boolean }, other: Triple): number {
  for (let i = 0; i < 3; i++) if (version.at[i] !== other[i]) return version.at[i]! - other[i]!

  return version.pre ? -1 : 0
}

function holds(version: { at: Triple; pre: boolean }, { op, at }: Comparator): boolean {
  const order = compare(version, at)

  if (op === '>=') return order >= 0
  if (op === '>') return order > 0
  if (op === '<') return order < 0
  if (op === '<=') return order <= 0

  return order === 0
}

/** Whether `range` reads as a range. */
export function isRange(range: string): boolean {
  return rangeOf(range) !== null
}

/**
 * Whether `version` is in `range`. Throws for a range that does not read as
 * one, or a version that is not one, rather than answering either way.
 */
export function satisfies(version: string, range: string): boolean {
  const parsed = versionOf(version)
  const alternatives = rangeOf(range)

  if (!parsed) throw new Error(`${JSON.stringify(version)} is not a version`)
  if (!alternatives) throw new Error(`${JSON.stringify(range)} is not a range`)

  const release = { at: parsed.at, pre: false }

  return alternatives.some((comparators) =>
    comparators.every((comparator) => holds(parsed, comparator) && holds(release, comparator)),
  )
}
