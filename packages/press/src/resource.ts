/**
 * A resource, described once: what its table shows, what its form takes, and
 * where its rows come from. The panel renders every page from this - nothing
 * per resource is written as a page.
 *
 * The form is a schema, not a list of widgets: the same object validates the
 * save on the server and is read for the fields it has, so a field cannot be
 * on the form and missing from the check, or the other way round. Any
 * Standard Schema validates; one that also describes itself as JSON Schema
 * (Standard JSON Schema - zod 4.2+, and others as they add it) gives its
 * fields too, and any other says them in `fields`.
 */
import type { FlashKind } from '@rsc-kit/core/flash'
import type { ComponentType, ReactNode } from 'react'
import { issuesToErrors } from '@rsc-kit/core/standardSchema'
import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'
import { accepts, admitsNothing, IMAGE_TYPES } from '@rsc-kit/core/file-type'
import { sizeOf } from './uploads.js'
import { isBlueprint } from './forms/brand.js'
import { english, format, singularOf } from './admin/messages.js'
import { claiming, isToken, keyIn, refusalOf } from './uploading.js'
import { flat, nest, pairsOf, readerOf, valuesFrom } from './values.js'
import type { PostedBlock } from './values.js'
export { valuesFrom } from './values.js'
import type { FieldCurrency } from './money.js'
import { decimalsOf, shifted } from './money.js'
import type { UploadScope, UploadSlot, UploadWords } from './uploading.js'
import type { Messages } from './admin/messages.js'
import { dayIn, here, instantOf } from './dates.js'
import type { Condition, Derivation, Facts, Situation } from './conditions.js'
import { fieldsRead, holds, inBlock, renamed, resolved, settle, slugify } from './conditions.js'
import type { BlueprintParts } from './forms/brand.js'
import type { Storage } from './uploads.js'
import type { ShownOnce } from './shown.js'

/** What the form validates with: any Standard Schema - zod, valibot, arktype, effect. */
export type FormSchema = StandardSchemaV1<any, Record<string, unknown>>

/** What a schema's save hands the data source. */
export type ValuesOf<Schema extends FormSchema> = NonNullable<Schema['~standard']['types']>['output']

export type Format = 'text' | 'money' | 'badge' | 'boolean' | 'date' | 'datetime' | 'color' | 'image' | 'relation'

export interface Column {
  key: string
  label: string
  format: Format
  sortable: boolean
  searchable: boolean
  /** Shown until the visitor hides it from the Columns menu. */
  visible: boolean
  /** Draws the cell instead of the format. Runs on the server, so it may be async and read anything. */
  cell?: (value: any, row: any) => ReactNode | Promise<ReactNode>
  /** For a relation column: the resource whose row the value names, shown by its title. */
  relation?: string
  /** The locale a money or date column is written in: the resource's, else 'en'. */
  locale?: string
  /** A money column's ISO 4217 currency, or the row's: 'USD' unless said. */
  currency?: string | ((row: any) => string)
  /** A money column holding its currency's smallest unit: 1999 is 19.99 in dollars, 1999 in yen. */
  minorUnits?: boolean
}

/** A column, chained: text('name').searchable().sortable(). */
export class ColumnBuilder<Row = any> {
  readonly #column: Column

  constructor(column: Column) {
    this.#column = column
  }

  sortable(): this {
    this.#column.sortable = true
    return this
  }

  searchable(): this {
    this.#column.searchable = true
    return this
  }

  label(label: string): this {
    this.#column.label = label
    return this
  }

  /** In the Columns menu, unticked until the visitor shows it. */
  hidden(): this {
    this.#column.visible = false
    return this
  }

  /** The locale its money or date is written in: .locale('de-DE'). The resource's locale, else 'en'. */
  locale(locale: string): this {
    this.#column.locale = locale
    return this
  }

  /**
   * A money column's currency, as ISO 4217: .currency('EUR'), or the row's
   * own, .currency((row) => row.currency). 'USD' unless said.
   */
  currency(currency: string | ((row: Row) => string)): this {
    this.#column.currency = currency
    return this
  }

  /**
   * The money is stored in its currency's smallest unit, as Stripe keeps it:
   * 1999 is shown, sorted and exported as 19.99 in dollars, and as 1999 in
   * yen, which has no smaller one.
   */
  minorUnits(): this {
    this.#column.minorUnits = true
    return this
  }

  /** Draw the cell yourself: .cell((value, row) => <Avatar src={row.photo} />). */
  cell(render: NonNullable<Column['cell']>): this {
    this.#column.cell = render
    return this
  }

  build(): Column {
    return { ...this.#column }
  }
}

/** The currency of a money cell: the column's, or the one its row says. */
export function currencyOf(column: Column, row: unknown): string | undefined {
  return typeof column.currency === 'function' ? column.currency(row) : column.currency
}

/** A cell's value as it is shown, sorted and exported: money kept in minor units, in major ones. */
export function amountOf(column: Column, value: unknown, row: unknown): unknown {
  if (!column.minorUnits || value === null || value === undefined || value === '') return value

  return shifted(String(value), -(decimalsOf(currencyOf(column, row) ?? 'USD') ?? 2))
}

/** The column helpers, typed to the row so a misspelt key fails the typecheck. */
export interface Columns<Row> {
  text(key: keyof Row & string): ColumnBuilder
  money(key: keyof Row & string): ColumnBuilder<Row>
  badge(key: keyof Row & string): ColumnBuilder
  boolean(key: keyof Row & string): ColumnBuilder
  /** The day. */
  date(key: keyof Row & string): ColumnBuilder
  /** The day and the time, in the panel's time zone. */
  datetime(key: keyof Row & string): ColumnBuilder
  /** A swatch of the color beside its value: '#1d4ed8'. */
  color(key: keyof Row & string): ColumnBuilder
  /** The picture at the url it holds, small; the first of an array of them. */
  image(key: keyof Row & string): ColumnBuilder
  /**
   * A belongsTo: the value is another resource's key, shown as that row's
   * title - col.relation('categoryId', 'categories') shows "Lighting", not 3.
   */
  relation(key: keyof Row & string, resource: string): ColumnBuilder
}

function columns<Row>(): Columns<Row> {
  const make = (format: Format) => (key: string) =>
    new ColumnBuilder({ key, label: humanize(key), format, sortable: false, searchable: false, visible: true })

  return {
    text: make('text'),
    money: make('money'),
    badge: make('badge'),
    boolean: make('boolean'),
    date: make('date'),
    datetime: make('datetime'),
    color: make('color'),
    image: make('image'),
    relation: (key, resource) =>
      new ColumnBuilder({
        key,
        label: humanize(key.replace(/_?[iI]d$/, '')),
        format: 'relation',
        relation: resource,
        sortable: false,
        searchable: false,
        visible: true,
      }),
  }
}

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'checkboxes'
  | 'toggle'
  | 'email'
  | 'tel'
  | 'date'
  | 'datetime'
  | 'time'
  | 'color'
  | 'blocks'
  | 'list'
  | 'file'
  | 'image'
  | 'custom'
  | 'secret'
  | 'money'
  | 'keyvalue'
  | 'lines'

/**
 * What a custom field's component is given. Its value is any JSON - an
 * object, a list - and whatever it hands to onChange is what the form posts.
 */
export interface CustomFieldProps<Value = unknown, Data = unknown> {
  /** What the record holds, or what the editor last chose. Undefined on a new record. */
  value: Value | undefined
  /** Change the value. The form posts the last one, as JSON. */
  onChange: (value: Value) => void
  /** The field's name, as the form posts it. */
  name: string
  /**
   * The field's label. Press already shows it above the component, so the
   * component should not show it again: it is here for an `aria-label`.
   */
  label: string
  required: boolean
  /** The server's refusal of the value, or one of its parts. */
  error: string | undefined
  /** True while the form is saving. */
  disabled: boolean
  /**
   * The key of the record being edited, as its url has it; null on a new
   * record, and on a form that is not a resource's.
   */
  record: string | null
  /**
   * What the form is about, where it says: a row action's describe, for the
   * row it runs on - the message a reply answers. Null elsewhere.
   */
  about: string | null
  /** What the field's `data` answered on the server: rates, plans, a count. Undefined where it says none. */
  data: Data
  /**
   * Uploads a file to the field's `storage` and answers the url to put in the
   * value: straight to the bucket where the storage has `presign`, through
   * the server where it has `put`. Rejects with a message to show. The file
   * is kept at once - the form may never be saved - so a sweep for urls no
   * record names is the app's.
   */
  upload: (file: File) => Promise<{ url: string }>
  /**
   * The rest of the form as the visitor fills it in - for a preview, a
   * count, a figure worked out from other fields. Read as the save reads
   * them: a number as a number, a toggle as true or false, a list as its
   * rows, a field hidden by its condition left out. Nothing is checked yet,
   * so any may be missing. What must be right is worked out again on save.
   */
  values: Record<string, unknown>
}

/**
 * A heading over some of a form's fields: Details, Pricing, SEO. Layout only -
 * validation, saving and permissions are the same with or without them.
 */
export interface FormSection {
  title: string
  /** Under the heading. */
  description?: string
  /** The fields it holds, in the order drawn. A field named nowhere goes in a last section with no heading. */
  fields: string[]
  /**
   * Two puts short fields side by side; a textarea, blocks or file field still
   * takes the whole row. 1 keeps one to a row. Left out, a panel's form pairs
   * them where the section is wide enough, and a blueprint's own does not.
   */
  columns?: 1 | 2
  /** In a narrower column beside the rest where the window has room, under it where not: a status, who it belongs to. Not in a form in steps. */
  aside?: boolean
  /** Closed until opened - for fields rarely touched. It opens itself when one of its fields is refused. */
  collapsed?: boolean
}

/**
 * A create form one section at a time. `true` checks each step in the
 * browser, then on the server with nothing saved, before the next is shown;
 * `{ server: false }` leaves the server's checks to the last step's submit.
 */
export type StepsOption = boolean | { server: boolean }

/**
 * Which fields are checked with the server as they are left, before the form
 * is sent: every one, or those named - the email only the server can say is
 * taken, not the name beside it. Off unless said.
 */
export type PrecognitiveOption = boolean | string[]

/**
 * What the browser checks a form's values against before anything is sent:
 * the schema's own JSON Schema, cut to the fields the browser reads as the
 * server does and with nothing marked required - the browser's required
 * attribute says that, knowing what a condition hides and what an edit keeps.
 */
export interface BrowserChecks {
  /** An edit's form: a write-only field left empty keeps what it had, and is not checked. */
  editing: boolean
  schema: { type: 'object'; properties: Record<string, unknown>; $defs?: unknown; definitions?: unknown }
}

/**
 * Sections as a definition said them, checked: each with a title and its
 * fields, a field in one section only. And steps, which are sections - a
 * form in steps needs them.
 */
export function sectionsChecked(
  owner: string,
  sections: FormSection[] | undefined,
  steps: StepsOption | undefined,
): FormSection[] {
  const given = sections ?? []
  const sectioned = given.flatMap((section) => (Array.isArray(section?.fields) ? section.fields : []))

  for (const section of given) {
    if (typeof section?.title !== 'string' || section.title === '')
      throw new Error(`${owner}: every section has a title`)
    if (!Array.isArray(section.fields) || section.fields.length === 0)
      throw new Error(`${owner}: the section ${section.title} names no fields`)
    if (section.columns !== undefined && section.columns !== 1 && section.columns !== 2)
      throw new Error(`${owner}: the section ${section.title}'s columns is 1 or 2`)
    if (section.aside !== undefined && typeof section.aside !== 'boolean')
      throw new Error(`${owner}: the section ${section.title}'s aside is true or false`)
  }

  for (const [index, name] of sectioned.entries()) {
    if (sectioned.indexOf(name) !== index) throw new Error(`${owner}: the field ${name} is in two sections`)
  }

  if (
    steps !== undefined &&
    typeof steps !== 'boolean' &&
    !(
      typeof steps === 'object' &&
      steps !== null &&
      Object.keys(steps).every((key) => key === 'server') &&
      typeof steps.server === 'boolean'
    )
  ) {
    throw new Error(`${owner}: steps is true, false or { server: false }`)
  }
  if (steps && given.length === 0) throw new Error(`${owner}: steps are its sections, and it has none`)
  if (given.length > 0 && given.every((section) => section.aside))
    throw new Error(`${owner}: every section is aside, and there is none for them to be beside`)

  return given
}

/** A precognitive option as a definition said it, checked: true, false, or a list of field names. */
export function precognitiveChecked(owner: string, given: PrecognitiveOption | undefined): PrecognitiveOption {
  if (given === undefined) return false
  if (typeof given === 'boolean') return given
  if (!Array.isArray(given) || !given.every((name) => typeof name === 'string' && name !== '')) {
    throw new Error(`${owner}: precognitive is true, false or a list of field names`)
  }

  return [...given]
}

/** A kind of block a blocks field offers, as the form needs it: plain data. */
export interface BlockSpec {
  name: string
  label: string
  fields: Field[]
  /** What one just added starts with: its schema's defaults. Set by press as the form is drawn. */
  start?: Record<string, unknown>
}

/** One choice of a select: what is saved, and what the visitor reads. */
export interface Option {
  value: string
  label: string
  /** Under the label in the open list, in small print: what choosing it means. */
  description?: string
  /** The heading it is listed under, 'Customers', in the list and in a checkboxes field. */
  group?: string
  /**
   * Offered only while this holds: { when: 'country', is: 'de' }. The browser
   * leaves it out of the list, and a save that picks it anyway is refused.
   */
  visible?: Condition
}

/** The object a field is part of, drawn as one heading over its fields. */
export interface FieldGroup {
  /** The object's name in the schema; its fields are named under it, `address.city`. */
  name: string
  label: string
  description?: string
  /** The object may be absent: with nothing filled in, it is. */
  optional?: boolean
  /** The schema takes null for it, which is what emptying it saves. */
  nullable?: boolean
}

/** What the form renders. Plain data: it crosses to the client component. */
export interface Field {
  name: string
  label: string
  type: FieldType
  required: boolean
  /** Set by press on a field that is part of an object: z.object({ address: z.object({ city }) }). */
  group?: FieldGroup
  options?: Option[]
  /**
   * A belongsTo: the options are another resource's rows, its key saved and
   * its title shown, read when the form is drawn and scoped to the tenant.
   */
  relation?: string
  /**
   * A relation's rows narrowed by the form's other fields, column to field:
   * { country_id: 'country' } offers the cities of the country picked.
   */
  where?: Record<string, string>
  /**
   * A relation's rows held to a fixed value, column to value:
   * { status: 'active' } offers the active ones. What a record already holds
   * stays offered, and saves, after its row stops matching.
   */
  only?: Record<string, string>
  /** An action's relation whose `only` is a function of the row: its rows are asked for as the sheet opens. Set by press. */
  ofRow?: true
  /** A select whose schema wants a number: its value is converted, as a number field's is. */
  numeric?: boolean
  /**
   * A select that holds several values: the schema's array of an enum, or an
   * array a relation's rows fill. Its value is the array of what is picked,
   * empty when nothing is.
   */
  multiple?: boolean
  /** Help under the control. */
  description?: string
  /**
   * What the browser checks before a submit, from the schema: the native
   * constraints, so a mistake is caught without a round trip and without the
   * schema in the browser. A courtesy only - the server validates every save.
   */
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  /** Whole-value, as the pattern attribute matches. */
  pattern?: string
  /**
   * What the browser says of a value its pattern refuses: 'Nine digits, like
   * 123456789.' A schema's own message stays on the server, so without this
   * the visitor is told only that the format is wrong.
   */
  patternMessage?: string
  /** What an empty control shows: an example, 'SUMMER25'. Not a label, which stays when something is typed. */
  placeholder?: string
  /**
   * Written before or after what is typed, inside the control: 'https://',
   * '.example.com', 'kg'. Shown only - it is not part of what is saved. On a
   * text, email, tel or number field.
   */
  prefix?: string
  suffix?: string
  step?: number | 'any'
  /**
   * A blocks field's kinds of block. Its value is a list of { type, data },
   * each block's data checked by its own schema; in a form, block i's field
   * is named `name.i.field`, which is also where its errors are.
   */
  blocks?: BlockSpec[]
  /**
   * A file or image field's types, as the accept attribute says them:
   * `image/*`, `application/pdf`, `.csv`. Checked by the browser when the
   * file is chosen and by the server when it arrives.
   */
  accept?: string
  /** A file or image field's largest file, in bytes. */
  maxSize?: number
  /** Set by press on a file or image field whose storage has `presign`: the browser sends the file there as it is chosen. */
  direct?: boolean
  /** A file or image field whose control also takes an address, which the server fetches the file from. */
  fromUrl?: boolean
  /** The schema allows null: a field that is emptied saves null, so the source clears it. */
  nullable?: boolean
  /**
   * Shown only while the condition holds: { when: 'type', is: 'business' }.
   * Hidden, it is not sent, not checked by the browser, and dropped by the
   * server if a post sends it anyway. Required means required when shown.
   */
  visible?: Condition
  /**
   * Shown, but not to be changed, while the condition holds. Not sent, as a
   * disabled control is not; an edit keeps what the record has, and the
   * server drops what a post sends for it anyway.
   */
  disabled?: Condition
  /** On an edit's form, whether a disabled field reads as what the record has to the others' conditions. */
  keeps?: boolean
  /**
   * Required only while the condition holds, checked by the browser as it
   * changes and by the server on save. `required` stays false: it is the
   * field's required always.
   */
  requiredWhen?: Condition
  /** Filled from another field while that is typed, until edited by hand: { field: 'title' } for a slug. */
  from?: Derivation
  /**
   * Taken by a save and never handed on: a password, a token. JSON Schema's
   * own word for it. A plugin told of the change is not told this field.
   */
  writeOnly?: boolean
  /**
   * A secret field on an edit: whether the record holds a value. The value
   * itself never reaches the form - this is all the browser is told. Set by
   * press; absent on a create.
   */
  stored?: boolean
  /** A secret field on an edit whose schema refuses an empty one: replaced, never cleared. Set by press. */
  kept?: boolean
  /**
   * In a list's rows, a select whose value one row picked is not offered to
   * the others, and a save with two the same is refused.
   */
  unique?: boolean
  /**
   * A relation's rows, asked from the browser: as the fields a `where`
   * follows change, and as the visitor searches a relation with `more`. Set
   * by the panel; the options it is drawn with are the ones for the values
   * the form starts with.
   */
  fetchChoices?: FetchChoices
  /** A relation with more rows than its options: a control searches the rest through fetchChoices. Set by the panel. */
  more?: boolean
  /**
   * A relation to a resource with quickCreate, for a visitor who may create
   * there: a + beside the select opens that resource's create form in a
   * sheet, and the record it saves is picked. Set by the panel.
   */
  quick?: QuickCreate
  /**
   * A date or date and time field's zone: the server's, from `TZ`, UTC when
   * unset. What is typed is read in it and what is saved shown in it. Set by press.
   */
  zone?: string
  /**
   * A custom field's control: a "use client" component, which crosses to
   * the browser as a reference, as any client component does.
   */
  component?: ComponentType<CustomFieldProps<any, any>>
  /** What a custom field's `data` answered, for its component. Set by press as the form is drawn. */
  data?: unknown
  /**
   * A custom field that needs the screen - a page editor. The form shows it
   * with a button that opens it over the whole window; closing it keeps
   * what was done, for the form's save.
   */
  layout?: 'full'
  /**
   * What tells a list's rows apart: a property of each, never drawn. A row
   * the record had is saved with it, and a new one without.
   */
  rowKey?: string
  /** How many rows a list wants when it is required, its `.min()`: one with none opens with these. */
  rows?: number
  /** What one row of a list, lines or keyvalue field is called: 'Price' for 'Prices', which is guessed from the label. */
  singular?: string
  /**
   * A money field's currency: a code, or the form's field that holds one -
   * { field: 'currency' }. Read as the visitor changes it. In a list's rows
   * or a block, `field` is one beside it, and { form: 'currency' } is one of
   * the form the list is in: every line of an invoice in the invoice's.
   */
  currency?: FieldCurrency
  /**
   * A money field kept in the currency's smallest unit: 12.34 is typed and
   * 1234 saved. The schema, its limits too, is of what is saved.
   */
  minorUnits?: boolean
}

/**
 * A resource's create form as a sheet draws it, from its list page or a
 * relation's +. Nothing in it uploads: no file or image.
 */
export interface QuickCreate {
  /** New category. */
  title: string
  /** Under the title: a row action's describe, for its row. */
  description?: string
  /** Create category. */
  submit: string
  /** An action that cannot be undone: its button says so. */
  destructive?: boolean
  fields: Field[]
  /** What the form starts with: the schema's defaults. */
  start?: Record<string, unknown>
  /**
   * Saves the record. From a relation it answers { data: { value, label } },
   * the option to pick; from the list page it refreshes the table.
   */
  action: (form: FormData) => Promise<unknown>
  /** What the browser checks before the sheet's form is sent - see BrowserChecks. */
  checks?: BrowserChecks
  /** Above the buttons, asked for as the sheet opens and as its form changes - see FormSummary. */
  summary?: SummaryOf
}

/**
 * A filter above the table, as the theme draws it:
 *
 *   select     one of a list: an enum field's values, or - with relation - a
 *              related resource's rows by title. The source is told the value.
 *   text       a free-text match on one column, told as contains[key].
 *   dateRange  a from and a to, either open, told as between[key].
 */
/** A relation's rows as choices, and whether there are more that a search would find. */
export interface OfferedChoices {
  options: Option[]
  more: boolean
}

/** What a control asks a relation's rows with. */
export interface ChoicesAsked {
  /** What the visitor typed, or ''. */
  q: string
  /** The values of the fields a narrowed relation follows, in `where`'s order. */
  values: string[]
  /** Ids to offer whatever the search: what the control already holds and cannot name. */
  picked: string[]
  /** The row an action's sheet was opened from, for a relation whose `only` is a function of it. */
  row?: string
}

export type FetchChoices = (asked: ChoicesAsked) => Promise<{ data?: OfferedChoices }>

export type Filter =
  | {
      key: string
      label: string
      type: 'select'
      options: Option[]
      relation?: string
      /** A relation with more rows than its options: searched through fetchChoices. */
      more?: boolean
      fetchChoices?: FetchChoices
    }
  | { key: string; label: string; type: 'text' }
  | { key: string; label: string; type: 'dateRange' }

/** A filter as a resource declares one beyond an enum field's name. */
export interface FilterDefinition<Row> {
  key: keyof Row & string
  /** 'select' is an enum field's values; 'relation' a related resource's rows, from the field's relation unless said. */
  type: 'select' | 'relation' | 'text' | 'dateRange'
  label?: string
  /** For a relation filter whose field does not name its resource. */
  relation?: string
  /** What a select offers, in place of an enum field's values: a log has no form to read them from. */
  options?: (string | Option)[]
}

export interface ListQuery {
  q?: string
  sort?: string
  dir: 'asc' | 'desc'
  page: number
  /**
   * The cursor a source that pages by cursor answered as next or prev, from
   * the url's ?cursor=; absent for the first page. Such a source reads this
   * and not page.
   */
  cursor?: string
  /**
   * Null asks for every row: a resource whose table works in the browser
   * (mode: 'client') is loaded whole, and searched, sorted and paged there.
   */
  perPage: number | null
  /** Only the resource's declared select and relation filters, each with a value: equal to it. */
  filters: Record<string, string>
  /** Its text filters with a value: the column contains it, in any case. */
  contains?: Record<string, string>
  /**
   * Its date range filters with a value: the column's day is on or after
   * from and on or before to, each YYYY-MM-DD, either left out for open.
   */
  between?: Record<string, { from?: string; to?: string }>
  /** The columns marked searchable: what q is matched against. */
  searchable: string[]
}

/** Whoever's records these are, in a panel with tenants. */
export interface Tenant {
  id: string
  name: string
  /** A second line under the name in the switcher: a plan, a role. */
  description?: string
  /** An image url for the switcher. Without one the first letter is shown. */
  avatar?: string
}

/** What every call to a data source is told besides its arguments. */
export interface SourceContext {
  /** The tenant the visitor is working in, or null in a panel without tenants. */
  tenant: Tenant | null
  /** The panel's `timeZone` for this visitor, or the server's: whose days a date range's are. See daysIn(). */
  timeZone?: string
  /**
   * On the update of a resource with a `version`: what that column held in
   * the record the save was checked against, as find answered it. An update
   * that writes only where it still holds it, and throws RecordChangedError
   * where no row did, leaves no moment for two saves to both pass.
   */
  version?: unknown
}

/**
 * One page of a list. Counted, { rows, total }, and the table numbers its
 * pages. By cursor, { rows, next, prev } - a keyset
 * query, an API that hands back a cursor - and the table pages with Previous
 * and Next, asking for the cursor it was given. null is no page that way.
 */
export type ListPage<Row> =
  { rows: Row[]; total: number } | { rows: Row[]; next: string | null; prev?: string | null; total?: number }

/**
 * Where a resource's rows live: five functions, and nothing about how. A
 * database (Drizzle, Prisma, SQL), a REST or GraphQL API, a file, memory - the panel calls these and never anything else.
 *
 * In a panel with tenants, a source answers only for context.tenant. find()
 * returning null for another tenant's record is what makes its url a 404.
 */
export interface DataSource<Row, Values> {
  list(query: ListQuery, context: SourceContext): Promise<ListPage<Row>>
  find(id: string, context: SourceContext): Promise<Row | null>
  create(values: Values, context: SourceContext): Promise<Row>
  update(id: string, values: Values, context: SourceContext): Promise<Row>
  delete(id: string, context: SourceContext): Promise<void>
  /**
   * Optional. The rows with these keys, in any order, for a table whose
   * relation column names them: a page of fifty products asks for the dozen
   * categories it shows and not for every category. Without it the panel
   * lists the whole resource, as a form's select always does.
   *
   * It answers what list would: only rows this visitor, in this tenant, could
   * have listed. A key that is not one of those is left out, not an error.
   */
  findMany?(ids: string[], context: SourceContext): Promise<Row[]>
  /**
   * Optional. How many rows the visitor could list, for the dashboard's card.
   * Without it the panel asks list for a page of one and reads its total.
   * null is a source that cannot say, and the card shows a dash.
   */
  count?(context: SourceContext): Promise<number | null>
}

type Extras<Row> = Pick<DataSource<Row, never>, 'findMany' | 'count'>

/**
 * The two calls a source may have, for whatever wraps one to pass on. One it
 * does not have is left out and not stubbed: the panel reads a missing
 * findMany or count as "ask list", and a stub would answer for a source that
 * never said it could.
 */
export function extrasOf<Row>(source: Extras<Row>): Extras<Row> {
  return {
    ...(source.findMany ? { findMany: (ids: string[], context: SourceContext) => source.findMany!(ids, context) } : {}),
    ...(source.count ? { count: (context: SourceContext) => source.count!(context) } : {}),
  }
}

/**
 * The rows a table's relation column shows the titles of: the ones asked for,
 * from a source that can find them, and every row from one that cannot. More
 * rows than were asked for is fine - the caller looks each key up.
 */
export async function relatedRows<Row>(
  source: Pick<DataSource<Row, never>, 'list' | 'findMany'>,
  ids: string[],
  context: SourceContext,
): Promise<Row[]> {
  if (source.findMany) return source.findMany(ids, context)

  return (await source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, context)).rows
}

