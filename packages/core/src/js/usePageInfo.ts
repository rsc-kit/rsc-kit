'use client'

import { useSyncExternalStore } from 'react'
import type { PageInfo } from '../routes.js'
import { useRenderedPageInfo } from './PathnameProvider.js'
import { currentPageInfo, subscribeToPageInfo } from './pageInfoStore.js'

/**
 * What the page on screen says about itself: its `pageInfo` export.
 *
 *     // src/app/reports/page.tsx
 *     export const pageInfo = { liveOnly: true }
 *
 *     // a client component in the layout
 *     const { liveOnly = false } = usePageInfo()
 *
 * For a layout's header or sidebar, which stays mounted while the page under
 * it changes. The first HTML already has the page's value, hydration reads
 * the same one, and a navigation changes it in the commit that shows the new
 * page. A page without the export answers `{}`.
 *
 * It is sent to the browser: a label or a switch, never a permission check.
 */
export function usePageInfo(): PageInfo {
  const rendered = useRenderedPageInfo()

  return useSyncExternalStore(
    subscribeToPageInfo,
    () => currentPageInfo() ?? rendered,
    () => rendered,
  ) as PageInfo
}
