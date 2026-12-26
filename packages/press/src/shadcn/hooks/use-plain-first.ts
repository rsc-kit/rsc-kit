import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

/** What the plain input held when JavaScript took it over. */
export interface Taken {
  value: string
  focused: boolean
}

/**
 * For a control whose visible inputs have no name - Base UI's number and code
 * fields post a hidden one, filled by JavaScript. Until that runs the form
 * has a plain input under the name, so it posts without it; then the control
 * takes its place, with what was typed and the focus. Null until then.
 */
export function usePlainFirst(): [RefObject<HTMLInputElement | null>, Taken | null] {
  const plain = useRef<HTMLInputElement>(null)
  const [taken, setTaken] = useState<Taken | null>(null)

  useLayoutEffect(() => {
    const input = plain.current

    // Read from the browser's own input, once: only it knows what was typed before hydration.
    if (input) setTaken({ value: input.value, focused: document.activeElement === input })
  }, [])

  return [plain, taken]
}
