import { createContext, useContext } from 'react'

/**
 * The one field, or object, a section is of, where the section's title is its
 * label: Prices over a list called Prices. Its own heading would say it twice,
 * so that one is for a screen reader alone.
 */
export const Sole = createContext<string | null>(null)

export function useHeading(name: string): string | undefined {
  return useContext(Sole) === name ? 'sr-only' : undefined
}
