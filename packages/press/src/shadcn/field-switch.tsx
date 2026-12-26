'use client'

import { Switch } from './components/ui/switch.js'

/** A toggle field's control, loaded by fields.tsx only for a form that has one. */
export function SwitchControl({
  id,
  name,
  defaultChecked,
  invalid,
}: {
  id: string
  name: string
  defaultChecked: boolean
  invalid: boolean
}) {
  return <Switch id={id} name={name} defaultChecked={defaultChecked} aria-invalid={invalid || undefined} />
}