/** How many rows a source has for this visitor, or null when it cannot say: its count, or the total of a list of one. */
export async function countOf<Row>(
  source: Pick<DataSource<Row, never>, 'list' | 'count'>,
  context: SourceContext,
): Promise<number | null> {
  if (source.count) return source.count(context)

  return (await source.list({ dir: 'asc', page: 1, perPage: 1, filters: {}, searchable: [] }, context)).total ?? null
}

/**
 * A source for a read-only resource: it lists and finds, and saves nothing.
 * Finding is for its row actions, each handed the row it was run on.
 */
export type ListSource<Row> = Pick<DataSource<Row, never>, 'list' | 'find' | 'findMany' | 'count'>

/** A source for a resource whose saves are its blueprint's: it lists, finds and deletes. */
export type ReadSource<Row> = Pick<DataSource<Row, never>, 'list' | 'find' | 'delete' | 'findMany' | 'count'>

/**
 * Where a table's search, filters, sort and paging happen.
 *
 *   'server'  each change is a request; the source is asked for one page.
 *             For a table that grows: orders, users, an API with millions.
 *   'client'  the source is asked once for every row (perPage: null) and the
 *             browser does the rest, with no request per keystroke. For a
 *             table that stays small: categories, settings, team members.
 */
export type TableMode = 'server' | 'client'

/**
 * Something done to the rows ticked in the table: publish, archive, export.
 * `run` is given the rows themselves, each found by the source as the
 * visitor - an id the browser sent that is not theirs never reaches it.
 */
/**
 * Whether the visitor may do something: yes, no, or asked on each request -
 * a role the app reads from its own session, for the tenant being worked in.
 *
 *     can: { delete: ({ tenant }) => roleIn(tenant) === 'owner' }
 */
export type Permission = boolean | ((context: SourceContext) => boolean | Promise<boolean>)

/**
 * A permission about one record: who is asking, and the record it is about.
 *
 *     can: { update: (_, invoice) => invoice.status === 'draft' }
 */
export type RecordPermission<Row = any> = boolean | ((context: SourceContext, row: Row) => boolean | Promise<boolean>)

/** Who may create, edit and delete. A create has no record yet; an edit and a delete are asked about theirs. */
export interface ResourceCan<Row = any> {
  /**
   * Answered with words, it is no, and why: New stays, greyed, with them
   * beside it. For a limit reached, which who is asking does not change:
   *
   *     create: async ({ tenant }) => (await count(tenant)) < 20 || 'You have 20 rates, the most there can be.'
   */
  create?: boolean | ((context: SourceContext) => boolean | string | Promise<boolean | string>)
  update?: RecordPermission<Row>
  delete?: RecordPermission<Row>
}

/**
 * A record's page for a visitor who may not edit it - a viewer, a payment
 * nobody edits, an invoice already sent - where there would be a 404.
 */
export interface RecordView<Row = any> {
  /** What it shows, as the table's columns are said: the table's own, hidden ones too, unless given. */
  show?: (col: Columns<Row>) => ColumnBuilder[]
}

/** What a record's page has under its form or its values, drawn on the server. */
export type RecordContent<Row = any> = (about: {
  record: Row
  tenant: Tenant | null
  /** Whether this visitor has the form above it, or only the values. */
  editing: boolean
}) => ReactNode | Promise<ReactNode>

/** What a form has above its buttons, worked out on the server from what it holds so far. */
export type FormSummary<Row = any> = (about: {
  /**
   * The form's values as the visitor has it now, read as the save reads them
   * and not checked: any may be missing, or be text no schema has refused yet.
   */
  values: Record<string, unknown>
  /** The record being edited, as it is stored; null on a create form. */
  record: Row | null
  tenant: Tenant | null
}) => ReactNode | Promise<ReactNode>

/** A form's summary as the theme draws it. */
export interface SummaryOf {
  /** Of what the form opens with, drawn with the page. Absent in a sheet, which asks as it opens. */
  first?: ReactNode
  /** Of what the form holds now: { data } is what to draw in its place. */
  update: (form: FormData) => Promise<{ data?: ReactNode }>
}

/**
 * Another resource's records that name this one, listed under it: a
 * customer's orders, by their customerId.
 */
export interface RelatedRecords {
  /** The other resource's name. */
  resource: string
  /** Its column that holds this record's key. A resource that pages on the server filters by it, so it is one of its filters. */
  by: string
  /** The heading: the other resource's label unless said. */
  label?: string
  /** How many are shown before "View all": 5 unless said. */
  limit?: number
}

/** Where a save goes: the list, the record's own page, or what a function of the saved row says. */
export type AfterSave<Row = any> = 'list' | 'edit' | ((row: Row, about: { created: boolean }) => string)

/** What a save tells the visitor in place of "Product saved.": the words, or a function of the saved row that answers them, with a kind where it is not good news, or undefined for the usual ones. */
export type SaveMessage<Row = any> =
  string | ((row: Row, about: { created: boolean }) => string | { message: string; kind: FlashKind } | undefined)

/** What a resource's `can` decides, each on its own. */
export type Operation = 'create' | 'update' | 'delete'

/**
 * The most rows one bulk action takes, unless a resource says its own
 * bulkLimit. The ids are whatever was posted, and each one is a find: a table
 * ticks a page of rows, or a small table whole.
 */
export const BULK_LIMIT = 1000

/** What an action's run answers: nothing, the toast's words, or a value shown once. */
export type Ran = void | string | ShownOnce

export interface BulkAction<Row = any> {
  /** Identifies it in the call; 'delete' is the panel's own. */
  name: string
  label: string
  /** Drawn before its label: icon: RotateCw, from lucide-react. */
  icon?: ComponentType<{ className?: string }>
  /** Asked about first, as a delete is. */
  destructive?: boolean
  /** What a destructive one asks under its question, in place of "This cannot be undone.": what is about to go. */
  confirm?: string
  /** What happened to the rows, for the toast: 'published' says "3 products published.", as Delete says "deleted". */
  done?: string
  /** Returns its own words for the toast, or leaves them to `done`; or a showOnce, for what is read once. */
  run: (rows: Row[], context: SourceContext) => Ran | Promise<Ran>
  /** Who may run it: everyone the panel lets in, unless said. Not offered, and refused, where it says no. */
  can?: Permission
  /**
   * Asks the visitor who they are again before it runs - their password, a
   * code or a passkey - unless they said so or signed in within ten minutes.
   * For a panel with auth.
   */
  confirmIdentity?: boolean
}

/** One row's action, in its menu beside Edit and Delete: Pause, Redeploy, Resend. */
export interface RowAction<Row = any, Input = any> {
  /** Identifies it in the call. */
  name: string
  label: string
  /** Drawn before its label: icon: RotateCw, from lucide-react. */
  icon?: ComponentType<{ className?: string }>
  /** Asked about first, as a delete is. An action with input asks with its form instead. */
  destructive?: boolean
  /** What a destructive one asks under its question, in place of "This cannot be undone.": what is about to go. */
  confirm?: string
  /** What happened to the row, for the toast: 'paused' says "Product paused.". */
  done?: string
  /** Offered for this row only where it says yes: Pause on a running one, Resume on a paused one. Asked again when it runs. */
  when?: (row: Row, context: SourceContext) => boolean | Promise<boolean>
  /**
   * What it asks before it runs - a reply's message, a refund's amount - as a
   * schema, the way a resource's form is one. The row's menu opens its form
   * in a sheet, the schema checks what was typed on the server, and run is
   * handed the values; a refusal is shown under its field.
   */
  input?: FormSchema
  /**
   * The input form's fields as the app says them, over what the schema said: a
   * textarea, a label. A relation's `only` may be a function of the row:
   * (invoice) => ({ customerId: invoice.customerId }) offers that customer's.
   */
  fields?: Record<string, RowFieldOverride<Row> | undefined>
  /**
   * Under the sheet's title, for this row: the message being replied to, the
   * order being refunded. A custom field in the form is handed it as `about`.
   * Asked as the table is drawn, for each row the action is offered on.
   */
  describe?: (row: Row, context: SourceContext) => string | Promise<string>
  /** What the form starts with for this row: a refund's amount, the row's own note. Asked as describe is. */
  values?: (row: Row, context: SourceContext) => Partial<Input> | Promise<Partial<Input>>
  /**
   * Returns its own words for the toast, or leaves them to `done`; or a
   * showOnce, for what is read once: a rolled key. Handed the input's values
   * when it has one.
   */
  run(row: Row, context: SourceContext, input: Input): Ran | Promise<Ran>
  /** Who may run it: everyone the panel lets in, unless said. */
  can?: Permission
  /**
   * Asks the visitor who they are again before it runs - their password, a
   * code or a passkey - unless they said so or signed in within ten minutes.
   * For a panel with auth.
   */
  confirmIdentity?: boolean
}

/** The form an action with input asks: its schema's fields, with the app's overrides. */
export function actionFields(action: Pick<RowAction, 'input' | 'fields'>): Field[] {
  return action.input ? fieldsOf(action.input, (action.fields ?? {}) as Overrides) : []
}

