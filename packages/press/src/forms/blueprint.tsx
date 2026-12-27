import type { ReactNode } from 'react'
import {
  browserChecks,
  fieldsOf,
  itemsOf,
  namedBy,
  namesIn,
  precognitiveChecked,
  relationsIn,
  sectionsChecked,
  rowsStarted,
  settled,
  startsOf,
  withData,
  asksForData,
  uploadsItself,
} from '../resource.js'
import { flat } from '../values.js'
import type { Facts } from '../conditions.js'
import type {
  Field,
  FieldOverride,
  FormSchema,
  FormSection,
  PrecognitiveOption,
  SourceContext,
  StepsOption,
  ValuesOf,
} from '../resource.js'
import { keepFormUpload, signFormUpload, submitForm } from './actions.js'
import { BLUEPRINT } from './brand.js'
import type { BlueprintParts } from './brand.js'
import { HONEYPOT } from './honeypot.js'
import { registerForm } from './registry.js'
import type { FormsTheme } from './theme.js'

interface BlueprintOptions {
  /** Unique in the app: the form is found by it when it is sent. Lowercase letters, digits and dashes. */
  name: string
  /** What draws `<blueprint.Form />`: import { shadcn } from '@rsc-kit/press/shadcn'. A blueprint only a panel draws needs none. */
  theme?: FormsTheme
  /** The submit button's words. Send to create and Save to update, unless said. */
  submit?: string
  /** What the visitor reads in place of the form once it is sent. */
  done?: string
  /** Where the visitor goes once it is sent, instead of `done`. */
  redirect?: string
  /**
   * A field people never see and bots fill in, for a form anyone may send.
   * On unless said; a form only signed-in people reach can turn it off.
   */
  honeypot?: boolean
  /**
   * What a field's condition may read besides the form's own fields, where a
   * page draws the form: `{ plan: 'pro' }`, read by `{ fact: 'plan', is:
   * 'pro' }`. Asked each time it is drawn and each time it is sent. In a
   * panel, the panel's own `facts` are read instead.
   */
  facts?: () => Facts | Promise<Facts>
  /**
   * Its fields under headings, as a resource's are:
   * `[{ title: 'You', fields: ['name', 'email'] }, ...]`. A field named in
   * none is drawn after them. A panel drawing the blueprint uses them too.
   */
  sections?: FormSection[]
  /**
   * The form that creates, one section at a time: Next checks a step's
   * fields - in the browser, then on the server, saving nothing - before the
   * next is shown, and the last step sends the whole form. An edit stays one
   * page. `{ server: false }` leaves the server's checks to the submit, and
   * Next checks in the browser alone.
   */
  steps?: StepsOption
  /**
   * Check fields with the server as they are left - the blueprint's own
   * checks, nothing saved - rather than only when the form is sent. `true`
   * for every field, or the ones only the server can judge: `['email']`.
   */
  precognitive?: PrecognitiveOption
}

export interface SchemaBlueprintDefinition<Schema extends FormSchema> extends BlueprintOptions {
  /** Any Standard Schema of an object: z.object(), v.object(), type({...}). It checks every submission, on the server. */
  form: Schema
  /** Labels, descriptions and controls the schema cannot say - or every field, for a schema that does not describe itself as JSON Schema. */
  fields?: Partial<Record<keyof ValuesOf<Schema> & string, FieldOverride>>
  /**
   * What a new submission that passed the schema does: store it, send it,
   * call an API. Throw an ActionValidationError and its messages land under
   * the fields. The context is whose
   * record it is: the tenant a panel's visitor is working in, and null from
   * a page or a panel without tenants.
   */
  handle?: (values: ValuesOf<Schema>, context: SourceContext) => unknown
  /** What a submission of `<blueprint.Form id={...} />` does, with that key. */
  update?: (values: ValuesOf<Schema>, key: string, context: SourceContext) => unknown
}

export interface BlueprintFormProps {
  /** The record's current values, for an edit. Only the blueprint's fields reach the browser. */
  values?: object
  /** The record's key: the form then updates it rather than creating one. */
  id?: string | number
  /**
   * What the visitor reads once it is sent, in place of the blueprint's
   * `done`, for this page alone: the same sign-up thanking each site in its
   * own words. Refused on a blueprint that redirects.
   */
  done?: string
}

/**
 * A form's fields and what saving it does, defined once and drawn anywhere:
 * as `<product.Form />` in a page, and as a panel's create and edit pages
 * with `defineResource({ form: product })`.
 */
export interface Blueprint extends BlueprintParts {
  /**
   * The form, in any page. Without `id` it creates; with it, it updates that
   * record, starting from `values`:
   *
   *     <profile.Form id={user.id} values={user} />
   *
   * The key comes back from the browser like any field, so the update must
   * check it may touch that record.
   */
  Form: (props: BlueprintFormProps) => ReactNode
}

