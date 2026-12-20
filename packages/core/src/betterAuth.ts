/**
 * Better Auth's cookies, on rsc-kit's response.
 *
 *     betterAuth({ plugins: [passkey(), rscKitCookies()] })
 *
 * A call through `auth.api` returns data, not a response, so a cookie it set
 * - a sign-in's session, a sign-out's clearing - was lost unless the action
 * asked for the headers and passed them on itself. With this, an action or a
 * middleware calls `auth.api.signInEmail({ body, headers: await headers() })`
 * and the cookie reaches the browser.
 *
 * A session read later in the same request - the page an action renders
 * again after signing in, or after a password change handed out a new
 * session - sees the cookie that was just written, not the one that arrived.
 *
 * A page reading the session after the response went out - inside a
 * Suspense boundary - cannot set a cookie, so a session refresh there is
 * skipped rather than written to the database and never sent: the next
 * request that can set it refreshes it.
 *
 * List it last, as Better Auth asks of its own cookie plugins: it passes on
 * what the plugins before it set.
 */

import { createAuthMiddleware, setShouldSkipSessionRefresh } from 'better-auth/api'
import { canSetCookies, passSetCookies, withWrittenCookies } from './request.js'

/** A call through Better Auth's own handler - a route - answers with its cookies already. */
const throughHandler = (ctx: object): boolean => '_flag' in ctx && (ctx as { _flag?: unknown })._flag === 'router'

export function rscKitCookies() {
  return {
    id: 'rsc-kit-cookies',
    hooks: {
      before: [
        {
          // What this request wrote - a sign-in's session - over what arrived.
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            if (throughHandler(ctx)) return

            const sent = ctx.headers ?? new Headers()
            const current = withWrittenCookies(sent)

            return current === sent ? undefined : { context: { headers: current } }
          }),
        },
        {
          matcher: (ctx: { path?: string }) => ctx.path === '/get-session',
          handler: createAuthMiddleware(async (ctx) => {
            if (throughHandler(ctx)) return

            if (!canSetCookies()) await setShouldSkipSessionRefresh(true)
          }),
        },
      ],
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            if (throughHandler(ctx)) return

            const answered = ctx.context.responseHeaders

            if (!(answered instanceof Headers) || !canSetCookies()) return

            passSetCookies(answered.getSetCookie())
          }),
        },
      ],
    },
  }
}
