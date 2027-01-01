import { releaseEarlyClicks } from './earlyClicks.js'
import { kept, keptRecovered } from './keptError.js'
import { isStaleAssetError, loadDocumentOnce } from './staleAssets.js'

/** How the build loads each client component: its id, and the import() of its chunk. */
export type Chunks = Record<string, () => Promise<unknown>>

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What this document has done about its lost files: they fail together, and are one failure. */
let page: 'whole' | 'waiting' | 'going' = 'whole'
/** How many are still waited for, once the page is 'waiting'. */
let lost = 0

/**
 * Whether this document is a load of itself. Another is no help then: files
 * that take longer to fail than loadDocumentOnce() remembers, as they do on a
 * slow connection, would load it for ever.
 */
const reloaded = () =>
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'

/**
 * Ask for a client component's chunk until it comes.
 *
 * While a component's code is on its way React leaves the server's HTML for
 * it alone; told that the code failed, and with no error.tsx to catch it, it
 * unmounts the page. On a phone a file fails because the connection did, so a
 * failure is not passed on: the page stays readable, and the component comes
 * alive when its file does.
 *
 * Two quick tries first, then the document again, once - a deploy may have
 * replaced the file. When that was no help the error is kept, to be read
 * later, links go back to loading documents, and the asking goes on slowly.
 * That is enough for a component's own file. One that it imports, Safari does
 * not ask for again until the next document, however often the component is
 * imported: files that can all be downloaded, and an import that still fails,
 * get the document one last time, unless something was typed.
 * Offline counts as nothing: there is no document to load.
 *
 * An error thrown by the module itself is the app's, and is passed on.
 */
export async function keepLoading(load: () => Promise<unknown>, pause = wait): Promise<unknown> {
  /** The files can be downloaded: loads the document for them, when it may. */
  let returned: (() => boolean) | false = false

  for (let failed = 0; ;) {
    try {
      const loaded = await load()

      // All here: the next file lost is a failure of its own.
      if (failed > 2 && !--lost) page = 'whole'

      return loaded
    } catch (error) {
      if (!isStaleAssetError(error)) throw error

      if (page !== 'going' && navigator.onLine !== false && ++failed > 2) {
        if (failed === 3) lost++

        if (page === 'whole' ? !reloaded() && loadDocumentOnce() : returned && returned()) {
          page = 'going'
          keptRecovered(error)
        } else if (page === 'whole') {
          page = 'waiting'
          kept(error, null)
          releaseEarlyClicks()
        }
      }

      // The page is going: nothing more to say to it.
      if (page === 'going') return new Promise(() => {})

      await pause(failed < 3 ? 300 * (failed + 1) : 5000)
      // Asked before the import, so that one which fails after it is held on to.
      // A file of its own: only a page that lost one ever asks for it. Lost as
      // well, it is asked for with the next try.
      if (failed > 2) {
        returned = await import('./fileReturned.js')
          .then(async (file) => (await file.downloadable()) && file.loadDocumentAgain)
          .catch(() => false as const)
      }
    }
  }
}
