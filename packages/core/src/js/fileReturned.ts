import { announceDocumentLoad } from './staleAssets.js'

// Imported by keepLoading.ts, on a page that lost a file and did not get it back.

let checking: Promise<boolean> | undefined

/**
 * Whether every file this page preloads can be downloaded now - its chunks and
 * what they import. One check for however many chunks are waiting on it, and
 * from the browser's cache but for the ones it lost. A host that answers a
 * missing file with a page is told by the type.
 */
export const downloadable = (): Promise<boolean> =>
  (checking ??= Promise.all(
    Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]'), async ({ href }) => {
      const { ok, headers } = await fetch(href, { cache: 'force-cache' })

      return ok && /javascript/.test(headers.get('Content-Type') ?? '')
    }),
  )
    .then(
      (files) => files.length > 0 && files.every(Boolean),
      () => false,
    )
    .finally(() => (checking = undefined)))

/** Something typed or ticked that loading the document would lose. */
const typed = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input,textarea')).some(
    (field) => field.value !== field.defaultValue || field.checked !== field.defaultChecked,
  )

/** The document once more, once per url and tab: the files are back and the browser will not import them. Not over something typed. */
export function loadDocumentAgain(): boolean {
  if (typed()) return false

  const mark = `rsc-kit:returned:${location.href}`

  try {
    if (sessionStorage.getItem(mark)) return false

    sessionStorage.setItem(mark, '1')
  } catch {
    // Nowhere to remember it by, and a page that reloads for ever is worse.
    return false
  }

  announceDocumentLoad(location.href, 'file-returned')
  location.reload()

  return true
}
