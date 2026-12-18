/**
 * An error that took the page down, logged and kept.
 *
 * The console is the only place it was said, and the console is gone by the
 * time anyone looks: a phone's tab is inspected after the fact, a visitor
 * reloads, and an uncaught error leaves a blank document with nothing on it
 * to say why. So the last one stays in the tab's sessionStorage, under
 * `rsc-kit:error` - its stack, where, and when - for whoever opens the
 * tab's inspector next, or for the app to send on.
 */
export function kept(error: unknown, errorInfo: unknown): void {
  console.error(error, errorInfo);

  try {
    sessionStorage.setItem(
      "rsc-kit:error",
      JSON.stringify({
        url: location.href,
        at: Date.now(),
        // Its stack, not the component stack: a production build minifies
        // the names that one is made of.
        error: String((error as Error)?.stack ?? error),
      }),
    );
  } catch {
    // No storage: the console still has it.
  }
}
