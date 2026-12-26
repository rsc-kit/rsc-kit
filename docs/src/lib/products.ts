// Two products, one site. A page under /press shows Press's sidebar; every
// other page shows rsc-kit's. The header switches between them.

import type { SidebarItem } from '@cloudflare/nimbus-docs/types'

const PRESS = 'Press'

const isPress = (path: string) => path === '/press' || path.startsWith('/press/')

/** The switch in the header, with the product the page belongs to marked. */
export function products(path: string): { label: string; href: string; isActive: boolean }[] {
  const press = isPress(path)

  return [
    { label: 'Framework', href: '/introduction/', isActive: !press },
    { label: PRESS, href: '/press/', isActive: press },
  ]
}

/** The sidebar of the product this page belongs to. */
export function sidebarOf(path: string, tree: SidebarItem[]): SidebarItem[] {
  const press = tree.find((item) => item.type === 'group' && item.label === PRESS)

  if (press?.type !== 'group') throw new Error('astro.config.ts has no Press group in its sidebar')

  return isPress(path) ? press.children : tree.filter((item) => item !== press)
}
