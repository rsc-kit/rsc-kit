import { lazy, useState } from 'react'
import { OFFERED } from '../admin/offered.js'
import type { Filter } from '../resource.js'
import { Input } from './components/ui/input.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'
import { format, lowered } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'

const ALL = '__all__'

// Loaded for more choices than a select lists.
const Picker = lazy(() => import('./field-picker.js').then((module) => ({ default: module.Picker })))

/**
 * One of a table's filters, loaded by data-table.tsx only for a resource that
 * has some. Its value is the url's: '' is every row, a date range's is
 * 'from..to' with either side empty.
 */
export function TableFilter({
  filter,
  value,
  messages,
  onChange,
}: {
  filter: Filter
  value: string
  messages: Messages
  onChange: (value: string) => void
}) {
  const all = format(messages.filterAll, { label: lowered(filter.label), Label: filter.label })

  if (filter.type === 'text') return <TextFilter label={filter.label} value={value} onChange={onChange} />
  if (filter.type === 'dateRange')
    return <DateRangeFilter label={filter.label} value={value} messages={messages} onChange={onChange} />

  if (filter.more ? filter.fetchChoices : filter.options.length > OFFERED)
    return (
      <Picker
        label={filter.label}
        options={filter.options}
        {...(filter.more && filter.fetchChoices ? { fetchChoices: filter.fetchChoices } : {})}
        placeholder={all}
        className="w-full sm:w-44"
        messages={messages}
        value={value}
        onPick={(option) => onChange(option?.value ?? '')}
      />
    )

  return (
    <Select
      items={[{ value: ALL, label: all }, ...filter.options]}
      value={value || ALL}
      onValueChange={(chosen) => onChange(chosen === ALL || chosen === null ? '' : String(chosen))}
    >
      <SelectTrigger aria-label={filter.label} className="w-full sm:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {filter.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Applied on Enter or leaving the field: each keystroke would be a visit in a server-mode table. */
function TextFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [typed, setTyped] = useState(value)
  const apply = () => typed !== value && onChange(typed.trim())

  return (
    <Input
      type="search"
      aria-label={label}
      placeholder={label}
      className="w-full sm:w-40"
      value={typed}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          apply()
        }
      }}
    />
  )
}

function DateRangeFilter({
  label,
  value,
  messages,
  onChange,
}: {
  label: string
  value: string
  messages: Messages
  onChange: (value: string) => void
}) {
  const [from = '', to = ''] = value.split('..')
  const named = { label: lowered(label), Label: label }
  const set = (nextFrom: string, nextTo: string) => onChange(nextFrom || nextTo ? `${nextFrom}..${nextTo}` : '')

  return (
    <div role="group" aria-label={label} className="col-span-2 flex items-center gap-1">
      <Input
        type="date"
        aria-label={format(messages.filterFrom, named)}
        className="w-full sm:w-36"
        value={from}
        max={to || undefined}
        onChange={(event) => set(event.target.value, to)}
      />
      <span className="text-sm text-muted-foreground">–</span>
      <Input
        type="date"
        aria-label={format(messages.filterTo, named)}
        className="w-full sm:w-36"
        value={to}
        min={from || undefined}
        onChange={(event) => set(from, event.target.value)}
      />
    </div>
  )
}
