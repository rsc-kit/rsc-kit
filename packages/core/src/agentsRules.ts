// AGENTS.md's rsc-kit section, kept at the installed version by the dev server.
//
// The section is rsc-kit's, between its markers, and an upgrade that leaves it
// behind has an agent following rules that have moved on. A line asking for a
// command to be run was one more thing to do after every upgrade, so the dev
// server writes it and says so; git shows the change.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const START = '<!-- rsc-kit:start'

/** The version that wrote the section: '' with no stamp, null with no section. */
function stampedVersion(text: string): string | null {
  const at = text.indexOf(START)

  if (at === -1) return null

  try {
    const json = text.slice(at + START.length, text.indexOf('-->', at)).trim()

    return (JSON.parse(json || '{}') as { version?: string }).version ?? ''
  } catch {
    // An unreadable stamp is as good as none.
    return ''
  }
}

/** Is release `a` before release `b`? By number: 0.9.0 is before 0.10.0. */
function isBefore(a: string, b: string): boolean {
  const [left, right] = [a, b].map((version) => version.split('-')[0]!.split('.').map(Number)) as [number[], number[]]

  for (let i = 0; i < 3; i++) {
    const difference = (left[i] || 0) - (right[i] || 0)

    if (difference !== 0) return difference < 0
  }

  return false
}

/**
 * Write the section with the app's own `rsc-kit`. False when it could not: the
 * app has none, or one at another version, whose rules are not this engine's.
 */
async function rewrite(root: string, version: string): Promise<boolean> {
  try {
    const cli = createRequire(join(root, 'package.json')).resolve('rsc-kit/package.json')

    if ((JSON.parse(readFileSync(cli, 'utf-8')) as { version?: string }).version !== version) return false

    // Through the CLI's folder: create-rsc-kit is its dependency, not the app's.
    const file = createRequire(join(dirname(cli), 'package.json')).resolve('create-rsc-kit/agents')
    const { updateAgents } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
      updateAgents: (dir: string) => { kind: string; version?: string }
    }

    return updateAgents(root).kind !== 'refused'
  } catch {
    return false
  }
}

/**
 * Bring AGENTS.md's section up to `version`, and return the line to print, if any.
 *
 * Only ever forward. A section written by a newer rsc-kit is a colleague's
 * upgrade this install has not caught up with, and writing it back would undo
 * theirs. No section - or its markers taken out - is left alone.
 */
export async function refreshAgents(root: string, version: string): Promise<string | undefined> {
  let stamped: string | null

  try {
    stamped = stampedVersion(readFileSync(join(root, 'AGENTS.md'), 'utf-8'))
  } catch {
    return undefined
  }

  if (stamped === null || !version || (stamped && !isBefore(stamped, version))) return undefined

  if (stamped && (await rewrite(root, version))) {
    return `rsc-kit: AGENTS.md updated from rsc-kit ${stamped}'s rules to ${version}'s. Review the change in git.`
  }

  return (
    `rsc-kit: AGENTS.md has the rules of ${stamped ? `rsc-kit ${stamped}` : 'an earlier rsc-kit'}; this is ${version}.` +
    `\n  Bring them up to date: bunx rsc-kit agents   (review the change in git)`
  )
}