/** An action of the whole resource, a button above its table: Sync now, Recount, Invite. */
export interface ResourceAction<Input = any> {
  name: string
  label: string
  /** Drawn before its label: icon: RotateCw, from lucide-react. */
  icon?: ComponentType<{ className?: string }>
  /** Asked about first: Purge, Recount everything. An action with input asks with its form instead. */
  destructive?: boolean
  /** What it asks under its question, in place of "This cannot be undone.": what is about to go. */
  confirm?: string
  /**
   * What it asks before it runs - an address to invite, a month to close - as
   * a schema, as a row action's is. The button opens its form in a sheet, the
   * schema checks what was typed on the server, and run is handed the values;
   * a refusal is shown under its field.
   */
  input?: FormSchema
  /** The input form's fields as the app says them, over what the schema said: a textarea, a label. */
  fields?: Record<string, FieldOverride | undefined>
  /** Under the sheet's title. */
  description?: string
  /** What the form starts with, over the schema's defaults. Asked as the button is drawn. */
  values?: (context: SourceContext) => Partial<Input> | Promise<Partial<Input>>
  /**
   * Returns its own words for the toast, or leaves it to say "<label>: done.";
   * or a showOnce, for what is read once. Handed the input's values when it
   * has one.
   */
  run(context: SourceContext, input: Input): Ran | Promise<Ran>
  can?: Permission
  /**
   * Asks the visitor who they are again before it runs - their password, a
   * code or a passkey - unless they said so or signed in within ten minutes.
   * For a panel with auth.
   */
  confirmIdentity?: boolean
}

/** The table's rows as a CSV file, from the list's own search, filters and sort. */
export interface ResourceExport {
  /** Who may download it: everyone the panel lets in, unless said. */
  can?: Permission
  /** The file's name, without .csv: the resource's name unless said. */
  filename?: string
}

export interface Resource<Row = any, Schema extends FormSchema = FormSchema> {
  name: string
  label: string
  singular: string
  key: keyof Row & string
  title: keyof Row & string
  source: DataSource<Row, ValuesOf<Schema>>
  columns: Column[]
  filters: Filter[]
  schema: Schema
  /** The form's fields, for a create and an edit alike. */
  fields: Field[]
  /** Headings over the form's fields; empty for one plain list. */
  sections: FormSection[]
  /** The create form one section at a time, and whether Next asks the server. */
  steps: StepsOption
  /** The fields checked with the server as they are left. */
  precognitive: PrecognitiveOption
  /** The resources its fields name. */
  relations: string[]
  perPage: number
  mode: TableMode
  /** Listed and searched, never created, edited or deleted from the panel. */
  readOnly: boolean
  /** Who may create, edit and delete - see allows(). */
  can: ResourceCan<Row>
  /** What asks who the visitor is again first - see ResourceDefinition.confirmIdentity. */
  confirmIdentity: Operation[]
  /** The column that changes with every save - see ResourceDefinition.version. */
  version?: string
  /** Null where a record has no page for a visitor who may not edit it. */
  view: { columns: Column[] } | null
  /** Under the form or the values on a record's page - see RecordContent. */
  content?: RecordContent<Row>
  /** Above the form's buttons, as it is filled in - see FormSummary. */
  summary?: FormSummary<Row>
  /** Listed under the record - see RelatedRecords. */
  related: RelatedRecords[]
  /** What a delete asks under its question - see ResourceDefinition.deleteConfirm. */
  deleteConfirm?: string
  bulkActions: BulkAction<Row>[]
  /** The most rows one bulk action, Delete included, is sent at a time. */
  bulkLimit: number
  rowActions: RowAction<Row>[]
  resourceActions: ResourceAction[]
  /** Null where the resource offers no CSV. */
  export: ResourceExport | null
  /** The sidebar's icon: a lucide icon, or any component. */
  icon?: ComponentType<{ className?: string }>
  description?: string
  /** Where a record is seen on the site, or null where it is not - see ResourceDefinition.preview. */
  preview?: (row: Row) => string | null
  /** The fields a Duplicate leaves out; null where the resource offers none. */
  duplicate: { except: string[] } | null
  /** Created in a sheet - see ResourceDefinition.quickCreate. */
  quickCreate: boolean
  /** Where a save goes - see ResourceDefinition.afterSave. */
  afterSave: AfterSave<Row>
  /** What a save says - see ResourceDefinition.saveMessage. */
  saveMessage?: SaveMessage<Row>
  /** The heading it is under in the sidebar. */
  group?: string
  /** Listed in the sidebar and on the dashboard - see ResourceDefinition.nav. */
  nav: boolean
  /** One record and no list: its page is its form - see defineSettings. */
  single?: true
  /** The settings form's button - see SettingsDefinition.submit. */
  submit?: string
  /** The locale its numbers and dates are written in, where a column does not say its own. */
  locale?: string
}

export interface ResourceDefinition<Row, Schema extends FormSchema> {
  /** The url segment: /admin/products. */
  name: string
  label?: string
  singular?: string
  /** The field that identifies a row in the url. */
  key: keyof Row & string
  /** The field an edit page's heading shows. */
  title: keyof Row & string
  source: DataSource<Row, ValuesOf<Schema>>
  table: (col: Columns<Row>) => ColumnBuilder[]
  /**
   * Above the table: an enum field's name is a select of its values, and
   * { key, type } says more - 'relation' a select of a related resource's
   * rows, 'text' a match on one column, 'dateRange' a from and a to, and
   * 'select' with options for a column no form names: a log's level.
   */
  filters?: ((keyof Row & string) | FilterDefinition<Row>)[]
  /** Any Standard Schema of an object: z.object(), v.object(), type({...}). */
  form: Schema
  /**
   * What the schema cannot say: a long string is a textarea, a label, help.
   * The whole list, for a schema that does not describe itself as JSON
   * Schema - a field missing here is then missing from the form.
   */
  fields?: Partial<Record<keyof ValuesOf<Schema> & string, FieldOverride>>
  /**
   * The form's fields under headings, each a card of its own:
   *
   *     sections: [
   *       { title: 'Details', fields: ['name', 'description'] },
   *       { title: 'Pricing', fields: ['price', 'compareAt'], columns: 2 },
   *       { title: 'SEO', fields: ['seoTitle', 'seoDescription'], collapsed: true },
   *     ]
   *
   * A field named in no section is drawn after them, so none is lost.
   */
  sections?: FormSection[]
  /**
   * The create page one section at a time, Next checking each before the
   * next - the fields named in none a last step. Every step's fields are in
   * the one form Create sends. The edit page stays one page of sections;
   * defineSettings, which has only that page, is in steps when it says so.
   * Next asks the server too, saving nothing; `{ server: false }` leaves that
   * to Create, and Next checks in the browser alone.
   */
  steps?: StepsOption
  /**
   * Check fields with the server as they are left - the save's own checks,
   * nothing saved - rather than only when the form is sent. `true` for every
   * field, or the ones only the server can judge:
   *
   *     precognitive: ['email'],   // taken? only the database knows
   *
   * Each check passes the panel's authorize, as a save does.
   */
  precognitive?: PrecognitiveOption
  perPage?: number
  /** Where search, filters, sort and paging happen. 'server' unless said. */
  mode?: TableMode
  /** Listed and searched, never created, edited or deleted from the panel: a log, a feed, a plugin's own records. */
  readOnly?: boolean
  /**
   * Who may create, edit and delete, each on its own: a viewer who may only
   * look, a member who may edit but not delete. Each is true unless said,
   * and a function is asked on every request, as the visitor. Where it says
   * no, the button is not drawn and the action is refused - a page's
   * buttons are not a guard. The panel's authorize still runs first.
   *
   *     can: { create: false, delete: ({ tenant }) => isOwner(tenant) }
   *
   * An edit and a delete are asked about one record, handed second, once for
   * each row a table draws - so what they look up is worth a cache():
   *
   *     can: { update: (_, invoice) => invoice.status === 'draft' }
   */
  can?: ResourceCan<Row>
  /**
   * What asks the visitor who they are again before it happens - their
   * password, a code or a passkey - unless they said so or signed in within
   * ten minutes: `true` for a create, an edit and a delete alike, or the ones
   * that do. For a panel with auth. An action has a confirmIdentity of its own.
   *
   *     confirmIdentity: ['create', 'delete']   // a payout account
   */
  confirmIdentity?: boolean | Operation[]
  /**
   * The column that changes every time a record is saved - `updatedAt`, a
   * counter - so a save cannot silently replace one made since the form was
   * opened: it is refused, keeping what was typed, and the visitor may look at
   * the latest or save theirs anyway. The source's find must answer it, and
   * whatever writes the record must change it.
   *
   *     version: 'updatedAt'
   */
  version?: keyof Row & string
  /**
   * A record's page for a visitor who may not edit it: `true` shows the
   * table's columns, and { show } says others. A read-only resource's
   * records have a page only with it.
   */
  view?: boolean | RecordView<Row>
  /**
   * Under the form on a record's page, or under its values where it is only
   * viewed: a preview, a chart, what happened to it. A server component's
   * body, so it may be async; the form does not wait for it.
   *
   *     content: ({ record }) => <InvoiceLines invoiceId={record.id} />
   */
  content?: RecordContent<Row>
  /**
   * Above the buttons of the create and edit forms, worked out on the server
   * from what is typed and drawn again as it changes: an order's total with
   * tax, a shipping quote. Nothing of it is saved.
   *
   *     summary: async ({ values, tenant }) => <Totals of={await totalsOf(tenant, values)} />
   */
  summary?: FormSummary<Row>
  /**
   * Other resources' records that name this one, listed on its page:
   * [{ resource: 'orders', by: 'customerId' }].
   */
  related?: RelatedRecords[]
  /**
   * What a delete asks under its question, in place of "It is removed for
   * good.": what goes with it. 'Its prices are deleted too.' One row's
   * delete and the ticked rows' alike.
   */
  deleteConfirm?: string
  /** Offered when rows are ticked, beside the panel's own Delete. */
  bulkActions?: BulkAction<Row>[]
  /**
   * The most rows one bulk action, Delete included, is sent at a time: 1000
   * unless said. Each id is a find, so this is how many a click may cost.
   */
  bulkLimit?: number
  /**
   * Each row's own actions, in its menu: Pause, Redeploy. A read-only
   * resource may have them - an action is not an edit. `when` offers one
   * only on the rows it fits, and is asked again when it runs.
   */
  rowActions?: RowAction<Row>[]
  /** Buttons above the table that act on the resource, not a row: Sync now. */
  resourceActions?: ResourceAction[]
  /**
   * An Export button that downloads the list as CSV - its search, filters and
   * sort, every page. Served by the panel's export route,
   * src/app/admin/[resource]/export/route.ts. True, or { can, filename }.
   */
  export?: boolean | ResourceExport
  /** The sidebar's icon: import { Package } from 'lucide-react'. */
  icon?: ComponentType<{ className?: string }>
  /** Under the page's heading. */
  description?: string
  /**
   * Where a record is seen on the site: '/blog/' + row.slug. Its edit page
   * then offers Preview, which turns on draft mode for the editor and goes
   * there - so the site must show an unpublished record when
   * draftMode().isEnabled. Null for a record with no page.
   */
  preview?: (row: Row) => string | null
  /**
   * A Duplicate in each row's menu and on the edit page: the create form,
   * filled from the record, saved only when the editor creates it. True, or
   * { except: ['sku', 'slug'] } for what must not be copied - what has to be
   * unique. Files, images and write-only fields are never copied.
   */
  duplicate?: boolean | { except: string[] }
  /**
   * Created in a sheet without leaving the page: New on its list page opens
   * the create form over the table, and every relation select pointing here
   * gets a + that creates one and picks it. For a form with nothing to
   * upload - no file or image, in a block or a list's rows either - and no
   * full-screen field, or startup fails. Only for a visitor who may create
   * here; without JavaScript, New is still the create page.
   */
  quickCreate?: boolean
  /**
   * Where a save from the create or edit page goes: the 'list', unless said;
   * 'edit', the record's own page, for one worked on over several saves; or a
   * function of the saved row, whose answer is a page under the panel, or a
   * path from the site's root when it starts with /:
   *
   *     afterSave: (row, { created }) => (created ? `prices/new?product=${row.id}` : 'products')
   */
  afterSave?: AfterSave<Row>
  /**
   * What a save tells the visitor, as words or from the saved row: for a
   * record whose saving is not the news. Undefined keeps "Payment created."; a kind is for
   * what was saved and did not go well:
   *
   *     saveMessage: (row) =>
   *       row.status === 'failed' ? { message: row.failure, kind: 'error' } : undefined
   *
   * It travels in a cookie the page can read, so nothing secret goes in it.
   */
  saveMessage?: SaveMessage<Row>
  /** The heading it is under in the sidebar, with every resource and link that says the same: 'Catalogue'. */
  group?: string
  /**
   * False leaves it out of the sidebar and off the dashboard: records reached
   * from another's page, a product's prices. Its pages are there as before,
   * so it hides nothing - `can` and the panel's authorize do that.
   */
  nav?: boolean
  /**
   * The locale its money and date columns, and its dashboard count, are
   * written in: 'de-DE'. A column's .locale() says its own. 'en' unless said.
   */
  locale?: string
}

/**
 * A resource the panel lists and never saves: a log, a feed, the accounts
 * people signed up with. Its source lists and finds; there is no form to
 * fill in, and `form` is only for what the filters read - an enum's values.
 * Row and resource actions still run: an action is not an edit.
 */
export interface ReadOnlyResourceDefinition<Row, Schema extends FormSchema> extends Omit<
  ResourceDefinition<Row, Schema>,
  | 'source'
  | 'form'
  | 'fields'
  | 'readOnly'
  | 'can'
  | 'confirmIdentity'
  | 'version'
  | 'deleteConfirm'
  | 'bulkActions'
  | 'sections'
  | 'steps'
  | 'precognitive'
  | 'duplicate'
  | 'quickCreate'
  | 'preview'
> {
  readOnly: true
  source: ListSource<Row>
  /** The fields an enum filter reads its choices from; none unless said. */
  form?: Schema
}

/**
 * A resource whose form is a blueprint: the same fields, checks and saves a
 * page draws with `<product.Form />`. A blueprint that saves - a schema's
 * handle and update - needs only a source that lists,
 * finds and deletes; one that leaves saving to the resource needs a whole one.
 */
export interface BlueprintResourceDefinition<Row> extends Omit<
  ResourceDefinition<Row, FormSchema>,
  'source' | 'form' | 'fields'
> {
  source: ReadSource<Row> | DataSource<Row, Record<string, unknown>>
  /** import { product } from './blueprints/product', defined with defineBlueprint. */
  form: BlueprintParts
}

/**
 * Two calls so the row is named and the schema is inferred:
 * defineResource<Product>()({ ... }).
 */
