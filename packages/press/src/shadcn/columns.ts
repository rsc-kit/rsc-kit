/**
 * How a group's fields share a row: two where there is room, 'auto' - two
 * where there is a lot of it - or one. The width that counts is the section's
 * and not the window's, so a section beside the form stacks its fields in the
 * same window where a wide one pairs them.
 */
export type Columns = 1 | 2 | 'auto'

/** On what a grid of fields is in; its own width is not one it can ask. */
export const SECTION = '@container/section'

export const gridOf = (columns: Columns | undefined): string | undefined =>
  columns === 2
    ? 'grid gap-x-4 @lg/section:grid-cols-2'
    : columns === 'auto'
      ? 'grid gap-x-4 @3xl/section:grid-cols-2'
      : undefined

/** The whole row, for what half of one is too narrow for. */
export const rowOf = (columns: Columns | undefined): string | undefined =>
  columns === 2 ? '@lg/section:col-span-2' : columns === 'auto' ? '@3xl/section:col-span-2' : undefined
