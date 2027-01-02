// Binding one field so the component holds its value.
//
// The gap this closes: a control with no native element behind it — a rich
// editor, a Radix select — cannot be read back as FormData, and a value you
// want to show as it is typed cannot be read from an uncontrolled input at all.
// react-hook-form solves both with <Controller>; this is the same four props.

import { registerDom } from './dom'

registerDom()

import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, test } from 'bun:test'
import Form, { useField } from '../../src/js/Form'
import { noteRedirected } from '../../src/js/errors'
import { decodeFormData } from '../../src/js/formEncoding'
import { createFormStore } from '../../src/js/formStore'

const mount = async (node: React.ReactNode) => {
  const host = document.createElement('div')
  document.body.append(host)

  await act(async () => {
    createRoot(host).render(node)
  })

  return host
}

/**
 * A blur that leaves the form is checked only once the form has had a moment
 * to prove it is still there - a dialog closing takes less than this.
 */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })

describe('field()', () => {
  test('starts from defaultValues', async () => {
    const host = await mount(
      <Form action={async () => ({})} defaultValues={{ title: 'hello' }}>
        {({ field }) => <input {...field('title')} />}
      </Form>,
    )

    expect(host.querySelector('input')!.value).toBe('hello')
  })

  test('a nested name starts from inside defaultValues, however it is spelt', async () => {
    // It started empty: the value was looked up under the whole name.
    const host = await mount(
      <Form
        action={async () => ({})}
        defaultValues={{ address: { city: 'Kingston' }, items: [{ sku: 'a1' }], none: null as { x: string } | null }}
      >
        {({ field }) => (
          <>
            <input {...field('address.city')} />
            <input {...(field as (name: string) => object)('address[city]')} />
            <input {...field('items.0.sku')} />
            <input {...(field as (name: string) => object)('items[0].sku')} />
            <input {...field('none.x')} />
          </>
        )}
      </Form>,
    )

    expect([...host.querySelectorAll('input')].map((input) => input.value)).toEqual([
      'Kingston',
      'Kingston',
      'a1',
      'a1',
      '',
    ])
  })

  test('what was typed into a nested field is read back after a post refused without javascript', () => {
    // The form keeps it decoded, so nested, and seeds its store with that.
    const posted = new FormData()
    posted.set('address.city', 'Kingston')
    posted.set('items[0].sku', 'a1')

    const store = createFormStore(decodeFormData(posted))

    expect(store.get('address.city')).toBe('Kingston')
    expect(store.get('items[0].sku')).toBe('a1')
  })

  test('a nested name can be changed, emptied, and reset to where it started', async () => {
    let bound: { value: string; onChange: (next: string) => void } | null = null
    let reset: () => void = () => {}

    await mount(
      <Form action={async () => ({})} defaultValues={{ address: { city: 'Kingston' } }}>
        {(form) => {
          bound = form.field('address.city')
          reset = form.reset

          return null
        }}
      </Form>,
    )

    await act(async () => bound!.onChange('Ocho Rios'))
    expect(bound!.value).toBe('Ocho Rios')

    await act(async () => bound!.onChange(undefined as never))
    expect(bound!.value).toBe('')

    await act(async () => reset())
    expect(bound!.value).toBe('Kingston')

    // Emptied from the start too, with nothing typed in between.
    await act(async () => bound!.onChange(undefined as never))
    expect(bound!.value).toBe('')
  })

  test('a group and the fields in it are one value, whichever is set', () => {
    const start = { billing: { address: { city: 'Kingston', country: 'JM' } }, items: [{ sku: 'a1' }, { sku: 'b2' }] }
    const store = createFormStore(start)

    store.set('billing.address', { city: 'Montego Bay', country: 'JM' })
    expect(store.get('billing.address.city')).toBe('Montego Bay')

    const held = store.get('billing.address')

    store.set('billing[address][city]', 'Negril')
    expect(store.get('billing.address')).toEqual({ city: 'Negril', country: 'JM' })
    // What a component was given is not changed under it.
    expect(held).toEqual({ city: 'Montego Bay', country: 'JM' })

    store.set('items[1].sku', 'c3')
    expect(store.get('items')).toEqual([{ sku: 'a1' }, { sku: 'c3' }])
    store.set('tags.0.name', 'new')
    expect(store.all().tags).toEqual([{ name: 'new' }])

    store.reset()
    expect(store.all()).toEqual(start)
    expect(start.items[1].sku).toBe('b2')
  })

  test('a control that takes a whole group posts its fields', async () => {
    type Address = { city: string; country: string }
    let posted: FormData | undefined

    function AddressFields(props: { name: string; value: Address; onChange: (next: Address) => void }) {
      const { name, value, onChange } = props

      return (
        <>
          <input name={`${name}.city`} value={value.city} readOnly />
          <input name={`${name}.country`} value={value.country} readOnly />
          <button type="button" onClick={() => onChange({ ...value, city: 'Negril' })} />
        </>
      )
    }

    const host = await mount(
      <Form
        action={async (data: FormData) => void (posted = data)}
        defaultValues={{ billing: { address: { city: 'Kingston', country: 'JM' } } }}
      >
        {({ field }) => <AddressFields {...field('billing.address')} />}
      </Form>,
    )

    await act(async () => host.querySelector('button')!.click())
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((done) => setTimeout(done, 20))
    })

    expect(decodeFormData(posted!)).toEqual({ billing: { address: { city: 'Negril', country: 'JM' } } })
  })

  test('a name written flat is the nested one', () => {
    const store = createFormStore({ 'address.city': 'Kingston' })

    expect(store.get('address')).toEqual({ city: 'Kingston' })
    store.reset({ 'address[city]': 'Negril' })
    expect(store.get('address.city')).toBe('Negril')
  })

  test('each re-renders what reads the other, and nothing beside them', async () => {
    type Address = { city: string; country: string }
    type Control = { onChange: (next: unknown) => void }

    const seen: Record<string, unknown> = {}
    const renders: string[] = []
    const controls: Record<string, Control> = {}

    function Alone({ name }: { name: string }) {
      const { field } = useField(name)

      renders.push(name)
      seen[name] = field.value
      controls[name] = field as Control

      return null
    }

    const fields = (
      <>
        <Alone name="address" />
        <Alone name="address.city" />
        <Alone name="note" />
      </>
    )

    await mount(
      <Form
        action={async () => ({})}
        defaultValues={{ address: { city: 'Kingston', country: 'JM' } as Address, note: 'x' }}
      >
        {({ field }) => {
          seen.here = field('address').value.city

          return fields
        }}
      </Form>,
    )

    renders.length = 0
    await act(async () => controls['address.city'].onChange('Negril'))
    expect(seen).toEqual({
      address: { city: 'Negril', country: 'JM' },
      'address.city': 'Negril',
      note: 'x',
      here: 'Negril',
    })

    await act(async () => controls.address.onChange({ city: 'Montego Bay', country: 'JM' }))
    expect(seen['address.city']).toBe('Montego Bay')
    expect(seen.here).toBe('Montego Bay')

    // With nothing read in the render prop, only what overlaps renders.
    await mount(
      <Form action={async () => ({})} defaultValues={{ address: { city: 'Kingston', country: 'JM' }, note: 'x' }}>
        {fields}
      </Form>,
    )

    renders.length = 0
    await act(async () => controls.address.onChange({ city: 'Negril', country: 'JM' }))
    expect([...new Set(renders)].sort()).toEqual(['address', 'address.city'])
  })

  test('and the value is readable as it changes', async () => {
    // The character count in every form design, which an uncontrolled input
    // cannot do — the DOM has the value and React never sees it.
    //
    // Driven through the binding rather than by dispatching a DOM event: what
    // is being tested is that a new value re-renders everything reading it,
    // and React's synthetic event plumbing is happy-dom's problem, not this
    // component's.
    let type: ((next: string) => void) | null = null

    const host = await mount(
      <Form action={async () => ({})} defaultValues={{ body: '' }}>
        {({ field }) => {
          const bound = field('body')
          type = bound.onChange

          return (
            <>
              <input {...bound} readOnly />
              <span id="count">{bound.value.length}</span>
            </>
          )
        }}
      </Form>,
    )

    expect(host.querySelector('#count')!.textContent).toBe('0')

    await act(async () => {
      type!('abcd')
    })

    expect(host.querySelector('#count')!.textContent).toBe('4')
    expect(host.querySelector('input')!.value).toBe('abcd')
  })

  test('takes a bare value as well as an event', async () => {
    // A native input passes the event; a Radix select or an editor passes what
    // was chosen. A binder understanding only one works on half the controls
    // people actually use.
    let onChange: ((next: string) => void) | null = null

    const host = await mount(
      <Form action={async () => ({})} defaultValues={{ kind: '' }}>
        {({ field }) => {
          const bound = field('kind')
          onChange = bound.onChange

          return <input {...bound} readOnly />
        }}
      </Form>,
    )

    await act(async () => {
      onChange!('post')
    })

    expect(host.querySelector('input')!.value).toBe('post')
  })

  test('and a bound field still arrives in the submitted data', async () => {
    // It is an ordinary named input, so FormData reads it with everything
    // else. Nothing merges — there is one source of truth.
    let submitted: Record<string, unknown> = {}

    const host = await mount(
      <Form
        action={async (formData: FormData) => {
          submitted = Object.fromEntries(formData.entries())

          return {}
        }}
        defaultValues={{ kind: 'post' }}
      >
        {({ field }) => (
          <>
            <input {...field('kind')} readOnly />
            <input name="title" defaultValue="unbound" />
          </>
        )}
      </Form>,
    )

    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(submitted).toEqual({ kind: 'post', title: 'unbound' })
  })
})