export function defineResource<Row>() {
  function define<Schema extends FormSchema = FormSchema>(
    definition: ReadOnlyResourceDefinition<Row, Schema>,
  ): Resource<Row, Schema>
  function define<Schema extends FormSchema>(definition: ResourceDefinition<Row, Schema>): Resource<Row, Schema>
  function define(definition: BlueprintResourceDefinition<Row>): Resource<Row>
  function define(
    definition: (
      | ResourceDefinition<Row, FormSchema>
      // What a read-only resource leaves out is refused below, so it is read as optional here.
      | (ReadOnlyResourceDefinition<Row, FormSchema> &
          Partial<Omit<ResourceDefinition<Row, FormSchema>, 'source' | 'form' | 'readOnly'>>)
      | BlueprintResourceDefinition<Row>
    ) & {
      form?: FormSchema | BlueprintParts
      fields?: unknown
      readOnly?: boolean
    },
  ): Resource<Row> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(definition.name)) {
      throw new Error(
        `[press] a resource's name is its url segment, lowercase letters, digits and dashes: ${JSON.stringify(definition.name)}`,
      )
    }

    const blueprint = isBlueprint(definition.form) ? definition.form : null

    if (blueprint && definition.fields !== undefined) {
      throw new Error(
        `[press] ${definition.name}'s form is the blueprint ${blueprint.name}, so its fields are said there, not here`,
      )
    }

    if (!blueprint && !definition.readOnly && definition.form === undefined) {
      throw new Error(`[press] ${definition.name} needs a form schema`)
    }

    const overrides = (definition.fields ?? {}) as Overrides
    const schema = blueprint ? blueprint.schema : ((definition.form as FormSchema | undefined) ?? NO_FIELDS)

    const drawn: { create?: Field[]; filters?: Filter[] } = {}
    const createFields = (): Field[] => {
      if (blueprint) return blueprint.fields

      return (drawn.create ??= fieldsOf(schema, overrides))
    }
    const filters = (): Filter[] =>
      (drawn.filters ??= (definition.filters ?? []).map((declared): Filter => {
        const said: FilterDefinition<Row> =
          typeof declared === 'string' ? { key: declared as keyof Row & string, type: 'select' } : declared
        const { key } = said
        const field = createFields().find((candidate) => candidate.name === key)
        const column = definition
          .table(columns<Row>())
          .map((built) => built.build())
          .find((candidate) => candidate.key === key)
        const label = said.label ?? field?.label ?? column?.label ?? humanize(key)

        if (said.options && said.type !== 'select')
          throw new Error(`[press] ${definition.name}: the filter ${key} has options, so its type is select`)

        if (said.type === 'text' || said.type === 'dateRange') return { key, label, type: said.type }

        if (said.type === 'relation') {
          const relation = said.relation ?? (overrides[key]?.relation as string | undefined) ?? column?.relation

          if (!relation)
            throw new Error(
              `[press] ${definition.name}: the relation filter ${key} needs a relation - fields: { ${key}: { relation } }, a relation column, or relation on the filter`,
            )

          return {
            key,
            label: said.label ?? humanize(key.replace(/_?[iI]d$/, '')),
            type: 'select',
            options: [],
            relation,
          }
        }

        if (said.type !== 'select')
          throw new Error(`[press] ${definition.name}: the filter ${key}'s type is select, relation, text or dateRange`)

        const options = said.options?.map(optionOf) ?? field?.options

        if (!options?.length)
          throw new Error(
            `[press] ${definition.name}: the filter ${key} needs an enum field in the form, or options on the filter`,
          )

        return { key, label, type: 'select', options }
      }))

    // A blueprint's are checked when the panel first draws.
    if (!blueprint) filters()

    const relations = blueprint ? blueprint.relations : relationsIn(createFields())

    // The saves: the blueprint's own, or the source's.
    const saves =
      blueprint && blueprint.create && blueprint.update ? { create: blueprint.create, update: blueprint.update } : null

    if (
      blueprint &&
      !saves &&
      !definition.readOnly &&
      (typeof (definition.source as Partial<DataSource<Row, unknown>>).create !== 'function' ||
        typeof (definition.source as Partial<DataSource<Row, unknown>>).update !== 'function')
    ) {
      throw new Error(
        `[press] ${definition.name}'s blueprint ${blueprint.name} does not both create and update, and its source does not either. ` +
          'Give the blueprint both, or the source create and update, or make the resource readOnly.',
      )
    }

    const source: DataSource<Row, Record<string, unknown>> = saves
      ? {
          list: (query, context) => definition.source.list(query, context),
          find: (id, context) => definition.source.find(id, context),
          delete: (id, context) => (definition.source as ReadSource<Row>).delete(id, context),
          ...extrasOf(definition.source),
          // A blueprint's saves are told whose record it is, as a source's are.
          create: async (values, context) => ((await saves.create(values, context)) ?? {}) as Row,
          update: async (id, values, context) => ((await saves.update(values, id, context)) ?? {}) as Row,
        }
      : definition.readOnly
        ? readOnly(definition.name, definition.source as ListSource<Row>)
        : (definition.source as DataSource<Row, Record<string, unknown>>)
    const bulkActions = definition.bulkActions ?? []
    const bulkNames = bulkActions.map((action) => action.name)

    if (bulkActions.length > 0 && definition.readOnly) {
      throw new Error(`[press] ${definition.name} is read-only, so it has no bulk actions`)
    }

    const can = (definition as { can?: ResourceCan<Row> }).can ?? {}

    if (definition.readOnly && Object.keys(can).length > 0) {
      throw new Error(
        `[press] ${definition.name} is read-only, so nobody may create, edit or delete it; say one or the other`,
      )
    }

    for (const [operation, permission] of Object.entries(can)) {
      if (!['create', 'update', 'delete'].includes(operation))
        throw new Error(`[press] ${definition.name}: can.${operation} is not one of create, update, delete`)
      if (typeof permission !== 'boolean' && typeof permission !== 'function')
        throw new Error(`[press] ${definition.name}: can.${operation} is true, false or a function`)
    }

    const asksWho = (definition as { confirmIdentity?: unknown }).confirmIdentity ?? false
    const confirmIdentity = (
      Array.isArray(asksWho) ? asksWho : asksWho === true ? ['create', 'update', 'delete'] : []
    ) as Operation[]

    if (
      (typeof asksWho !== 'boolean' && !Array.isArray(asksWho)) ||
      confirmIdentity.some((operation) => !['create', 'update', 'delete'].includes(operation))
    )
      throw new Error(
        `[press] ${definition.name}: confirmIdentity is true, or a list of 'create', 'update' and 'delete', not ${JSON.stringify(asksWho)}`,
      )
    if (definition.readOnly && confirmIdentity.length > 0)
      throw new Error(
        `[press] ${definition.name} is read-only, so nothing of its own asks who is there: confirmIdentity goes on its actions`,
      )

    const { version } = definition

    if (version !== undefined && (typeof version !== 'string' || version === ''))
      throw new Error(`[press] ${definition.name}: version names the column that changes with every save: 'updatedAt'`)
    if (version && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource saves nothing, so it has no version`)

    for (const action of bulkActions) {
      confirmable(definition.name, 'bulk action', action)
      if (action.can !== undefined && typeof action.can !== 'boolean' && typeof action.can !== 'function') {
        throw new Error(`[press] ${definition.name}: the bulk action ${action.name}'s can is true, false or a function`)
      }
    }

    const rowActions = definition.rowActions ?? []
    const resourceActions = definition.resourceActions ?? []
    const permitted = (permission: unknown) =>
      permission === undefined || typeof permission === 'boolean' || typeof permission === 'function'

    for (const [kind, list] of [
      ['row action', rowActions],
      ['resource action', resourceActions],
    ] as const) {
      const names = (list as { name: string }[]).map((action) => action.name)

      for (const [index, action] of list.entries()) {
        if (typeof action.name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(action.name)) {
          throw new Error(`[press] ${definition.name}: a ${kind}'s name is a word: ${JSON.stringify(action.name)}`)
        }
        if (names.indexOf(action.name) !== index)
          throw new Error(`[press] ${definition.name}: two ${kind}s are named ${action.name}`)
        if (typeof action.run !== 'function')
          throw new Error(`[press] ${definition.name}: the ${kind} ${action.name} has no run()`)
        if (!permitted(action.can))
          throw new Error(`[press] ${definition.name}: the ${kind} ${action.name}'s can is true, false or a function`)
        if ('when' in action && action.when !== undefined && typeof action.when !== 'function') {
          throw new Error(`[press] ${definition.name}: the row action ${action.name}'s when is a function of the row`)
        }
        if ('destructive' in action && action.destructive !== undefined && typeof action.destructive !== 'boolean') {
          throw new Error(`[press] ${definition.name}: the ${kind} ${action.name}'s destructive is true or false`)
        }
        confirmable(definition.name, kind, action)
      }
    }

    for (const [kind, action, asked] of [
      ...rowActions.map((action) => ['row action', action, ['describe', 'values']] as const),
      ...resourceActions.map((action) => ['resource action', action, ['values']] as const),
    ]) {
      const { input, fields } = action as RowAction

      if (input !== undefined && (typeof input !== 'object' || input === null || !('~standard' in input))) {
        throw new Error(
          `[press] ${definition.name}: the ${kind} ${action.name}'s input is a schema - Zod, Valibot, ArkType or any Standard Schema`,
        )
      }
      if (fields !== undefined && input === undefined)
        throw new Error(
          `[press] ${definition.name}: the ${kind} ${action.name} has fields and no input to draw them from`,
        )
      for (const said of asked) {
        const given = (action as RowAction)[said]

        if (given !== undefined && typeof given !== 'function')
          throw new Error(
            `[press] ${definition.name}: the ${kind} ${action.name}'s ${said} is a function of the ${kind === 'row action' ? 'row' : 'context'}`,
          )
        if (given !== undefined && input === undefined)
          throw new Error(
            `[press] ${definition.name}: the ${kind} ${action.name}'s ${said} is for its form, and it has no input`,
          )
      }
      // Drawn in a sheet, as a quick create is: nothing that needs a page.
      if (input !== undefined) {
        const drawn = actionFields(action as RowAction)

        sheetable(`${definition.name}'s ${kind} ${action.name}`, drawn)
        onRows(`${definition.name}'s ${kind} ${action.name}`, drawn, kind === 'row action')
      }
    }

    const exported =
      definition.export === true
        ? {}
        : definition.export === false || definition.export === undefined
          ? null
          : definition.export

    if (exported && !permitted(exported.can))
      throw new Error(`[press] ${definition.name}: export's can is true, false or a function`)

    if (definition.bulkLimit !== undefined && !(Number.isInteger(definition.bulkLimit) && definition.bulkLimit > 0)) {
      throw new Error(`[press] ${definition.name}: bulkLimit is a whole number of rows, 1 or more`)
    }

    for (const [index, name] of bulkNames.entries()) {
      if (name === 'delete') throw new Error(`[press] ${definition.name}: 'delete' is the panel's own bulk action`)
      if (bulkNames.indexOf(name) !== index)
        throw new Error(`[press] ${definition.name}: two bulk actions are named ${name}`)
    }

    const duplicate =
      definition.duplicate === true
        ? { except: [] }
        : definition.duplicate
          ? { except: [...definition.duplicate.except] }
          : null

    if (duplicate && !duplicate.except.every((name) => typeof name === 'string'))
      throw new Error(`[press] ${definition.name}: duplicate's except is a list of field names`)
    if (duplicate && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource creates nothing to duplicate into`)
    if (definition.quickCreate && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource has nothing to quickCreate`)

    // Its own, or the blueprint's: a form in steps on a page is in steps in the panel too.
    const steps = definition.steps ?? (definition.sections === undefined ? blueprint?.steps : undefined) ?? false
    const sections = sectionsChecked(`[press] ${definition.name}`, definition.sections ?? blueprint?.sections, steps)
    const sectioned = definition.sections ? sections.flatMap((section) => section.fields) : []

    if (steps && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource has no form to draw in steps`)

    const precognitive = precognitiveChecked(
      `[press] ${definition.name}`,
      definition.precognitive ?? blueprint?.precognitive,
    )

    // A schema's fields are known now.
    if (!blueprint) {
      const known = namesIn(createFields())
      const unknown = sectioned.find((name) => !known.has(name))

      if (unknown)
        throw new Error(`[press] ${definition.name}: a section names ${unknown}, which the form does not have`)

      const uncopied = duplicate?.except.find((name) => !known.has(name))

      if (definition.quickCreate) quickable(definition.name, createFields())

      if (uncopied)
        throw new Error(
          `[press] ${definition.name}: duplicate's except names ${uncopied}, which the form does not have`,
        )

      const unchecked = Array.isArray(precognitive) ? precognitive.find((name) => !known.has(name)) : undefined

      if (unchecked)
        throw new Error(`[press] ${definition.name}: precognitive names ${unchecked}, which the form does not have`)
    }

    const { afterSave } = definition

    if (afterSave !== undefined && afterSave !== 'list' && afterSave !== 'edit' && typeof afterSave !== 'function')
      throw new Error(`[press] ${definition.name}: afterSave is 'list', 'edit' or a function of the saved row`)
    if (afterSave !== undefined && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource saves nothing, so it has no afterSave`)
    if (definition.saveMessage && definition.readOnly)
      throw new Error(`[press] ${definition.name}: a read-only resource saves nothing, so it has no saveMessage`)

    const { view } = definition

    if (view !== undefined && typeof view !== 'boolean') {
      if (view.show !== undefined && typeof view.show !== 'function')
        throw new Error(`[press] ${definition.name}: view.show is a function`)
    }

    for (const each of definition.related ?? []) {
      if (typeof each?.resource !== 'string' || typeof each.by !== 'string')
        throw new Error(`[press] ${definition.name}: related is a list of { resource, by }`)
      if (each.limit !== undefined && !(Number.isInteger(each.limit) && each.limit > 0))
        throw new Error(`[press] ${definition.name}: related ${each.resource}'s limit is a whole number, 1 or more`)
    }

    const drawnAs = (table: (col: Columns<Row>) => ColumnBuilder[]): Column[] =>
      table(columns<Row>())
        .map((column) => column.build())
        .map((column) => {
          if (column.format !== 'money' && (column.currency !== undefined || column.minorUnits))
            throw new Error(
              `[press] ${definition.name}: the column ${column.key} is not money, so it has no currency or minorUnits`,
            )

          return column
        })
        .map((column) => (definition.locale && !column.locale ? { ...column, locale: definition.locale } : column))
    const built = drawnAs(definition.table)
    if (typeof view === 'object' && 'content' in view)
      throw new Error(`[press] ${definition.name}: view has no content; say content beside it, on the resource`)
    if (definition.content !== undefined && typeof definition.content !== 'function')
      throw new Error(`[press] ${definition.name}: content is a function of { record, tenant, editing }`)
    if (definition.summary !== undefined && typeof definition.summary !== 'function')
      throw new Error(`[press] ${definition.name}: summary is a function of { values, record, tenant }`)
    if (definition.summary && definition.readOnly)
      throw new Error(`[press] ${definition.name} is read-only, so it has no form for a summary`)

    const viewed = view ? (typeof view === 'object' && view.show ? drawnAs(view.show) : built) : []

    shownNoSecret(
      definition.name,
      createFields(),
      [...built, ...viewed].map((column) => column.key),
      (definition.filters ?? []).map((declared) => (typeof declared === 'string' ? declared : declared.key)),
      definition.title,
      version,
    )

    return {
      name: definition.name,
      label: definition.label ?? humanize(definition.name),
      // Categories is a category, not a categorie; products a product.
      singular: definition.singular ?? singularOf(humanize(definition.name)),
      key: definition.key,
      title: definition.title,
      source: source as Resource<Row>['source'],
      columns: built,
      get filters() {
        return filters()
      },
      schema,
      get fields() {
        return createFields()
      },
      sections,
      steps,
      precognitive,
      relations,
      perPage: definition.perPage ?? 10,
      mode: definition.mode ?? 'server',
      readOnly: definition.readOnly ?? false,
      can,
      confirmIdentity,
      ...(version ? { version } : {}),
      view: view ? { columns: viewed } : null,
      ...(definition.content ? { content: definition.content } : {}),
      ...(definition.summary ? { summary: definition.summary } : {}),
      related: definition.related ?? [],
      bulkActions,
      ...(definition.deleteConfirm ? { deleteConfirm: definition.deleteConfirm } : {}),
      bulkLimit: definition.bulkLimit ?? BULK_LIMIT,
      rowActions,
      resourceActions,
      export: exported,
      ...(definition.icon ? { icon: definition.icon } : {}),
      ...(definition.description ? { description: definition.description } : {}),
      ...(definition.preview ? { preview: definition.preview } : {}),
      duplicate,
      quickCreate: definition.quickCreate ?? false,
      afterSave: afterSave ?? 'list',
      ...(definition.saveMessage ? { saveMessage: definition.saveMessage } : {}),
      ...(definition.group ? { group: definition.group } : {}),
      nav: definition.nav ?? true,
      ...(definition.locale ? { locale: definition.locale } : {}),
    }
  }

  return define
}

/** The one record of a defineSettings, by the id its saves name it with, in a column of its own. */
export const SINGLE = 'settings'
const SINGLE_KEY = '$settings'

export interface SettingsDefinition<Row, Schema extends FormSchema> extends Pick<
  ResourceDefinition<Row, Schema>,
  | 'name'
  | 'label'
  | 'description'
  | 'form'
  | 'fields'
  | 'sections'
  | 'steps'
  | 'precognitive'
  | 'content'
  | 'summary'
  | 'resourceActions'
  | 'saveMessage'
  | 'icon'
  | 'group'
  | 'nav'
  | 'locale'
  | 'version'
> {
  /**
   * Reads and saves the one record the visitor's tenant has, or the app has.
   * `find` always answers: with what a form starts on, before any was saved.
   */
  source: {
    find: (context: SourceContext) => Row | Promise<Row>
    update: (values: ValuesOf<Schema>, context: SourceContext) => unknown
  }
  /** Who may save it: everyone the panel lets see it, unless said. */
  can?: Permission
  /** What a visitor who may see it and not save it is shown; with none, the page is not theirs. */
  view?: (col: Columns<Row>) => ColumnBuilder[]
  /** Ask who the visitor is again before a save - see ResourceDefinition.confirmIdentity. */
  confirmIdentity?: boolean
  /** The button's words where a save does more than keep changes: 'Submit for review'. */
  submit?: string
}

/**
 * One record and no list: a team's settings, the site's own. Its page, at
 * /admin/<name>, is its form - fields, sections, checks, uploads, facts and
 * conditions as a resource's edit page has them - and a save stays on it.
 *
 *     export const invoiceSettings = defineSettings<InvoiceSettings>()({
 *       name: 'invoice-settings',
 *       source: { find: ({ tenant }) => settingsOf(tenant), update: (values, { tenant }) => save(tenant, values) },
 *       form: z.object({ footer: z.string(), termsDays: z.number().int().min(1) }),
 *     })
 */
export function defineSettings<Row>() {
  return function define<Schema extends FormSchema>(definition: SettingsDefinition<Row, Schema>): Resource {
    const { source, can, view, confirmIdentity, submit, ...rest } = definition

    if (typeof source?.find !== 'function' || typeof source.update !== 'function')
      throw new Error(`[press] ${definition.name}: settings have a source of find(context) and update(values, context)`)
    if (can !== undefined && typeof can !== 'boolean' && typeof can !== 'function')
      throw new Error(`[press] ${definition.name}: settings are only saved, so can is true, false or a function`)
    if (view !== undefined && typeof view !== 'function')
      throw new Error(`[press] ${definition.name}: view is a function of the columns to show`)

    const find = async (context: SourceContext) => {
      const found = await source.find(context)

      if (!found)
        throw new Error(
          `[press] ${definition.name}'s find answered nothing: answer what the form starts on before any was saved`,
        )

      return { ...found, [SINGLE_KEY]: SINGLE }
    }
    const label = definition.label ?? humanize(definition.name)
    const never = () => Promise.reject(new Error(`[press] ${definition.name} is one record, never created or deleted`))

    const resource = defineResource<any>()<Schema>({
      ...(rest as typeof rest & { content?: RecordContent; summary?: FormSummary }),
      label,
      singular: label,
      key: SINGLE_KEY,
      title: SINGLE_KEY,
      source: {
        list: async (_, context) => ({ rows: [await find(context)], total: 1 }),
        find: async (id, context) => (id === SINGLE ? find(context) : null),
        update: async (_, values, context) => {
          await source.update(values, context)

          // Read again only where something is said about it: what is stored, not what was sent.
          return typeof definition.saveMessage === 'function' ? find(context) : { [SINGLE_KEY]: SINGLE }
        },
        create: never,
        delete: never,
      },
      table: () => [],
      can: { create: false, delete: false, ...(can === undefined ? {} : { update: can }) },
      ...(confirmIdentity ? { confirmIdentity: ['update'] } : {}),
      ...(view ? { view: { show: view } } : {}),
    })

    // The getters of a resource are read when asked, so it is added to and not copied.
    return Object.assign(resource, { single: true as const, ...(submit ? { submit } : {}) })
  }
}

/**
 * A secret is written and never read back, so nothing that shows a record
 * may name one: not a column - nor the CSV, which is the columns - not a
 * filter, which would answer whether a guess is right, and not the title the
 * breadcrumbs and relations show.
 */
