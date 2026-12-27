'use client'

import { useRef, useState } from 'react'

const SAMPLE = [
  { name: 'Waxed backpack', sku: 'BAG-002', category: 'Bags', price: 12.75, stock: 9, status: 'active' },
  { name: 'Canvas tote', sku: 'BAG-001', category: 'Bags', price: 32, stock: 57, status: 'active' },
  { name: 'Enamel mug', sku: 'KIT-004', category: 'Kitchen', price: 14.5, stock: 120, status: 'archived' },
  { name: 'Linen apron', sku: 'KIT-003', category: 'Kitchen', price: 38, stock: 45, status: 'active' },
  { name: 'Cast iron pan', sku: 'KIT-002', category: 'Kitchen', price: 72, stock: 0, status: 'active' },
  { name: 'Cable tray', sku: 'DSK-003', category: 'Desks', price: 29, stock: 88, status: 'active' },
  { name: 'Oak standing desk', sku: 'DSK-001', category: 'Desks', price: 749, stock: 6, status: 'active' },
  { name: 'Brass wall light', sku: 'LMP-004', category: 'Lighting', price: 119, stock: 0, status: 'draft' },
]

type Row = (typeof SAMPLE)[number]
type Column = keyof Row

const COLUMNS: { key: Column; label: string; sorts?: true }[] = [
  { key: 'name', label: 'Name', sorts: true },
  { key: 'sku', label: 'SKU' },
  { key: 'category', label: 'Category' },
  { key: 'price', label: 'Price', sorts: true },
  { key: 'stock', label: 'Stock', sorts: true },
  { key: 'status', label: 'Status' },
]

// The template's src/admin/resources/products.ts, shortened. A line with an id can be taken out.
const LINES: [text: string, id?: string][] = [
  ['export const products = defineResource<Product>()({'],
  ["  name: 'products',"],
  ["  key: 'id',"],
  ['  source: tableSource(table),'],
  ['  table: (col) => ['],
  ["    col.text('name').searchable().sortable(),"],
  ["    col.text('sku').label('SKU'),", 'sku'],
  ["    col.relation('categoryId', 'categories'),", 'category'],
  ["    col.money('price').sortable(),", 'price'],
  ["    col.text('stock').sortable(),", 'stock'],
  ["    col.badge('status'),", 'status'],
  ['  ],'],
  ["  filters: ['status'],", 'filters'],
  ['  bulkActions: [publish, archive],', 'bulk'],
  ['  export: true,', 'export'],
  ['  form,', 'form'],
  ['})'],
]

const CATEGORIES = ['Bags', 'Desks', 'Kitchen', 'Lighting']

const money = (n: number) => `$${n.toFixed(2)}`

// The same file's schema, shortened, and what each rule asks of what was typed.
const SCHEMA: [text: string, field?: Field][] = [
  ['const form = z.object({'],
  ["  name: z.string().min(2, 'At least two characters'),", 'name'],
  ["  sku: z.string().regex(/^[A-Z]{3}-\\d{3}$/, 'Like ABC-123'),", 'sku'],
  ['  categoryId: z.number().int(),'],
  ["  price: z.number().positive('More than zero'),", 'price'],
  ["  stock: z.number().int().min(0, 'Not below zero'),", 'stock'],
  ['})'],
  [''],
  ['export const products = defineResource<Product>()({'],
  ['  form,'],
  ['  fields: {'],
  ["    sku: { label: 'SKU' },"],
  ["    categoryId: { relation: 'categories' },"],
  ['  },'],
  ['})'],
]

type Field = 'name' | 'sku' | 'price' | 'stock'

const RULES: Record<Field, [(typed: string) => boolean, string]> = {
  name: [(typed) => typed.length >= 2, 'At least two characters'],
  sku: [(typed) => /^[A-Z]{3}-\d{3}$/.test(typed), 'Like ABC-123'],
  price: [(typed) => Number(typed) > 0, 'More than zero'],
  stock: [(typed) => typed !== '' && Number(typed) >= 0, 'Not below zero'],
}

