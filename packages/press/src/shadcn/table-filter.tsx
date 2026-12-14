import { useState } from 'react'
import type { Filter } from '../resource.js'
import { Input } from './components/ui/input.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'

const ALL = '__all__'

/**
 * One of a table's filters, loaded by data-table.tsx only for a resource that
 * has some. Its value is the url's: '' is every row, a date range's is
 * 'from..to' with either side empty.
 */
export function TableFilter({ filter, value, onChange }: { filter: Filter; value: string; onChange: (value: string) => void }) {
  if (filter.type === 'text') return <TextFilter label={filter.label} value={value} onChange={onChange} />
  if (filter.type === 'dateRange') return <DateRangeFilter label={filter.label} value={value} onChange={onChange} />

  return (
    <Select
      items={[{ value: ALL, label: `All ${filter.label.toLowerCase()}` }, ...filter.options]}
      value={value || ALL}
      onValueChange={(chosen) => onChange(chosen === ALL || chosen === null ? '' : String(chosen))}
    >
      <SelectTrigger aria-label={filter.label} className="w-full sm:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All {filter.label.toLowerCase()}</SelectItem>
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

function DateRangeFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [from = '', to = ''] = value.split('..')
  const set = (nextFrom: string, nextTo: string) => onChange(nextFrom || nextTo ? `${nextFrom}..${nextTo}` : '')

  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      <Input type="date" aria-label={`${label} from`} className="w-full sm:w-36" value={from} max={to || undefined} onChange={(event) => set(event.target.value, to)} />
      <span className="text-sm text-muted-foreground">–</span>
      <Input type="date" aria-label={`${label} to`} className="w-full sm:w-36" value={to} min={from || undefined} onChange={(event) => set(from, event.target.value)} />
    </div>
  )
}