describe('after a successful submit', () => {
  test('says so, and stops saying so', async () => {
    // The "Saved ✓" that fades. State rather than a timer in every form that
    // wants one, because the timer has to be cleared when the component goes
    // away and that is the part people forget.
    let seen: { succeeded: boolean; recentlySucceeded: boolean } = {
      succeeded: false,
      recentlySucceeded: false,
    }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ succeeded, recentlySucceeded }) => {
          seen = { succeeded, recentlySucceeded }

          return <input name="title" defaultValue="hi" />
        }}
      </Form>,
    )

    expect(seen.succeeded).toBe(false)

    await act(async () => {
      host.querySelector('form')!.dispatchEvent(
        new (window as never as { Event: typeof Event }).Event('submit', {
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    expect(seen.succeeded).toBe(true)
    expect(seen.recentlySucceeded).toBe(true)
  })

  test('and a refused submit says neither', async () => {
    let seen = { succeeded: true, recentlySucceeded: true }

    const host = await mount(
      <Form action={async () => ({ validationErrors: { title: ['too short'] } })}>
        {({ succeeded, recentlySucceeded, error }) => {
          seen = { succeeded, recentlySucceeded }

          return (
            <>
              <input name="title" defaultValue="x" />
              <span id="err">{error('title') ?? ''}</span>
            </>
          )
        }}
      </Form>,
    )

    await act(async () => {
      host.querySelector('form')!.dispatchEvent(
        new (window as never as { Event: typeof Event }).Event('submit', {
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    expect(host.querySelector('#err')!.textContent).toBe('too short')
    expect(seen.succeeded).toBe(false)
  })

  test('a refusal that is not about a field is formError, and the next submit clears it', async () => {
    // A 402 or a 409 has no field to sit under. Each form kept it from
    // onError in a state of its own.
    let answer: unknown = { serverError: 'That slot was just taken.' }
    let formError: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => answer}>
        {(form) => {
          formError = form.formError

          return <input name="slot" defaultValue="9:00" />
        }}
      </Form>,
    )
    const submit = () =>
      act(async () => {
        host
          .querySelector('form')!
          .dispatchEvent(
            new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
          )
      })

    expect(formError).toBeUndefined()

    await submit()
    expect(formError).toBe('That slot was just taken.')

    answer = { validationErrors: { '': ['Pick a time in the future.'] } }
    await submit()
    expect(formError).toBe('Pick a time in the future.')

    answer = { data: { booked: true } }
    await submit()
    expect(formError).toBeUndefined()
  })

  test("a refusal's data is formRefusal, and goes when formError does", async () => {
    // A delete refused because something is still attached: the message is
    // formError, the attached things are what the dialog links to.
    let answer: unknown = {
      serverError: 'Still in use',
      refusal: { blockers: [{ id: 2, href: '/orders/2' }] },
    }
    let seen: { formError?: string; formRefusal?: unknown } = {}

    const host = await mount(
      <Form action={async () => answer}>
        {(form) => {
          seen = { formError: form.formError, formRefusal: form.formRefusal }

          return <input name="id" defaultValue="1" />
        }}
      </Form>,
    )
    const submit = () =>
      act(async () => {
        host
          .querySelector('form')!
          .dispatchEvent(
            new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
          )
      })

    await submit()
    expect(seen).toEqual({ formError: 'Still in use', formRefusal: { blockers: [{ id: 2, href: '/orders/2' }] } })

    // A refusal with no data leaves none behind from the last one.
    answer = { serverError: 'Not now' }
    await submit()
    expect(seen).toEqual({ formError: 'Not now', formRefusal: undefined })

    answer = { data: { removed: 1 } }
    await submit()
    expect(seen).toEqual({ formError: undefined, formRefusal: undefined })
  })

  test('a 429 from something in front of the app is formRetryAfter, beside its English', async () => {
    // What callServer resolves with when a CDN or the host's edge answers 429:
    // the form shows it as a refusal, and a form with words of its own reads
    // the wait to draw them.
    let answer: unknown = { serverError: 'Too many attempts. Try again in 40 seconds.', retryAfter: 40 }
    let seen: { formError?: string; formRetryAfter?: number | null } = {}

    const host = await mount(
      <Form action={async () => answer}>
        {(form) => {
          seen = { formError: form.formError, formRetryAfter: form.formRetryAfter }

          return <input name="email" defaultValue="a@b.c" />
        }}
      </Form>,
    )
    const submit = () =>
      act(async () => {
        host
          .querySelector('form')!
          .dispatchEvent(
            new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
          )
      })

    await submit()
    expect(seen).toEqual({ formError: 'Too many attempts. Try again in 40 seconds.', formRetryAfter: 40 })

    // The app's own refusal says it in its own words, and has none.
    answer = { serverError: 'Too many login attempts.' }
    await submit()
    expect(seen).toEqual({ formError: 'Too many login attempts.', formRetryAfter: undefined })

    answer = { serverError: 'Too many attempts. Try again later.', retryAfter: null }
    await submit()
    expect(seen).toEqual({ formError: 'Too many attempts. Try again later.', formRetryAfter: null })
  })

  test('onError is given an Error, whatever was thrown', async () => {
    const network = new TypeError('Failed to fetch')
    const reported: (Error | undefined)[] = []
    let answer: () => unknown = () => ({ serverError: 'Still in use' })

    const host = await mount(
      <Form action={async () => answer()} onError={(_errors, error) => reported.push(error)}>
        {() => <input name="title" defaultValue="x" />}
      </Form>,
    )
    const submit = () =>
      act(async () => {
        host
          .querySelector('form')!
          .dispatchEvent(
            new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
          )
      })

    await submit()
    answer = () => {
      throw network
    }
    await submit()
    answer = () => {
      throw 'a plain string'
    }
    await submit()
    answer = () => ({ validationErrors: { title: ['Too short'] } })
    await submit()

    const [refused, thrown, wrapped, invalid] = reported

    expect(reported).toHaveLength(4)
    expect(refused?.message).toBe('Still in use')
    expect(thrown).toBe(network)
    expect(wrapped).toBeInstanceOf(Error)
    expect(wrapped?.message).toBe('a plain string')
    expect(wrapped?.cause).toBe('a plain string')
    expect(invalid).toBeUndefined()
  })

  test('an action that redirected is not an error for the form to show', async () => {
    // callServer throws ServerRedirectError once it has started the
    // navigation; a form that treated it as a failure toasted "Something
    // went wrong" over a login that had just succeeded.
    const { ServerRedirectError } = await import('../../src/js/errors')
    const reported: unknown[] = []
    const logged: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => logged.push(args)

    try {
      const host = await mount(
        <Form
          action={async () => {
            throw new ServerRedirectError('/dashboard')
          }}
          onError={(errors, error) => reported.push([errors, error])}
        >
          {() => <input name="title" defaultValue="x" />}
        </Form>,
      )

      await act(async () => {
        host.querySelector('form')!.dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', {
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    } finally {
      console.error = original
    }

    expect(reported).toEqual([])
    expect(logged).toEqual([])
  })

  test('an action that redirected and resolved is neither a success nor a failure', async () => {
    // callServer performs the redirect and resolves - a plain startTransition
    // caller had no catch for a throw, and the rejection unmounted the root
    // to a white page on every logout. The form asks what happened instead:
    // no "saved", no reset, no onSuccess for a page that is leaving.
    let seen = { succeeded: false }
    const successes: unknown[] = []

    const host = await mount(
      <Form
        // What callServer resolves with once the navigation is under way.
        action={async () => ({ redirected: '/dashboard' })}
        onSuccess={(result) => successes.push(result)}
      >
        {({ succeeded }) => {
          seen = { succeeded }

          return <input name="title" defaultValue="x" />
        }}
      </Form>,
    )

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })

    expect(successes).toEqual([])
    expect(seen.succeeded).toBe(false)
  })
})

describe('an action that redirected back to the page', () => {
  test('succeeded: back() after a save leaves the form on screen', async () => {
    let seen = { succeeded: false }
    const successes: unknown[] = []
    const here = window.location.pathname + window.location.search

    const host = await mount(
      <Form
        action={async () => ({ redirected: new URL(here, window.location.href).href })}
        onSuccess={(result) => successes.push(result)}
      >
        {({ succeeded }) => {
          seen = { succeeded }

          return <input name="title" defaultValue="x" />
        }}
      </Form>,
    )

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })

    expect(successes).toHaveLength(1)
    expect(seen.succeeded).toBe(true)
  })

  test("the onSuccess called is the submitted form's, though the page changed under it", async () => {
    // The starter kit's 2FA: "Disable" and "Enable" are each a <Form> in the
    // same place, so when back() re-rendered the page with 2FA off, React kept
    // the instance and handed it Enable's props. onSuccess waited for the
    // reset, read the props it found, and opened Enable's setup dialog for a
    // Disable - which then failed to fetch a key that no longer existed.
    const calls: string[] = []
    const here = window.location.pathname + window.location.search
    let turnOff: () => void = () => {}

    function Section() {
      const [enabled, setEnabled] = React.useState(true)

      turnOff = () => setEnabled(false)

      return enabled ? (
        <Form
          action={async () => {
            // The redirect's render, committed before the action settles.
            turnOff()
            await new Promise((resolve) => setTimeout(resolve, 0))

            return { redirected: new URL(here, window.location.href).href }
          }}
          onSuccess={() => calls.push('disable')}
        >
          <button>Disable</button>
        </Form>
      ) : (
        <Form action={async () => ({})} onSuccess={() => calls.push('enable')}>
          <button>Enable</button>
        </Form>
      )
    }

    const host = await mount(<Section />)

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    expect(host.textContent).toBe('Enable')
    expect(calls).toEqual(['disable'])
  })

  test('a different query is a different page', async () => {
    const successes: unknown[] = []

    const host = await mount(
      <Form
        action={async () => ({ redirected: `${window.location.pathname}?page=2` })}
        onSuccess={(result) => successes.push(result)}
      >
        <input name="title" defaultValue="x" />
      </Form>,
    )

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })

    expect(successes).toEqual([])
  })
})

