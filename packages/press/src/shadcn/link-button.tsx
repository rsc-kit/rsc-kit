import type { ComponentProps } from 'react'
import Link from '@rsc-kit/core/Link'
import type { VariantProps } from 'class-variance-authority'
import { cn } from 'cn'
import { buttonVariants } from './components/ui/button.js'

/**
 * A link that looks like a button. Not a Button rendering one: that is
 * announced as a button, and pressed with Space, though it goes to a page.
 */
export function LinkButton({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & VariantProps<typeof buttonVariants>) {
  return <Link data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
}
