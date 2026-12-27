/**
 * The visible page's `pageInfo`, for usePageInfo.
 *
 * Undefined until a page has said its own: a component that hydrates before
 * the page beneath it answers with what the server rendered, not with nothing.
 */

export type PageInfoValue = Readonly<Record<string, unknown>>

export const NO_INFO: PageInfoValue = {}

let current: PageInfoValue | undefined
const listeners = new Set<() => void>()

export function showPageInfo(info: PageInfoValue): void {
  if (info === current) return

  current = info
  listeners.forEach((fn) => fn())
}

export function currentPageInfo(): PageInfoValue | undefined {
  return current
}

export function subscribeToPageInfo(callback: () => void): () => void {
  listeners.add(callback)

  return () => {
    listeners.delete(callback)
  }
}
