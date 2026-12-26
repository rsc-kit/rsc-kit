import { groupsOf } from '../options.js'
import type { Option } from '../resource.js'
import { SelectGroup, SelectItem, SelectLabel } from './components/ui/select.js'
import { Choice } from './choice.js'

/** What an open select lists: its options, under their headings where they have some. */
export function SelectChoices({ options }: { options: Option[] }) {
  const item = (option: Option) => (
    <SelectItem key={option.value} value={option.value}>
      <Choice option={option} />
    </SelectItem>
  )

  if (!options.some((option) => option.group)) return options.map(item)

  return groupsOf(options).map(({ label, options: among }) => (
    <SelectGroup key={label ?? ''}>
      {label && <SelectLabel>{label}</SelectLabel>}
      {among.map(item)}
    </SelectGroup>
  ))
}