/**
 * A form defined once - its fields, its checks, what saving it does - and
 * drawn wherever it is needed: a page, a panel, or both. From a Standard
 * Schema with `handle` and `update`:
 *
 *     export const product = defineBlueprint({
 *       name: 'product',
 *       theme: shadcn,
 *       form: productSchema,
 *       handle: (values) => db.insert(products).values(values),
 *       update: (values, id) => db.update(products).set(values).where(eq(products.id, id)),
 *     })
 *
 *     <product.Form />                              // creates
 *     <product.Form id={p.id} values={p} />         // updates
 *     defineResource<Product>()({ ..., form: product })
 */
export function defineBlueprint<Schema extends FormSchema>(definition: SchemaBlueprintDefinition<Schema>): Blueprint
export function defineBlueprint(definition: SchemaBlueprintDefinition<FormSchema>): Blueprint {
  const { name } = definition

  if (!/^[a-z0-9-]+$/.test(name)) {
    throw new Error(`[forms] a blueprint's name is lowercase letters, digits and dashes: ${JSON.stringify(name)}`)
  }

  if (definition.done !== undefined && definition.redirect !== undefined) {
    throw new Error(
      `[forms] the blueprint ${name} has both done and redirect; a sent form shows one or goes to the other`,
    )
  }

  if (definition.form === undefined) {
    throw new Error(`[forms] the blueprint ${name} needs a form schema`)
  }

  const sections = sectionsChecked(`[forms] the blueprint ${name}`, definition.sections, definition.steps)
  const steps = definition.steps ?? false
  const precognitive = precognitiveChecked(`[forms] the blueprint ${name}`, definition.precognitive)
  const overrides = (definition.fields ?? {}) as Record<string, FieldOverride | undefined>
  const schema = definition.form

  const create: BlueprintParts['create'] = definition.handle
    ? async (values, context) => definition.handle!(values as never, context)
    : null
  const update: BlueprintParts['update'] = definition.update
    ? async (values, key, context) => definition.update!(values as never, key, context)
    : null

  const drawn: { create?: Field[] } = {}

  const trapped = (fields: Field[]): Field[] => {
    if (definition.honeypot !== false && fields.some((field) => field.name === HONEYPOT)) {
      throw new Error(
        `[forms] the blueprint ${name} has a field named ${HONEYPOT}, which is the name its bot trap uses; rename it, or honeypot: false`,
      )
    }

    return fields
  }

  function createFields(): Field[] {
    if (drawn.create) return drawn.create

    return (drawn.create = trapped(fieldsOf(schema, overrides)))
  }

  // The fields are known now, so a section or a check naming one the form
  // lacks fails here, at startup.
  {
    const known = namesIn(createFields())
    const unknown = sections.flatMap((section) => section.fields).find((field) => !known.has(field))

    if (unknown)
      throw new Error(`[forms] the blueprint ${name}: a section names ${unknown}, which the form does not have`)

    const unchecked = Array.isArray(precognitive) ? precognitive.find((field) => !known.has(field)) : undefined

    if (unchecked)
      throw new Error(`[forms] the blueprint ${name}: precognitive names ${unchecked}, which the form does not have`)
  }

  const relations = Object.values(overrides).flatMap((override) => (override?.relation ? [override.relation] : []))

  // The ones a schema's fields name too, inside its blocks as well.
  for (const relation of relationsIn(createFields())) if (!relations.includes(relation)) relations.push(relation)

  registerForm({
    name,
    schema,
    get fields() {
      return createFields()
    },
    create,
    update,
    redirect: definition.redirect ?? null,
    honeypot: definition.honeypot !== false,
    drawn: definition.theme !== undefined,
    facts: async () => (await definition.facts?.()) ?? {},
  })

  const { theme } = definition

  function Form({ values, id, done: said }: BlueprintFormProps) {
    if (!theme) {
      throw new Error(
        `[forms] the blueprint ${name} has no theme to draw <${name}.Form /> with: theme: shadcn, from '@rsc-kit/press/shadcn'`,
      )
    }

    if (said !== undefined && definition.redirect !== undefined) {
      throw new Error(
        `[forms] <${name}.Form done=... /> is given a message, and the blueprint ${name} redirects; a sent form shows one or goes to the other`,
      )
    }

    const editing = id !== undefined && id !== null

    if (editing && !update)
      throw new Error(
        `[forms] <${name}.Form id={...} /> edits, and the blueprint ${name} has no update to save it with`,
      )
    if (!editing && !create)
      throw new Error(
        `[forms] <${name}.Form /> creates, and the blueprint ${name} has no create to save it with; pass the record's id to edit`,
      )

    const Draw = theme.BlueprintForm
    const key = editing ? String(id) : null
    const done =
      definition.redirect === undefined
        ? (said ?? definition.done ?? (editing ? 'Saved.' : 'Thank you. It was sent.'))
        : undefined
    // Facts and editing settled here, as the save settles them. Without
    // facts to ask for, the form is drawn at once.
    const draw = (facts: Facts, from: Field[]) => {
      const fields = rowsStarted(schema, settled(from, { editing, facts }))
      const drawn = editing ? editable(fields, values) : fields
      const checks = browserChecks(schema, drawn, editing)

      return (
        <Draw
          action={submitForm.bind(null, name, key)}
          fields={drawn}
          values={{ ...(editing ? {} : startsOf(schema, fields)), ...valuesFor(fields, values) }}
          submit={definition.submit ?? (editing ? 'Save' : 'Send')}
          {...(sections.length > 0 ? { sections } : {})}
          {...(steps && !editing ? { steps } : {})}
          {...(precognitive ? { precognitive: precognitive === true ? true : namedBy(fields, precognitive) } : {})}
          {...(checks ? { checks } : {})}
          {...(uploadsItself(fields)
            ? { uploads: { sign: signFormUpload.bind(null, name, key), keep: keepFormUpload.bind(null, name, key) } }
            : {})}
          {...(done === undefined ? {} : { done })}
          {...(definition.honeypot === false ? {} : { honeypot: HONEYPOT })}
        />
      )
    }

    const asked = definition.facts

    if (!asked && !asksForData(createFields())) return draw({}, createFields())

    async function Asked() {
      const [facts, from] = await Promise.all([
        asked?.(),
        withData(createFields(), { record: values ?? null, tenant: null }),
      ])

      return draw(facts ?? {}, from)
    }

    return <Asked />
  }

  return {
    [BLUEPRINT]: true,
    name,
    schema,
    get fields() {
      return createFields()
    },
    relations,
    sections,
    steps,
    precognitive,
    create,
    update,
    Form,
  }
}

