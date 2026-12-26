import type { Option } from './resource.js'

/**
 * A select's options under their headings, each heading where it first comes
 * up and those without one together. One that is '' is no heading.
 */
export function groupsOf(options: Option[]): { label: string | null; options: Option[] }[] {
  const groups = new Map<string, Option[]>()

  for (const option of options) {
    const group = option.group ?? ''

    groups.set(group, [...(groups.get(group) ?? []), option])
  }

  return [...groups].map(([label, among]) => ({ label: label || null, options: among }))
}