function shownNoSecret(
  owner: string,
  fields: Field[],
  columns: string[],
  filters: string[],
  title: string,
  version?: string,
): void {
  const secrets = new Set(fields.filter((field) => field.type === 'secret').map((field) => field.name))
  const named = (where: string, name: string | undefined) => {
    if (name !== undefined && secrets.has(name))
      throw new Error(`[press] ${owner}'s ${name} is a secret field, and ${where} would show it`)
  }

  named(
    'a column',
    columns.find((key) => secrets.has(key)),
  )
  named(
    'a filter',
    filters.find((key) => secrets.has(key)),
  )
  named('the title', title)
  named('the version a form holds', version)
}

/** A field as the app says it, over what the schema said. */
export type FieldOverride = Partial<
  Pick<
    Field,
    | 'type'
    | 'label'
    | 'description'
    | 'relation'
    | 'where'
    | 'visible'
    | 'disabled'
    | 'from'
    | 'writeOnly'
    | 'unique'
    | 'rowKey'
    | 'singular'
    | 'multiple'
    | 'component'
    | 'layout'
    | 'currency'
    | 'minorUnits'
    | 'step'
    | 'patternMessage'
    | 'placeholder'
    | 'prefix'
    | 'suffix'
  >
> & {
  /**
   * A relation's rows held to a fixed value, column to value: { status:
   * 'active' }. A record that already names another keeps it.
   */
  only?: Only
  /** Required always, never, or while a condition holds: { when: 'collection_method', is: 'send_invoice' }. */
  required?: boolean | Condition
  /** A bare value is labelled by humanizing it: 'in_stock' reads "In stock". */
  options?: (string | Option)[]
  /** The kinds a blocks field offers: { type: 'blocks', blocks: [hero, features] }. */
  blocks?: BlockLike[]
  /**
   * A list's row fields, or an object's, as the form's own are said:
   * { items: { fields: { qty: { label: 'Quantity' } } } }.
   */
  fields?: Overrides
  /** Where a file or image field keeps what is uploaded - required for one - and where a custom field's `upload` does. */
  storage?: Storage
  /** The types uploads may be. An image field, and a custom field's `upload`, take PNG, JPEG, WebP, GIF and AVIF unless they say. */
  accept?: string
  /** A file or image field's largest file, in bytes. */
  maxSize?: number
  /**
   * A file or image field that also takes a web address: the server fetches
   * the file, and it is uploaded as a chosen one is. For a panel's forms; a
   * public form's visitors would have the server fetch for anyone, so there
   * the field stays a file input.
   */
  fromUrl?: boolean
  /**
   * What a custom field's component needs from the server: the tax rates, the
   * plans, how many use this one. Asked each time the form is drawn, and
   * handed to the component as `data` - so what it answers is sent to the
   * browser, and nothing else of the record is.
   */
  data?: FieldData
}

/** A field of a row action's input: as any form's, and a relation's `only` may be a function of the row. */
export type RowFieldOverride<Row = any> = Omit<FieldOverride, 'only'> & {
  only?: Only | ((row: Row) => Only)
}

type Only = Record<string, string | number | boolean>

/** Asked on the server as the form is drawn: the record, or null for a new one, and the visitor's tenant. */
export type FieldData = (about: FieldDataAbout) => unknown

export interface FieldDataAbout {
  /** The record being edited, whole: null on a new one, and in a row action's form, which is drawn once for every row. */
  record: any
  tenant: Tenant | null
}

/** What a blocks field needs of a block: its name, label, fields and schema. */
interface BlockLike {
  name: string
  label: string
  fields: Field[]
  schema: FormSchema
}

/**
 * A blocks field's schemas, by field. Kept beside the field rather than on
 * it, because a field crosses to the browser and a schema cannot.
 */
const schemasOf = new WeakMap<Field, Map<string, FormSchema>>()

/** The fields drawn with a prefix or suffix. Money has its currency there. */
const AFFIXED = new Set<FieldType>(['text', 'email', 'tel', 'number'])

/** A file field's storage, kept beside it for the same reason. */
const storageOf = new WeakMap<Field, Storage>()

/** A custom field's data, beside it for the same reason: a function does not cross. */
const dataOf = new WeakMap<Field, FieldData>()

/** A row action's `only`, where it is a function of the row, beside its field for the same reason. */
const onlyOf = new WeakMap<Field, (row: unknown) => Only>()

const texts = (only: Only): Record<string, string> =>
  Object.fromEntries(Object.entries(only).map(([column, value]) => [column, String(value)]))

/** An action's fields for the row it is run on: each `only` that is a function of it, asked. */
export function fieldsOfRow(fields: Field[], row: unknown): Field[] {
  return fields.map((field) => {
    const only = onlyOf.get(field)

    if (!only) return field

    const { ofRow: _, ...rest } = field

    return { ...rest, only: texts(only(row)) }
  })
}

/** A copy of a field, found by whatever is kept beside the original. */
export function carrying(from: Field, copy: Field): Field {
  const schemas = schemasOf.get(from)
  const storage = storageOf.get(from)
  const data = dataOf.get(from)
  const only = onlyOf.get(from)

  if (schemas) schemasOf.set(copy, schemas)
  if (storage) storageOf.set(copy, storage)
  if (data) dataOf.set(copy, data)
  if (only) onlyOf.set(copy, only)

  return copy
}

/** Whether a form has a custom field that asks the server for data, at the top or in a block. */
export function asksForData(fields: Field[]): boolean {
  return fields.some((field) => dataOf.has(field) || field.blocks?.some((block) => asksForData(block.fields)))
}

/** The fields with each custom field's data asked, as its component is handed it. */
export async function withData(fields: Field[], about: FieldDataAbout): Promise<Field[]> {
  if (!asksForData(fields)) return fields

  return Promise.all(
    fields.map(async (field) => {
      const data = dataOf.get(field)

      if (data) return carrying(field, { ...field, data: await data(about) })
      if (!field.blocks || !asksForData([field])) return field

      return carrying(field, {
        ...field,
        blocks: await Promise.all(
          field.blocks.map(async (block) => ({ ...block, fields: await withData(block.fields, about) })),
        ),
      })
    }),
  )
}

/**
 * The field a form's control names for an upload - `cover`, or
 * `content.2.image` in a block of the kind it says - or null when it is not
 * one that takes uploads. The name is the browser's, so it is looked up.
 */
export function uploadSlot(fields: Field[], path: string, block: string | null): UploadSlot | null {
  const inside = block === null ? null : /^(.+)\.\d{1,4}\.([^.]+)$/.exec(path)
  const name = inside ? inside[2]! : path
  const held = inside
    ? fields.find((field) => field.name === inside[1])?.blocks?.find((kind) => kind.name === block)?.fields
    : fields
  const field = held?.find((candidate) => candidate.name === name)
  const storage = field && storageOf.get(field)

  return field && storage ? { field, storage, path, place: inside ? `${inside[1]}/${block}/${name}` : name } : null
}

/** Whether a form has a field whose control uploads for itself, at the top or in a block. */
export function uploadsItself(fields: Field[]): boolean {
  return fields.some(
    (field) =>
      field.direct ||
      (field.type === 'custom' && storageOf.has(field)) ||
      field.blocks?.some((block) => uploadsItself(block.fields)),
  )
}

/** Whether a form has a file field that takes an address, at the top or in a block. */
export function takesAddress(fields: Field[]): boolean {
  return fields.some((field) => field.fromUrl || field.blocks?.some((block) => takesAddress(block.fields)))
}

/** A bare option labelled for reading, or one the app labelled itself. */
function optionOf(option: string | Option): Option {
  return typeof option === 'string' ? { value: option, label: humanize(option) } : option
}

/** An override as a field: options made whole, and a relation drawn as a select. */
function applied(override: FieldOverride | undefined): Partial<Field> {
  if (!override) return {}

  // storage and data never go on the field: a field crosses to the browser.
  const { options, blocks, storage: _, data: _data, required, fields: _rows, only, ...rest } = override

  return {
    ...(override.relation ? { type: 'select' as FieldType } : {}),
    ...rest,
    ...(typeof only === 'function' ? { ofRow: true as const } : only ? { only: texts(only) } : {}),
    // Boxes to tick are several, for a schema that cannot say so.
    ...(override.type === 'checkboxes' ? { multiple: true } : {}),
    // A secret is a write-only field drawn as one: never sent back, kept when left empty, never told.
    ...(override.type === 'secret' ? { writeOnly: true } : {}),
    ...(typeof required === 'boolean' ? { required } : required ? { required: false, requiredWhen: required } : {}),
    ...(options ? { options: options.map(optionOf) } : {}),
    ...(blocks
      ? { type: 'blocks' as FieldType, blocks: blocks.map(({ name, label, fields }) => ({ name, label, fields })) }
      : {}),
  }
}

/** A money field says its currency, and no other field has one. */
function moneyChecked(field: Field): void {
  if (field.type !== 'money') {
    if (field.currency !== undefined || field.minorUnits)
      throw new Error(`[press] the field ${field.name} is a ${field.type} field, so it has no currency or minorUnits`)

    return
  }

  if (field.currency === undefined)
    throw new Error(
      `[press] the money field ${field.name} needs currency: a code, 'USD', or the field that holds it, { field: 'currency' }`,
    )
  if (typeof field.currency === 'string' && decimalsOf(field.currency) === null)
    throw new Error(`[press] the money field ${field.name} is in ${field.currency}, which is not a currency code`)
}

/** Keeps a blocks field's schemas, and a file field's storage, where parse() finds them. */
function withSchemas(field: Field, override: FieldOverride | undefined): Field {
  const uploads = field.type === 'file' || field.type === 'image'

  if (field.fromUrl && !uploads)
    throw new Error(`[press] fromUrl is for a file or image field, and ${field.name} is a ${field.type} field`)

  if (uploads || (field.type === 'custom' && override?.storage)) {
    if (!override?.storage)
      throw new Error(`[press] the ${field.type} field ${field.name} needs storage: where an upload is kept`)

    const { put, presign, claim } = override.storage as { put?: unknown; presign?: unknown; claim?: unknown }

    if (!put && !presign)
      throw new Error(`[press] the storage of ${field.name} needs put, or presign and claim: how an upload is kept`)
    if (!presign !== !claim)
      throw new Error(
        `[press] the storage of ${field.name} has ${presign ? 'presign and no claim' : 'claim and no presign'}; an upload is signed by one and kept by the other`,
      )

    storageOf.set(field, override.storage)
    if (presign && uploads) field.direct = true
    if (field.type !== 'file' && field.accept === undefined) field.accept = IMAGE_TYPES

    const nothing = admitsNothing(field.accept ?? '')

    if (nothing.length > 0) {
      throw new Error(
        `[press] the ${field.type} field ${field.name} accepts ${nothing.join(', ')}, and a wildcard takes only what press can read from the bytes - ` +
          "PNG, JPEG, GIF, WebP, AVIF, PDF. Name the types: accept: 'text/csv,.csv'",
      )
    }
  }

  if (field.type === 'custom' && typeof field.component !== 'function' && typeof field.component !== 'object') {
    throw new Error(`[press] the custom field ${field.name} needs component: the "use client" component that edits it`)
  }

  if (override?.data !== undefined) {
    if (field.type !== 'custom')
      throw new Error(`[press] data is for a custom field's component, and ${field.name} is a ${field.type} field`)
    if (typeof override.data !== 'function')
      throw new Error(`[press] the custom field ${field.name}'s data is a function, asked as the form is drawn`)

    dataOf.set(field, override.data)
  }

  if (typeof override?.only === 'function') onlyOf.set(field, override.only)

  if (field.layout !== undefined && field.type !== 'custom') {
    throw new Error(`[press] layout: 'full' is for a custom field, and ${field.name} is a ${field.type} field`)
  }

  if ((field.prefix !== undefined || field.suffix !== undefined) && !AFFIXED.has(field.type)) {
    throw new Error(
      `[press] prefix and suffix are for a text, email, tel or number field, and ${field.name} is a ${field.type} field`,
    )
  }

  if (field.type === 'checkboxes' && !field.options && !field.relation)
    throw new Error(
      `[press] the checkboxes field ${field.name} needs options, a relation, or a schema that is an array of an enum`,
    )

  moneyChecked(field)

  if (field.type !== 'blocks') return field

  if (!override?.blocks?.length)
    throw new Error(`[press] the blocks field ${field.name} needs blocks: [...] - the kinds it offers`)

  // A blueprint drawn on a page of the app's sends a block's write-only values
  // back to the form, since nothing there can say what the block held.
  for (const block of override.blocks) {
    const secret = block.fields.find((inner) => inner.type === 'secret')

    if (secret)
      throw new Error(
        `[press] the block ${block.name} in ${field.name} has the secret field ${secret.name}; a secret is a field of the form, not of a block`,
      )
  }

  schemasOf.set(field, new Map(override.blocks.map((block) => [block.name, block.schema])))

  return field
}

type Overrides = Record<string, FieldOverride | undefined>

