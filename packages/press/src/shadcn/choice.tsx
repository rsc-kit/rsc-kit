import type { Option } from '../resource.js'

/** A choice in an open list: its label, and what choosing it means under it. */
export function Choice({ option: { label, description } }: { option: Option }) {
  if (!description) return label

  return (
    <span className="grid gap-0.5">
      <span>{label}</span>
      <span className="text-xs whitespace-normal text-muted-foreground">{description}</span>
    </span>
  )
}