/**
 * Only the form's own fields go to the browser: a record handed over whole
 * would carry every column it has - a password's hash, a token - into the page.
 * And not the ones the form marks write-only: an edit shows those empty, and
 * saving one empty keeps what is stored.
 *
 * Inside a block too, where the edit can say what the record had (`inBlocks`,
 * the panel's): each block is sent with `from`, where it stands in the record,
 * which the form posts back so the save can find what it held. A blueprint on
 * a page of your own has a key and no record to read, so there a block's
 * write-only value is still sent: a block list is saved whole, and one left
 * out would be lost.
 */
export function valuesFor(fields: Field[], values: object | undefined, inBlocks = false): Record<string, unknown> {
  if (!values) return {}

  const record = flat(fields, values as Record<string, unknown>)

  return Object.fromEntries(
    fields.flatMap((field): [string, unknown][] => {
      if (!(field.name in record) || field.writeOnly) return []

      const value = record[field.name]

      if (!inBlocks || !field.blocks || !Array.isArray(value)) return [[field.name, value]]
      if (field.type === 'list')
        return [
          [
            field.name,
            itemsOf(field, value).map((row) => ({
              ...valuesFor(field.blocks![0]!.fields, row.data),
              ...(field.rowKey && field.rowKey in row.data ? { [field.rowKey]: row.data[field.rowKey] } : {}),
            })),
          ],
        ]

      return [
        [
          field.name,
          (value as { type?: string; data?: Record<string, unknown> }[]).map((item, from) => {
            const spec = field.blocks!.find((candidate) => candidate.name === item?.type)

            return spec && item.data ? { ...item, data: valuesFor(spec.fields, item.data), from } : item
          }),
        ],
      ]
    }),
  )
}

/**
 * The fields as an edit draws them: a write-only one is not required there,
 * since leaving it empty is how it is kept. Given the record, a secret says
 * whether it holds one - `stored`, a yes or no - and nothing more of it.
 */
export function editable(fields: Field[], record?: object): Field[] {
  const values = record && flat(fields, record as Record<string, unknown>)

  return fields.map((field) => {
    if (field.blocks)
      return { ...field, blocks: field.blocks.map((block) => ({ ...block, fields: editable(block.fields) })) }

    const drawn = field.writeOnly && field.required ? { ...field, required: false } : field

    if (field.type !== 'secret' || !values) return drawn

    const had = values[field.name]

    return {
      ...drawn,
      stored: had !== undefined && had !== null && had !== '',
      // The schema wants one: a Clear would only ever be refused.
      ...(field.required && !field.nullable ? { kept: true } : {}),
    }
  })
}
