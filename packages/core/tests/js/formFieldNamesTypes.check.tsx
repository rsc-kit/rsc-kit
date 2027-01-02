/**
 * <Form>'s error() and clearErrors(), typed from the action's input - checked by
 * the typechecker, not at runtime. `bun run typecheck` runs it.
 *
 * `error('nmae')` compiled and showed nothing, ever. The names are read off the
 * action: the input of one built with createActionClient, or the FormFields a
 * wrapper declares. Open, as before, when the action says nothing.
 */
import { z } from 'zod'
import { createActionClient } from '../../src/action'
import Form, { useField, useForm, type FieldNamesOf, type FormFields } from '../../src/js/Form'

const action = createActionClient()
const signUp = action.input(z.object({ email: z.string(), plan: z.enum(['free', 'pro']) })).handler(async () => 'ok')

export const client = (
  <Form action={signUp}>
    {({ error }) => {
      // @ts-expect-error not an input of signUp
      error('emial')

      return error('email') ?? error('plan')
    }}
  </Form>
)

// A field the form itself declares is a name too, even if the action does not take it.
export const declared = (
  <Form action={signUp} defaultValues={{ email: '', confirm: '' }}>
    {({ error }) => error('confirm') ?? error('email')}
  </Form>
)

// Nothing is claimed when the action says nothing: a function of a FormData, or a url.
const untyped = async (_: FormData) => {}

export const plain = <Form action={untyped}>{({ error }) => error('anything.at.all')}</Form>

export const url = <Form action="/search">{({ error }) => error('q')}</Form>

// For a component below the form to type its own props.
export const names: FieldNamesOf<typeof signUp> = 'plan'
// @ts-expect-error not an input of signUp
export const wrongName: FieldNamesOf<typeof signUp> = 'nmae'
export const anyName: FieldNamesOf<typeof untyped> = 'whatever'

// A cast to get past a mismatched action type says nothing about the input.
declare const cast: never
declare const anything: any

export const casted = <Form action={cast}>{({ error }) => error('whatever')}</Form>
export const anyAction = <Form action={anything}>{({ error }) => error('whatever')}</Form>

// A wrapper the app writes, around a function whose parameters are plain strings.
// It declares its fields on its own parameter, where the code that reads them is.
declare function appsRename(id: string, name: string): Promise<void>

async function renameApp(form: FormFields<'id' | 'name'>) {
  await appsRename(String(form.get('id')), String(form.get('name')))
}

export const wrapper = (
  <Form action={renameApp}>
    {({ error, clearErrors }) => {
      // @ts-expect-error the wrapper declared id and name
      error('nmae')
      clearErrors('id')
      // @ts-expect-error closed for clearErrors too
      clearErrors('namee')

      return error('name') ?? error('id')
    }}
  </Form>
)

// The form's own declared values are names too, beside the wrapper's.
export const wrapperAndDefaults = (
  <Form action={renameApp} defaultValues={{ note: '' }}>
    {({ error }) => {
      // @ts-expect-error neither declared nor defaulted
      error('nope')

      return error('note') ?? error('name')
    }}
  </Form>
)

// A wrapper that says nothing - a plain FormData - is open, as it always was.
async function untypedWrapper(form: FormData) {
  await appsRename(String(form.get('id')), String(form.get('name')))
}

export const stillOpen = <Form action={untypedWrapper}>{({ error }) => error('any.name')}</Form>

// The same names, for a component below the form.
export const declaredNames: FieldNamesOf<typeof renameApp> = 'name'
// @ts-expect-error not one the wrapper declared
export const wrongDeclared: FieldNamesOf<typeof renameApp> = 'nmae'

// A FormFields is still a FormData: the wrapper reads it like one.
export const readsLikeFormData = async (form: FormFields<'a'>) => form.get('a')

// A form that posts nothing - its values live in React state - has no FormData to
// declare names on. They are named on the form.
const resize = async (_: FormData) => {}

export const nothingPosted = (
  <Form action={resize} fields={['size', 'copies']}>
    {({ error, clearErrors }) => {
      // @ts-expect-error neither named nor defaulted
      error('sise')
      clearErrors('copies')

      return error('size')
    }}
  </Form>
)

// Beside defaultValues and the action's own names, not instead of them.
export const fieldsAndDefaults = (
  <Form action={signUp} defaultValues={{ note: '' }} fields={['coupon']}>
    {({ error }) => {
      // @ts-expect-error not named anywhere
      error('emial')

      return error('coupon') ?? error('note') ?? error('email')
    }}
  </Form>
)

