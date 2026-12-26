import type { AdminTheme, PageProps } from '../src/admin/theme'

/** A theme that draws nothing: what the panel decides is tested without any of shadcn. */
export const theme: AdminTheme = {
  Shell: () => null,
  Brand: () => null,
  TenantSwitcher: () => null,
  Nav: () => null,
  Breadcrumbs: () => null,
  UserMenu: () => null,
  // Everything a page holds, so a test walking it reaches each slot.
  Page: ({ title, description, buttons, children }: PageProps) => [title, description, buttons, children],
  Dashboard: () => null,
  IndexButtons: () => null,
  Table: () => null,
  Form: () => null,
  View: () => null,
  Related: () => null,
  RecordButtons: () => null,
  Plugins: () => null,
  Cell: () => null,
  Loading: () => null,
}