const schema = {
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (value: unknown) => {
      const { title } = value as { title?: string }

      return title && title.length >= 3 ? { value } : { issues: [{ message: 'too short', path: ['title'] }] }
    },
  },
}

describe('after a form whose action redirected', () => {
  // callServer, on a redirect: note the destination, and answer with it.
  const redirecting = async () => {
    noteRedirected('/agent/test')

    return { redirected: '/agent/test' }
  }
  const submit = (form: HTMLFormElement) =>
    act(async () => {
      form.dispatchEvent(
        new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
      )
    })

  test('the next form that succeeds still says so', async () => {
    // Onboarding redirected to /agent/test; the next form was "Generate key",
    // whose onSuccess opens the dialog with the key in it. The redirect was
    // noted for Form and never read back, because the answer already said
    // "redirected" - so the next success read it as its own redirect and
    // skipped onSuccess: the key was made and never shown.
    const successes: string[] = []

    const first = await mount(
      <Form action={redirecting} onSuccess={() => successes.push('onboarding')}>
        <input name="name" defaultValue="Agent" />
      </Form>,
    )

    await submit(first.querySelector('form')!)

    expect(successes).toEqual([]) // a redirect is not a success to announce

    const second = await mount(
      <Form action={async () => ({})} onSuccess={() => successes.push('generate key')}>
        <input name="label" defaultValue="key" />
      </Form>,
    )

    await submit(second.querySelector('form')!)

    expect(successes).toEqual(['generate key'])
  })

  test('and so does one after a redirect that no form was waiting for', async () => {
    // An action called outside a Form - a logout button - redirects the same
    // way, and nothing reads what callServer noted.
    noteRedirected('/login')

    let succeeded = false
    const host = await mount(
      <Form action={async () => ({})} onSuccess={() => (succeeded = true)}>
        <input name="label" defaultValue="key" />
      </Form>,
    )

    await submit(host.querySelector('form')!)

    expect(succeeded).toBe(true)
  })
})