type JsonSchema = {
  type?: string | string[]
  format?: string
  enum?: unknown[]
  const?: unknown
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  additionalProperties?: boolean | JsonSchema
  required?: string[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  minItems?: number
  default?: unknown
  writeOnly?: boolean
  /** A conditional rule: the field shows, or is required, when another has a value. */
  'x-visible'?: {
    when: string
    is?: string | number | boolean | (string | number | boolean)[]
    not?: string | number | boolean | (string | number | boolean)[]
    required?: boolean
  }
}

/**
 * A JSON Schema pattern as the pattern attribute, or nothing. The attribute
 * matches the whole value and compiles with the v flag; a JSON Schema pattern
 * matches anywhere. So only an anchored one carries over, and only one the v
 * flag accepts - an attribute the browser cannot compile is ignored, and one
 * that meant "contains" would refuse what the server accepts.
 */
function patternOf(pattern: string | undefined): string | undefined {
  if (!pattern?.startsWith('^') || !pattern.endsWith('$') || pattern.endsWith('\\$')) return undefined

  try {
    new RegExp(pattern, 'v')

    return pattern
  } catch {
    return undefined
  }
}

/** The constraints the browser can check for a field of this type. */
function constraintsOf(type: FieldType, json: JsonSchema, integer: boolean): Partial<Field> {
  const out: Partial<Field> = {}

  if (type === 'number' || type === 'money') {
    // zod's int() writes the safe-integer range as bounds: not a constraint anyone wrote.
    if (json.minimum !== undefined && json.minimum > Number.MIN_SAFE_INTEGER) out.min = json.minimum
    if (json.maximum !== undefined && json.maximum < Number.MAX_SAFE_INTEGER) out.max = json.maximum
    // Without step a number input refuses 12.5: 'any' unless the schema says integer.
    // Money's is its currency's, which the form may not know yet.
    if (type === 'number') out.step = integer ? 1 : 'any'
  }

  if (type === 'text' || type === 'textarea' || type === 'email' || type === 'tel' || type === 'lines') {
    if (json.minLength !== undefined) out.minLength = json.minLength
    if (json.maxLength !== undefined) out.maxLength = json.maxLength
  }

  // Only plain text and a phone number, which a browser has no rule of its own for: an email's or a date's pattern is the library's own
  // spelling of the format, which type="email" and type="date" already check.
  if (type === 'text' || type === 'tel' || type === 'lines') {
    const pattern = patternOf(json.pattern)

    if (pattern) out.pattern = pattern
  }

  // What the picker gives, unless the schema says which colors it takes.
  if (type === 'color') out.pattern = patternOf(json.pattern) ?? '#[0-9a-fA-F]{6}'

  return out
}

/**
 * The schema as JSON Schema, if it can say: the Standard JSON Schema
 * interface, which zod (4.2+) implements and other libraries are adding. Of
 * the input - what the form is filled with - not the output it parses to.
 */
function describe(schema: FormSchema): JsonSchema | null {
  const converter = (schema['~standard'] as { jsonSchema?: { input?: (options: { target: string }) => unknown } })
    .jsonSchema

  if (!converter?.input) return null

  try {
    return converter.input({ target: 'draft-2020-12' }) as JsonSchema
  } catch {
    return null
  }
}

/**
 * The field types the browser reads from a form as the save does: a value of
 * their own, no file, block or editor behind it. A list's rows are checked
 * too, by their own fields - see rowChecks.
 */
const CHECKED_IN_BROWSER = new Set<FieldType>([
  'text',
  'textarea',
  'number',
  'select',
  'checkboxes',
  'toggle',
  'email',
  'tel',
  'date',
  'datetime',
  'time',
  'color',
])

/**
 * What the browser checks before a form is sent - see BrowserChecks. Absent
 * for a schema that does not describe itself, or a form with nothing the
 * browser can check as the server would.
 *
 * A nullable property loses its null: the form never sends one for these
 * fields - an empty one is left out - so the browser says what is wrong with
 * the value rather than that it matched neither branch.
 */
export function browserChecks(schema: FormSchema, fields: Field[], editing: boolean): BrowserChecks | undefined {
  const json = describe(schema) as (JsonSchema & { $defs?: unknown; definitions?: unknown }) | null

  if (!json?.properties) return undefined

  const properties = checkable(json.properties, fields)

  if (Object.keys(properties).length === 0) return undefined

  return {
    editing,
    schema: {
      type: 'object',
      properties,
      ...(json.$defs === undefined ? {} : { $defs: json.$defs }),
      ...(json.definitions === undefined ? {} : { definitions: json.definitions }),
    },
  }
}

/** The properties of the fields the browser can check as the server would, each without its null. */
function checkable(schema: Record<string, JsonSchema>, fields: Field[]): Record<string, JsonSchema> {
  const properties: Record<string, JsonSchema> = {}

  for (const field of fields) {
    const property = field.group
      ? nonNull(schema[field.group.name] ?? {}).properties?.[field.name.slice(field.group.name.length + 1)]
      : schema[field.name]

    if (!property) continue

    if (field.type === 'list') {
      const list = rowChecks(nonNull(property), field)

      if (list) properties[field.name] = list
      continue
    }

    if (!CHECKED_IN_BROWSER.has(field.type)) continue

    const checked = nonNull(property)

    if (readsAs(checked, field)) properties[field.name] = checked
  }

  return properties
}

/**
 * A list's checks: its own - how many rows, whether they repeat - and, for
 * each row, those of its fields the browser can check, by the same rule as
 * the form's. A row's required is left to its controls, as a field's is.
 * Nothing when there is nothing to check.
 */
function rowChecks(list: JsonSchema, field: Field): JsonSchema | null {
  const item = list.items ? typeOf(list.items) : null
  const row = field.blocks?.[0]

  if (!item?.properties || !row) return null

  const properties = checkable(item.properties, row.fields)
  const { items: _, ...own } = list as JsonSchema & Record<string, unknown>
  const counted = ['minItems', 'maxItems', 'uniqueItems'].some((key) => own[key] !== undefined)

  if (Object.keys(properties).length === 0 && !counted) return null

  return { ...own, items: { type: 'object', properties } }
}

/**
 * Whether a field's value, as valuesFrom reads it, is of the type its schema
 * says: a text field over a number the server coerces would be refused in
 * the browser for a value the save takes. Such a field is left to the server.
 */
function readsAs(property: JsonSchema, field: Field): boolean {
  if (property.type === undefined) return true

  const read = field.multiple
    ? 'array'
    : field.type === 'toggle'
      ? 'boolean'
      : field.type === 'number' || field.numeric
        ? 'number'
        : 'string'
  const types = [property.type].flat()

  return types.includes(read) || (read === 'number' && types.includes('integer'))
}

function nonNull(property: JsonSchema): JsonSchema {
  if (Array.isArray(property.type)) {
    const types = property.type.filter((type) => type !== 'null')

    return { ...property, type: types.length === 1 ? types[0]! : types }
  }

  for (const key of ['anyOf', 'oneOf'] as const) {
    const options = property[key]?.filter((option) => option.type !== 'null')

    if (options?.length === 1 && options.length < property[key]!.length) {
      const { [key]: _, ...rest } = property

      return { ...rest, ...options[0] }
    }
  }

  return property
}

/** The one type a property is, looking through a nullable union. */
function typeOf(property: JsonSchema): JsonSchema {
  const options = property.anyOf ?? property.oneOf

  if (options) return options.find((option) => option.type !== 'null') ?? property

  return property
}

/** A property's default, wherever in a nullable it is said. */
function said(property: JsonSchema): unknown {
  return property.default ?? typeOf(property).default
}

/**
 * What a new form starts with: the schema's defaults, z.boolean().default(true).
 * Read as the form is drawn, so a default that is a function - today - is of then. A write-only
 * field and an upload start empty, and an object that may be absent starts
 * absent unless it has a default of its own. The rows a list wants are the
 * field's, not among these: see `rowsStarted`.
 */
export function startsOf(schema: FormSchema, fields: Field[]): Record<string, unknown> {
  return startsIn(describe(schema), fields)
}

function startsIn(json: JsonSchema | null, fields: Field[]): Record<string, unknown> {
  const properties = json?.properties

  if (!properties) return {}

  return Object.fromEntries(
    fields.flatMap((field): [string, unknown][] => {
      if (field.writeOnly || field.type === 'secret' || uploads(field)) return []

      const { group } = field
      const property = properties[group?.name ?? field.name]

      if (!property) return []

      const part = group ? field.name.slice(group.name.length + 1) : ''
      const own = group ? typeOf(property).properties?.[part] : property
      const whole = group ? (said(property) as Record<string, unknown> | null | undefined)?.[part] : undefined
      const value = whole ?? (own && !group?.optional ? said(own) : undefined)

      if (value === undefined || value === null) return []

      // A relation starts only on a row the visitor is offered.
      if (field.relation && field.options) {
        const offered = (id: unknown) => field.options!.some((option) => option.value === String(id))

        if (Array.isArray(value)) return [[field.name, value.filter(offered)]]
        if (!offered(value)) return []
      }

      return [[field.name, value]]
    }),
  )
}

/**
 * The fields with what a row or block just added starts with, and how many rows
 * a list wants, on an edit too.
 * Read twice, and a default that differs is left to the save: one id made
 * here would be every added row's.
 */
export function rowsStarted(schema: FormSchema, fields: Field[]): Field[] {
  return fields.map((field) => {
    if (!field.blocks) return field

    const schemas = schemasOf.get(field)
    const blocks = field.blocks.map((block) => {
      const read = () => {
        if (field.type !== 'list')
          return startsIn(schemas?.has(block.name) ? describe(schemas.get(block.name)!) : null, block.fields)

        const list = describe(schema)?.properties?.[field.name]
        const item = list && typeOf(list).items

        return startsIn(item ? typeOf(item) : null, block.fields)
      }
      const [first, again] = [read(), read()]
      const start = Object.fromEntries(
        Object.entries(first).filter(([name, value]) => JSON.stringify(value) === JSON.stringify(again[name])),
      )

      return Object.keys(start).length > 0 ? { ...block, start } : block
    })

    const property = field.type === 'list' ? describe(schema)?.properties?.[field.name] : undefined
    const rows = property ? (typeOf(property).minItems ?? 0) : 0

    return rows === 0 && blocks.every((block, index) => block === field.blocks![index])
      ? field
      : carrying(field, { ...field, blocks, ...(rows > 0 ? { rows } : {}) })
  })
}

/**
 * The fields a schema describes: the type of each property, whether it is
 * required, an enum's options. From its JSON Schema when it has one; from
 * `overrides` alone when it does not, which must then list every field.
 */
export function fieldsOf(schema: FormSchema, overrides: Overrides = {}, inBlock = false): Field[] {
  const fields = fieldsIn(schema, overrides)

  for (const field of fields) {
    if (!inBlock && typeof field.currency === 'object' && 'form' in field.currency)
      throw new Error(
        `[press] the field ${field.name} is in the form's own fields, so its currency is { field: '${field.currency.form}' }; { form } is for a list's rows and blocks`,
      )
    if (field.unique)
      throw new Error(`[press] the field ${field.name} is unique, which is for a select in a list's rows`)
  }

  return fields
}

function fieldsIn(schema: FormSchema, overrides: Overrides): Field[] {
  return zoned(connected(fieldsAs(describe(schema), overrides, schema['~standard'].vendor)))
}

function fieldsAs(json: JsonSchema | null, overrides: Overrides, vendor: string): Field[] {
  if (!json?.properties) {
    if (Object.keys(overrides).length === 0) {
      throw new Error(
        `[press] this ${vendor} schema does not describe its fields as JSON Schema; list them in fields: { name: { type: 'text' }, ... }`,
      )
    }

    return Object.entries(overrides).flatMap(([name, override]) =>
      override?.fields && isWhole(override)
        ? partsOf(name, null, override, vendor, {})
        : withRows(
            withSchemas(
              {
                name,
                label: humanize(name),
                type: (override?.options ? 'select' : 'text') as FieldType,
                required: true,
                ...applied(override),
              },
              override,
            ),
            null,
            override,
          ),
    )
  }

  const required = new Set(json.required ?? [])

  return Object.entries(json.properties).flatMap(([name, property]) => {
    const inner = typeOf(property)
    const override = overrides[name]
    // Options said here for a schema that only says text or a number: something to pick from all the same.
    const picked = override?.options !== undefined && !([] as string[]).concat(inner.type ?? []).includes('boolean')
    // An array of an enum, of what the options say, or of the ids a relation picks: a select of several.
    const item =
      ([] as string[]).concat(inner.type ?? []).includes('array') && inner.items && !typeOf(inner.items).properties
        ? typeOf(inner.items)
        : null
    const multiple = item !== null && (item.enum !== undefined || override?.relation !== undefined || picked)
    const of = multiple ? item! : inner
    const types = ([] as string[]).concat(of.type ?? [])
    const options = of.enum?.filter((option) => option !== null).map((option) => optionOf(String(option)))
    // zod writes a nullable string as type: ['string', 'null'], and a nullable url as anyOf: [{ format: 'uri' }, { type: 'null' }].
    const nullable =
      ([] as string[]).concat(property.type ?? []).includes('null') ||
      ((property.anyOf ?? property.oneOf)?.some((option) => option.type === 'null') ?? false)
    const type: FieldType =
      options || multiple || picked
        ? 'select'
        : types.includes('boolean')
          ? 'toggle'
          : types.includes('number') || types.includes('integer')
            ? 'number'
            : inner.format === 'email'
              ? 'email'
              : inner.format === 'date'
                ? 'date'
                : inner.format === 'date-time'
                  ? 'datetime'
                  : inner.format === 'time'
                    ? 'time'
                    : inner.format === 'color'
                      ? 'color'
                      : types.includes('array') && typeOf(inner.items ?? {}).properties
                        ? 'list'
                        : isRecord(inner)
                          ? 'keyvalue'
                          : item?.type === 'string'
                            ? 'lines'
                            : 'text'

    const numeric = types.includes('number') || types.includes('integer')
    // required_if:type,business: shown for a business, and required then.
    const conditional = property['x-visible']
    const final = override?.relation && override.type !== 'checkboxes' ? 'select' : (override?.type ?? type)

    const visible: Condition | undefined = conditional && {
      when: conditional.when,
      ...(conditional.is !== undefined ? { is: conditional.is } : {}),
      ...(conditional.not !== undefined ? { not: conditional.not } : {}),
    }

    if (nonNull(property).properties && isWhole(override))
      return partsOf(name, inner, override, vendor, {
        optional: nullable || !(required.has(name) || conditional?.required === true),
        nullable,
        ...(visible ? { visible } : {}),
      })

    return withRows(
      withSchemas(
        {
          name,
          // categoryId is a Category to whoever picks it.
          label: humanize(override?.relation ? name.replace(/_?[iI]d$/, '') : name),
          type,
          // Several picks are required only where the schema wants at least one: an empty array is an answer.
          // So is an object with no pairs, and a list of text with none.
          required:
            multiple || final === 'lines'
              ? (inner.minItems ?? 0) > 0
              : final === 'keyvalue'
                ? false
                : // With a default to go back to, None is not one of a select's answers.
                  (required.has(name) ||
                    conditional?.required === true ||
                    ((!!options || picked) && said(property) != null)) &&
                  !nullable,
          ...(multiple ? { multiple: true } : {}),
          ...(visible ? { visible } : {}),
          ...(nullable ? { nullable: true } : {}),
          ...(property.writeOnly === true || inner.writeOnly === true ? { writeOnly: true } : {}),
          ...(options ? { options } : {}),
          ...(numeric && (final === 'select' || final === 'checkboxes') ? { numeric: true } : {}),
          // Checked for the type the field ends up as: a string made a textarea keeps its lengths, loses its pattern.
          ...constraintsOf(final, final === 'lines' ? (item ?? {}) : inner, types.includes('integer')),
          ...applied(override),
        },
        override,
      ),
      inner.items ? typeOf(inner.items) : null,
      override,
    )
  })
}

/** Whether an object is drawn as its fields: not one the app gave a control of its own. */
function isWhole(override: FieldOverride | undefined): boolean {
  return !override?.type && !override?.relation && !override?.options && !override?.component && !override?.blocks
}

/**
 * An object's fields as the form's own, each named under it: `address.city`,
 * which is what the control posts, and where the schema puts its refusal. A
 * condition inside it names the object's fields first, then the form's. In
 * one that may be absent a field is required once another of it is filled.
 */
function partsOf(
  name: string,
  json: JsonSchema | null,
  override: FieldOverride | undefined,
  vendor: string,
  { optional = false, nullable = false, visible }: { optional?: boolean; nullable?: boolean; visible?: Condition },
): Field[] {
  const said = override?.fields ?? {}
  const parts = fieldsAs(json, said, vendor)
  const own = new Set(parts.map((part) => part.name))
  const absent = override?.required === undefined ? optional : override.required !== true
  const shown = override?.visible ?? visible
  const group: FieldGroup = {
    name,
    label: override?.label ?? humanize(name),
    ...(override?.description ? { description: override.description } : {}),
    ...(absent ? { optional: true } : {}),
    ...(nullable ? { nullable: true } : {}),
  }
  const unknown = Object.keys(said).find((part) => !own.has(part))

  if (unknown) throw new Error(`[press] the object ${name} has no field ${unknown}`)

  return parts.map((part) => {
    if (part.group || part.type === 'list' || part.type === 'blocks')
      throw new Error(
        `[press] the object ${name} has ${part.group ? `the object ${part.group.name}` : `the ${part.type} field ${part.name}`} in it; objects do not nest - give ${name} type: 'custom' and a component that edits it`,
      )

    // An object is saved whole, and the edit form is never sent a write-only value.
    if (part.writeOnly)
      throw new Error(
        `[press] the object ${name} has the write-only field ${part.name}; an object is saved whole, so it would be lost on every edit - make it a field of the form`,
      )

    const others = parts.filter((other) => other !== part && other.type !== 'keyvalue' && other.type !== 'custom')
    const eased =
      absent && part.required && said[part.name]?.required === undefined
        ? { required: false, requiredWhen: { any: others.map((other) => ({ when: other.name })) } }
        : {}
    const placed = renamed({ ...part, ...eased }, (field) => (own.has(field) ? `${name}.${field}` : field))

    return Object.assign(part, placed, {
      group,
      ...(shown ? { visible: placed.visible ? { all: [shown, placed.visible] } : shown } : {}),
      ...(override?.disabled
        ? { disabled: placed.disabled ? { any: [override.disabled, placed.disabled] } : override.disabled }
        : {}),
    })
  })
}

/** The names a form's sections, checks and copies may say: its fields', and an object's for all of its fields. */
export function namesIn(fields: Field[]): Set<string> {
  return new Set(fields.flatMap((field) => (field.group ? [field.name, field.group.name] : [field.name])))
}

/** Those names as fields' own: an object's name is each of its fields'. */
export function namedBy(fields: Field[], names: string[]): string[] {
  return names.flatMap((name) => {
    const parts = fields.filter((field) => field.group?.name === name).map((field) => field.name)

    return parts.length > 0 ? parts : [name]
  })
}

/** Any names, each with text: z.record(z.string(), z.string()). */
function isRecord(json: JsonSchema): boolean {
  return (
    ([] as string[]).concat(json.type ?? []).includes('object') &&
    !json.properties &&
    typeof json.additionalProperties === 'object' &&
    typeOf(json.additionalProperties).type === 'string'
  )
}

/** A date or date and time field is in the server's zone until a panel's says another - `TZ` is the process's, fixed at start. */
function zoned(fields: Field[]): Field[] {
  for (const field of fields) {
    if (field.type === 'datetime' || field.type === 'date') field.zone = here()
  }

  return fields
}

/**
 * A list's rows: the fields of its item's schema, as fieldsOf reads a form's,
 * held as the one kind of block a list is - so a row's conditions, uploads
 * and relations are read as a block's are. Rows do not nest.
 */
function withRows(field: Field, item: JsonSchema | null, override: FieldOverride | undefined): Field {
  if (field.type !== 'list') {
    if (field.rowKey)
      throw new Error(`[press] the field ${field.name} has a rowKey, which is for a list: z.array(z.object({...}))`)

    return field
  }

  const key = field.rowKey
  const all = rowFieldsOf(item, override?.fields ?? {})
  const rows = all.filter((row) => row.name !== key)

  if (key && item?.properties && rows.length === all.length)
    throw new Error(
      `[press] the list ${field.name} has rowKey '${key}', and its rows have no ${key}: say it in the schema`,
    )

  // A row just added has none yet.
  if (key && item?.required?.includes(key))
    throw new Error(`[press] the list ${field.name} needs its rowKey ${key} optional: a row just added has none`)

  if (rows.some((row) => row.type === 'list' || row.type === 'blocks')) {
    throw new Error(`[press] the list ${field.name} has a list or blocks in its rows; they do not nest`)
  }

  const object = rows.find((row) => row.group)?.group

  if (object)
    throw new Error(
      `[press] the list ${field.name} has the object ${object.name} in its rows; say its fields in the row, or give it type: 'custom'`,
    )

  // A list is saved whole, and the edit form is never sent a write-only
  // value: one in a row would be emptied by every save that did not retype it.
  for (const row of rows) {
    if (row.writeOnly)
      throw new Error(
        `[press] the list ${field.name} has the write-only field ${row.name} in its rows; a row is saved whole, so it would be lost on every edit`,
      )
  }

  return Object.assign(field, { blocks: [{ name: ROW, label: field.label, fields: rows }] })
}

/** The kind of block a list's row is posted as. */
export const ROW = 'row'

function rowFieldsOf(item: JsonSchema | null, overrides: Overrides): Field[] {
  if (!item?.properties && Object.keys(overrides).length === 0) {
    throw new Error(
      "[press] a list's rows are z.object({...}) - or, for a schema with no JSON Schema, fields: { ... } naming each",
    )
  }

  const rows = fieldsIn(
    {
      '~standard': {
        version: 1,
        vendor: 'press',
        validate: (value: unknown) => ({ value }),
        jsonSchema: { input: () => item ?? {}, output: () => item ?? {} },
      },
    } as unknown as FormSchema,
    overrides,
  )

  for (const row of rows) {
    if (row.unique && !row.options && !row.relation)
      throw new Error(`[press] the field ${row.name} is unique, which is for a select: give it options or a relation`)
  }

  return rows
}

/**
 * A blocks or list field's value as blocks: a list's rows are its one kind's
 * data, the same objects, so what is written to one is written to the row.
 */
export function itemsOf(
  field: Field,
  value: unknown,
): { type: string; data: Record<string, unknown>; from?: number }[] {
  if (!Array.isArray(value)) return []

  return field.type === 'list'
    ? (value as Record<string, unknown>[]).map((data) => ({ type: ROW, data: data ?? {} }))
    : value
}

/** A field that depends on another names one the form has, or the form fails at startup rather than never showing it. */
function connected(fields: Field[]): Field[] {
  const names = new Set(fields.map((field) => field.name))

  for (const field of fields) {
    for (const [word, condition] of [
      ['shown', field.visible],
      ['disabled', field.disabled],
      ['required', field.requiredWhen],
    ] as const) {
      for (const name of condition ? fieldsRead(condition) : []) {
        if (name === field.name || !names.has(name))
          throw new Error(
            `[press] the field ${field.name} is ${word} when ${name}, and the form has no other field of that name`,
          )
      }
    }

    for (const option of field.options ?? []) {
      for (const name of option.visible ? fieldsRead(option.visible) : []) {
        if (name === field.name || !names.has(name))
          throw new Error(
            `[press] the option ${option.value} of ${field.name} is offered when ${name}, and the form has no other field of that name`,
          )
      }
    }

    if ((field.only || field.ofRow) && !field.relation)
      throw new Error(`[press] the field ${field.name} has only without a relation to narrow`)

    for (const name of Object.values(field.where ?? {})) {
      if (!field.relation) throw new Error(`[press] the field ${field.name} has where without a relation to narrow`)
      if (name === field.name || !names.has(name))
        throw new Error(
          `[press] the field ${field.name} is narrowed by ${name}, and the form has no other field of that name`,
        )
    }

    if (typeof field.currency === 'object' && 'field' in field.currency) {
      const name = field.currency.field

      if (name === field.name || !names.has(name))
        throw new Error(
          `[press] the field ${field.name} is in the currency of ${name}, and the form has no other field of that name`,
        )
    }

    for (const { fields: inner } of field.blocks ?? []) {
      for (const { name, currency } of inner) {
        if (
          typeof currency === 'object' &&
          'form' in currency &&
          (currency.form === field.name || !names.has(currency.form))
        )
          throw new Error(
            `[press] the field ${name} in ${field.name} is in the currency of the form's ${currency.form}, and the form has no other field of that name`,
          )
      }
    }

    if (field.from && (field.from.field === field.name || !names.has(field.from.field))) {
      throw new Error(
        `[press] the field ${field.name} is made from ${field.from.field}, and the form has no other field of that name`,
      )
    }
  }

  return fields
}

/**
 * The fields as one form sees them: each condition's facts and `editing`
 * decided, so what is left reads only the form's own fields - what the
 * browser can apply as the visitor types. A field that changes is a copy,
 * and keeps its schemas and storage. Settled the same way where the form is
 * drawn and where it is saved, so the two agree. A field an edit may disable
 * is marked as keeping what the record has; one in a row is not, as a row
 * has no record of its own to read.
 */
export function settled(fields: Field[], situation: Situation, inner = false): Field[] {
  return fields.map((field) => {
    const visible = field.visible && settle(field.visible, situation)
    const disabled = field.disabled && settle(field.disabled, situation)
    const keeps = field.disabled !== undefined && situation.editing && !inner
    const requiredWhen = field.requiredWhen && settle(field.requiredWhen, situation)
    const options = field.options?.some((option) => option.visible)
      ? field.options.map((option) =>
          option.visible ? { ...option, visible: settle(option.visible, situation) } : option,
        )
      : field.options
    // Only an instant has a zone to be shown in; a date is a day, and a driver's Date is the server's.
    const zone = field.type === 'datetime' ? (situation.zone ?? field.zone) : field.zone
    const blocks = field.blocks?.map((block) => {
      const own = settled(block.fields, situation, true)

      return own.every((one, index) => one === block.fields[index]) ? block : { ...block, fields: own }
    })

    if (
      visible === field.visible &&
      disabled === field.disabled &&
      keeps === (field.keeps ?? false) &&
      requiredWhen === field.requiredWhen &&
      options === field.options &&
      zone === field.zone &&
      blocks?.every((block, index) => block === field.blocks![index]) !== false
    )
      return field

    return carrying(field, {
      ...field,
      ...(visible ? { visible } : {}),
      ...(disabled ? { disabled } : {}),
      ...(keeps ? { keeps } : {}),
      ...(requiredWhen ? { requiredWhen } : {}),
      ...(options ? { options } : {}),
      ...(zone ? { zone } : {}),
      ...(blocks ? { blocks } : {}),
    })
  })
}

/**
 * Each block of each blocks field checked by its own schema, its data
 * replaced by what the schema parsed it to. A refusal is keyed
 * `name.index.field`, where the form shows it.
 */
async function checkBlocks(
  fields: Field[],
  values: Record<string, unknown>,
  apply: boolean,
): Promise<Record<string, string[]>> {
  const errors: Record<string, string[]> = {}

  for (const field of fields) {
    const schemas = schemasOf.get(field)
    const list = values[field.name]

    if (!schemas || !Array.isArray(list)) continue

    for (const [index, item] of (list as { type: string; data: Record<string, unknown> }[]).entries()) {
      const schema = schemas.get(item.type)

      if (!schema) {
        errors[`${field.name}.${index}`] = [`There is no ${item.type} block.`]
        continue
      }

      const result = await schema['~standard'].validate(item.data)

      if (!result.issues) {
        if (apply) item.data = result.value as Record<string, unknown>
        continue
      }

      const inner = field.blocks?.find((candidate) => candidate.name === item.type)?.fields ?? []

      for (const [path, messages] of Object.entries(onCustom(inner, issuesToErrors(result.issues), item.data))) {
        errors[`${field.name}.${index}${path ? `.${path}` : ''}`] = messages
      }
    }
  }

  return errors
}

export type Parsed<Values> = { ok: true; values: Values } | { ok: false; errors: Record<string, string[]> }

/** An upload waiting for the rest of the form to pass. */
interface Upload {
  path: string
  storage: Storage
  /** Keeps it: put() for a file that came with the form, claim() for one already in the bucket. */
  store: () => Promise<string>
  keep: (value: string) => void
}

/**
 * Finds each file field's upload, here and inside blocks. A file the field
 * does not accept, or too large, is refused under it. A kept value the
 * record did not have is dropped: anyone can post a string, and it would
 * otherwise save a url of their choosing as though it had been uploaded.
 *
 * `had` is null when nobody could say what the record had - a blueprint's
 * form edited from a page, which has a key and no source to find it by. A
 * kept value is then left out of the values altogether, neither trusted nor
 * taken as "emptied": saving null there erased the file of every record
 * edited without choosing a new one.
 */
async function uploadsIn(
  fields: Field[],
  values: Record<string, unknown>,
  had: Record<string, unknown>[] | null,
  at: string,
  uploads: Upload[],
  refused: Record<string, string[]>,
  words: UploadWords,
  scope: UploadScope,
  place = '',
) {
  for (const field of fields) {
    const path = at + field.name
    const value = values[field.name]

    if (field.type === 'blocks' || field.type === 'list') {
      const before = itemsOf(field, had?.[0]?.[field.name])

      for (const [index, item] of itemsOf(field, value).entries()) {
        const spec = field.blocks?.find((candidate) => candidate.name === item.type)
        const same = before.filter((block) => block?.type === item.type && block.data).map((block) => block.data!)

        if (spec)
          await uploadsIn(
            spec.fields,
            item.data,
            had && same,
            `${path}.${index}.`,
            uploads,
            refused,
            words,
            scope,
            `${place}${field.name}/${item.type}/`,
          )
      }

      continue
    }

    if (field.type !== 'file' && field.type !== 'image') continue

    const storage = storageOf.get(field)!
    const keep = (kept: string) => (values[field.name] = kept)

    if (typeof value === 'string' && storage.claim && isToken(value)) {
      const key = await keyIn(value, place + field.name, scope)

      if (key === null) refused[path] = [words.uploadExpired]
      else uploads.push({ path, storage, keep, store: () => storage.claim(key, claiming(field, path, scope)) })

      continue
    }

    if (typeof value === 'string' && !had?.some((record) => record[field.name] === value)) {
      if (field.nullable && had) values[field.name] = null
      else delete values[field.name]
    }

    if (value instanceof Blob) {
      const file = value as File
      const refusal = storage.put ? await refusalOf(field, file, words) : words.uploadNeedsScript

      if (refusal !== null) refused[path] = [refusal]
      else
        uploads.push({
          path,
          storage,
          keep,
          store: () => storage.put!(file, { field: path, tenant: scope.tenant, record: scope.record }),
        })

      continue
    }

    if (field.required && (values[field.name] === undefined || values[field.name] === null))
      refused[path] = [words.chooseFile]
  }
}

/** Blocks, then the whole form, each against its schema. */
async function check<Schema extends FormSchema>(
  target: { schema: Schema; fields: Field[] },
  values: Record<string, unknown>,
  form: FormData,
  apply: boolean,
): Promise<Parsed<ValuesOf<Schema>>> {
  const blocks = await checkBlocks(target.fields, values, apply)
  const result = await target.schema['~standard'].validate(nest(target.fields, values, form))

  if (!result.issues && Object.keys(blocks).length === 0) return { ok: true, values: result.value as ValuesOf<Schema> }

  return {
    ok: false,
    errors: { ...(result.issues ? onCustom(target.fields, issuesToErrors(result.issues), values) : {}), ...blocks },
  }
}

/**
 * A custom, keyvalue or lines field's refusals under its own name, a list's
 * rows' too. The schema refuses a part of the value - `content.root.props.title` -
 * and the form has one place to say so for all of it, so the part's path goes
 * in front of its message; a line's own text does, since its number is of the
 * lines without the ones left empty.
 */
function onCustom(
  fields: Field[],
  errors: Record<string, string[]>,
  values: Record<string, unknown>,
): Record<string, string[]> {
  const whole = (field: Field) => field.type === 'custom' || field.type === 'keyvalue' || field.type === 'lines'
  const custom = fields.filter(whole).map((field) => field.name)
  // A line's text goes in front, in a list's rows too: `lines` holds each as name, or list.name.
  const lines = new Set(
    fields.flatMap((field) =>
      field.type === 'list'
        ? field
            .blocks![0]!.fields.filter((inner) => inner.type === 'lines')
            .map((inner) => `${field.name}.${inner.name}`)
        : field.type === 'lines'
          ? [field.name]
          : [],
    ),
  )
  const rows = new Map(
    fields.flatMap((field): [string, string[]][] =>
      field.type === 'list' ? [[field.name, field.blocks![0]!.fields.filter(whole).map((inner) => inner.name)]] : [],
    ),
  )
  const ownerOf = (path: string): string | undefined => {
    const own = custom.find((name) => path.startsWith(`${name}.`))

    if (own) return own

    const [list, at, inner, ...rest] = path.split('.')

    return rest.length > 0 && rows.get(list!)?.includes(inner!) ? `${list}.${at}.${inner}` : undefined
  }

  if (custom.length === 0 && ![...rows.values()].some((names) => names.length > 0)) return errors

  const out: Record<string, string[]> = {}

  for (const [path, messages] of Object.entries(errors)) {
    const owner = ownerOf(path)
    const key = owner ?? path
    const part = path
      .split('.')
      .reduce<unknown>((held, name) => (held as Record<string, unknown> | null)?.[name], values)
    const line =
      owner !== undefined &&
      lines.has(
        owner
          .split('.')
          .filter((_, at) => at !== 1)
          .join('.'),
      )
    const about = line && typeof part === 'string' ? `"${part.length > 40 ? `${part.slice(0, 40)}…` : part}"` : null
    const said = owner ? messages.map((message) => `${about ?? path.slice(owner.length + 1)}: ${message}`) : messages

    out[key] = [...(out[key] ?? []), ...said]
  }

  return out
}

/** A file storage kept, and how to take it back. */
export interface StoredUpload {
  /** What storage answered: what the record was about to save. */
  value: string
  field: string
  storage: Storage
  tenant: Tenant | null
  record: string | null
}

export interface ParseOptions {
  /**
   * Only asked, not saved: a wizard's Next, a field just left. Every check
   * runs but storing an upload - a file waiting to be kept is not refused for
   * waiting - and what passes is not a value anyone writes.
   */
  dry?: boolean
  /**
   * The record being edited, as it was: the values a file field may keep
   * without uploading again. Null for a new record. Left out when there is a
   * record and nobody can say what it had, and a kept value is then left out
   * of the values rather than believed.
   */
  current?: Record<string, unknown> | null
  /** Handed to storage with each upload. */
  tenant?: Tenant | null
  /** And the key of the record being edited. */
  record?: string | null
  /** Which form this is, as its uploads were signed for: one signed for another form is refused. */
  form?: string
  /**
   * A check the schema cannot make - a relation that must be one of the
   * visitor's - run once the form has passed and before any file is stored.
   * What it refuses is answered under its fields, as the schema's are.
   */
  also?: (values: Record<string, unknown>) => Promise<Record<string, string[]>>
  /** Filled with each file as it is stored, for discard() if the save that follows does not happen. */
  stored?: StoredUpload[]
  /** What a refused file, or a field required by its condition and left empty, is told, in the panel's words. English unless given. */
  messages?: UploadWords & Pick<Messages, 'fillIn' | 'notAnOption' | 'alreadyChosen' | 'pairUnnamed' | 'pairTwice'>
  /** The app's facts for the form's conditions, as it was drawn with them. */
  facts?: Facts
  /** The time zone its date and time fields were drawn in. The server's unless given. */
  zone?: string
}

/**
 * A save that happened, and then failed: the row was written, and what came
 * back could not be read - an installed plugin that answered 2xx with no row,
 * or a source of your own whose write committed before something after it
 * threw. Thrown from create or update, it keeps the files the save stored,
 * since the record now names them, where any other error takes them back.
 */
export class WrittenError extends Error {
  override name = 'WrittenError'
}

/**
 * Thrown from the update of a resource with a `version`: nothing was written,
 * since the record no longer held context.version. The save is refused as one
 * of a record someone else changed, and what was typed is kept.
 */
export class RecordChangedError extends Error {
  override name = 'RecordChangedError'

  constructor(message = 'The record changed since it was read') {
    super(message)
  }
}

/**
 * Takes back the files a save stored, where their storage can: the save
 * they were stored for did not happen. A storage that fails at it is logged,
 * not thrown - the refusal the visitor is owed is the save's.
 */
export async function discard(stored: StoredUpload[]): Promise<void> {
  for (const upload of stored.splice(0)) {
    try {
      await upload.storage.remove?.(upload.value, { field: upload.field, tenant: upload.tenant, record: upload.record })
    } catch (error) {
      console.error(
        `[press] the upload ${upload.value} was stored for a save that did not happen, and could not be removed`,
        error,
      )
    }
  }
}

/** A form's values as a save reads them, with nothing checked and nothing stored: what a summary is of. */
export function unchecked(
  target: { fields: Field[] },
  form: FormData,
  options: Pick<ParseOptions, 'current' | 'facts' | 'zone'>,
): Record<string, unknown> {
  const editing = options.current !== null
  const fields = settled(target.fields, { editing, facts: options.facts ?? {}, zone: options.zone })
  const current = options.current && flat(fields, options.current)
  const values = valuesFrom({ fields }, form, editing, (name) => current?.[name])

  keptDisabled(fields, form, values, current)

  return nest(fields, values, form)
}

/**
 * A submitted form checked against its schema, with each refusal under its
 * field. Uploads are kept last: the form is checked with them still files,
 * and only when nothing else is wrong is each one stored and the form
 * checked again with what storage answered - so a refused save leaves no
 * file behind.
 */
export async function parse<Schema extends FormSchema>(
  target: { schema: Schema; fields: Field[] },
  form: FormData,
  options: ParseOptions = {},
): Promise<Parsed<ValuesOf<Schema>>> {
  // Null is a new record; a record, or nobody able to say, is an edit.
  const editing = options.current !== null

  // Only the schema and fields: a blueprint's other getters may throw for what it cannot do.
  target = {
    schema: target.schema,
    fields: settled(target.fields, { editing, facts: options.facts ?? {}, zone: options.zone }),
  }

  const current = options.current && flat(target.fields, options.current)
  const values = valuesFrom(target, form, editing, (name) => current?.[name])
  const left = [...keptWriteOnly(target.fields, values, current), ...keptDisabled(target.fields, form, values, current)]
  // An object is saved whole, so what it keeps is saved with it.
  const kept = left.filter((name) => !target.fields.some((field) => field.name === name && field.group))

  keptInBlocks(target.fields, values, current)
  const scope: UploadScope = {
    form: options.form ?? '',
    tenant: options.tenant ?? null,
    record: options.record ?? null,
  }
  const uploads: Upload[] = []
  // Required while a condition holds, and left empty: the schema cannot say
  // so, as the field is optional to it.
  const refused: Record<string, string[]> = unmet(
    target.fields,
    form,
    '',
    options.messages ?? english,
    (name) => current?.[name],
  )

  // Left empty by an edit and kept as the record has it: not missing.
  for (const name of left) delete refused[name]
  const also = async (checked: Record<string, unknown>): Promise<Parsed<ValuesOf<Schema>> | null> => {
    const errors = (await options.also?.(checked)) ?? {}

    return Object.keys(errors).length > 0 ? { ok: false, errors } : null
  }

  await uploadsIn(
    target.fields,
    values,
    current === undefined ? null : current ? [current] : [],
    '',
    uploads,
    refused,
    options.messages ?? english,
    scope,
  )

  if (uploads.length === 0 && Object.keys(refused).length === 0) {
    const checked = without(await check(target, values, form, true), kept)

    return checked.ok ? ((await also(checked.values as Record<string, unknown>)) ?? checked) : checked
  }

  const waiting = new Set(uploads.map((upload) => upload.path))
  const first = await check(target, values, form, false)
  const others = first.ok ? {} : Object.fromEntries(Object.entries(first.errors).filter(([path]) => !waiting.has(path)))

  if (Object.keys(others).length > 0 || Object.keys(refused).length > 0)
    return { ok: false, errors: { ...others, ...refused } }

  const unrelated = await also(values)

  if (unrelated) return unrelated

  // Asked, and nothing but storing is left: nothing a check may do.
  if (options.dry) return { ok: true, values: values as ValuesOf<Schema> }

  const stored = options.stored ?? []

  // A storage that fails part way, or answers what the schema then refuses,
  // is a save that did not happen either.
  try {
    for (const upload of uploads) {
      const value = await upload.store()

      stored.push({ value, field: upload.path, storage: upload.storage, tenant: scope.tenant, record: scope.record })
      upload.keep(value)
    }
  } catch (error) {
    await discard(stored)

    throw error
  }

  const checked = without(await check(target, values, form, true), kept)

  if (!checked.ok) await discard(stored)

  return checked
}

/**
 * The fields an edit's condition disabled, each given the value the record
 * has: the browser did not send them, and the save is not theirs to change.
 * Answered like keptWriteOnly's, so the stored value is checked and never
 * written back.
 */
function keptDisabled(
  fields: Field[],
  form: FormData,
  values: Record<string, unknown>,
  current: Record<string, unknown> | null | undefined,
): string[] {
  if (!current) return []

  const { read } = resolved(fields, readerOf(fields, form), (name) => current[name])

  return fields.flatMap((field) => {
    const had = current[field.name]

    if (!field.disabled || !holds(field.disabled, read) || field.name in values || had === undefined || had === null)
      return []

    values[field.name] = had

    return [field.name]
  })
}

/**
 * The fields required now by their condition and left empty, under their
 * names - inside each block as well, as `content.2.title`. A hidden or
 * disabled field is not asked for: the browser could not have sent it.
 */
function unmet(
  fields: Field[],
  form: FormData,
  prefix: string,
  words: Pick<Messages, 'fillIn' | 'notAnOption' | 'alreadyChosen' | 'pairUnnamed' | 'pairTwice'>,
  had?: (name: string) => unknown,
): Record<string, string[]> {
  const named = fields.map((field) => inBlock(field, prefix))
  const { read, off } = resolved(named, readerOf(named, form), had)
  const refused: Record<string, string[]> = {}

  for (const [index, field] of named.entries()) {
    const spec = fields[index]!

    if (off.has(field.name)) continue

    if (spec.type === 'blocks' || spec.type === 'list') {
      for (let at = 0; form.has(`${field.name}.${at}.$type`); at++) {
        const kind = spec.blocks?.find((candidate) => candidate.name === String(form.get(`${field.name}.${at}.$type`)))

        if (kind) Object.assign(refused, unmet(kind.fields, form, `${field.name}.${at}.`, words))
      }

      // A unique row field: the second row to pick a value is refused it.
      for (const inner of spec.type === 'list' ? spec.blocks![0]!.fields.filter((candidate) => candidate.unique) : []) {
        const seen = new Set<string>()

        for (let at = 0; form.has(`${field.name}.${at}.$type`); at++) {
          const value = String(form.get(`${field.name}.${at}.${inner.name}`) ?? '')

          if (value === '') continue
          if (seen.has(value)) refused[`${field.name}.${at}.${inner.name}`] = [words.alreadyChosen]

          seen.add(value)
        }
      }
    }

    if (spec.type === 'keyvalue') {
      const seen = new Set<string>()

      // As an object the second would silently replace the first.
      for (const [key, value] of pairsOf(field.name, form)) {
        if (key === '') refused[field.name] = [format(words.pairUnnamed, { value })]
        else if (seen.has(key)) refused[field.name] = [format(words.pairTwice, { key })]

        seen.add(key)
      }
    }

    if (field.requiredWhen && holds(field.requiredWhen, read) && missing(field, form))
      refused[field.name] = [words.fillIn]

    // An option offered only under a condition, picked while it does not hold.
    const picks = field.multiple ? form.getAll(field.name).map(String) : [read(field.name)]
    const withheld = field.options?.some(
      (option) => option.visible && picks.includes(option.value) && !holds(option.visible, read),
    )

    if (withheld) refused[field.name] = [words.notAnOption]
  }

  return refused
}

/** Whether a post left a field empty, as its control would send it. */
function missing(field: Field, form: FormData): boolean {
  if (field.type === 'toggle') return !form.has(field.name)
  if (field.type === 'blocks' || field.type === 'list') return !form.has(`${field.name}.0.$type`)

  if (field.type === 'keyvalue') return pairsOf(field.name, form).length === 0

  return !form.getAll(field.name).some((entry) => (typeof entry === 'string' ? entry.trim() !== '' : entry.size > 0))
}

/**
 * The write-only fields an edit left empty, each given the value the record
 * has so a schema that requires one still passes. The names are answered, and
 * without() takes them out of what is saved: the stored value is checked, and
 * never written back - a password hashed on save would be hashed twice.
 * Nothing is filled when nobody can say what the record had; a schema that
 * requires the field then says so, and wants an edit schema where it may be
 * absent.
 */
function keptWriteOnly(
  fields: Field[],
  values: Record<string, unknown>,
  current: Record<string, unknown> | null | undefined,
): string[] {
  if (!current) return []

  const kept: string[] = []

  for (const field of fields) {
    const had = current[field.name]

    // A custom field an edit did not post - its editor never ran - is kept
    // the same way: checked as stored, and left out of the save.
    if (
      !(field.writeOnly || field.type === 'custom') ||
      field.name in values ||
      had === undefined ||
      had === null ||
      had === ''
    )
      continue

    values[field.name] = had
    kept.push(field.name)
  }

  return kept
}

/**
 * The write-only fields inside blocks that an edit left empty, given what the
 * block had. The edit form is not sent them, as it is not sent one at the top;
 * but a block list is saved whole, so here the stored value is written back,
 * found by the place the block stood in the record (`from`), and only for a
 * block of the same kind. Nothing is filled when nobody can say what the
 * record had. `from` itself is never saved.
 */
function keptInBlocks(
  fields: Field[],
  values: Record<string, unknown>,
  current: Record<string, unknown> | null | undefined,
): void {
  for (const field of fields) {
    const list = values[field.name]

    if (!field.blocks || field.type === 'list' || !Array.isArray(list)) continue

    const before =
      current && Array.isArray(current[field.name])
        ? (current[field.name] as { type?: string; data?: Record<string, unknown> }[])
        : []

    for (const item of list as PostedBlock[]) {
      const had = item.from === undefined ? undefined : before[item.from]
      const spec = field.blocks.find((candidate) => candidate.name === item.type)

      delete item.from

      if (!spec || !had || had.type !== item.type || !had.data) continue

      for (const inner of spec.fields) {
        const stored = had.data[inner.name]

        if (
          inner.writeOnly &&
          (item.data[inner.name] === undefined || item.data[inner.name] === '') &&
          stored !== undefined &&
          stored !== null &&
          stored !== ''
        ) {
          item.data[inner.name] = stored
        }
      }
    }
  }
}

function without<Values>(parsed: Parsed<Values>, kept: string[]): Parsed<Values> {
  if (parsed.ok) for (const name of kept) delete (parsed.values as Record<string, unknown>)[name]

  return parsed
}

/** The resources a form's relation fields name, the ones inside its blocks too. */
export function relationsIn(fields: Field[]): string[] {
  return [
    ...new Set(
      fields.flatMap((field) => [
        ...(field.relation ? [field.relation] : []),
        ...(field.blocks ?? []).flatMap((block) => relationsIn(block.fields)),
      ]),
    ),
  ]
}

/** The relation fields held to a fixed value by `only`, the ones inside blocks too. */
export function limitedIn(fields: Field[]): Field[] {
  return fields.flatMap((field) => [
    ...(field.relation && field.only ? [field] : []),
    ...(field.blocks ?? []).flatMap((block) => limitedIn(block.fields)),
  ])
}

/**
 * Each relation field with what was sent for it, here and inside blocks, at
 * the name the form shows its error under: `category`, or `content.2.author`.
 */
export function relatedIn(
  fields: Field[],
  values: Record<string, unknown>,
  at = '',
): {
  path: string
  relation: string
  value: unknown
  where?: Record<string, string>
  only?: Record<string, string>
  beside: Record<string, unknown>
}[] {
  values = flat(fields, values)

  return fields.flatMap((field) => {
    const value = values[field.name]

    if (field.blocks) {
      return itemsOf(field, value).flatMap((item, index) => {
        const spec = field.blocks!.find((candidate) => candidate.name === item?.type)

        return spec && item.data ? relatedIn(spec.fields, item.data, `${at}${field.name}.${index}.`) : []
      })
    }

    if (!field.relation) return []

    // A select of several: each pick is an id the browser sent, checked as one.
    return (field.multiple && Array.isArray(value) ? value : [value])
      .filter((one) => one !== undefined && one !== null && one !== '')
      .map((one) => ({
        path: at + field.name,
        relation: field.relation!,
        value: one,
        ...(field.where ? { where: field.where } : {}),
        ...(field.only ? { only: field.only } : {}),
        beside: values,
      }))
  })
}

/**
 * Saved values as a plugin may be told them: without the fields the form
 * marks write-only, here and inside blocks. A password that was just saved
 * is not something to hand to whoever listens for changes.
 */
export function tellable(fields: Field[], values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).flatMap(([name, value]): [string, unknown][] => {
      const field = fields.find((candidate) => candidate.name === name)

      if (field?.writeOnly) return []
      if (!field?.blocks || !Array.isArray(value)) return [[name, value]]
      if (field.type === 'list')
        return [[name, itemsOf(field, value).map((row) => tellable(field.blocks![0]!.fields, row.data))]]

      return [
        [
          name,
          (value as { type?: string; data?: Record<string, unknown> }[]).map((item) => {
            const spec = field.blocks!.find((candidate) => candidate.name === item?.type)

            return spec && item.data ? { ...item, data: tellable(spec.fields, item.data) } : item
          }),
        ],
      ]
    }),
  )
}

