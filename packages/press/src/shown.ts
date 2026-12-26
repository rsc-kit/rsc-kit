/** What an action or a create shows the visitor once: a new API key, a webhook's signing secret. */
export interface ShowOnce {
  /** Over the values: 'Your API key'. */
  title?: string
  /** Under the title, in place of "Copy it now: it is not shown again.". */
  description?: string
  /** Each value by its label, with a copy button: { 'Secret key': key }. */
  values: Record<string, string>
}

// A symbol, so a row's own columns never look like one; registered, so two
// copies of this module - the app's bundle and press's - agree on it.
const SHOWN = Symbol.for('@rsc-kit/press.showOnce')

declare const shown: unique symbol

/** What showOnce answers: returned as it is, or spread into the row a create returns. */
export interface ShownOnce {
  readonly [shown]: true
}

/**
 * A value the visitor sees once, in a dialog that stays until they say they
 * have copied it. What an action's `run` returns:
 *
 *     run: async (key) => showOnce({ title: 'New secret', values: { 'Secret key': await roll(key.id) } })
 *
 * or spread into the row a source's `create` or `update` returns:
 *
 *     return { ...row, ...showOnce({ values: { 'Secret key': secret } }) }
 *
 * It travels in the action's own answer and nowhere else: not the toast's
 * cookie, not a url, not what a plugin is told, and not a page read later.
 */
export function showOnce(what: ShowOnce): ShownOnce {
  if (Object.keys(what.values).length === 0) throw new Error('[press] showOnce was given no values to show')

  return { [SHOWN]: what } as unknown as ShownOnce
}

/** What a run or a save answered to be shown once, or null. */
export function shownOnceIn(answer: unknown): ShowOnce | null {
  return (typeof answer === 'object' && answer !== null && (answer as Record<symbol, ShowOnce>)[SHOWN]) || null
}

/** What an action answers its theme when there is something to show, and where to go once it was read. */
export interface Answered {
  shown?: ShowOnce
  /** Where the save would have gone: gone to when the dialog closes. */
  to?: string
}