describe('a field is checked when it is left, and error() says so', () => {
  test('nothing is wrong to begin with', async () => {
    let seen: string | undefined = 'unset'

    await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" />
        }}
      </Form>,
    )

    expect(seen).toBeUndefined()
  })

  test('leaving a field checks it, even an uncontrolled one', async () => {
    // The form listens for focusout rather than each field listening for blur,
    // so an ordinary <input name> is covered without being bound.
    let seen: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" defaultValue="ab" />
        }}
      </Form>,
    )

    const input = host.querySelector('input')!

    await act(async () => {
      input.dispatchEvent(
        new (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent('focusout', {
          bubbles: true,
        }),
      )
    })

    await settle()

    expect(seen).toBe('too short')
  })

  test('leaving the form on an empty field does not check it', async () => {
    // Focus going to nothing, or to something outside the form, is a click
    // on the page - a dialog closing, most often. An empty field lit up as
    // the dialog animates out reads as a submit that nobody made.
    let seen: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" defaultValue="" />
        }}
      </Form>,
    )

    const input = host.querySelector('input')!

    await act(async () => {
      input.dispatchEvent(
        new (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent('focusout', {
          bubbles: true,
          relatedTarget: null,
        }),
      )
    })

    expect(seen).toBeUndefined()
  })

  test('but moving to the next field does, and so does leaving with something typed', async () => {
    let title: string | undefined
    let body: string | undefined
    // Both checked here, so the second field's check is visible too.
    const both = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (value: unknown) => {
          const v = value as { title?: string; body?: string }
          const issues = [
            ...((v.title ?? '').length < 3 ? [{ message: 'too short', path: ['title'] }] : []),
            ...((v.body ?? '').length < 3 ? [{ message: 'too short', path: ['body'] }] : []),
          ]

          return issues.length ? { issues } : { value }
        },
      },
    }

    const host = await mount(
      <Form action={async () => ({})} schema={both as never}>
        {({ error }) => {
          title = error('title')
          body = error('body')

          return (
            <>
              <input name="title" defaultValue="" />
              <input name="body" defaultValue="x" />
            </>
          )
        }}
      </Form>,
    )

    const [first, second] = Array.from(host.querySelectorAll('input'))
    const FocusEventCtor = (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent

    // Empty, but focus went to the next field: checked.
    await act(async () => {
      first!.dispatchEvent(
        new FocusEventCtor('focusout', {
          bubbles: true,
          relatedTarget: second,
        }),
      )
    })

    expect(title).toBe('too short')

    // Something typed, focus left the form: still checked, once the form
    // has had a moment to prove it is still there.
    await act(async () => {
      second!.dispatchEvent(new FocusEventCtor('focusout', { bubbles: true, relatedTarget: null }))
    })

    expect(body).toBeUndefined()

    await settle()

    expect(body).toBe('too short')
  })

  test('moving within one field does not: a group of boxes, or a hidden input to the control drawn for it', async () => {
    let seen: string | undefined

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return (
            <>
              <input type="checkbox" name="title" value="a" />
              <input type="checkbox" name="title" value="b" />
              <input aria-hidden="true" tabIndex={-1} name="title" defaultValue="" />
              <span tabIndex={0} />
            </>
          )
        }}
      </Form>,
    )

    const [one, two, hidden] = Array.from(host.querySelectorAll('input'))
    const FocusEventCtor = (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent
    const move = (from: Element, to: Element) =>
      act(async () => void from.dispatchEvent(new FocusEventCtor('focusout', { bubbles: true, relatedTarget: to })))

    await move(one!, two!)
    await move(hidden!, host.querySelector('span')!)
    expect(seen).toBeUndefined()

    await move(two!, host.querySelector('span')!)
    expect(seen).toBeDefined()
  })

  test('leaving with something typed as the form goes away checks nothing', async () => {
    // A dialog closing on an outside click: the field had a value, focus
    // left the form, and by the time the check would run the form is gone.
    // Nobody is there to read an error, so none is made.
    let seen: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" defaultValue="ab" />
        }}
      </Form>,
    )

    const input = host.querySelector('input')!
    const FocusEventCtor = (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent

    await act(async () => {
      input.dispatchEvent(new FocusEventCtor('focusout', { bubbles: true, relatedTarget: null }))
    })

    // The dialog finishes closing: the form leaves the document.
    host.querySelector('form')!.remove()

    await settle()

    expect(seen).toBeUndefined()
  })

  test('a tap on submit that iOS reports as leaving the form checks nothing while it submits', async () => {
    // iOS Safari does not focus a tapped button: the last field loses focus to
    // nothing, which reads as leaving the form. By the time the delayed check
    // ran, the submit was pending and the fields disabled for it - so their
    // values were not in the form's data, and "last name is required" flashed
    // on the way to the next step. A pending form is not a dialog closing.
    const required = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (value: unknown) => {
          const { last } = value as { last?: string }

          return last ? { value } : { issues: [{ message: 'required', path: ['last'] }] }
        },
      },
    }
    let seen: string | undefined = 'unset'
    // Settled at the end: React entangles every async action in flight, and
    // one left pending keeps each later form's transition pending with it.
    let finish: (value: unknown) => void = () => {}

    const host = await mount(
      <Form action={() => new Promise((resolve) => (finish = resolve))} schema={required as never}>
        {({ error, pending }) => {
          seen = error('last')

          return <input name="last" defaultValue="Doe" disabled={pending} />
        }}
      </Form>,
    )

    const input = host.querySelector('input')!
    const FocusEventCtor = (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent

    await act(async () => {
      input.dispatchEvent(new FocusEventCtor('focusout', { bubbles: true, relatedTarget: null }))
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })

    expect(input.disabled).toBe(true)

    await settle()

    expect(seen).toBeUndefined()

    await act(async () => {
      finish({})
    })
  })

  test('a field disabled by the time the check runs is not judged', async () => {
    // Its value is not in the form's data, so a check would always call it
    // missing - an error about a field nobody can type in.
    let seen: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" defaultValue="long enough" />
        }}
      </Form>,
    )

    const input = host.querySelector('input')!
    const FocusEventCtor = (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent

    await act(async () => {
      input.dispatchEvent(new FocusEventCtor('focusout', { bubbles: true, relatedTarget: null }))
    })

    input.disabled = true

    await settle()

    expect(seen).toBeUndefined()
  })

  test('and fixing it clears the error without touching the others', async () => {
    let seen: string | undefined = 'unset'

    const host = await mount(
      <Form action={async () => ({})} schema={schema as never}>
        {({ error }) => {
          seen = error('title')

          return <input name="title" defaultValue="abcd" />
        }}
      </Form>,
    )

    await act(async () => {
      host.querySelector('input')!.dispatchEvent(
        new (window as never as { FocusEvent: typeof FocusEvent }).FocusEvent('focusout', {
          bubbles: true,
        }),
      )
    })

    await settle()

    expect(seen).toBeUndefined()
  })
})

