'use client'

import * as React from 'react'
import { PasswordFieldPreview as PasswordField } from '@base-ui/react/password-field'
import { cn } from 'cn'
import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { buttonVariants } from './button.js'
import { inputClassName } from './input.js'
import { InputGroup, InputGroupAddon, inputGroupControlClassName } from './input-group.js'

type Props = Omit<React.ComponentProps<'input'>, 'type'> & {
  /** The toggle's label, in the form's language: Show password. */
  toggleLabel: string
}

/**
 * Base UI's Password Field (a preview in 1.10), in an input group.
 *
 * Over a hand-rolled type swap it drops autocomplete while the password is
 * shown, so the browser keeps it out of its autofill history; hides it again
 * when the form is submitted, so a password manager's save prompt and the
 * next page never see it in plain text; and announces the toggle as pressed
 * or not, under one label. The input is a real input with its name, so the
 * form posts it before any JavaScript has run.
 *
 * Its parts are Base UI elements already, so they take the classes rather
 * than render Input and Button inside, which would nest two of each.
 */
function PasswordInput({ id, className, disabled, toggleLabel, ...props }: Props) {
  return (
    <PasswordField.Root id={id} disabled={disabled}>
      <PasswordField.Group render={<InputGroup />} className={className}>
        <PasswordField.Input
          data-slot="input-group-control"
          className={cn(inputClassName, inputGroupControlClassName, 'h-full')}
          {...props}
        />
        <InputGroupAddon align="inline-end">
          <PasswordField.Toggle
            aria-label={toggleLabel}
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'grid *:[grid-area:1/1]')}
          >
            <PasswordField.ToggleIndicator match="off">
              <EyeOffIcon data-icon className="size-4" />
            </PasswordField.ToggleIndicator>
            <PasswordField.ToggleIndicator match="on">
              <EyeIcon data-icon className="size-4" />
            </PasswordField.ToggleIndicator>
          </PasswordField.Toggle>
        </InputGroupAddon>
      </PasswordField.Group>
    </PasswordField.Root>
  )
}

export { PasswordInput }