export function humanize(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')

  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The url's filter values as a source is told them: a select's as it is, a
 * text filter's under contains, a date range's - 'from..to', either side
 * empty - under between. A value that is not a day is left out.
 */
export function filterQuery(
  filters: Filter[],
  given: Record<string, unknown>,
): Pick<ListQuery, 'filters' | 'contains' | 'between'> {
  const equal: Record<string, string> = {}
  const contains: Record<string, string> = {}
  const between: Record<string, { from?: string; to?: string }> = {}

  for (const filter of filters) {
    const value = given[filter.key]

    if (typeof value !== 'string' || value === '') continue

    if (filter.type === 'select') equal[filter.key] = value
    else if (filter.type === 'text') contains[filter.key] = value
    else {
      const [from = '', to = ''] = value.split('..')
      const range = { ...(DAY.test(from) ? { from } : {}), ...(DAY.test(to) ? { to } : {}) }

      if (range.from || range.to) between[filter.key] = range
    }
  }

  return {
    filters: equal,
    ...(Object.keys(contains).length > 0 ? { contains } : {}),
    ...(Object.keys(between).length > 0 ? { between } : {}),
  }
}

/**
 * The day a value falls on, YYYY-MM-DD, for a date range: the one a date
 * column shows. A plain date is that day; a Date, a timestamp or an ISO
 * string with a time is an instant, on its day in the zone.
 */
export function dayOf(value: unknown, zone = here()): string | null {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  if (typeof value !== 'number' && typeof value !== 'string' && !(value instanceof Date)) return null
  if (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}/.test(value)) return null

  const at = new Date(value)

  return Number.isNaN(at.getTime()) ? null : dayIn(at, zone)
}