describe("a caller's ref", () => {
  test('is filled, and the form still reads its own element on submit', async () => {
    // React 19 hands a function component its ref as a prop. Spread onto the
    // element after the form's own, it replaced it, and the next FormData
    // read found null. Both handles now point at the one element.
    const theirs = { current: null as HTMLFormElement | null }
    let received: FormData | null = null

    const host = await mount(
      <Form
        ref={theirs}
        action={async (formData: FormData) => {
          received = formData

          return {}
        }}
      >
        <input name="title" defaultValue="from the element" />
      </Form>,
    )

    expect(theirs.current).toBe(host.querySelector('form'))

    await act(async () => {
      host.querySelector('form')!.dispatchEvent(
        new (window as never as { Event: typeof Event }).Event('submit', {
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    expect(received!.get('title')).toBe('from the element')
  })

  test('a function ref is called with the element too', async () => {
    const seen: (HTMLFormElement | null)[] = []

    const host = await mount(
      <Form
        ref={(el) => {
          seen.push(el)
        }}
        action={async () => ({})}
      >
        <input name="x" />
      </Form>,
    )

    expect(seen[0]).toBe(host.querySelector('form'))
  })
})

describe('dirty', () => {
  const fire = (el: Element, type: string) =>
    act(async () => {
      el.dispatchEvent(new (window as never as { Event: typeof Event }).Event(type, { bubbles: true }))
    })

  test('is false on mount, true once an uncontrolled input differs, false again when it matches', async () => {
    // Every RHF form gated Save/Discard on isDirty. Uncontrolled means only
    // the form can know: a snapshot of its FormData on mount, compared on
    // every input.
    let seen = { dirty: true }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ dirty }) => {
          seen = { dirty }

          return <input name="title" defaultValue="hello" />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    expect(seen.dirty).toBe(false)

    input.value = 'hello there'
    await fire(input, 'input')
    expect(seen.dirty).toBe(true)

    input.value = 'hello'
    await fire(input, 'input')
    expect(seen.dirty).toBe(false)
  })

  // Base UI's Select - what shadcn's Select is now - keeps its value in a
  // controlled, visually hidden input and changes it by rendering, with no
  // event: an `input` event on it would be read as browser autofill. A
  // multiple select renders a hidden input per value instead. Radix fired a
  // change on its native select, and the form leaned on that: Update stayed
  // disabled after a pick until another field was typed in.
  function SilentSelect({ name, initial, multiple }: { name: string; initial: string[]; multiple?: boolean }) {
    const [value, setValue] = React.useState(initial)

    return (
      <>
        <button type="button" data-pick onClick={() => setValue(multiple ? [...value, 'b'] : ['b'])} />
        <button type="button" data-back onClick={() => setValue(initial)} />
        {multiple ? (
          value.map((v) => <input key={v} type="hidden" name={name} value={v} />)
        ) : (
          <input
            name={name}
            value={value[0] ?? ''}
            readOnly
            aria-hidden
            tabIndex={-1}
            style={{ position: 'absolute', opacity: 0 }}
          />
        )}
      </>
    )
  }

  const click = (el: Element) =>
    act(async () => {
      ;(el as HTMLElement).click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

  test('a select that changes its input without an event counts', async () => {
    let seen = { dirty: true }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ dirty }) => {
          seen = { dirty }

          return <SilentSelect name="type" initial={['a']} />
        }}
      </Form>,
    )

    expect(seen.dirty).toBe(false)

    await click(host.querySelector('[data-pick]')!)
    expect(host.querySelector('input')!.value).toBe('b')
    expect(seen.dirty).toBe(true)

    await click(host.querySelector('[data-back]')!)
    expect(seen.dirty).toBe(false)
  })

  test('and so does a multiple one, which adds a hidden input per value', async () => {
    let seen = { dirty: true }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ dirty }) => {
          seen = { dirty }

          return <SilentSelect name="tags" initial={['a']} multiple />
        }}
      </Form>,
    )

    await click(host.querySelector('[data-pick]')!)
    expect(host.querySelectorAll('input')).toHaveLength(2)
    expect(seen.dirty).toBe(true)

    await click(host.querySelector('[data-back]')!)
    expect(seen.dirty).toBe(false)
  })

  test('changed() names the field that differs, by either spelling, and only while it differs', async () => {
    let changed = (_: string) => true
    let renders = 0

    const host = await mount(
      <Form action={async () => ({})}>
        {(form) => {
          changed = form.changed
          renders++

          return (
            <>
              <input name="title" defaultValue="hello" data-edited={form.changed('title')} />
              <input name="items[0].name" defaultValue="one" />
              <input type="checkbox" name="tags" value="a" defaultChecked />
              <input type="checkbox" name="tags" value="b" />
            </>
          )
        }}
      </Form>,
    )
    const [title, item, , b] = host.querySelectorAll('input')
    const now = () => ['title', 'items[0].name', 'items.0.name', 'tags', 'nothing'].filter((name) => changed(name))

    expect(now()).toEqual([])

    title!.value = 'hello there'
    await fire(title!, 'input')
    expect(now()).toEqual(['title'])

    // Still different, so nothing to render again.
    const rendered = renders

    title!.value = 'hello there, you'
    await fire(title!, 'input')
    expect(renders).toBe(rendered)

    item!.value = 'two'
    await fire(item!, 'input')
    b!.checked = true
    await fire(b!, 'input')
    expect(now()).toEqual(['title', 'items[0].name', 'items.0.name', 'tags'])

    title!.value = 'hello'
    await fire(title!, 'input')
    expect(now()).toEqual(['items[0].name', 'items.0.name', 'tags'])
  })

  test('changed() goes back to nothing on reset(), and on a submit that keeps the values', async () => {
    let form = { changed: (_: string) => true, reset: () => {} }

    const host = await mount(
      <Form action={async () => ({})} resetOnSuccess={false}>
        {({ changed, reset }) => {
          form = { changed, reset }

          return <input name="title" defaultValue="hello" data-edited={changed('title')} />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    input.value = 'one'
    await fire(input, 'input')
    expect(form.changed('title')).toBe(true)

    await act(async () => {
      form.reset()
      await Promise.resolve()
    })
    expect(input.value).toBe('hello')
    expect(form.changed('title')).toBe(false)

    input.value = 'two'
    await fire(input, 'input')
    expect(form.changed('title')).toBe(true)

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })
    expect(input.value).toBe('two')
    expect(form.changed('title')).toBe(false)
  })

  test('changed() read only once the form is dirty is right on that render', async () => {
    const host = await mount(
      <Form action={async () => ({})}>
        {({ dirty, changed }) => (
          <>
            <input name="title" defaultValue="hello" />
            {dirty && <p>{changed('title') ? 'edited' : 'not edited'}</p>}
          </>
        )}
      </Form>,
    )
    const input = host.querySelector('input')!

    input.value = 'x'
    await fire(input, 'input')
    expect(host.querySelector('p')!.textContent).toBe('edited')
  })

  test('a checkbox toggled counts, and reset() goes back to clean', async () => {
    let seen = { dirty: true, reset: () => {} }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ dirty, reset }) => {
          seen = { dirty, reset }

          return <input type="checkbox" name="notify" />
        }}
      </Form>,
    )
    const box = host.querySelector('input')!

    // A browser fires `input` on a toggled checkbox as well as `change`;
    // React's onChange for a checkbox listens to click, so `input` is the
    // event that reaches the form here.
    box.checked = true
    await fire(box, 'input')
    expect(seen.dirty).toBe(true)

    await act(async () => {
      seen.reset()
      await Promise.resolve()
    })
    expect(box.checked).toBe(false)
    expect(seen.dirty).toBe(false)
  })

  test('reset() puts a bound field back to its default, not only the DOM', async () => {
    // A bound field renders from the store. A DOM reset alone put the
    // default in the element for one frame and the typed value back on the
    // next render: a port's Discard left the name as typed while the dirty
    // flag went clean beside it.
    let seen = { dirty: true, reset: () => {}, value: '', type: (_: string) => {} }

    const host = await mount(
      <Form action={async () => ({})} defaultValues={{ name: 'Ada' }}>
        {({ dirty, reset, field }) => {
          const bound = field('name')

          seen = { dirty, reset, value: bound.value as string, type: bound.onChange as (next: string) => void }

          return <input {...bound} />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    await act(async () => {
      seen.type('Ada renamed')
      await Promise.resolve()
    })
    // What a keystroke also does: the input event the form measures on.
    await fire(input, 'input')
    expect(seen.value).toBe('Ada renamed')
    expect(seen.dirty).toBe(true)

    // Outside act, as a click is: React flushes the store's update in its
    // own microtask, queued ahead of the measure, and the element is read
    // after it was written. Inside act the flush waits for act to end, and
    // the measure would run first - which is not what a browser does.
    seen.reset()
    await new Promise((r) => setTimeout(r, 0))
    await act(async () => {})

    expect(seen.value).toBe('Ada')
    expect(input.value).toBe('Ada')
    expect(seen.dirty).toBe(false)
  })

  test('resetOnSuccess puts a bound field back too', async () => {
    let seen = { value: '', type: (_: string) => {} }

    const host = await mount(
      <Form action={async () => ({})} defaultValues={{ name: '' }}>
        {({ field }) => {
          const bound = field('name')

          seen = { value: bound.value as string, type: bound.onChange as (next: string) => void }

          return <input {...bound} />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    await act(async () => {
      seen.type('typed')
    })
    expect(seen.value).toBe('typed')

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })
    // The reset lands in the commit that ends the transition, as the browser
    // paints it - not the moment the action resolves.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(seen.value).toBe('')
    expect(input.value).toBe('')
  })

  test('the reset lands in the commit that shows the result, never a frame before', async () => {
    // The form reset itself the instant the action resolved - a synchronous
    // DOM write - while React committed the action's transition a tick
    // later. On a chat, the composer emptied one frame before the reply
    // appeared, which read as the page refreshing.
    let resolveAction: (value: unknown) => void = () => {}
    let seenPending = false

    const host = await mount(
      <Form action={() => new Promise((resolve) => (resolveAction = resolve))}>
        {({ pending }) => {
          seenPending = pending

          return <input name="text" defaultValue="" />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    input.value = 'typed'

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })
    expect(seenPending).toBe(true)

    // The action answers. Outside act, as in a browser: the form's own code
    // runs on in microtasks; React's commit waits for the scheduler.
    resolveAction({})
    for (let i = 0; i < 10; i++) await Promise.resolve()

    expect(input.value).toBe('typed')
    expect(seenPending).toBe(true)

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(input.value).toBe('')
    expect(seenPending).toBe(false)
  })

  test('a successful submit makes the current values the baseline', async () => {
    let seen = { dirty: true }

    const host = await mount(
      <Form action={async () => ({})} resetOnSuccess={false}>
        {({ dirty }) => {
          seen = { dirty }

          return <input name="title" defaultValue="hello" />
        }}
      </Form>,
    )
    const input = host.querySelector('input')!

    input.value = 'saved text'
    await fire(input, 'input')
    expect(seen.dirty).toBe(true)

    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(
          new (window as never as { Event: typeof Event }).Event('submit', { bubbles: true, cancelable: true }),
        )
    })

    expect(seen.dirty).toBe(false)
    expect(input.value).toBe('saved text')
  })
})

describe('values', () => {
  const fire = (el: Element, type: string) =>
    act(async () => {
      el.dispatchEvent(new (window as never as { Event: typeof Event }).Event(type, { bubbles: true }))
    })

  test('is null before the form is in the page, then what the form would post, as it changes', async () => {
    const seen: (Record<string, string | string[]> | null)[] = []

    const host = await mount(
      <Form action={async () => ({})}>
        {({ values }) => {
          seen.push(values)

          return (
            <>
              <input name="title" defaultValue="Desk lamp" />
              <input type="checkbox" name="tags" value="new" defaultChecked />
              <input type="checkbox" name="tags" value="sale" defaultChecked />
              <input type="checkbox" name="featured" />
              <input type="file" name="photo" />
            </>
          )
        }}
      </Form>,
    )

    expect(seen[0]).toBeNull()
    expect(seen.at(-1)).toEqual({ title: 'Desk lamp', tags: ['new', 'sale'] })

    const title = host.querySelector<HTMLInputElement>('[name="title"]')!

    title.value = 'Brass lamp'
    await fire(title, 'input')
    expect(seen.at(-1)).toEqual({ title: 'Brass lamp', tags: ['new', 'sale'] })

    // The same object while nothing changed, so a memo on it holds.
    const last = seen.at(-1)

    await fire(title, 'input')
    expect(seen.at(-1)).toBe(last)
  })

  test('follows a control set with no event, as a select or a custom field sets its hidden input', async () => {
    const seen: { values: Record<string, string | string[]> | null } = { values: null }

    function Silent() {
      const [value, setValue] = React.useState('a')

      return (
        <>
          <button type="button" onClick={() => setValue('b')} />
          <input type="hidden" name="kind" value={value} />
        </>
      )
    }

    const host = await mount(
      <Form action={async () => ({})}>
        {({ values }) => {
          seen.values = values

          return <Silent />
        }}
      </Form>,
    )

    expect(seen.values).toEqual({ kind: 'a' })

    await act(async () => {
      host.querySelector('button')!.click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(seen.values).toEqual({ kind: 'b' })
  })

  test('is not watched in a form that never reads it', async () => {
    let renders = 0

    const host = await mount(
      <Form action={async () => ({})}>
        {() => {
          renders++

          return <input name="title" defaultValue="x" />
        }}
      </Form>,
    )
    const before = renders
    const input = host.querySelector('input')!

    input.value = 'y'
    await fire(input, 'input')
    expect(renders).toBe(before)
  })
})
