import type { Filter } from '../resource.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'

const ALL = '__all__'

/** One of a table's filters, loaded by data-table.tsx only for a resource that has some. '' is every row. */
export function TableFilter({ filter, value, onChange }: { filter: Filter; value: string; onChange: (value: string) => void }) {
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
