import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import { sectionComponent } from '@rsc-kit/core/section'

/**
 * Draws a page the way a render would reach each part: every component
 * called, awaited when it is async, each boundary's content and fallback
 * walked. The theme's own pieces are components too, so one that captures its
 * props is handed them here. Run it inside the request the page is for.
 */
export async function draw(node: unknown, drawn: Drawn[] = []): Promise<Drawn[]> {
  if (Array.isArray(node)) {
    for (const child of node) await draw(child, drawn)
    return drawn
  }

  if (!isValidElement(node)) return drawn

  const props = node.props as Record<string, unknown>

  if (typeof node.type === 'function') {
    const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

    drawn.push({ type: component, props })
    await draw(await component(props), drawn)
    return drawn
  }

  for (const value of Object.values(props)) await draw(value, drawn)

  return drawn
}

/** Each component a page reached, with the props it was handed. */
export interface Drawn {
  type: unknown
  props: Record<string, unknown>
}

/** The props the page handed this piece of the theme, the last time it drew it. */
export async function handed<P>(piece: unknown, node: unknown): Promise<P> {
  const found = (await draw(node)).findLast((drawn) => drawn.type === piece)

  if (!found) throw new Error('the page never drew that piece of the theme')

  return found.props as P
}

/** A slot's words once what it waits on has come: a title or description handed still to come. */
export async function text(node: unknown): Promise<string> {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return (await Promise.all(node.map(text))).join('')
  if (!isValidElement(node)) return ''

  const props = node.props as Record<string, unknown>

  if (typeof node.type === 'function') return text(await (node.type as (props: unknown) => unknown)(props))

  return text(props.children)
}
