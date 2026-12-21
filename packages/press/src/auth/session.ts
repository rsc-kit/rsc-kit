// What press's sign-in pages and actions share: who is signed in, asked once
// a request, and where a visitor goes.

import { cache } from '@rsc-kit/core/cache'
import type { PanelHandle } from '../admin/registry.js'
import { segmentsOf } from '../admin/registry.js'
import type { AuthUser, PanelAuth } from './contract.js'

/** The signed-in user, or null. Asked once a request, however many parts of the page ask. */
export const signedIn = cache(async (auth: PanelAuth): Promise<AuthUser | null> => (await auth.user()) ?? null)

const ORIGIN = 'http://press.invalid'

/**
 * A return path a visitor may be sent to after signing in: a path on this
 * site, never another's. `//evil.test`, `/\evil.test` and `https://…` are
 * other sites to a browser, and are dropped.
 */
export function safeReturn(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return null
  // A control character or a backslash is read differently by browsers than by URL.
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null

  try {
    const url = new URL(value, ORIGIN)

    return url.origin === ORIGIN ? `${url.pathname}${url.search}${url.hash}` : null
  } catch {
    return null
  }
}

/** A search param from a page's searchParams: URLSearchParams, or an object an app's schema read. */
export function searchOf(search: unknown, name: string): string | null {
  const value =
    search instanceof URLSearchParams
      ? search.get(name)
      : typeof search === 'object' && search !== null
        ? (search as Record<string, unknown>)[name]
        : null

  return typeof value === 'string' && value !== '' ? value : null
}

/** A url with its search: the login page, telling it where to send the visitor after. */
export function withTo(path: string, to: string | null, more: Record<string, string> = {}): string {
  const search = new URLSearchParams({ ...more, ...(to ? { to } : {}) }).toString()

  return search ? `${path}?${search}` : path
}

/** Where a visitor lands with nowhere asked for: the panel, unless its path needs a segment filled. */
export function landingOf(panel: Pick<PanelHandle, 'path'>): string {
  return segmentsOf(panel.path).length === 0 ? panel.path : '/'
}

/**
 * Where a signed-in visitor at a sign-in page goes instead: the `?to` they
 * were sent with, if it is this site's, else the panel. One rule for the
 * page and for panel.guest, so the two cannot send them different places.
 */
export function elsewhere(panel: Pick<PanelHandle, 'path'>, search: unknown): string {
  return safeReturn(searchOf(search, 'to')) ?? landingOf(panel)
}

/** After signing up: the page that creates a tenant, in a panel with one; else the panel. */
export function afterRegisterOf(panel: Pick<PanelHandle, 'path' | 'tenancy'>): string {
  const register = panel.tenancy?.register

  return register && segmentsOf(register.path).length === 0 ? register.path : landingOf(panel)
}
