'use server'

import { fieldErrors, formData } from '@rsc-kit/core/action'
import { args, pressAction, uploadRequest } from '../actionClient.js'
import { redirect } from '@rsc-kit/core/redirect'
import { discard, parse, uploadSlot, WrittenError } from '../resource.js'
import type { StoredUpload } from '../resource.js'
import { english } from '../admin/messages.js'
import { keepUpload, signUpload } from '../uploading.js'
import { formNamed } from './registry.js'
import type { FormHandle } from './registry.js'
import { HONEYPOT } from './honeypot.js'

/** A blueprint a page can draw, by the name that was posted. */
function drawnForm(name: string): FormHandle {
  const definition = formNamed(name)

  // An action is an endpoint, and its name and key are whatever was posted.
  // A blueprint no page can draw is a panel's form: answering here ran its
  // saves for anyone, past the panel's authorize, its tenant and its
  // readOnly. Said as an unknown form is, so a name is not confirmed.
  if (!definition.drawn)
    throw new Error(`[forms] no form named ${name}; defineBlueprint({ name: ${JSON.stringify(name)} }) has not run`)

  return definition
}

function mustSave(definition: FormHandle, key: string | null): void {
  if (!(key === null ? definition.create : definition.update))
    throw new Error(`[forms] the blueprint ${definition.name} has no ${key === null ? 'create' : 'update'}`)
}

/** What a blueprint's uploads are signed for. */
const uploadForm = (name: string) => `form:${name}`

/** At a field of the blueprint's form that takes uploads. */
function uploadAt(name: string, key: string | null, field: string, block: string | null) {
  const definition = drawnForm(name)

  mustSave(definition, key)

  const slot = uploadSlot(key === null ? definition.fields : definition.editFields, field, block)

  if (!slot) throw new Error(`[forms] the blueprint ${name} has no field ${field} that takes uploads`)

  return { slot, scope: { form: uploadForm(name), tenant: null, record: key } }
}

/**
 * A file chosen in the form, about to go straight to storage. Public, as the
 * form is: whoever may send it may have an upload signed, and the storage's
 * own presign decides what it signs.
 */
export const signFormUpload = pressAction
  .public()
  .args(args('string', 'string?'))
  .input(uploadRequest)
  .handler(async ({ args: [name, key], input }) => {
    const { slot, scope } = uploadAt(name, key, input.field, input.block)

    return signUpload(slot, input, scope, english)
  })

/** A custom field's upload, kept now: its editor shows it before the form is sent. */
export const keepFormUpload = pressAction
  .public()
  .args(args('string', 'string?'))
  .input(formData)
  .handler(async ({ args: [name, key], input: form }) => {
    const { slot, scope } = uploadAt(
      name,
      key,
      String(form.get('field')),
      form.has('block') ? String(form.get('block')) : null,
    )

    return keepUpload(slot, form, scope, english)
  })

/**
 * One submit for every blueprint's form, bound by its component:
 * submitForm.bind(null, 'contact', null) to create, or with the record's key
 * to update it. The blueprint's own schema - or the backend - is the check,
 * on the server, every time: the browser's checks are a courtesy to the
 * visitor, and anyone can post without them, with any key. Public: a page's
 * form is for anyone who can see the page, and its blueprint's own create
 * and update decide what a post may do.
 */
export const submitForm = pressAction
  .public()
  .args(args('string', 'string?'))
  .input(formData)
  // A step's Next, asked before the form is sent: the blueprint's checks,
  // and nothing stored or saved.
  .check(async ({ args: [name, key], input: form }) => {
    const definition = drawnForm(name)

    mustSave(definition, key)

    const target = key === null ? definition : { schema: definition.editSchema, fields: definition.editFields }
    const parsed = await parse(target, form, {
      ...(key === null ? { current: null } : {}),
      record: key,
      form: uploadForm(name),
      facts: await definition.facts(),
      dry: true,
    })

    if (!parsed.ok) fieldErrors(parsed.errors)
  })
  .handler(async ({ args: [name, key], input: form }) => {
    const definition = drawnForm(name)

    // Filled in, so not a person. Answered as a success, so a bot learns
    // nothing from the reply, and dropped. A theme that renders <Honeypot />
    // never gets here - the engine drops the post first - so this catches a
    // theme of its own that renders the bare field.
    if (definition.honeypot && String(form.get(HONEYPOT) ?? '') !== '') return

    mustSave(definition, key)

    const target = key === null ? definition : { schema: definition.editSchema, fields: definition.editFields }
    // A page hands the form a key and no way to find its record, so nobody
    // here can say what a file field already held: parse leaves a kept value
    // out of an edit's values, and the update leaves that column as it is.
    const stored: StoredUpload[] = []
    const parsed = await parse(target, form, {
      ...(key === null ? { current: null } : {}),
      record: key,
      form: uploadForm(name),
      stored,
      facts: await definition.facts(),
    })

    if (!parsed.ok) return fieldErrors(parsed.errors)

    // From a page there is no panel, and so no tenant.
    const values = parsed.values as Record<string, unknown>

    try {
      await (key === null
        ? definition.create!(values, { tenant: null })
        : definition.update!(values, key, { tenant: null }))
    } catch (error) {
      // Refused after all, with its files already kept - unless it was
      // written first, and the record names them.
      if (!(error instanceof WrittenError)) await discard(stored)

      throw error
    }

    if (definition.redirect) redirect(definition.redirect as never)
  })
