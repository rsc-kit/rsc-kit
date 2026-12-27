'use client'

import { useId } from 'react'
import Link from '@rsc-kit/core/Link'
import { usePathname } from '@rsc-kit/core/usePathname'
import { Link2, LayoutDashboard, Puzzle, Table2, Users } from 'lucide-react'
import type { NavItem } from '../admin/theme.js'
import {
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from './components/ui/sidebar.js'

/** The icon a link has when its resource brought none. */
const icons = {
  dashboard: LayoutDashboard,
  resource: Table2,
  installed: Puzzle,
  plugins: Puzzle,
  link: Link2,
  team: Users,
}

/**
 * The sidebar's links, lit up for the page you are on: those under no
 * heading first, then each heading's, in the order the headings first appear.
 */
export function PanelNav({ items }: { items: NavItem[] }) {
  const headings = [...new Set(items.flatMap((item) => item.group ?? []))]

  return (
    <>
      <Links items={items.filter((item) => !item.group)} />
      {headings.map((heading) => (
        <Group key={heading} heading={heading} items={items.filter((item) => item.group === heading)} />
      ))}
    </>
  )
}

function Group({ heading, items }: { heading: string; items: NavItem[] }) {
  const id = useId()

  return (
    <li className="mt-4 group-data-[collapsible=icon]:mt-0">
      <SidebarGroupLabel id={id}>{heading}</SidebarGroupLabel>
      <SidebarMenu aria-labelledby={id}>
        <Links items={items} />
      </SidebarMenu>
    </li>
  )
}

/** Each closes the sheet on a phone. */
function Links({ items }: { items: NavItem[] }) {
  const pathname = usePathname()
  const { isMobile, setOpenMobile } = useSidebar()

  return items.map((item) => {
    const Icon = icons[item.kind]
    const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + '/')

    return (
      <SidebarMenuItem key={item.href}>
        <SidebarMenuButton
          isActive={active}
          tooltip={item.label}
          render={<Link href={item.href as never} onClick={() => isMobile && setOpenMobile(false)} />}
        >
          {item.icon ?? <Icon />}
          <span>{item.label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  })
}