// Nested and listed paths, read off the schema's input.
const order = action
  .input(
    z.object({
      name: z.string(),
      address: z.object({ city: z.string(), tags: z.array(z.string()) }),
      items: z.array(z.object({ sku: z.string() })),
    }),
  )
  .handler(async () => 'ok')

export const nested = (
  <Form action={order}>
    {({ error, clearErrors }) => {
      const names = [error('name'), error('address.city'), error('address.tags.0'), error('items.0.sku')]

      // @ts-expect-error a nested typo
      error('address.cty')
      // @ts-expect-error a path through a list wants an index
      error('items.sku')

      clearErrors('name', 'items.2.sku')
      // @ts-expect-error clearErrors is closed too
      clearErrors('nmae')

      return String(names.length)
    }}
  </Form>
)

// A component below the form: useForm() told what types the <Form>.
const remove = action
  .input(z.object({ id: z.string() }))
  .refusal(z.object({ blockers: z.array(z.string()) }))
  .handler(async () => 'ok')

export function ByAction() {
  const { error, clearErrors, valid } = useForm<typeof signUp>()
  const { formRefusal } = useForm<typeof remove>()
  const blockers: string[] | undefined = formRefusal?.blockers

  // @ts-expect-error not an input of signUp
  error('emial')
  // @ts-expect-error closed for clearErrors too
  clearErrors('emial')
  // @ts-expect-error and for valid
  valid('emial')
  // @ts-expect-error not what the action refuses with
  void formRefusal?.links

  return error('email') ?? blockers?.join()
}

export function ByNestedAction() {
  const { error } = useForm<typeof order>()

  // @ts-expect-error a nested typo
  error('address.cty')

  return error('address.city') ?? error('items.0.sku')
}

export function ByWrapper() {
  const { error } = useForm<typeof renameApp>()

  // @ts-expect-error the wrapper declared id and name
  error('nmae')

  return error('name')
}

// Its values alone, as <Form<Values>>: the names stay open, for the action was not said.
export function ByValues() {
  const { data, field, error } = useForm<{ title: string }>()
  const title: string = data.title

  // @ts-expect-error not one of its values
  field('titel')

  return title + field('title').value + error('anything')
}

// Both, as a <Form> with defaultValues and an action.
export function ByBoth() {
  const { data, error, formRefusal } = useForm<{ note: string }, typeof remove>()
  const note: string = data.note

  // @ts-expect-error neither declared nor an input
  error('nope')

  return note + error('note') + error('id') + formRefusal?.blockers.length
}

// Neither said: any name, as it was.
export function ByNothing() {
  const { error, pending } = useForm()

  return pending ? null : error('whatever')
}

// An action that says nothing of its fields closes nothing.
export const ByUntyped = () => useForm<typeof untyped>().error('whatever')

// defaultValues, from the action's input: its names, each value the field's own
// kind or the text an input holds before it is one.
const buy = action
  .input(
    z.object({
      plan: z.enum(['free', 'pro']),
      price: z.number(),
      gift: z.boolean().optional(),
      due: z.date(),
      tags: z.array(z.string()),
      address: z.object({ city: z.string(), zip: z.number() }),
    }),
  )
  .handler(async () => 'ok')

export const starting = (
  <Form
    action={buy}
    defaultValues={{
      plan: '',
      price: '',
      gift: true,
      due: '2027-01-01',
      tags: ['a'],
      address: { city: 'Kingston' },
      confirm: '',
    }}
  >
    {({ field }) => {
      const confirm: string = field('confirm').value
      const gift: boolean = field('gift').value

      // @ts-expect-error neither in defaultValues nor an input of the action
      field('pirce')

      return confirm + String(gift)
    }}
  </Form>
)

export const wrongKind = (
  // @ts-expect-error a flag is not a price
  <Form action={buy} defaultValues={{ price: true }}>
    x
  </Form>
)

export const wrongNested = (
  // @ts-expect-error nor a number a city, one level down
  <Form action={buy} defaultValues={{ address: { city: 5 } }}>
    x
  </Form>
)

// An action that says nothing about its input, a url and a values type: as before.
export const startingUntyped = (
  <Form action={untypedSave} defaultValues={{ anything: 5 }}>
    x
  </Form>
)
export const startingSearch = (
  <Form action="/search" defaultValues={{ q: '' }}>
    x
  </Form>
)
export const startingValues = (
  <Form<{ name: string }> action={untypedSave} defaultValues={{ name: '' }}>
    x
  </Form>
)

declare function untypedSave(formData: FormData): Promise<unknown>

