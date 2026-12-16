// Asking before what was typed is lost. Apart from <Form>, which loads it only
// for a form that asks: a login or a search box does not carry it.

export type Go = () => void;

/** Every form on screen with something unsaved, and how it asks. The last one asks. */
const asking = new Set<(go: Go) => void>();

/** Until when leaving has been agreed to: the page may still be on screen while the next one loads. */
let agreedUntil = 0;

const agreed = () => Date.now() < agreedUntil;

/**
 * Do something that leaves the page, once the visitor has agreed to lose what
 * they have not saved. Straight away when there is nothing to lose. For a way
 * out that is not a link: a sign-out button, a `navigate()`, a menu that
 * switches account. Links are asked about already.
 */
export function askToLeave(go: Go): void {
  const ask = agreed() ? undefined : [...asking].at(-1);

  if (!ask) return go();

  ask(() => {
    // As long as the router gives a document it sent the page to load.
    agreedUntil = Date.now() + 10_000;
    go();
  });
}

/**
 * A <Link>, before its own handler sees the click. Anything else that leaves -
 * a plain anchor, another site, the tab closing - loads a document, and the
 * browser asks about those through beforeunload.
 */
function clicked(event: MouseEvent): void {
  if (agreed() || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[data-rsc]");

  if (!link || (link.target && link.target !== "_self")) return;

  const { origin, pathname, search } = window.location;

  if (link.origin !== origin || (link.pathname === pathname && link.search === search)) return;

  event.preventDefault();
  event.stopPropagation();

  // Clicked again rather than navigated to, so the link's own handler, replace and preserveScroll apply.
  askToLeave(() => {
    if (link.isConnected) link.click();
    else void (window as any).__rsc_navigate?.(link.href);
  });
}

function unloading(event: BeforeUnloadEvent): void {
  if (agreed()) return;

  event.preventDefault();
  // What a browser older than preventDefault here goes by.
  event.returnValue = true;
}

/** Listened for only while something is unsaved: a beforeunload listener keeps a page out of the back-forward cache. */
export function guard(ask: (go: Go) => void): () => void {
  if (asking.size === 0) {
    window.addEventListener("click", clicked, true);
    window.addEventListener("beforeunload", unloading);
  }

  asking.add(ask);
  // Agreed to for the page that was left, not for this one.
  agreedUntil = 0;

  return () => {
    asking.delete(ask);

    if (asking.size > 0) return;

    window.removeEventListener("click", clicked, true);
    window.removeEventListener("beforeunload", unloading);
  };
}

/** What a link asks where the app draws no dialog. */
export const LEAVE_MESSAGE = "Leave without saving? Your changes will be lost.";

/** The question, asked by the browser. */
export const confirming = (message: () => string) => (go: Go) => {
  if (window.confirm(message())) go();
};
