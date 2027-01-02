'use client'

import type { Route } from '../routes.js'
import type { ActionResult } from '../action.js'
import {
  type FormHTMLAttributes,
  type FormEvent,
  type ReactNode,
  type Ref,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useActionState,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react'
import { submitForm } from '../formSubmit.js'
import type { PostedAnswer } from '../formSubmit.js'
import { ServerRedirectError, redirectedTo, redirectedBack } from './errors.js'
import { buildFormData, canonicalName, decodeFormData } from './formEncoding.js'
import { TRAP_FIELD } from './honeypotField.js'
import { createFormStore, overlaps } from './formStore.js'
import { warnUnboundFields, warnUnseenRefusal } from './formWarnings.js'
import type { FormStore } from './formStore.js'
import { validateWith } from './standardSchema.js'
import { CHECK_FIELD, errorsFor, fieldMatches } from './checkField.js'
import { isServerReference } from './queryClient.js'
import type { StandardSchemaV1 } from './standardSchema.js'

/** Whether leaving these fields asks the server: every field, or the ones a precognitive list names. */
function asksOnLeave(precognitive: boolean | readonly string[], names: string[]): boolean {
  if (precognitive === true) return true
  if (!Array.isArray(precognitive) || precognitive.length === 0 || names.length === 0) return false

  const listed = precognitive.map(canonicalName)

  return names.every((name) => fieldMatches(name, listed))
}

/**
 * How long a blur that leaves the form waits before checking the field. A
 * dialog's exit animation is shorter than this; a form still on screen after
 * it is one somebody is looking at.
 */
const LEAVE_FORM_SETTLE_MS = 300

type PrefetchStrategy = 'hover' | 'mount' | 'none'

/**
 * What `field(name)` hands a control, spread straight onto it.
 *
 * The same four things react-hook-form's `<Controller>` gives, because it is
 * the same job: a component with no native control behind it needs a value and
 * a way to report a new one.
 */
interface FieldBinding<V> {
  name: string
  value: V
  /**
   * Either shape: a DOM event, or the value itself.
   *
   * A native input passes the event; a Radix select or a rich editor passes
   * what was chosen. A binder understanding only one of them would work on
   * half the controls anyone actually uses.
   */
  onChange: (next: V | { target: { value: V } }) => void
  onBlur: () => void
}

/**
 * A field's name: one the form declared, suggested by the editor - or any
 * path, because a nested or indexed field (`address.city`, `items[0].name`)
 * is a real name no defaultValues object can declare. The typo that matters
 * is caught on `field()`, which is closed to the declared names.
 */
type FieldPath<T> = (keyof T & string) | (string & {})

/**
 * useField()'s names, by what types the form - any, when nothing was said. Not
 * a group's: its value is text, and a name cannot type it once `Of` is given.
 */
type FieldOf<Of> = Of extends FormFunction
  ? NotGroups<InputOfAction<Of>, FieldNamesOf<Of>>
  : string extends keyof Of
    ? string
    : NotGroups<Of, Paths<Of>>

type NotGroups<V, Name extends string> = Name extends unknown
  ? IsGroup<ValueAt<V, Name>> extends true
    ? never
    : Name
  : never

/** Whether a value is an object of fields, rather than one value or a list. */
type IsGroup<V> = unknown extends V
  ? false
  : [NonNullable<V>] extends [never]
    ? false
    : [NonNullable<V>] extends [Date | Blob | readonly unknown[]]
      ? false
      : [NonNullable<V>] extends [object]
        ? true
        : false

/** Dots deep, so a self-referential or very wide input type cannot run the compiler out. */
type Depth = [never, 0, 1, 2, 3]

/**
 * Every name an error can be filed under in a value: its keys, a nested object's
 * `address.city`, and a list's `items.0.sku` - the shape a Standard Schema
 * issue and an action's refusal both produce.
 */
type Paths<T, D extends number = 3> = [D] extends [never]
  ? never
  : T extends Date | Blob
    ? never // one value, whatever methods it has
    : T extends readonly (infer U)[]
      ? `${number}` | `${number}.${Paths<U, Depth[D]>}`
      : T extends object
        ? { [K in keyof T & string]-?: K | `${K}.${Paths<T[K], Depth[D]>}` }[keyof T & string]
        : never

/** What a value holds under a name Paths gives it; unknown when it says nothing of that name. */
type ValueAt<T, P extends string> = P extends `${infer Head}.${infer Rest}`
  ? ValueAt<Member<T, Head>, Rest>
  : Member<T, P>

type Member<T, K extends string> =
  NonNullable<T> extends infer V ? (V extends readonly (infer U)[] ? U : K extends keyof V ? V[K] : unknown) : never

/**
 * What an action takes, read off the action: the input of one built with
 * `createActionClient().input(schema)`, or a typed parameter of the app's own. Unknown
 * when it does not say - a url, or a function of a FormData - and then nothing
 * is claimed about its fields.
 */
type InputOfAction<A> = [A] extends [never]
  ? unknown // `action={signup as never}`: a cast says nothing about the input
  : 0 extends 1 & A
    ? unknown // any
    : A extends (input: infer I) => Promise<unknown>
      ? Described<I>
      : unknown

/** An action's parameter, without the FormData a form posts it as; unknown if that was all it said. */
type Described<I> = [Exclude<I, FormData | undefined>] extends [never] ? unknown : Exclude<I, FormData | undefined>

/**
 * What a form may start with, by what its action takes: the same names, offered
 * by the editor and every one optional, with values of the same kind - or text,
 * which is what an input holds before it is a number or a choice.
 */
type DefaultsOf<V> = unknown extends V
  ? unknown
  : V extends Date | Blob
    ? V | string | null
    : V extends readonly (infer U)[]
      ? readonly DefaultsOf<U>[] | null
      : V extends object
        ? { [K in keyof V]?: DefaultsOf<V[K]> | null }
        : V | (string & {}) | null | undefined

/**
 * What a form posted, by what its action takes: text, as FormData holds it,
 * and files. A name ticked or chosen once posts one value rather than a list.
 */
type Posted<V> = unknown extends V
  ? unknown
  : V extends Blob
    ? V
    : V extends Date
      ? string
      : V extends readonly (infer U)[]
        ? Posted<U>[] | Posted<U>
        : V extends object
          ? { [K in keyof V]?: Posted<V[K]> }
          : string

/** The form's data: its declared values, and the action's input for the names it did not declare. */
type DataOf<T, A> =
  unknown extends InputOfAction<A>
    ? T
    : T & { [K in keyof InputOfAction<A> as K extends DeclaredKeys<T> ? never : K]?: Posted<InputOfAction<A>[K]> }

declare const NAMES: unique symbol

/**
 * A form's FormData, naming its fields.
 *
 * For an action the app writes that takes a form and passes it on - to a
 * function whose parameters are plain strings, say - which says nothing of its fields to
 * anything reading its type. Declared on the parameter, where the names live
 * with the code that reads them:
 *
 *     export async function createApp(form: FormFields<'name' | 'region'>) {
 *       return await appsCreate(String(form.get('name')), String(form.get('region')))
 *     }
 *
 * and `<Form action={createApp}>` closes `error()` to those names. Nothing runs:
 * it is a FormData, and every FormData is one. The names are a claim the types
 * keep, not a check the browser makes.
 */
export interface FormFields<Name extends string> extends FormData {
  readonly [NAMES]?: Name
}

/** The names a form-taking action declared with FormFields, or never when it did not. */
type DeclaredNames<A> = A extends (form: FormFields<infer N>, ...rest: never[]) => Promise<unknown>
  ? string extends N
    ? never
    : N
  : never

/**
 * The names an action's validation can be read under, for `error()` and
 * `clearErrors()`: the input's own paths, the names a wrapper declared, and the
 * form's declared values.
 *
 * Closed when the action says what it takes, so `error('nmae')` fails the
 * typecheck rather than showing nothing, ever. Open, as it always was, when it
 * does not - a field is only a typo if something could have said so.
 */
type FieldNameOf<T, A, F extends string = never> = [F] extends [never]
  ? unknown extends InputOfAction<A>
    ? [DeclaredNames<A>] extends [never]
      ? FieldPath<T>
      : DeclaredPaths<T> | DeclaredNames<A>
    : DeclaredPaths<T> | Paths<InputOfAction<A>> | DeclaredNames<A>
  : // Named on the form itself: closed to these, beside everything else that names a field.
    F | DeclaredPaths<T> | DeclaredNames<A> | (unknown extends InputOfAction<A> ? never : Paths<InputOfAction<A>>)

/** The form's declared values count - but T is the open record when it declared none, and all of `string` is not a name. */
type DeclaredKeys<T> = string extends keyof T ? never : keyof T & string

/** And the names inside them: `address.city`. */
type DeclaredPaths<T> = string extends keyof T ? never : Paths<T>

/** Whether a form's names are open: nothing said what they are, so any string is one. */
type Open<Name> = string & {} extends Name ? true : false

/** A name as an element may spell it, for a list: `items[0].name`, `tags[]`. */
type Bracketed = `${string}[${string}`

/** What `field()` may be asked for: every name the form knows, and with none known the declared values alone. */
type BoundName<T, Name extends string> =
  Open<Name> extends true ? (string extends keyof T ? string : Paths<T>) : Name | Bracketed

/**
 * The value `field(name)` holds: as the form declared it, or else as the action
 * takes it - or text, which is what it is before anyone has typed. An object of
 * fields, `address`, is never text.
 */
type BoundValue<T, A, K extends string> =
  unknown extends ValueAt<T, K>
    ? unknown extends InputOfAction<A>
      ? string extends keyof T
        ? unknown
        : string
      : unknown extends ValueAt<InputOfAction<A>, K>
        ? string
        : IsGroup<ValueAt<InputOfAction<A>, K>> extends true
          ? NonNullable<ValueAt<InputOfAction<A>, K>>
          : Exclude<ValueAt<InputOfAction<A>, K>, null | undefined> | (string & {})
    : ValueAt<T, K>

/**
 * A record keyed by a form's names: what was refused, or what is typed. The
 * patterns among them - `tags.${number}` - are index signatures, which cannot be
 * optional without every value reading as undefined to a handler for any form.
 */
type ByName<Name extends string, V> =
  Open<Name> extends true
    ? Record<string, V>
    : { [K in Name | '' as IsPattern<K> extends true ? never : K]?: V } & {
        [K in Name | Bracketed as IsPattern<K> extends true ? K : never]: V
      }

type IsPattern<K extends string> = {} extends Record<K, 1> ? true : false

/** The field names an action's validation can name, for a component below a form to type. */
export type FieldNamesOf<A> =
  unknown extends InputOfAction<A>
    ? [DeclaredNames<A>] extends [never]
      ? string
      : DeclaredNames<A>
    : Paths<InputOfAction<A>> | DeclaredNames<A>

interface FormRenderProps<
  T extends Record<string, unknown> = Record<string, unknown>,
  Refusal = unknown,
  Name extends string = FieldPath<T>,
  A = unknown,
> {
  pending: boolean
  /**
   * What was submitted: while it is, and after a refusal until the form is
   * reset. Posted without javascript and refused, it is what was typed -
   * text only, never a password - so an uncontrolled field keeps it:
   *
   *     <input name="email" defaultValue={data.email} />
   */
  data: DataOf<T, A>
  /**
   * A field's error, or undefined: the one way to read one.
   *
   *     {error('title') && <p>{error('title')}</p>}
   *     <Field data-invalid={!!error('title')}>
   *
   * Nested paths join with dots - `error('address.city')`, the key a Standard
   * Schema issue for that field produces. A field is checked when it is left
   * and when the form is submitted, so an error never appears on a field
   * nobody has reached yet.
   */
  error: (field: Name) => string | undefined
  /**
   * The refusal that is not about a field: the action's `serverError` - a
   * 402, a 409, "that slot was just taken" - or a validation message for the
   * form as a whole. Undefined otherwise. Cleared by the next submit, by a
   * success, and by `clearErrors()` and `reset()`, like a field's.
   *
   *     {formError && <p role="alert">{formError}</p>}
   *
   * Only what the action returned: a failure thrown on the way, the network
   * or a crash, goes to `onError` as before, where a production message is
   * React's stand-in and not something to show.
   */
  formError: string | undefined
  /**
   * What the action's refusal carried beside `formError` - the records
   * blocking a delete, say - when the action refused with `refuse()` and
   * declared its shape with `.refusal(schema)`. Typed from the form's
   * `action` in its render prop; in a component below, by `useForm<typeof action>()`.
   * Goes when `formError` does.
   */
  formRefusal: Refusal | undefined
  /**
   * Set beside `formError` when something in front of the app - a CDN's
   * rate limit, a proxy, the host's edge - answered 429: seconds until
   * trying again may work, null when it did not say. `formError` is then
   * English; a form with words of its own draws them from this instead.
   * Goes when `formError` does.
   */
  formRetryAfter: number | null | undefined
  clearErrors: (...fields: Name[]) => void
  reset: () => void
  /**
   * Whether anything differs from what the form started with.
   *
   * For the Save button that stays quiet until there is something to save,
   * and the Discard that appears beside it. Read from the form itself - a
   * snapshot of its FormData on mount, compared on every input - so an
   * uncontrolled field counts, which nothing outside the form can do. A
   * successful submit makes the current values the new baseline; `reset()`
   * goes back to the first one.
   */
  dirty: boolean
  /**
   * Whether one field differs from what the form started with: the mark
   * beside a setting that was edited, on a form with one Save for all of them.
   *
   *     {({ changed }) => <Label>Title {changed('title') && <Badge>Edited</Badge>}</Label>}
   *
   * Measured as `dirty` is, against the same start, so a field put back the
   * way it was has not changed. A name sent more than once - checkboxes
   * sharing it - is one field. In a list of rows a field is known by its
   * index, so taking a row out changes the ones after it.
   */
  changed: (field: Name) => boolean
  /**
   * The form's values now, as the browser would post them: a name sent once
   * is a string, a name sent more than once - checkboxes sharing it - is an
   * array, and a file is left out. Null until the form is in the page, so the
   * server's render and the browser's first one agree.
   *
   * For what is worked out from the form as it is filled in - a character
   * count, a total, a preview:
   *
   *     {({ values }) => <p>{values?.title ?? ''}</p>}
   *
   * Read from the form itself, uncontrolled fields included, on every input
   * and on what no event announces: a hidden input set by a component, a row
   * added or removed. Only a form that reads it pays for it: each change is
   * then a render of the whole form. Strings, nothing checked - a figure that
   * must be right is worked out again by the action.
   */
  values: ByName<Name, string | string[]> | null
  /** Whether the last submit was accepted. */
  succeeded: boolean
  /**
   * The same thing, for two seconds.
   *
   * The "Saved ✓" that appears and fades. Worth having as state rather than a
   * timer in every form that wants one, because the timer has to be cleared
   * when the component goes away and that is the part people forget.
   */
  recentlySucceeded: boolean
  /**
   * Bind one field so this component holds its value.
   *
   * Most fields need nothing: they are uncontrolled, the DOM holds the value,
   * and it is read back as FormData on submit. Reach for this when the DOM
   * cannot hold it for you — a control with no native element behind it, or a
   * value you want to read as it is typed:
   *
   *     <Input {...field('title')} />
   *     <span>{field('body').value.length}/100</span>
   *
   * A bound field is still an ordinary named input, so it arrives in FormData
   * with everything else. Nothing merges; there is one source of truth.
   *
   * It takes the action's own names and the form's declared values, nested ones
   * too: `field('address.city')` starts from `defaultValues.address.city`.
   */
  field: <K extends BoundName<T, Name>>(name: K) => FieldBinding<BoundValue<T, A, K>>
  /**
   * Check fields now, against the schema and then the server, and say
   * whether they pass. Every field when none are named.
   *
   *     <Button type="button" onClick={async () => {
   *       if (await validate('name', 'email')) setStep(2)
   *     }}>Next</Button>
   *
   * For what leaving a field cannot reach: a wizard's step, a field checked
   * as it is typed, a check when something else changes. Errors appear on
   * the fields named, and only on those - the next step's fields stay quiet.
   * `items.*.name` names every item's name.
   *
   * The server is asked when the action can answer without running - a
   * createActionClient action with an input schema - and its guards and
   * validation run while its body does not. Fields that fail the schema are not sent: a mistake the
   * browser can see costs no round trip. A file goes only when its field is
   * named.
   */
  validate: (...fields: (Name | `${string}*${string}`)[]) => Promise<boolean>
  /**
   * Check fields against the schema alone, never the server, and say whether
   * they pass. For a step whose server checks can wait for the submit.
   */
  validateInBrowser: (...fields: (Name | `${string}*${string}`)[]) => Promise<boolean>
  /** Whether a check is waiting on the server. */
  validating: boolean
  /**
   * Whether a field was checked and passed, and has not changed since.
   * For the tick beside a field - false until somebody has been there.
   */
  valid: (field: Name) => boolean
}

/** What a form can submit to: a url, or a server action. */
type FormAction = Route | FormFunction

type FormFunction = (formData: FormData) => Promise<unknown>

/** What a form hands a component below it, by its action or by its values and its action. */
type FormOf<Of, A> = Of extends FormFunction
  ? FormRenderProps<Record<string, unknown>, RefusalOf<Of>, FieldNameOf<Record<string, unknown>, Of>, Of>
  : Of extends Record<string, unknown>
    ? FormRenderProps<Of, RefusalOf<A>, FieldNameOf<Of, A>, A>
    : never

/**
 * What the action's refusal carries, read off the action itself - its
 * `.refusal(schema)` - so `formRefusal` is typed without a cast. Unknown for a
 * url, or for an action that does not say.
 */
type RefusalOf<A> = A extends (...args: never[]) => Promise<infer R>
  ? R extends { refusal?: infer F }
    ? F
    : unknown
  : unknown

/**
 * What the action resolves with, for `onSuccess`: its ActionResult, whoever
 * wrote it. Unknown for a url.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SuccessOf<A> = A extends (...args: any[]) => Promise<infer R> ? Succeeded<R> : unknown

/**
 * An ActionResult as onSuccess sees it: what the action returned, or - when it
 * sent the visitor back to this page, as back() after a save does - where it
 * sent them, and no data. Split on `redirected`, so once a callback has ruled
 * that out, `data` is the action's own type. It was `T | undefined` on every
 * success, a refusal's shape read into one that never carries it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Succeeded<R> =
  R extends ActionResult<infer D, any>
    ? (R & { data: D; redirected?: undefined }) | (R & { data?: undefined; redirected: Destination })
    : R

/**
 * A redirect's destination: a path, or an absolute url. Never empty - an empty
 * X-RSC-Redirect is no redirect - and typed so, because a plain string could
 * be "", and `if (result.redirected) return` would then leave `data` possibly
 * undefined after it.
 */
type Destination = `/${string}` | `${string}:${string}`

interface FormProps<
  T extends Record<string, unknown> = Record<string, unknown>,
  A extends FormAction = FormAction,
  F extends string = never,
> extends Omit<FormHTMLAttributes<HTMLFormElement>, 'action' | 'method' | 'children' | 'onSubmit' | 'onError'> {
  action: A
  method?: 'get' | 'post'
  /**
   * The <form> element, for a caller that needs it - to focus, to scroll to,
   * to hand a library. The form keeps its own handle beside it; a caller's
   * never replaces it.
   */
  ref?: Ref<HTMLFormElement>
  /**
   * Starting values for fields bound with `field()` or `useField()`. A plain
   * `<input name>` is not filled: `<Form>` cannot reach what another component
   * renders. In development, one left blank is named in the console.
   *
   * Uncontrolled fields do not need this — they take React's own
   * `defaultValue`, and the DOM keeps whatever is typed into them.
   *
   * Typed from the action's input, so the editor offers its names. A name the
   * action does not take is allowed: a form may hold one, like `confirm`.
   */
  defaultValues?: Partial<T> & DefaultsOf<InputOfAction<A>>
  /**
   * The names `error()` and `clearErrors()` may be asked for, when nothing else
   * says: a form that posts nothing (its values live in React state, or it is a
   * button) has no FormData for an action to declare them on.
   *
   *     <Form action={resize} fields={['size', 'copies']}>
   *       {({ error }) => error('size')}   // error('sise') fails the typecheck
   *
   * Types only: nothing is checked in the browser, and a name is a claim about
   * what the action's validation reports. Closes the set; names the action's own
   * input or `FormFields` declare, and `defaultValues` keys, are in it too.
   */
  fields?: readonly F[]
  /**
   * A store created above this form, from `useFormStore()`.
   *
   * For the one case the context cannot reach: something that is not a
   * descendant — a top bar showing unsaved changes, a sidebar preview — needs
   * the values to exist above both of them. Create the store where they share
   * an ancestor and hand it down.
   *
   * Without it the form makes its own, which is what almost every form wants.
   */
  store?: FormStore
  prefetch?: PrefetchStrategy
  cacheFor?: number
  replace?: boolean
  preserveScroll?: boolean
  resetOnSuccess?: boolean
  /**
   * Ask before a link, a reload or a closed tab loses what was typed. A string
   * is what a link asks; a reload or a close is always in the browser's words.
   * For a dialog of your own, see `<UnsavedChanges>`.
   */
  warnUnsaved?: boolean | string
  /**
   * Ask the server about a field when it is left - the action's validation, filtered to that field, without running
   * it. Off by default: without it the server hears from this form only when
   * it is submitted, or when `validate()` is called.
   *
   *     <Form action={register} precognitive>
   *
   * A list asks about those fields only - the email whose uniqueness only
   * the server knows, not the name beside it:
   *
   *     <Form action={register} precognitive={['email']}>
   *
   * Each check passes the action's guards as the submit does, so a throttle
   * counts it unless the limiter lets checks through. A `schema` checks on blur either way: it
   * runs in the browser and costs nothing.
   */
  precognitive?: boolean | readonly NoInfer<FieldNameOf<T, A, F> | Bracketed>[]
  /**
   * Check the fields before submitting, with any Standard Schema — Zod,
   * Valibot, ArkType.
   *
   * A failure fills `errors` and the action is never called, so a mistake
   * costs no round trip. It is a courtesy and not a control: the same action
   * is reachable without this form, so the server still has to check.
   */
  schema?: StandardSchemaV1
  /** Transform form data before submitting to the server action. */
  transform?: (data: DataOf<T, A>) => Record<string, unknown>
  /** Called inside the transition with typed form data. Use it to call your useOptimistic setter. */
  optimistic?: (data: DataOf<T, A>) => void
  /**
   * Called when a submit succeeds, with what the action resolved with, typed
   * as useAction's is.
   */
  onSuccess?: (result: SuccessOf<A>) => void
  /**
   * Called when a submit does not succeed.
   *
   * Validation failures arrive as field errors, with no second argument.
   * Anything else arrives as an empty error map and an Error: the action's
   * `serverError` as its message, or what was thrown on the way. Something
   * thrown that is not an Error is wrapped in one, and kept as its `cause`.
   */
  onError?: (errors: ByName<NoInfer<FieldNameOf<T, A, F>>, string[]>, error?: Error) => void
  onSubmit?: (formData: FormData) => void | false
  children: ReactNode | ((form: FormRenderProps<T, RefusalOf<A>, FieldNameOf<T, A, F>, A>) => ReactNode)
}

/**
 * What an action built with createActionClient answers with.
 *
 * Recognised rather than thrown, because React serialises a rejected server
 * action opaquely: production strips the message and the fields it named are
 * gone. A returned object crosses intact, so a form reads it.
 */
function resultOf(value: unknown): {
  errors?: Record<string, string[]>
  serverError?: string
  refusal?: unknown
  retryAfter?: number | null
  redirected?: string
} | null {
  if (typeof value !== 'object' || value === null) return null

  const result = value as {
    validationErrors?: Record<string, string[]>
    serverError?: string
    refusal?: unknown
    retryAfter?: number | null
    redirected?: string
  }

  if (result.validationErrors) return { errors: result.validationErrors }
  if (result.serverError)
    return { serverError: result.serverError, refusal: result.refusal, retryAfter: result.retryAfter }
  if (typeof result.redirected === 'string') return { redirected: result.redirected }

  return null
}

/** The answer submitForm seated, or null before anything was posted. */
function answerOf(value: unknown): PostedAnswer | null {
  return typeof value === 'object' && value !== null && (value as PostedAnswer).posted === true
    ? (value as PostedAnswer)
    : null
}

function formDataOf(entries: [string, string][]): FormData {
  const formData = new FormData()

  for (const [name, value] of entries) formData.append(name, value)

  return formData
}

const never = () => () => {}
const inBrowser = () => false
const onServer = () => true

/**
 * The form as its HTML has it, whatever was typed since: a copy, put back. Copied
 * into a document that loads nothing, so its images are not fetched again.
 * Null where a copy would not read the same - a control outside the form that
 * names it, or a custom element, whose value is its own.
 */
function serializeAsSent(form: HTMLFormElement): string | null {
  for (const control of form.elements) {
    if (!form.contains(control) || control.localName.includes('-')) return null
  }

  const copy = document.implementation.createHTMLDocument('').importNode(form, true)

  // By hand: Chrome's reset() does nothing to a form that is in no window.
  for (const control of copy.elements as Iterable<any>) {
    // A box's value is not what was changed, and writing one with none gives it one.
    if (control.type === 'checkbox' || control.type === 'radio') control.checked = control.defaultChecked
    else if (control.type === 'file') control.value = ''
    else if ('defaultValue' in control) control.value = control.defaultValue

    for (const option of control.options ?? []) option.selected = option.defaultSelected
  }

  return serializeForm(copy)
}

export const FormStatusContext = createContext<FormRenderProps>({
  pending: false,
  data: {},
  dirty: false,
  changed: () => false,
  values: null,
  error: () => undefined,
  formError: undefined,
  formRefusal: undefined,
  formRetryAfter: undefined,
  clearErrors: () => {},
  reset: () => {},
  succeeded: false,
  recentlySucceeded: false,
  validate: async () => true,
  validateInBrowser: async () => true,
  validating: false,
  valid: () => false,
  // Outside a Form there is nothing holding a value, so a binding that reported
  // one would be lying. Name only, which is the part that is still true.
  field: ((name: string) => ({
    name,
    value: '',
    onChange: () => {},
    onBlur: () => {},
  })) as FormRenderProps['field'],
})

/**
 * The store, on its own context.
 *
 * Separate from the status context because that one holds a fresh object every
 * render, so anything reading it re-renders with the form. The store is stable
 * for the life of the form, which is what lets a subscriber below it re-render
 * alone.
 */
const FormStoreContext = createContext<{
  store: FormStore
  touch: (name: string) => void
} | null>(null)

/**
 * A value store created above the form rather than by it.
 *
 *     const store = useFormStore({ title: '' })
 *
 *     <TopBar store={store} />              // not inside the form
 *     <Form action={save} store={store}>…</Form>
 *
 * For the one case the context cannot reach. `<Form>` makes its own otherwise,
 * and almost every form should let it — this exists so that a component which
 * is not a descendant can still read the values, which is the flexibility
 * react-hook-form and TanStack Form get from `useForm()` being yours to call.
 *
 * Deliberately not reactive itself: creating the store does not subscribe to
 * it, so the component holding it does not re-render on every keystroke and
 * take the whole subtree with it. Read a field from it with `useField(name, store)`.
 */
export function useFormStore<T extends Record<string, unknown>>(initial: Partial<T> = {}): FormStore {
  const ref = useRef<FormStore | null>(null)

  ref.current ??= createFormStore({ ...initial })

  return ref.current
}

/**
 * The form this component is inside: the same object `<Form>`'s render prop
 * gets, so a field split into its own component is written exactly as it
 * was inline.
 *
 *     function Title() {
 *       const { field, error } = useForm()
 *
 *       return (
 *         <>
 *           <input name="title" />
 *           {error('title') && <p>{error('title')}</p>}
 *         </>
 *       )
 *     }
 *
 * Typed by what types the `<Form>`, since nothing in a child says which form is
 * above it - its action, its values, or both:
 *
 *     useForm<typeof saveCustomer>()           // <Form action={saveCustomer}>
 *     useForm<Values>()                        // <Form<Values> action=...>
 *     useForm<Values, typeof saveCustomer>()   // both
 *
 * With the action, `error('nmae')` fails the typecheck here as it does in the
 * render prop, and `formRefusal` is the action's. Types only: a claim about
 * which form this is, not a check.
 *
 * Not React's `useFormStatus`, which is a different hook with a different
 * answer - which is why this one is not called that.
 */
export function useForm<
  Of extends Record<string, unknown> | FormFunction = Record<string, unknown>,
  A extends FormAction = FormAction,
>(): FormOf<Of, A> {
  return useContext(FormStatusContext) as FormOf<Of, A>
}

/**
 * One field, subscribed on its own - for a large controlled form.
 *
 * The same two words as everywhere else, for one name: `field` to spread,
 * `error` to show. The component re-renders when this field changes and at no
 * other time, where `useForm()` re-renders with the whole form. Reach for it
 * when re-rendering all of a form per keystroke is real:
 *
 *     function Title() {
 *       const { field, error } = useField('title')
 *
 *       return <Input {...field} aria-invalid={!!error} />
 *     }
 *
 * It cannot see which form it is in. Name the action the form posts to, or its
 * values, and a misspelt field fails the typecheck:
 *
 *     useField<typeof saveCustomer>('name')
 *
 * Given a store, it reads a form from outside it - see useFormStore.
 */
export function useField<Of extends Record<string, unknown> | FormFunction = Record<string, unknown>>(
  name: FieldOf<Of>,
  store?: FormStore,
): { field: FieldBinding<string>; error: string | undefined } {
  const ctx = useContext(FormStoreContext)
  const status = useContext(FormStatusContext)

  if (!ctx && !store) {
    throw new Error(
      "useField() was called outside a <Form>. It reads that form's values, so there has to be one above it.",
    )
  }

  const source = store ?? ctx!.store
  const touch = ctx?.touch

  const value = useSyncExternalStore(
    source.subscribe,
    () => (source.get(name) ?? '') as string,
    () => (source.initial(name) ?? '') as string,
  )

  return {
    field: {
      name,
      value,
      onChange: (next) => {
        source.set(
          name,
          typeof next === 'object' && next !== null && 'target' in next
            ? (next as { target: { value: string } }).target.value
            : next,
        )
      },
      onBlur: () => void touch?.(name),
    },
    error: status.error(name as never),
  }
}

/**
 * submitForm bound to an action, once per action.
 *
 * Bound on every render, it was a fresh function with a fresh promise for
 * its bound arguments each time - and React, seating a posted form's state
 * during the server render, suspends on that promise until it settles, then
 * renders the component again, which bound again. A render that never
 * finished, on every page a form was posted to without javascript. One
 * bound function per action, and the promise settles once.
 */
const boundSubmits = new WeakMap<Function, (previous: unknown, formData: FormData) => Promise<unknown>>()

function boundSubmit(action: (formData: FormData) => Promise<unknown>) {
  let bound = boundSubmits.get(action)

  if (!bound) {
    bound = submitForm.bind(null, action)
    boundSubmits.set(action, bound)
  }

  return bound
}

/**
 * A form's values as one comparable string.
 *
 * FormData in document order, a file by its name and size: enough to say
 * whether anything changed, which is all `dirty` asks.
 */
/** Whether a GET form's action is the page on screen, whatever query it carries. */
function isThisPage(action: string): boolean {
  return new URL(action, window.location.origin).pathname === window.location.pathname
}

/** One field's values as the form holds them, comparable as a string. The name is canonical. */
function valuesOf(data: FormData, name: string): string {
  return JSON.stringify(
    [...data.entries()]
      .filter(([key]) => canonicalName(key) === name)
      .map(([, value]) =>
        typeof value === 'string' ? value : 'file:' + (value as File).name + ':' + (value as File).size,
      ),
  )
}

/**
 * `<Honeypot />`'s two fields, taken out of what is validated and kept to be
 * posted. They are the engine's, not the schema's: a strict schema refused a
 * form for carrying them, and a `transform` that rebuilt the post left them
 * out - so the trap a bot had filled in never reached the server.
 */
function trapOf(formData: FormData, data: Record<string, unknown>): [string, FormDataEntryValue][] {
  const name = formData.get(TRAP_FIELD)

  if (typeof name !== 'string') return []

  delete data[TRAP_FIELD]
  delete data[name]

  return [[TRAP_FIELD, name], ...formData.getAll(name).map((value): [string, FormDataEntryValue] => [name, value])]
}

/**
 * Actions that answered a check with "cannot be checked", so no form asks
 * them again. By reference: an action bound in render is a new one each time,
 * and each form also remembers for itself.
 */
const uncheckable = new WeakSet<object>()

/** A form's values as an object: a name sent twice becomes an array, a file is left out. */
function postedValues(form: HTMLFormElement): Record<string, string | string[]> {
  const values: Record<string, string | string[]> = {}

  for (const [name, value] of new FormData(form)) {
    if (typeof value !== 'string') continue

    const had = values[name]

    values[name] = had === undefined ? value : Array.isArray(had) ? [...had, value] : [had, value]
  }

  return values
}

function serializeForm(form: HTMLFormElement): string {
  return JSON.stringify(
    [...new FormData(form)].map(([name, value]) => [
      name,
      typeof value === 'string' ? value : 'file:' + value.name + ':' + value.size,
    ]),
  )
}

/** The fields two serialized forms hold differently, by canonical name. */
function changedBetween(before: string, after: string): string[] {
  const byName = (serialized: string) => {
    const held = new Map<string, string>()

    for (const [name, value] of JSON.parse(serialized) as [string, string][]) {
      const key = canonicalName(name)

      held.set(key, (held.get(key) ?? '') + JSON.stringify(value))
    }

    return held
  }
  const was = byName(before)
  const now = byName(after)

  return [...new Set([...was.keys(), ...now.keys()])].filter((name) => was.get(name) !== now.get(name))
}

/**
 * Also exported by name, and re-exported below, because both spellings are in
 * use: `import Form from` and `import { Form } from`.
 */
export default function Form<
  T extends Record<string, unknown> = Record<string, unknown>,
  A extends FormAction = FormAction,
  const F extends string = never,
>({
  action,
  method: methodProp,
  defaultValues,
  // A type-level claim only. Named so it is not passed on to the <form>.
  fields: _fields,
  store: providedStore,
  prefetch = 'hover',
  cacheFor,
  replace = false,
  preserveScroll = false,
  resetOnSuccess = true,
  warnUnsaved = false,
  precognitive = false,
  schema: given,
  transform,
  optimistic,
  onSuccess,
  onError: reportError,
  onSubmit,
  children,
  ref: callerRef,
  ...rest
}: FormProps<T, A, F>) {
  void _fields
  // Called with any name it was refused under; its type names the form's own.
  const onError = reportError as ((errors: Record<string, string[]>, error?: Error) => void) | undefined
  const isGetForm = typeof action === 'string'
  const method = methodProp ?? (isGetForm ? 'get' : 'post')

  // The answer to this form posted without a runtime, seated by React into
  // the form that posted it - which is the only way a visitor with no
  // javascript sees a refusal. Registered through submitForm, bound to the
  // action, because React hands a form-state action a (previous, formData)
  // pair and the action takes the FormData alone. On the server a plain
  // function - a closure, not a server reference - cannot be bound into a
  // form; the form falls back to the action itself, and posts nothing
  // seatable, which is all a closure could ever have done.
  const bindable = typeof action === 'function' && (typeof window !== 'undefined' || '$$FORM_ACTION' in action)
  const [posted, formAction] = useActionState(
    bindable ? boundSubmit(action as (formData: FormData) => Promise<unknown>) : async () => null,
    null as unknown,
  )
  // What came back, and - on a refusal - what was typed: a page rendered
  // after a post with no javascript starts the form from it, so the visitor
  // sees what they sent rather than empty fields, and a success says so.
  const answer = answerOf(posted)
  const postedRefusal = resultOf(answer?.result)
  const keptValues = () => (answer?.kept ? decodeFormData<T>(formDataOf(answer.kept)) : undefined)
  // A refusal not about a field sits under the form's own key, as it does
  // after a javascript submit, so formError shows it either way.
  const postedFormLevel = postedRefusal?.serverError === undefined ? null : [postedRefusal.serverError]
  const [errors, setErrors] = useState<Record<string, string[]>>(
    () => postedRefusal?.errors ?? (postedFormLevel ? { '': postedFormLevel } : {}),
  )
  // A refusal's data, tied to the exact form-level error it came with: when
  // that entry is cleared or replaced - the next submit, a success,
  // clearErrors() - the data goes with it, without every place that touches
  // the errors having to know.
  const [refusal, setRefusal] = useState<{ for: string[]; data: unknown; retryAfter?: number | null } | null>(() =>
    postedFormLevel && postedRefusal?.refusal !== undefined
      ? { for: postedFormLevel, data: postedRefusal.refusal }
      : null,
  )

  const [validating, setValidating] = useState(0)
  // Fields checked and passed since they last changed: what valid() reads.
  const [passed, setPassed] = useState<Record<string, true>>({})
  // Read by the element watcher below, which runs after a commit, where a
  // set that changes nothing still renders the form once before React drops it.
  const passedRef = useRef(passed)
  passedRef.current = passed
  // What each field held when the server last answered for it, and what it
  // said: leaving a field nobody changed asks nobody, and keeps the answer.
  const lastChecked = useRef<Record<string, { value: string; errors: Record<string, string[]> }>>({})
  // The form as it started, for a field never checked: unchanged from it is
  // nothing to ask the server about.
  const startedWith = useRef<FormData | null>(null)
  const cannotCheck = useRef(false)
  // Counts submits. A submit's answer is the verdict on every field, so a
  // check begun before one - or a blur that would have begun one - has
  // nothing left to say once it starts.
  const submits = useRef(0)
  // The newest submit whose answer has been shown - see handleSubmit.
  const answered = useRef(0)
  // Read when a check runs rather than closed over: an action bound in render
  // is a new function every time, and a check rebuilt with it would rebuild
  // touch, and with it the context every useField below subscribes through.
  const current = useRef({ action, schema: given, transform, precognitive })
  current.current = { action, schema: given, transform, precognitive }

  /**
   * Check fields, and show what was found on them and only them.
   *
   * The schema first, in the browser: the whole object is validated and the
   * named fields' issues are kept, since a Standard Schema has no notion of
   * one field. Then, when nothing it found is about these fields and the
   * action can answer without running, the server - see validate.
   *
   * `asked` is a check somebody called for. Leaving a field is not one: it
   * asks the server only on a `precognitive` form, and only when the field
   * holds something it has not been asked about, so tabbing through a form
   * sends nothing, and an answer is not thrown away because focus passed
   * through again.
   */
  const check = useCallback(async (given: string[], asked: boolean, server = true): Promise<boolean> => {
    // As errors are keyed: a field named `items[0].name` or `address[city]`
    // was looked up under that spelling, found nothing, and passed.
    const names = given.map(canonicalName)
    const { action, transform, precognitive } = current.current
    const schema = current.current.schema
    const form = formRef.current

    if (!form) return true

    const literal = names.filter((name) => !name.includes('*'))
    const formData = new FormData(form)
    const data = decodeFormData<T>(formData, schema)
    const trap = trapOf(formData, data)
    const begun = submits.current

    const settle = (found: Record<string, string[]>): boolean => {
      if (submits.current !== begun) return Object.keys(found).length === 0

      setErrors((prev) => ({
        ...Object.fromEntries(Object.entries(prev).filter(([key]) => !fieldMatches(key, names))),
        ...found,
      }))
      setPassed((prev) => {
        const next = { ...prev }

        for (const name of literal) {
          if (found[name]) delete next[name]
          else next[name] = true
        }

        return next
      })

      return Object.keys(found).length === 0
    }

    const invalid = schema ? await validateWith(schema, data) : null
    const local = errorsFor(invalid ?? {}, names)

    if (
      Object.keys(local).length > 0 ||
      // Left, not asked: the server hears of it only on a form that said
      // so. Each check passes the action's guards, so on by default it
      // spent a throttle on a form nobody had sent yet.
      (!asked && !asksOnLeave(precognitive, literal)) ||
      !server ||
      typeof action !== 'function' ||
      cannotCheck.current ||
      uncheckable.has(action)
    ) {
      return settle(local)
    }

    // Only a server reference is asked. A function of the browser's own -
    // an action that saves to local storage - would simply run, and a
    // check that runs what it checks is a submit nobody pressed.
    if (!(await isServerReference(action))) {
      cannotCheck.current = true

      return settle(local)
    }

    const values = Object.fromEntries(literal.map((name) => [name, valuesOf(formData, name)]))

    if (!asked && literal.length === names.length) {
      const unchanged = literal.every((name) => {
        const before = lastChecked.current[name]

        return before
          ? before.value === values[name]
          : startedWith.current !== null && valuesOf(startedWith.current, name) === values[name]
      })

      if (unchanged) return settle(Object.assign({}, ...literal.map((name) => lastChecked.current[name]?.errors ?? {})))
    }

    // What a submit would send, transformed as a submit is.
    let sent = formData

    if (transform) {
      sent = new FormData()

      for (const [key, value] of buildFormData(transform(data as DataOf<T, A>))) sent.append(key, value)
      for (const [key, value] of trap) sent.append(key, value)
    }

    // A file is sent only when its field is named: an upload is not
    // repeated on every blur for the sake of the email beside it.
    for (const [key, value] of [...sent.entries()]) {
      if (typeof value !== 'string' && !fieldMatches(canonicalName(key), names)) sent.delete(key)
    }

    sent.set(CHECK_FIELD, JSON.stringify(names))
    setValidating((n) => n + 1)

    try {
      const answer = (await (action as (formData: FormData) => Promise<unknown>)(sent)) as {
        __rscChecked?: { errors?: Record<string, string[]>; unsupported?: true }
      } | null
      const verdict = answer?.__rscChecked

      if (!verdict || verdict.unsupported) {
        cannotCheck.current = true
        uncheckable.add(action)

        return settle(local)
      }

      const found = verdict.errors ?? {}

      // Answered for values that have since changed: shown, it is an error
      // about something nobody is looking at. The next blur asks again.
      const now = formRef.current ? new FormData(formRef.current) : null

      if (!now || literal.some((name) => valuesOf(now, name) !== values[name])) {
        return Object.keys(found).length === 0
      }

      for (const name of literal) {
        lastChecked.current[name] = { value: values[name]!, errors: errorsFor(found, [name]) }
      }

      return settle(found)
    } catch {
      // The network, or a server that failed: no verdict on the fields.
      // The submit still checks them, and says what went wrong.
      return settle(local)
    } finally {
      setValidating((n) => n - 1)
    }
  }, [])

  /** Mark a field visited, and check it - see check. */
  const touch = useCallback(
    async (name: string) => {
      await check([name], false)
    },
    [check],
  )

  const validate = useCallback(
    (...fields: string[]) => {
      // Every field, as a check with no list: the schema's issues all
      // kept, the server asked about the whole form.
      return check(fields, true)
    },
    [check],
  )

  const validateInBrowser = useCallback((...fields: string[]) => check(fields, true, false), [check])

  const [succeeded, setSucceeded] = useState(() => answer !== null && postedRefusal === null)
  const [recentlySucceeded, setRecentlySucceeded] = useState(false)
  const recentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Cleared on unmount: a timer that fires into a component that has gone is
  // the warning nobody reads and the leak nobody finds.
  useEffect(() => () => clearTimeout(recentTimer.current), [])

  // Only the fields someone bound. Everything else is the DOM's.
  //
  // A store rather than state, so a component using `useField` can re-render
  // for one field while this one does not. See formStore.ts.
  const storeRef = useRef<FormStore | null>(null)

  storeRef.current ??= createFormStore({
    ...(defaultValues as Record<string, unknown> | undefined),
    ...keptValues(),
  })

  const store = providedStore ?? storeRef.current

  // Which names the render prop read through `field()`. A change to one of
  // those has to re-render this component, because that is where the value is
  // being displayed; a change to anything else does not, which is what lets a
  // `useField` child stand on its own.
  const readHere = useRef(new Set<string>())
  const [, bump] = useState(0)

  useEffect(
    () =>
      store.subscribe((name) => {
        if (name === '' || [...readHere.current].some((read) => overlaps(read, name))) bump((n) => n + 1)
      }),
    [store],
  )
  const [currentData, setCurrentData] = useState<T>(() => keptValues() ?? ({} as T))
  const [isPending, startTransition] = useTransition()
  const formRef = useRef<HTMLFormElement>(null)
  // Read by the delayed blur check, which runs after the render that set it:
  // the value its closure captured is the one from before the submit began.
  const pendingRef = useRef(false)
  pendingRef.current = isPending

  // A reset owed by a successful submit, performed in the commit that ends
  // it. The action resolves a tick before React commits its transition - the
  // result, whatever the action revalidated, pending going false - and a
  // reset done on resolve was a DOM write with a frame of its own: a chat's
  // composer emptied before the reply it was answered with appeared. In a
  // layout effect of the commit where pending turns false, it lands in the
  // same frame as the result, before the browser paints.
  const resetOwed = useRef<{ result: unknown; onSuccess?: (result: unknown) => void } | null>(null)

  // What the form started with, as its FormData reads: the baseline `dirty`
  // is measured against. Taken on mount, retaken after a successful submit.
  const baseline = useRef<string | null>(null)
  const [dirty, setDirty] = useState(false)
  // Only a form that reads `dirty` pays for it: the flip from clean to dirty
  // is a render of the whole form, and a field that subscribes for itself
  // is promised that typing in it renders it alone.
  const dirtyRead = useRef(false)
  // The same bargain for `changed()`: a render when a field starts or stops
  // differing, and only for a form that asks.
  const changedRead = useRef(false)
  const [changed, setChanged] = useState<string[]>([])

  // `values`, kept only once something reads it - the same bargain as `dirty`.
  const valuesRead = useRef(false)
  const [values, setValues] = useState<Record<string, string | string[]> | null>(null)
  const valuesKey = useRef<string | null>(null)

  const measureValues = useCallback(() => {
    if (!valuesRead.current || !formRef.current) return

    const key = serializeForm(formRef.current)

    // The same object while nothing changed, so a render is only for a change.
    if (key === valuesKey.current) return

    valuesKey.current = key
    setValues(postedValues(formRef.current))
  }, [])

  // The first read, once the form is in the page; after that every measure
  // of `dirty` - an input, a change, the form's own markup watched - is one
  // of `values` too.
  useEffect(() => {
    if (valuesRead.current && valuesKey.current === null) measureValues()
  })

  const snapshot = useCallback(() => {
    if (!formRef.current) return

    measureValues()

    // Saved, so what the server answered was about values that are gone.
    startedWith.current = new FormData(formRef.current)
    lastChecked.current = {}
    baseline.current = serializeForm(formRef.current)
    setDirty(false)
    setChanged((was) => (was.length === 0 ? was : []))
  }, [])

  const measureDirty = useCallback(() => {
    measureValues()

    if (!dirtyRead.current || !formRef.current || baseline.current === null) return

    const held = serializeForm(formRef.current)
    const now = held !== baseline.current

    setDirty((was) => (was === now ? was : now))

    if (!changedRead.current) return

    const names = now ? changedBetween(baseline.current, held) : []

    setChanged((was) => (was.join('\n') === names.join('\n') ? was : names))
  }, [])

  // `changed()` first read after something was typed - `dirty && changed('x')`
  // reads it no sooner - is measured then, not at the next keystroke.
  const changedMeasured = useRef(false)

  useEffect(() => {
    if (!changedRead.current || changedMeasured.current) return

    changedMeasured.current = true
    measureDirty()
  })

  const hydrating = useSyncExternalStore(never, inBrowser, onServer)

  // Typed before the javascript arrived: the page has it and the store does
  // not, so the first render after this one would put a bound field back.
  useLayoutEffect(() => {
    if (!hydrating) return

    for (const el of formRef.current?.elements ?? []) {
      const { name, type, value, defaultValue } = el as HTMLInputElement

      // A box's value is not what ticking it changes, a file's cannot be set,
      // and a list's is only the first chosen.
      if (!name || /^(checkbox|radio|file|select-multiple)$/.test(type)) continue

      const sent =
        type === 'select-one'
          ? (el.querySelector<HTMLOptionElement>('[selected]') ?? (el as HTMLSelectElement).options[0])?.value
          : defaultValue

      if (value !== sent) store.set(name, value)
    }
  }, [])

  // Once, not each time the effect runs: a page gone back to runs its effects
  // again with what was typed still in it, and that is not what is saved.
  useEffect(() => {
    if (baseline.current !== null) return

    snapshot()

    if (import.meta.env?.DEV && defaultValues && !providedStore && formRef.current) {
      warnUnboundFields(formRef.current, defaultValues as Record<string, unknown>, store)
    }

    // Typed into before its javascript arrived: measured against what the
    // server sent, or that text is taken for what is saved.
    if (hydrating && dirtyRead.current && formRef.current) {
      baseline.current = serializeAsSent(formRef.current) ?? baseline.current
      measureDirty()
    }
  }, [snapshot])

  // warnUnsaved. Loaded as the form mounts rather than when it is first
  // needed: by then the network, or the build it came from, may be gone.
  const warns = warnUnsaved !== false
  const question = useRef(warnUnsaved)

  question.current = warnUnsaved
  if (warns) dirtyRead.current = true

  // Not while it saves: the save's own redirect may load a document.
  const atRisk = warns && dirty && !isPending

  useEffect(() => {
    if (warns) import('./leaving.js').catch(() => {})
  }, [warns])

  useEffect(() => {
    if (!atRisk) return

    let over = false
    let release: (() => void) | undefined

    import('./leaving.js').then(
      ({ guard, confirming, LEAVE_MESSAGE }) => {
        if (!over)
          release = guard(confirming(() => (typeof question.current === 'string' ? question.current : LEAVE_MESSAGE)))
      },
      (error) => console.error('[rsc-kit] warnUnsaved did not load, so this form leaves without asking', error),
    )

    return () => {
      over = true
      release?.()
    }
  }, [atRisk])

  // A bound control with no native element behind it changes through the
  // store, not through an input event - a Radix select - so the store is
  // watched too. Its input, if it has one, is read back with the rest. In
  // a microtask: the fields subscribed before this effect ran, so React's
  // own flush of their update is queued ahead of the measure, and the
  // element is read after it was written.
  useEffect(() => store.subscribe(() => queueMicrotask(measureDirty)), [store, measureDirty])

  // A control can change with no event at all. Base UI's Select - shadcn's,
  // since it left Radix - keeps its value in a controlled input it renders
  // into, and fires nothing: an `input` event there is how it recognises
  // browser autofill. A multiple one renders a hidden input per value. So
  // the form watches its own elements too - a value attribute rewritten
  // (React writes the attribute beside the property) or a control added or
  // removed. Radix fired a change, which is why this went unnoticed until
  // shadcn moved: a pick left Update disabled until another field was typed in.
  useEffect(() => {
    const form = formRef.current

    if (!form || typeof MutationObserver === 'undefined') return

    const observer = new MutationObserver((records) => {
      measureDirty()

      for (const record of records) {
        const name = record.type === 'attributes' ? (record.target as { name?: string }).name : undefined

        if (name && passedRef.current[name]) setPassed(({ [name]: _, ...rest }) => rest)
      }
    })

    observer.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ['value'] })

    return () => observer.disconnect()
  }, [measureDirty])

  // A reset writes every bound field at once, through a render of this
  // component; the measure has to read the elements after that commit,
  // and a microtask queued during the reset ran before it. Marked here,
  // measured by the effect below once the render lands.
  const remeasure = useRef(false)

  useEffect(() => {
    if (import.meta.env?.DEV && formRef.current) warnUnseenRefusal(formRef.current, errors)

    if (!remeasure.current) return

    remeasure.current = false
    measureDirty()
  })

  useLayoutEffect(() => {
    const owed = resetOwed.current

    if (!owed || isPending) return

    resetOwed.current = null
    store.reset()
    formRef.current?.reset()
    setPassed({})
    setCurrentData({} as T)
    snapshot()
    // After the reset, as it always ran: an onSuccess that fills or focuses a
    // field must not have the reset undo it. The submitted form's, not the
    // one rendered now: back() can hand this instance another form's props -
    // Disable 2FA became Enable in the same place, and its onSuccess opened
    // Enable's setup dialog.
    owed.onSuccess?.(owed.result)
  })

  // Both handles, one element. React 19 hands a function component its ref
  // as a prop, and spread after the form's own it replaced it - every
  // FormData read then found null. A caller's ref is filled beside ours.
  // A cleanup the caller's ref returns is run, as React would have run it,
  // rather than dropped with null handed in its place.
  const attachForm = useCallback(
    (element: HTMLFormElement) => {
      formRef.current = element
      let release: (() => void) | void

      if (typeof callerRef === 'function') release = callerRef(element) as (() => void) | void
      else if (callerRef) callerRef.current = element

      return () => {
        formRef.current = null

        if (typeof callerRef === 'function') {
          if (typeof release === 'function') release()
          else callerRef(null)
        } else if (callerRef) callerRef.current = null
      }
    },
    [callerRef],
  )

  const error = useCallback((field: FieldPath<T>): string | undefined => errors[canonicalName(field)]?.[0], [errors])

  const clearErrors = useCallback((...fields: FieldPath<T>[]) => {
    if (fields.length === 0) {
      setErrors({})
    } else {
      setErrors((prev) => {
        const next = { ...prev }
        for (const f of fields) {
          delete next[canonicalName(f)]
        }
        return next
      })
    }
  }, [])

  // The store first, then the DOM. A bound field renders from the store, so
  // a DOM reset alone put its default in the element for one frame and the
  // typed value back on the next render: a port's Discard left the name as
  // typed while the dirty flag went clean beside it.
  const resetForm = useCallback(() => {
    remeasure.current = true
    store.reset()
    formRef.current?.reset()
    setErrors({})
    setPassed({})
    lastChecked.current = {}
    setCurrentData({} as T)
    queueMicrotask(measureDirty)
  }, [store, measureDirty])

  useEffect(() => {
    if (isGetForm && prefetch === 'mount' && !isThisPage(action)) {
      const fn = (window as any).__rsc_prefetch
      fn?.(action, cacheFor)
    }
  }, [isGetForm, prefetch, action, cacheFor])

  const doPrefetch = useCallback(() => {
    // The page on screen is not a shell to show: it is already shown.
    if (!isGetForm || isThisPage(action as string)) return
    const fn = (window as any).__rsc_prefetch
    fn?.(action as string, cacheFor)
  }, [isGetForm, action, cacheFor])

  const handleSubmit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      // With the button that was pressed: `<button name="intent" value="delete">`
      // is a field of the post, and without it the same form sent one thing
      // before hydration and another after.
      const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
      const formData = new FormData(e.currentTarget, submitter)

      // A browser older than the second argument ignores it.
      if (submitter?.name && !formData.has(submitter.name)) formData.append(submitter.name, submitter.value)

      const schema = given
      const data = decodeFormData<T>(formData, schema)
      const trap = trapOf(formData, data)
      setCurrentData(data)

      if (onSubmit?.(formData) === false) {
        return
      }

      if (isGetForm && method === 'get') {
        const url = new URL(action as string, window.location.origin)

        // The form's fields replace the action's own of the same name, once;
        // then every value is added, so two `tag` inputs are two tags.
        for (const key of new Set(formData.keys())) url.searchParams.delete(key)

        for (const [key, value] of formData.entries()) {
          if (typeof value === 'string' && value !== '') {
            url.searchParams.append(key, value)
          }
        }

        const path = url.pathname + url.search
        const shell = action as string
        const nav = (window as any).__rsc_navigate
        const prefetched = (window as any).__rsc_is_prefetched

        // A search on the page it is on. There is no other page whose shell
        // could stand in while the query runs - the shell would be this page
        // with nothing in it - so the page stays, results and all, until the
        // new ones replace them, and the form says it is working. The
        // transition is what keeps pending true until they have: the
        // navigation's own update joins it, and commits with it.
        if (isThisPage(shell)) {
          startTransition(async () => {
            await nav?.(path, { replace, preserveScroll, inPlace: true })?.catch(() => {})
          })

          return
        }

        // The route without its query is that route's shell: the layout, the
        // chrome, and whatever it renders with nothing to show yet. Prefetching
        // on hover put it in the cache, so going there first costs no request
        // and puts the page on screen while the real query is still running.
        //
        // The query itself is never prefetched. It is the expensive half, and
        // hovering a search button is not a reason to run someone's search.
        if (path !== shell && prefetched?.(shell)) {
          // Awaited rather than raced: navigate() aborts whatever is in flight,
          // so starting the real one first would cancel the shell before it
          // could render. It is a cache hit, so this is a render, not a wait.
          // A navigation that fails says so itself - rsc-navigate-error -
          // so there is nothing to add, only a rejection nobody held.
          Promise.resolve(nav?.(shell, { replace, preserveScroll }))
            .then(() =>
              // Replaces, so the shell does not become a back-button stop of its
              // own — the pair leaves exactly one entry behind.
              nav?.(path, { replace: true, preserveScroll }),
            )
            .catch(() => {})

          return
        }

        Promise.resolve(nav?.(path, { replace, preserveScroll })).catch(() => {})
        return
      }

      const serverAction = action as (formData: FormData) => Promise<unknown>

      // Rebuilt rather than edited: transform returns the values to send, so
      // whatever was in the form and is not in the result should not go.
      if (transform) {
        for (const key of [...formData.keys()]) formData.delete(key)

        for (const [key, value] of buildFormData(transform(data as DataOf<T, A>))) {
          formData.append(key, value)
        }

        for (const [key, value] of trap) formData.append(key, value)
      }

      const mine = ++submits.current

      setErrors({})

      // Before the transition, so a failure neither runs the optimistic
      // update nor leaves the form looking like it is submitting.
      const invalid = await validateWith(schema, data)

      if (invalid) {
        setErrors(invalid)
        onError?.(invalid)

        return
      }

      startTransition(async () => {
        try {
          // Call optimistic updater inside the transition so React's
          // useOptimistic picks it up and auto-reverts on settle.
          optimistic?.(data as DataOf<T, A>)

          // Whatever an earlier call noted is not this action's: a redirect
          // from another form, or from an action no form was waiting for - a
          // logout button - is left behind until someone reads it, and the
          // next form to succeed took it for its own and skipped onSuccess.
          redirectedTo()

          const from = window.location.pathname + window.location.search
          const result = await serverAction(formData)
          const refused = resultOf(result)
          // Read every time, which is what clears it. Behind the || below it
          // went unread whenever the answer already said "redirected", and
          // stayed for the next form.
          const redirected = redirectedTo()

          // An answer to a submit older than one already answered: what is on
          // screen is the newer one's, and this would have written over it.
          if (mine < answered.current) return

          answered.current = mine

          // The action answered with somewhere to go, and callServer has
          // already started the navigation. Not an error for a form to
          // show, and not a save to announce either: signing in and going
          // to the dashboard is the whole success. Unless it came back here:
          // back() after a save is the save, and the form is still on screen.
          const went = refused?.redirected ?? redirected

          if (went != null) {
            if (!redirectedBack(went, from)) {
              // Saved, so the page left behind has nothing unsaved in it.
              snapshot()

              return
            }
          } else if (refused) {
            if (refused.errors) {
              setErrors(refused.errors)
              onError?.(refused.errors)
            } else {
              // Under the form's own key, so every place that clears the
              // errors clears it too.
              const formLevel = [refused.serverError ?? 'The action was refused.']

              setErrors({ '': formLevel })
              setRefusal(
                refused.refusal === undefined && refused.retryAfter === undefined
                  ? null
                  : { for: formLevel, data: refused.refusal, retryAfter: refused.retryAfter },
              )
              onError?.({}, new Error(refused.serverError))
            }

            return
          }

          // Owed, not done: see resetOwed. Saved, so what is in the form is
          // what the server has - measured after the reset where there is one.
          // What the action resolved with is what SuccessOf<A> says; here A
          // is any action, so the callback is called as it is typed outside.
          const succeeded = onSuccess as ((result: unknown) => void) | undefined

          if (resetOnSuccess) resetOwed.current = { result, onSuccess: succeeded }
          else snapshot()

          setErrors({})
          setSucceeded(true)
          setRecentlySucceeded(true)

          clearTimeout(recentTimer.current)
          recentTimer.current = setTimeout(() => setRecentlySucceeded(false), 2_000)

          if (!resetOnSuccess) succeeded?.(result)
        } catch (err) {
          // A redirect no longer arrives here - callServer resolves after
          // performing it - but an action called through something older
          // than that still may.
          if (err instanceof ServerRedirectError) return
          if (mine < answered.current) return

          answered.current = mine

          if (onError) {
            // Not rethrown. A rejected action never settles, and until it
            // settles React keeps the optimistic update on screen — so an
            // unexpected failure left the row showing as though the write had
            // worked. Settling is what takes it back.
            onError({}, err instanceof Error ? err : new Error(String(err), { cause: err }))
          } else {
            // Nothing is handling it, and swallowing here would lose it
            // entirely — the reason this used to rethrow.
            console.error('[rsc-kit] form submit failed', err)
          }
        }
      })
    },
    [
      action,
      isGetForm,
      method,
      replace,
      preserveScroll,
      resetOnSuccess,
      store,
      given,
      transform,
      optimistic,
      onSubmit,
      onSuccess,
      onError,
    ],
  )

  const field = useCallback(
    (name: string): FieldBinding<unknown> => {
      // Recorded during render, deliberately: this is how the form knows which
      // values it is the one displaying. Idempotent, so a double render in
      // development records the same name twice and means the same thing.
      readHere.current.add(name)

      return {
        name,
        value: store.get(name) ?? '',
        onChange: (next: unknown) => {
          const value =
            typeof next === 'object' && next !== null && 'target' in next
              ? (next as { target: { value: string } }).target.value
              : next

          store.set(name, value)
        },
        onBlur: () => void touch(name),
      }
    },
    [store, touch],
  )

  // Changed since it passed, so not known to pass. Returning the same object
  // when there is nothing to take keeps a keystroke from rendering the form.
  const unpass = (target: EventTarget) => {
    const name = (target as { name?: string }).name

    if (name) setPassed((prev) => (prev[name] ? (({ [name]: _, ...rest }) => rest)(prev) : prev))
  }

  // Stable, so a subscriber below does not re-render because this one did.
  const storeContext = useMemo(() => ({ store, touch }), [store, touch])

  const formStatus: FormRenderProps<T, RefusalOf<A>, FieldNameOf<T, A, F>, A> = {
    pending: isPending,
    data: currentData as DataOf<T, A>,
    get dirty() {
      dirtyRead.current = true

      return dirty
    },
    changed: (name) => {
      dirtyRead.current = true
      changedRead.current = true

      return changed.includes(canonicalName(name))
    },
    get values() {
      valuesRead.current = true

      return values as ByName<FieldNameOf<T, A, F>, string | string[]> | null
    },
    succeeded,
    recentlySucceeded,
    field: field as FormRenderProps<T, RefusalOf<A>, FieldNameOf<T, A, F>, A>['field'],
    error,
    formError: errors['']?.[0],
    formRefusal: (refusal && errors[''] === refusal.for ? refusal.data : undefined) as RefusalOf<A> | undefined,
    formRetryAfter: refusal && errors[''] === refusal.for ? refusal.retryAfter : undefined,
    clearErrors,
    reset: resetForm,
    validate: validate as FormRenderProps<T, RefusalOf<A>, FieldNameOf<T, A, F>, A>['validate'],
    validateInBrowser: validateInBrowser as FormRenderProps<
      T,
      RefusalOf<A>,
      FieldNameOf<T, A, F>,
      A
    >['validateInBrowser'],
    validating: validating > 0,
    valid: (name) => passed[canonicalName(name)] === true && !errors[canonicalName(name)],
  }

  return (
    <FormStoreContext.Provider value={storeContext}>
      <FormStatusContext.Provider value={formStatus as unknown as FormRenderProps}>
        <form
          ref={attachForm}
          // On the element as well as in the handler, which is what makes this
          // work before hydration. React emits a form a browser can submit on its
          // own for a server action, and an ordinary action/method pair for a
          // url — so a submit that happens before the javascript arrives still
          // reaches the server.
          //
          // The two do not fight: handleSubmit calls preventDefault() first, and
          // React does not run a form action when the submit event was cancelled.
          // So the enhanced path wins whenever there is one, and the native path
          // is what is left when there is not.
          action={(bindable ? formAction : action) as never}
          // Only for a url. React sets the method itself for a server action, and
          // passing one alongside is what it warns about.
          method={isGetForm ? method : undefined}
          onSubmit={handleSubmit}
          // Every keystroke and every toggle, from any control in the form,
          // uncontrolled ones included: React's onInput here is the bubbling
          // `input` event. A caller's own handler still runs.
          onInput={(event) => {
            rest.onInput?.(event)
            measureDirty()
            unpass(event.target)
          }}
          onChange={(event) => {
            rest.onChange?.(event)
            measureDirty()
            unpass(event.target)
          }}
          // On the form, not only on the bound fields. `focusout` bubbles where
          // `blur` does not, so React's onBlur here sees every control that was
          // left — including the uncontrolled ones, which are most of them and
          // would otherwise never be marked touched at all.
          onBlur={(event) => {
            const target = event.target as unknown as {
              name?: string
              value?: string
            }
            const name = target.name

            if (!name) return

            // Not left at all: from one box of a group to another of the same
            // name, or a hidden input handing its focus to the control drawn
            // for it. Checked then, the group was refused for having nothing
            // ticked on the way to its first tick, and kept saying so after.
            if (event.target.getAttribute('aria-hidden') === 'true') return
            if ((event.relatedTarget as { name?: string } | null)?.name === name) return

            // Leaving a field is the moment to check it; leaving the form is
            // not the same moment. Focus going to nothing, or to something
            // outside the form, is a click on the page - most often a dialog
            // closing - and an error painted into a dialog as it animates out
            // reads as a submit that nobody made. An empty field left that way
            // is not checked at all. One with something in it is, but only
            // once the dust settles: if the form is gone or hidden by then, it
            // was a dialog closing, and nobody is there to read the error.
            const left = event.relatedTarget as Node | null
            const stillInForm = !!left && !!formRef.current?.contains(left)

            // Left for this form's own submit button: that is a submit, and
            // its answer is the verdict on every field. Checked as well, the
            // two went together through the action's middleware - a second
            // hit on its throttle, and on SQLite two writers at once.
            const to = left as { type?: string; form?: unknown } | null

            if (to?.form === formRef.current && (to?.type === 'submit' || to?.type === 'image')) return

            if (stillInForm) {
              void touch(name)

              return
            }

            if (!target.value) return

            // Focus lost because the submit disabled the field: nobody left
            // it. The submit's answer is the verdict, and a check queued
            // behind it ran after that answer - on a field the form had
            // emptied on error, which read as unchanged and took the error
            // with it: "the code was invalid" on screen for a third of a
            // second.
            if (pendingRef.current || (event.target as { disabled?: boolean }).disabled) return

            const before = submits.current

            setTimeout(() => {
              const form = formRef.current

              if (!form || !form.isConnected || form.getClientRects().length === 0) return
              // A submit in flight is not a dialog closing, and its answer is
              // the verdict on every field. On iOS a tap on the submit button
              // does not focus it, so the last field's blur arrives here as
              // "left the form" - and by now the fields may be disabled for
              // the pending submit, missing from its data, and judged absent:
              // "last name is required" flashed on the way to the next step.
              if (pendingRef.current) return
              // Nor one that has already answered: a refusal comes back well
              // inside the wait.
              if (submits.current !== before) return
              // Nor a field disabled by now, for the same reason: its value is
              // not in the form's data, so it would always read as missing.
              if ((event.target as { disabled?: boolean }).disabled) return
              if (form.closest("[hidden], [aria-hidden='true'], [data-ending-style], [data-closed]")) return

              void touch(name)
            }, LEAVE_FORM_SETTLE_MS)
          }}
          onMouseEnter={prefetch === 'hover' ? doPrefetch : undefined}
          data-pending={isPending ? '' : undefined}
          {...rest}
        >
          {typeof children === 'function' ? children(formStatus) : children}
        </form>
      </FormStatusContext.Provider>
    </FormStoreContext.Provider>
  )
}

// Also by name, because both spellings are in use: `import Form` and
// `import { Form }`. This was a re-export of "./Form" — from inside Form.tsx,
// so the module named itself. It survived on the bundler tolerating a circular
// self-reference, left over from when a separate barrel re-exported a
// FormComponent.tsx that a case-insensitive filesystem would not let be called
// Form.ts. There is one file now, and it can just export what it declares.
export { Form }