/** Whether a row's value is inside a date range, its ends included. */
export function inRange(value: unknown, { from, to }: { from?: string; to?: string }, zone?: string): boolean {
  const day = dayOf(value, zone)

  return day !== null && (!from || day >= from) && (!to || day <= to)
}

/** What a bulk action's toast says: "3 products published." with `done`, else "Publish: 3 products.". */
export function bulkToast(
  bulk: Pick<BulkAction, 'label' | 'done'>,
  count: number,
  noun: string,
  words: Pick<Messages, 'bulkDone' | 'bulkRan'> = english,
): string {
  return bulk.done
    ? format(words.bulkDone, { count, noun, done: bulk.done })
    : format(words.bulkRan, { label: bulk.label, count, noun })
}

/**
 * Whether this visitor may create the resource's records, or edit or delete
 * this one - never on a read-only resource. Asked where a button is drawn
 * and again where the action runs.
 */
export async function allows(
  resource: Pick<Resource, 'readOnly' | 'can'>,
  ...[operation, context, row]:
    | [operation: 'create', context: SourceContext]
    | [operation: 'update' | 'delete', context: SourceContext, row: unknown]
): Promise<boolean> {
  if (resource.readOnly) return false
  if (operation === 'create') return (await mayCreate(resource, context)) === true

  return granted(resource.can[operation], context, row)
}

/** Whether this visitor may create here now: yes, no, or no in the words can.create says why with. */
export async function mayCreate(
  resource: Pick<Resource, 'readOnly' | 'can'>,
  context: SourceContext,
): Promise<boolean | string> {
  if (resource.readOnly) return false

  const { create } = resource.can
  const answer = typeof create === 'function' ? await create(context) : (create ?? true)

  return answer === true || (typeof answer === 'string' && answer !== '' ? answer : false)
}

/**
 * What a record's version column holds, as the form carries it; undefined for
 * a resource with none. A row without the column is a mistake to say - every
 * save would pass - but settings start on defaults, which have none yet.
 */
export function versionOf(
  resource: Pick<Resource, 'name' | 'version' | 'single'>,
  row: Record<string, unknown>,
): string | undefined {
  const { name, version, single } = resource

  if (!version) return undefined

  const value = row[version]

  if (value === undefined && !single)
    throw new Error(`[press] ${name}'s version is ${version}, which its source's find did not answer`)

  return value === undefined || value === null ? '' : value instanceof Date ? value.toISOString() : String(value)
}

/** Whether this visitor has a page for the record: to edit it, or to see it where the resource has a view. */
export async function opens(
  resource: Pick<Resource, 'readOnly' | 'can' | 'view'>,
  context: SourceContext,
  row: unknown,
): Promise<boolean> {
  return resource.view !== null || (await allows(resource, 'update', context, row))
}

/** Whether a permission, said or not, lets this visitor in. */
export async function granted(
  permission: RecordPermission | undefined,
  context: SourceContext,
  row?: unknown,
): Promise<boolean> {
  if (permission === undefined) return true
  if (typeof permission === 'boolean') return permission

  return (await permission(context, row)) === true
}

/**
 * A relation narrowed by `where` to a resource that pages on the server: the
 * related rows whose columns hold the given values, asked through the
 * resource's own filters - which must declare each column, as ListQuery's
 * filters are only ever those. Null for a relation the browser narrows: one
 * to a resource loaded whole (mode: 'client'), or with no `where`.
 */
export function narrowedBy(field: Field, resources: Resource[], owner: string): Resource | null {
  if (!field.relation || !field.where) return null

  const related = resources.find((resource) => resource.name === field.relation)

  if (!related || related.mode === 'client') return null

  for (const column of Object.keys(field.where)) {
    if (!related.filters.some((filter) => filter.key === column && filter.type === 'select')) {
      throw new Error(
        `[press] ${owner}'s ${field.name} is narrowed by ${column}, so ${related.name} needs it as a filter: filters: ['${column}'], or { key: '${column}', type: 'relation' }`,
      )
    }
  }

  return related
}

/**
 * A record's values as a create form starts from them, for a Duplicate:
 * what the form has, without what is not copied. A file or an image would
 * leave two records naming one stored file, which removing it from either
 * would take from both; a write-only field is never sent to a form; `except`
 * is what must be unique. Inside a block or a list's rows, files are left out
 * the same way.
 */
export function copyOf(
  fields: Field[],
  record: Record<string, unknown>,
  except: string[] = [],
): Record<string, unknown> {
  const kept = (field: Field) => !field.writeOnly && !uploads(field)
  const left = namedBy(fields, except)

  record = flat(fields, record)

  return Object.fromEntries(
    fields.flatMap((field): [string, unknown][] => {
      if (!(field.name in record) || left.includes(field.name) || !kept(field)) return []

      const value = record[field.name]

      if (!field.blocks || !Array.isArray(value)) return [[field.name, value]]
      if (field.type === 'list')
        return [[field.name, itemsOf(field, value).map((row) => copyOf(field.blocks![0]!.fields, row.data))]]

      return [
        [
          field.name,
          (value as { type?: string; data?: Record<string, unknown> }[]).flatMap((item) => {
            const spec = field.blocks!.find((candidate) => candidate.name === item?.type)

            return spec && item.data ? [{ type: item.type, data: copyOf(spec.fields, item.data) }] : []
          }),
        ],
      ]
    }),
  )
}

/** Whether a field keeps an upload: a file, an image, or a custom field given storage. */
function uploads(field: Field): boolean {
  return field.type === 'file' || field.type === 'image' || (field.type === 'custom' && storageOf.has(field))
}

/**
 * A form a sheet can hold: nothing uploaded - in a block or a row either -
 * and no custom field that takes the whole screen.
 */
export function quickable(name: string, fields: Field[]): void {
  const found = tooWide(fields)

  if (found)
    throw new Error(
      `[press] ${name}: quickCreate needs a form without files, images or a full-screen field, and ${found.name} has one - leave it to the create page`,
    )
}

/** A row action's input, drawn in a sheet: without files, images or a full-screen field. */
/** Refuse an `only` that is a function where there is no row to ask it of. */
export function onRows(name: string, fields: Field[], own: boolean): void {
  for (const field of fields) {
    if (field.ofRow && !own)
      throw new Error(
        `[press] ${name}: ${field.name}'s only is a function of a row, which is for a field of a row action's input`,
      )
    if (field.ofRow && field.where)
      throw new Error(`[press] ${name}: ${field.name} has where beside an only that is a function of the row; use one`)

    for (const block of field.blocks ?? []) onRows(name, block.fields, false)
  }
}

export function sheetable(name: string, fields: Field[]): void {
  const found = tooWide(fields)

  if (found)
    throw new Error(
      `[press] ${name}: an action's input is drawn in a sheet, without files, images or a full-screen field, and ${found.name} has one`,
    )
}

function tooWide(list: Field[]): Field | undefined {
  return list.find(
    (field) =>
      uploads(field) ||
      field.layout === 'full' ||
      (field.blocks ?? []).some((block) => tooWide(block.fields) !== undefined),
  )
}

/** A read-only resource's schema where it says none: no fields, so nothing to filter by an enum. */
const NO_FIELDS = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: () => ({ value: {} }),
    jsonSchema: {
      input: () => ({ type: 'object', properties: {} }),
      output: () => ({ type: 'object', properties: {} }),
    },
  },
} as unknown as FormSchema

/** A read-only resource's source, whole: the saves the panel never offers refuse, should one be sent anyway. */
function readOnly<Row>(name: string, source: ListSource<Row>): DataSource<Row, Record<string, unknown>> {
  const refused = () => Promise.reject(new Error(`[press] ${name} is read-only`))

  return {
    list: (query, context) => source.list(query, context),
    find: (id, context) => source.find(id, context),
    ...extrasOf(source),
    create: refused,
    update: refused,
    delete: refused,
  }
}

/** An action's confirm: words a destructive one asks with, and only that. */
function confirmable(
  resource: string,
  kind: string,
  action: { name: string; destructive?: boolean; confirm?: string },
) {
  if (action.confirm === undefined) return
  if (typeof action.confirm !== 'string' || action.confirm.trim() === '')
    throw new Error(`[press] ${resource}: the ${kind} ${action.name}'s confirm is the words it asks with`)
  if (!action.destructive)
    throw new Error(
      `[press] ${resource}: the ${kind} ${action.name} has a confirm and is not destructive, so nothing asks it`,
    )
}