// field(): the action's names, whether or not defaultValues has them.
export const boundWithout = (
  <Form action={buy} defaultValues={{ plan: 'free' }}>
    {({ field }) => {
      const plan: string = field('plan').value
      const city: string = field('address.city').value
      const price: number | string = field('price').value

      field('price').onChange(5)
      // @ts-expect-error a flag is not a price
      field('price').onChange(true)
      // @ts-expect-error misspelt
      field('pirce')
      // @ts-expect-error and one level down
      field('address.ctiy')
      // @ts-expect-error a date is one value, not an object with fields
      field('due.getTime')

      return (
        <>
          <input {...field('price')} />
          <input {...field('items[0].sku')} />
          {plan + city + String(price)}
        </>
      )
    }}
  </Form>
)

// With no defaultValues at all: a name of the action's spreads onto an input.
export const boundAlone = (
  <Form action={signUp}>
    {({ field }) => {
      // @ts-expect-error misspelt
      field('emial')

      return <input {...field('email')} />
    }}
  </Form>
)

// Names inside what the form declared, when the action says nothing.
export const boundNested = (
  <Form action={untypedSave} defaultValues={{ address: { city: 'Kingston', floor: 2 } }}>
    {({ field }) => {
      const floor: number = field('address.floor').value
      // @ts-expect-error not declared
      field('address.ctiy')

      return <input {...field('address.city')} title={String(floor)} />
    }}
  </Form>
)

// What was refused and what is typed, by the same names.
export const byName = (
  <Form
    action={buy}
    precognitive={['price', 'address.city', 'items[0].sku']}
    optimistic={(data) => {
      const price: string | undefined = data.price
      const city: string | undefined = data.address?.city
      // @ts-expect-error posted as text
      const wrong: number | undefined = data.price

      void [price, city, wrong]
    }}
    onError={(errors, error) => {
      const city: string[] | undefined = errors['address.city']
      // @ts-expect-error misspelt
      void errors.pirce
      void [city, errors['items[0].sku'], errors[''], error?.message]
    }}
  >
    {({ values }) => {
      const price: string | string[] | undefined = values?.price
      // @ts-expect-error misspelt
      void values?.pirce

      return String(price ?? values?.['tags[]'])
    }}
  </Form>
)

export const wrongList = (
  // @ts-expect-error misspelt
  <Form action={buy} precognitive={['pirce']}>
    x
  </Form>
)

// Values the form declared keep their own type, and an optimistic parameter still says it.
export const declaredData = (
  <Form action={buy} defaultValues={{ price: 5 }} optimistic={(data) => void (data.price satisfies number)}>
    {({ data }) => String(data.price satisfies number)}
  </Form>
)
export const saidData = (
  <Form action={untypedSave} optimistic={(data: { title?: string }) => void data.title}>
    x
  </Form>
)

// A handler written for any form fits one whose names are known.
const report = (errors: Record<string, string[]>) => void Object.keys(errors)
export const shared = (
  <Form action={buy} onError={report}>
    x
  </Form>
)

// An optional object's fields are names too.
const ship = action
  .input(z.object({ to: z.object({ city: z.string() }).optional(), note: z.string().nullish() }))
  .handler(async () => 'ok')
export const optionalNested = (
  <Form action={ship}>
    {({ error, field }) => (
      <>
        <input {...field('to.city')} />
        <input {...field('note')} />
        {error('to.city')}
      </>
    )}
  </Form>
)

export function Below() {
  const { error } = useField<typeof buy>('address.city')
  const byValues = useField<{ name: string }>('name')
  const open = useField('anything')
  const { field } = useForm<typeof buy>()

  // @ts-expect-error misspelt
  useField<typeof buy>('pirce')
  // @ts-expect-error misspelt
  useField<{ name: string }>('nmae')
  // @ts-expect-error misspelt
  field('pirce')

  return <input {...field('price')} title={error ?? byValues.field.value + open.field.value} />
}

// A group is its object, not text: for a control that takes the whole of it.
const invoice = action
  .input(
    z.object({
      billing: z.object({ address: z.object({ city: z.string(), country: z.string() }) }),
      ship: z.object({ city: z.string() }).optional(),
      due: z.date(),
    }),
  )
  .handler(async () => {})
export function Groups() {
  const { field, error } = useForm<typeof invoice>()
  const address: { city: string; country: string } = field('billing.address').value
  const ship: { city: string } = field('ship').value
  const due: Date | string = field('due').value

  field('billing.address').onChange({ city: 'Kingston', country: 'JM' })
  // @ts-expect-error a group is not text
  field('billing.address').onChange('Kingston')
  // A rule can refuse the whole of it.
  void error('billing.address')

  useField<typeof invoice>('billing.address.city')
  // @ts-expect-error its value is text, and a group's is not
  useField<typeof invoice>('billing.address')
  // @ts-expect-error nor an optional one
  useField<{ ship?: { city: string } }>('ship')

  return String([address, ship, due])
}
