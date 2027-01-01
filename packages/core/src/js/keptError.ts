/** What instrumentation-client.ts's onError is handed beside the error. */
export type ErrorInfo = { url: string; at: number; error: string }

/**
 * instrumentation-client.ts's onError, set by the generated entry as
 * `__rscOnError`: a global rather than a setter, so an app without one pays
 * for a property read and nothing more.
 *
 * React hands an error it handled at the root to the handlers the root was
 * created with and to nothing else: not window.onerror, not
 * unhandledrejection. An error tracker that listens there never hears of a
 * page that went blank. This is where it hears.
 */
declare global {
  var __rscOnError: ((error: unknown, info: ErrorInfo) => unknown) | undefined
}

/**
 * An error React handled at the root: logged, handed to the app, and kept.
 *
 * The console is the only place it was said, and the console is gone by the
 * time anyone looks: a phone's tab is inspected after the fact, a visitor
 * reloads, and an uncaught error leaves a blank document with nothing on it
 * to say why. So the last one stays in the browser's localStorage, under
 * `rsc-kit:error` - its stack, where and when - for whoever opens the
 * inspector next. Not sessionStorage, which goes with the tab: closing the
 * tab, or the browser, is what a person does about a blank page.
 */
export function kept(error: unknown, errorInfo: unknown): void {
  console.error(error, errorInfo)

  const info = told(error)

  // The app's first: a browser with no storage still reports.
  globalThis.__rscOnError?.(error, info)
  keep(info)
}

/**
 * An error the document is being loaded again for: kept as the others are,
 * marked, and said nowhere else. Nobody is shown it, and a tracker would hear
 * of every page left open across a deploy - but a page that reloaded by itself
 * has its reason here.
 */
export function keptRecovered(error: unknown): void {
  keep({ ...told(error), recovered: true })
}

function told(error: unknown): ErrorInfo {
  const said = String(error)
  const stack = (error as Error)?.stack ?? ''

  return {
    url: location.href,
    at: Date.now(),
    // Its stack, not the component stack: a production build minifies
    // the names that one is made of. Safari's stack is only the frames, so
    // what the error said goes above them.
    error: stack.includes(said) ? stack : `${said}\n${stack}`.trim(),
  }
}

function keep(info: ErrorInfo & { recovered?: true }): void {
  try {
    localStorage.setItem('rsc-kit:error', JSON.stringify(info))
  } catch {
    // No storage: the console still has it.
  }
}
