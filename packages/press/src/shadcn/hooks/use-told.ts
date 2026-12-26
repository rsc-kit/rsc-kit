import { useEffect, useRef, type RefObject } from 'react'

/**
 * Tells the form the value changed. What is around the control - conditions,
 * a narrowed relation, unsaved changes, the field's own error - listens for
 * input events, and the hidden input is written to by React, which sends none.
 */
export function useTold(element: RefObject<HTMLElement | null>, value: string) {
  const told = useRef(value)

  useEffect(() => {
    if (told.current === value) return

    told.current = value
    element.current?.dispatchEvent(new Event('input', { bubbles: true }))
  }, [element, value])
}
