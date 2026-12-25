import { releaseEarlyClicks } from './earlyClicks.js'
import { kept } from './keptError.js'
import { isStaleAssetError, loadDocumentOnce } from './staleAssets.js'

/** How the build loads each client component: its id, and the import() of its chunk. */
export type Chunks = Record<string, () => Promise<unknown>>

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Ask for a client component's chunk until it comes.
 *
 * While a component's code is on its way React leaves the server's HTML for
 * it alone; told that the code failed, and with no error.tsx to catch it, it
 * unmounts the page. On a phone a file fails because the connection did, so a
 * failure is not passed on: the page stays readable, and the component comes
 * alive when its file does.
 *
 * Two quick tries first, then the document again, once - a deploy replaced
 * the file, or the browser holds on to the failure: Safari never asks again
 * for a module that failed as a preload or as another's import, until the next
 * document. When that was no help either the error is kept, to be read later,
 * links go back to loading documents, and the asking goes on slowly. Offline
 * counts as nothing: there is no document to load.
 *
 * An error thrown by the module itself is the app's, and is passed on.
 */
export async function keepLoading(load: () => Promise<unknown>, pause = wait): Promise<unknown> {
  for (let failed = 0; ;) {
    try {
      return await load()
    } catch (error) {
      if (!isStaleAssetError(error)) throw error

      if (navigator.onLine !== false && ++failed === 3) {
        // The page is going: nothing more to say to it.
        if (loadDocumentOnce()) return new Promise(() => {})

        kept(error, null)
        releaseEarlyClicks()
      }

      await pause(failed < 3 ? 300 * (failed + 1) : 5000)
    }
  }
}
