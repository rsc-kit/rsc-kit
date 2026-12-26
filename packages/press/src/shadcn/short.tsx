import type { ReactNode } from 'react'

/** A cell of a table: text too long for its column is cut short, with all of it on hover. Anything drawn is left as it is. */
export function Short({ children }: { children: ReactNode }) {
  return typeof children === 'string' && children.length > 40 ? (
    <span className="block max-w-xs truncate" title={children}>
      {children}
    </span>
  ) : (
    children
  )
}
