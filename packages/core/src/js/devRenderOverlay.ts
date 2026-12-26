/**
 * The render badge: how production will answer the page on screen, and why.
 *
 * In `vite dev` only. The generated browser entry imports this under
 * import.meta.env.DEV, and only when `vite dev` wrote it with the badge on,
 * so no production bundle has a byte of it. The server half is
 * devRenders.ts, which notes what each render read; this asks it about the
 * url on screen, once on load and again after every client navigation.
 *
 * In the middle of the bottom edge: toasts, chat buttons and a sidebar's user
 * menu are in the corners.
 *
 * In a shadow root, so neither the app's styles nor its fixed-position UI
 * reach in, and below Vite's error overlay, which covers it when it opens.
 * Styled through a constructed stylesheet, which a Content-Security-Policy
 * does not judge - a <style> element would need the page's nonce.
 */

import type { DevRenderReport } from '../devRenderReport.js'

const TAG = 'rsc-kit-dev-render'
const ENDPOINT = '/_rsc/dev/render'
const OPEN_KEY = 'rsc-kit:dev-render-open'

const CSS = `
:host { all: initial; position: fixed; left: 50%; translate: -50%; bottom: 12px; z-index: 99998; }
.badge { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: #e5e7eb; background: #111827;
  border: 1px solid #374151; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.3); max-width: min(420px, calc(100vw - 24px)); }
.head { display: flex; align-items: center; justify-content: space-between; }
button.toggle { all: unset; flex: 1; cursor: pointer; display: flex; gap: 6px; align-items: center; padding: 4px 9px; white-space: nowrap; }
button.close { all: unset; cursor: pointer; padding: 4px 10px; color: #9ca3af; font-size: 14px; line-height: 1; }
button.close:hover { color: #e5e7eb; }
button.toggle:focus-visible, button.close:focus-visible { outline: 2px solid #60a5fa; border-radius: 8px; }
.mark { color: #93c5fd; }
.panel { padding: 2px 10px 9px; border-top: 1px solid #374151; max-height: 50vh; overflow: auto; user-select: text; }
.panel p { margin: 6px 0; }
.panel ul { margin: 4px 0; padding-left: 16px; }
.muted { color: #9ca3af; }
`

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0')
  } catch {
    // A private window: the badge just forgets.
  }
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string | null,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)

  if (className) el.className = className
  if (text !== undefined) el.textContent = text

  return el
}

/** The badge's contents for a report: the button, and the panel when open. */
function render(root: ShadowRoot, report: DevRenderReport, open: boolean, toggle: () => void): void {
  const box = element('div', 'badge')
  const head = element('div', 'head')
  const button = element('button', 'toggle')

  button.type = 'button'
  button.setAttribute('aria-expanded', String(open))
  button.title = open ? 'Hide how this page is rendered' : 'How this page is rendered in production'
  button.append(element('span', 'mark', report.mark || '•'), element('span', 'label', report.label))
  button.addEventListener('click', toggle)
  head.append(button)
  box.append(head)

  if (open) {
    const close = element('button', 'close', '×')

    close.type = 'button'
    close.title = 'Close'
    close.setAttribute('aria-label', 'Close')
    close.addEventListener('click', toggle)
    head.append(close)

    const panel = element('div', 'panel')
    const list = element('ul', 'reasons')

    for (const reason of report.reasons) list.append(element('li', null, reason))

    panel.append(element('p', 'production', report.production))
    if (report.reasons.length) panel.append(list)
    if (report.file) panel.append(element('p', 'muted file', `${report.path} → ${report.file}`))
    if (report.basis) panel.append(element('p', 'muted basis', report.basis))
    box.append(panel)
  }

  root.replaceChildren(box)
  adopt(root)
}

function adopt(root: ShadowRoot): void {
  if (root.adoptedStyleSheets?.length) return

  try {
    const sheet = new CSSStyleSheet()

    sheet.replaceSync(CSS)
    root.adoptedStyleSheets = [sheet]
  } catch {
    // No constructed stylesheets: a <style> with the nonce Vite's client uses.
    const style = element('style', null, CSS)
    const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce

    if (nonce) style.nonce = nonce
    root.prepend(style)
  }
}

export function installDevRenderOverlay(): void {
  if (typeof document === 'undefined' || document.querySelector(TAG)) return

  const host = document.createElement(TAG)
  const root = host.attachShadow({ mode: 'open' })
  let open = readOpen()
  let report: DevRenderReport | null = null
  let asking = 0

  const draw = () => {
    if (report) render(root, report, open, toggle)
  }

  function toggle(): void {
    // Drawing replaces the button that was pressed; the one in its place takes
    // the focus, if the badge had it.
    const focused = root.activeElement !== null

    open = !open
    writeOpen(open)
    draw()

    if (focused) root.querySelector<HTMLElement>('button.toggle')?.focus()
  }

  // Closed as any popover is: a press outside it, or Escape. Watched on the way
  // down, so a page that stops the event does not hold the panel open, and
  // never stopped here, so the press still does what it was for.
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (open && !event.composedPath().includes(host)) toggle()
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (event) => {
      if (open && event.key === 'Escape') toggle()
    },
    true,
  )

  const ask = async () => {
    const mine = ++asking
    const path = window.location.pathname

    try {
      const answer = await fetch(`${ENDPOINT}?path=${encodeURIComponent(path)}`, { cache: 'no-store' })

      if (!answer.ok) return

      const next = (await answer.json()) as DevRenderReport

      // A navigation since: its own question is on the way.
      if (mine !== asking) return

      report = next
      host.dataset.kind = next.kind
      draw()
    } catch {
      // The dev server went away; the next navigation asks again.
    }
  }

  // After the page has loaded, so hydration has met the document as the
  // server sent it; an element React did not render, at the end of <body>,
  // is left alone after that, as Vite's overlay is.
  const place = () => {
    document.body.append(host)
    void ask()
  }

  window.addEventListener('rsc-navigate', () => void ask())

  if (document.readyState === 'complete') setTimeout(place, 0)
  else window.addEventListener('load', () => setTimeout(place, 0), { once: true })
}