/** A resource, and the screen it makes. Taking a line out takes its part of the screen with it. */
export function Resource() {
  const [all, setAll] = useState<Row[]>(SAMPLE)
  /** The row in the form: one of the list's, or a new one. */
  const [open, setOpen] = useState<Row | 'new' | null>(null)
  const [asked, setAsked] = useState<{ row: Row; sure: boolean } | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [refused, setRefused] = useState<Partial<Record<Field, string>>>({})
  const [out, setOut] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState<{ key: Column; down: boolean } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const has = (id: string) => !out.includes(id)
  const columns = COLUMNS.filter((column) => has(column.key))

  const rows = all.filter(
    (row) =>
      row.name.toLowerCase().includes(search.toLowerCase()) && (!has('filters') || !status || row.status === status),
  )

  if (sort && has(sort.key)) {
    rows.sort((a, b) => (a[sort.key] < b[sort.key] ? -1 : a[sort.key] > b[sort.key] ? 1 : 0) * (sort.down ? -1 : 1))
  }

  const chosen = has('bulk') ? picked : []
  const form = open && has('form')
  const old = form && open !== 'new' ? open : undefined

  const mark = (to: string) => {
    setAll(all.map((row) => (chosen.includes(row.sku) ? { ...row, status: to } : row)))
    setPicked([])
  }

  const save = (data: FormData) => {
    const text = (name: string) => String(data.get(name)).trim()
    const wrong: typeof refused = {}

    for (const name of Object.keys(RULES) as Field[]) if (!RULES[name][0](text(name))) wrong[name] = RULES[name][1]
    if (all.some((row) => row !== old && row.sku === text('sku'))) wrong.sku = 'Another product has it'

    setRefused(wrong)
    if (Object.keys(wrong).length) return

    const row: Row = {
      name: text('name'),
      sku: text('sku'),
      category: text('category'),
      price: Number(text('price')),
      stock: Number(text('stock')),
      status: old?.status ?? 'draft',
    }

    setOpen(null)
    setPicked([])

    if (old) return setAll(all.map((each) => (each === old ? row : each)))

    setAll([row, ...all])
    // The new row is at the top, whatever the list was showing.
    setSearch('')
    setStatus('')
    setSort(null)
  }

  const field = (name: Field, label: string, input: React.ComponentProps<'input'>) => (
    <label className={name === 'name' ? 'full' : undefined}>
      {label}
      <input name={name} defaultValue={old?.[name]} aria-invalid={!!refused[name]} {...input} />
      <span role="alert">{refused[name]}</span>
    </label>
  )

  const download = () => {
    const cell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`
    const lines = [columns.map((column) => column.label), ...rows.map((row) => columns.map(({ key }) => row[key]))]
    const link = document.createElement('a')

    link.href = URL.createObjectURL(
      new Blob([lines.map((line) => line.map(cell).join(',')).join('\n')], { type: 'text/csv' }),
    )
    link.download = 'products.csv'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div className="resource">
      <div className="file">
        <p>src/admin/resources/products.ts</p>
        <pre>
          {form
            ? SCHEMA.map(([text, name], i) => (
                <span key={i} className={name && refused[name] === RULES[name][1] ? 'refused' : undefined}>
                  {text}
                </span>
              ))
            : LINES.map(([text, id], i) =>
                id ? (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={has(id)}
                    onClick={() => setOut(has(id) ? [...out, id] : out.filter((one) => one !== id))}
                  >
                    {text}
                  </button>
                ) : (
                  <span key={i}>{text}</span>
                ),
              )}
        </pre>
      </div>

      <div className="app" role="group" aria-label="The products screen this file makes">
        <div className="app-head">
          <div>
            <h3>Products</h3>
            <p>{all.length} products</p>
          </div>
          {has('form') && (
            <button
              type="button"
              className="new"
              onClick={() => {
                setOpen(open ? null : 'new')
                setRefused({})
              }}
            >
              {open ? 'Back to the list' : 'New product'}
            </button>
          )}
        </div>
        {form ? (
          <form
            className="app-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              save(new FormData(event.currentTarget))
            }}
          >
            {field('name', 'Name', { maxLength: 40, autoFocus: true, placeholder: 'Desk lamp' })}
            <label>
              Category
              <select name="category" defaultValue={old?.category}>
                {CATEGORIES.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
              <span />
            </label>
            {field('sku', 'SKU', { maxLength: 7, placeholder: 'LMP-005' })}
            {field('price', 'Price', { type: 'number', step: '0.01', placeholder: '49.00' })}
            {field('stock', 'Stock', { type: 'number', step: '1', placeholder: '10' })}
            <button className="new">{old ? 'Save changes' : 'Create product'}</button>
          </form>
        ) : (
          <>
            <div className="app-tools">
              <input
                type="search"
                aria-label="Search products"
                placeholder="Search products…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {has('filters') && (
                <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
                  <option value="">All status</option>
                  <option>draft</option>
                  <option>active</option>
                  <option>archived</option>
                </select>
              )}
              {has('export') && (
                <button type="button" className="export" onClick={download}>
                  Export
                </button>
              )}
            </div>
            <div className="app-table">
              <table>
                <thead>
                  <tr>
                    {has('bulk') && <th aria-label="Selected" />}
                    {columns.map(({ key, label, sorts }) => (
                      <th key={key} scope="col">
                        {sorts ? (
                          <button type="button" onClick={() => setSort({ key, down: sort?.key === key && !sort.down })}>
                            {label} {sort?.key === key ? (sort.down ? '↓' : '↑') : '↕'}
                          </button>
                        ) : (
                          label
                        )}
                      </th>
                    ))}
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.sku} data-picked={chosen.includes(row.sku) || undefined}>
                      {has('bulk') && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.name}`}
                            checked={picked.includes(row.sku)}
                            onChange={(event) =>
                              setPicked(
                                event.target.checked ? [...picked, row.sku] : picked.filter((sku) => sku !== row.sku),
                              )
                            }
                          />
                        </td>
                      )}
                      {columns.map(({ key }) => (
                        <td key={key}>
                          {key === 'price' ? (
                            money(row.price)
                          ) : key === 'status' ? (
                            <span className="badge">{row.status}</span>
                          ) : (
                            row[key]
                          )}
                        </td>
                      ))}
                      <td className="more">
                        <button
                          type="button"
                          aria-label={`Actions for ${row.name}`}
                          aria-haspopup="true"
                          onClick={(event) => {
                            const { bottom, right } = event.currentTarget.getBoundingClientRect()

                            setAsked({ row, sure: false })
                            menu.current!.style.top = `${bottom + scrollY + 4}px`
                            menu.current!.style.left = `${right}px`
                            menu.current!.showPopover()
                          }}
                        >
                          ⋯
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <p className="none">No products match.</p>}
            </div>
            <p className="app-foot">
              {chosen.length > 0 ? (
                <>
                  {chosen.length} selected{' '}
                  <button type="button" className="export" onClick={() => mark('active')}>
                    Publish
                  </button>{' '}
                  <button type="button" className="export" onClick={() => mark('archived')}>
                    Archive
                  </button>
                </>
              ) : (
                `${rows.length} shown`
              )}
            </p>
          </>
        )}
      </div>

      {/* Over the page rather than in the table, which would cut it off. */}
      <div ref={menu} popover="auto" className="menu">
        {asked && (
          <>
            {has('form') && (
              <button
                type="button"
                onClick={() => {
                  menu.current!.hidePopover()
                  setRefused({})
                  setOpen(asked.row)
                }}
              >
                Edit
              </button>
            )}
            <button
              type="button"
              className="delete"
              onClick={() => {
                if (!asked.sure) return setAsked({ ...asked, sure: true })

                menu.current!.hidePopover()
                setAll(all.filter((row) => row !== asked.row))
                setPicked(picked.filter((sku) => sku !== asked.row.sku))
              }}
            >
              {asked.sure ? `Yes, delete ${asked.row.name}` : 'Delete'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
