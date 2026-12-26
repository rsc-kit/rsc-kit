'use client'

import type { ReactNode } from 'react'
import { CSPProvider } from '@base-ui/react/csp-provider'
import { useNonce } from '@rsc-kit/core/useNonce'
import { themeScript } from './theme-script.js'

/**
 * The inline code a page of the panel carries, allowed by the page's
 * Content-Security-Policy: the script that sets light or dark before the
 * first paint, and the styles Base UI writes for its popups and scroll areas.
 * A page rendered per request allows inline code by nonce, and React puts it
 * only on what it writes itself.
 *
 * In the browser the script is given a type nothing runs. Hydration leaves
 * the server's element as it is, and a navigation that draws the panel anew
 * does not run a script anyway - React warns about one that looks like it should.
 */
export function InlineCode({ modeToggle, children }: { modeToggle?: boolean; children: ReactNode }) {
  const nonce = useNonce()

  return (
    <CSPProvider nonce={nonce}>
      {modeToggle && (
        <script
          suppressHydrationWarning
          nonce={nonce}
          type={typeof document === 'undefined' ? 'text/javascript' : 'text/plain'}
          dangerouslySetInnerHTML={{ __html: themeScript }}
        />
      )}
      {children}
    </CSPProvider>
  )
}
