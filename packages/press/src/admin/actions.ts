'use server'

import { fieldErrors, formData, refuse } from '@rsc-kit/core/action'
import { draftMode } from '@rsc-kit/core/draft'
import { flash } from '@rsc-kit/core/flash'
import { redirect } from '@rsc-kit/core/redirect'
import { revalidate } from '@rsc-kit/core/revalidate'
import { digestOf, fetchManifest, newInstallation } from '../installable.js'
import {
  addressRequest,
  args,
  choicesAsked,
  identityAsked,
  one,
  pressAction,
  saveRefused,
  uploadRequest,
} from '../actionClient.js'
import {
  contextOf,
  fieldsOfTenant,
  hrefUnder,
  mayEditTenant,
  mayRegister,
  panelAt,
  pathAt,
  registrationAt,
  resourceIn,
  tellAll,
  notAllowed,
} from './registry.js'
import {
  actionFields,
  allows,
  bulkToast,
  discard,
  fieldsOfRow,
  granted,
  mayCreate,
  narrowedBy,
  opens,
  parse,
  RecordChangedError,
  relatedIn,
  tellable,
  uploadSlot,
  versionOf,
  WrittenError,
  unchecked,
} from '../resource.js'
import type {
  ChoicesAsked,
  Field,
  OfferedChoices,
  Operation,
  Resource,
  ResourceAction,
  RowAction,
  SourceContext,
} from '../resource.js'
import { answersOnly, choicesOf, fieldAt, heldIn, holds, narrowingOf } from './relations.js'
import { OrganizationRefusal } from '../auth/organizations.js'
import type { PanelVisit } from './registry.js'
import type { StoredUpload } from '../resource.js'
import { keepUpload, signUpload } from '../uploading.js'
import { fetchUpload } from '../fetching.js'
import { counted, format, lowered, nouns } from './messages.js'
import type { Messages } from './messages.js'
import { shownOnceIn } from '../shown.js'
import { SAVE_OVER } from '../values.js'
import type { Answered } from '../shown.js'

// Every action here is bound by a page to the panel it is in - the panel's
// path first - and is guarded: the panel's authorize runs before the body, on
// every call, because an action is reachable without the page that rendered
// it. A probe has no arguments, so no panel to ask, and is refused.

/** Into the panel the first bound argument names, once its authorize says yes. */
const inPanel = pressAction.use(async ({ args: bound, next }) => {
  const path = (bound as unknown[] | undefined)?.[0]

  if (typeof path !== 'string') notAllowed('[press] not allowed')

  const panel = panelAt(path)

  if (!(await panel.authorize(panel.params))) notAllowed('[press] not allowed')

  return next({ ctx: { panel } })
})

/** And at the resource the second names, with the visitor's tenant: one they may change. */
const onResource = inPanel.use(async ({ args: bound, ctx, next }) => {
  const name = (bound as unknown[])[1] as string

  return next({ ctx: await resourceIn(ctx.panel, name) })
})

/** At a resource to act on, not edit: a read-only one too. */
const acting = inPanel.use(async ({ args: bound, ctx, next }) => {
  const name = (bound as unknown[])[1] as string

  return next({ ctx: await resourceIn(ctx.panel, name, { acting: true }) })
})

/** The panel's words for the visit this action was bound under: its toasts, and a refused field's. */
function wordsAt(path: string): Promise<Messages> {
  const panel = panelAt(path)

  return panel.messages(panel.params)
}

/** Refused unless this visitor may: the button not being drawn is not the guard. */
async function mustBeAllowed(
  resource: Resource,
  ...[operation, context, row]:
    | [operation: 'create', context: SourceContext]
    | [operation: 'update' | 'delete', context: SourceContext, row: unknown]
): Promise<void> {
  if (operation === 'create') {
    const may = await mayCreate(resource, context)

    // Why there can be no more is the app's to say, and the visitor's to read.
    if (typeof may === 'string') refuse(may)
    if (may) return
  } else if (await allows(resource, operation, context, row)) return

  notAllowed(`[press] not allowed to ${operation === 'update' ? 'edit' : operation} ${lowered(resource.label)}`)
}

/**
 * Refused until the visitor has said again who they are, for an action that
 * asks: after everything else that would refuse it, and before anything is
 * done. The theme's dialog asks and runs it again; without JavaScript the
 * words say what to do.
 */
async function mustBeConfirmed(panel: PanelVisit, asks: boolean | undefined): Promise<void> {
  if (!(await isConfirmed(panel, asks))) await askWhoTheyAre(panel)
}

/** Whether nothing asks, or the visitor has said who they are. */
async function isConfirmed(panel: PanelVisit, asks: boolean | undefined): Promise<boolean> {
  return !asks || (await panel.auth?.identity?.confirmed()) === true
}

async function askWhoTheyAre(panel: PanelVisit): Promise<never> {
  const identity = panel.auth?.identity

  if (!identity) notAllowed('[press] not allowed')

  refuse(
    (await panel.messages(panel.params)).identityNeeded,
    { confirmIdentity: await identity.ways() },
    { status: 403 },
  )
}

/**
 * The record a save is of, null for a new one: found as the visitor, who may
 * edit it, or may create. Found before it is asked about - an edit's
 * permission is of the record - and one not theirs is not there.
 */
async function saveable(
  resource: Resource,
  context: SourceContext,
  name: string,
  id: string | null,
): Promise<Record<string, unknown> | null> {
  if (id === null) {
    await mustBeAllowed(resource, 'create', context)

    return null
  }

  const row = await resource.source.find(id, context)

  if (!row) throw new Error(`[press] no ${name} ${id} here`)

  await mustBeAllowed(resource, 'update', context, row)

  return row as Record<string, unknown>
}

/** Refuses a save of a record that is no longer at the version its form was drawn from. */
async function mustBeUnchanged(
  panel: PanelVisit,
  resource: Resource,
  row: Record<string, unknown>,
  known: string | null,
): Promise<void> {
  const version = versionOf(resource, row)

  if (version === undefined || version === known) return

  refuse((await panel.messages(panel.params)).recordChanged, { changed: { version } }, { status: 409 })
}

/** The panel, once this visitor may install and uninstall there. */
const managing = inPanel.use(async ({ ctx, next }) => {
  const { panel } = ctx

  if (!panel.installs) notAllowed('[press] not allowed')
  if (panel.installs.manage && !(await panel.installs.manage())) notAllowed('[press] not allowed to manage plugins')

  const context = await contextOf(panel)

  if (!context) notAllowed("[press] no tenant chosen, or not one of this visitor's")

  return next({ ctx: { installs: panel.installs, context } })
})

/**
 * Preview a record on the site: draft mode on for this editor, then the
 * record's page - rendered now, unpublished changes and all, while every
 * other visitor still gets the stored copy. The panel's authorize runs first,
 * as for a save: draft mode is a switch, not a guard.
 */
export const previewRecord = onResource
  .args(args('string', 'string', 'string'))
  .handler(async ({ args: [, name, id], ctx }) => {
    const { resource, context } = ctx

    const row = await resource.source.find(id, context)

    if (!row) throw new Error(`[press] no ${name} ${id} here`)

    // Preview is offered beside the edit form, which only an editor is drawn.
    await mustBeAllowed(resource, 'update', context, row)

    const at = resource.preview?.(row)

    if (!at) throw new Error(`[press] ${name} ${id} has no page to preview`)

    await (await draftMode()).enable()

    redirect(at as never)
  })

/** What a resource's uploads are signed for: one panel's resource, so not another's field of the same name. */
const uploadForm = (path: string, name: string) => `panel:${path}/${name}`

/** At a field of the resource's form that takes uploads, for a visitor who may save that form. */
async function uploadAt(
  ctx: { resource: Resource; context: SourceContext },
  [path, name, id]: readonly [string, string, string | null],
  field: string,
  block: string | null,
) {
  const { resource, context } = ctx

  // An edit's uploads are filed under its record, so it must be one of theirs.
  await saveable(resource, context, name, id)

  const slot = uploadSlot(resource.fields, field, block)

  if (!slot) throw new Error(`[press] ${name} has no field ${field} that takes uploads`)

  return {
    slot,
    scope: { form: uploadForm(path, name), tenant: context.tenant, record: id },
    words: await wordsAt(path),
  }
}

/**
 * A relation's rows, for whoever may fill in the form it is on, as the fields
 * it follows change or as they search: the rows that field offers, listed as
 * the visitor - not any resource's by any column.
 */
export const relationChoices = onResource
  .args(args('string', 'string', 'string', 'string?'))
  .input(choicesAsked)
  .handler(async ({ args: [, name, path, id], input: asked, ctx }) => {
    const { resource, context, resources } = ctx

    const values = await saveable(resource, context, name, id)
    const field = fieldAt(resource.fields, path)

    if (!field?.relation) throw new Error(`[press] ${name} has no relation ${path}`)

    return offered(field, resources, name, asked, context, { fields: resource.fields, values })
  })

/** What a form's summary is of what it holds now, for whoever may save that form. Nothing is written. */
export const formSummary = onResource
  .args(args('string', 'string', 'string?'))
  .input(formData)
  .handler(async ({ args: [, name, id], input: form, ctx }) => {
    const { resource, context, panel } = ctx
    const record = await saveable(resource, context, name, id)

    if (!resource.summary) throw new Error(`[press] ${name} has no summary`)

    const values = unchecked(resource, form, {
      current: record,
      facts: await panel.facts(context),
      zone: context.timeZone,
    })

    return (await resource.summary({ values, record, tenant: context.tenant })) ?? null
  })

/** The relation in a row action's or a resource action's input, searched from its sheet by whoever may run the action. */
export const actionChoices = acting
  .args(args('string', 'string', 'string', 'string', 'string'))
  .input(choicesAsked)
  .handler(async ({ args: [, name, of, action, path], input: asked, ctx }) => {
    const { resource, context, resources } = ctx
    const spec = (of === 'row' ? resource.rowActions : resource.resourceActions).find(
      (candidate) => candidate.name === action,
    )
    let field = spec?.input ? fieldAt(actionFields(spec), path) : null

    if (!spec || !field?.relation)
      throw new Error(`[press] ${name} has no ${of} action ${action} with a relation ${path}`)
    if (!(await granted(spec.can, context))) notAllowed(`[press] not allowed to ${spec.label}`)
    if (field.ofRow) {
      field = fieldsOfRow([field], await rowFor(ctx, spec as RowAction, asked.row ?? ''))[0]!
      answersOnly(name, field, resources)
    }

    return offered(field, resources, name, asked, context)
  })

/** A table's relation filter, searched by whoever may see the table. */
export const filterChoices = acting
  .args(args('string', 'string', 'string'))
  .input(choicesAsked)
  .handler(async ({ args: [, name, key], input: { q, picked }, ctx }) => {
    const { resource, context, resources } = ctx
    const filter = resource.filters.find((candidate) => candidate.key === key)
    const related =
      filter?.type === 'select' ? resources.find((candidate) => candidate.name === filter.relation) : undefined

    if (!related) throw new Error(`[press] ${name} has no relation filter ${key}`)

    return choicesOf(related, context, { q, picked })
  })

/** The rows a relation field offers for what its control asks. */
async function offered(
  field: Field,
  resources: Resource[],
  owner: string,
  { q, values, picked }: ChoicesAsked,
  context: SourceContext,
  record: { fields: Field[]; values: Record<string, unknown> | null } | null = null,
): Promise<OfferedChoices> {
  const kept = (record && heldIn(record.fields, record.values).get(field.relation!)) ?? []

  if (!field.where) {
    const related = resources.find((candidate) => candidate.name === field.relation)

    if (!related) throw new Error(`[press] ${owner} has a relation to ${field.relation}, which is not in this panel`)

    return choicesOf(related, context, { q, picked, kept, only: field.only })
  }

  const related = narrowedBy(field, resources, owner)

  if (!related) throw new Error(`[press] ${owner}'s ${field.name} is narrowed in the browser`)

  const filters = narrowingOf(field, values)

  return filters
    ? choicesOf(related, context, { q, filters, picked, kept, only: field.only })
    : { options: [], more: false }
}

/** A file chosen in the form, about to go straight to storage: the app signs where, for whoever may save the form. */
export const signRecordUpload = onResource
  .args(args('string', 'string', 'string?'))
  .input(uploadRequest)
  .handler(async ({ args: bound, input, ctx }) => {
    const { slot, scope, words } = await uploadAt(ctx, bound, input.field, input.block)

    return signUpload(slot, input, scope, words)
  })

/** The file at an address pasted into the form, for whoever may save it. */
export const fetchRecordUpload = onResource
  .args(args('string', 'string', 'string?'))
  .input(addressRequest)
  .handler(async ({ args: bound, input, ctx }) => {
    const { slot, words } = await uploadAt(ctx, bound, input.field, input.block)

    return fetchUpload(slot, input.address, words)
  })

/** A custom field's upload, kept now: its editor shows it before the form is saved. */
export const keepRecordUpload = onResource
  .args(args('string', 'string', 'string?'))
  .input(formData)
  .handler(async ({ args: bound, input: form, ctx }) => {
    const { slot, scope, words } = await uploadAt(
      ctx,
      bound,
      String(form.get('field')),
      form.has('block') ? String(form.get('block')) : null,
    )

    return keepUpload(slot, form, scope, words)
  })

/**
 * One save for every resource, bound by the page:
 * saveRecord.bind(null, '/admin', 'products', id, version). The resource's own schema
 * is the check, and the panel's authorize runs first, on every call - an
 * action is reachable without the page that rendered it.
 */
export const saveRecord = onResource
  .args(args('string', 'string', 'string?', 'string?'))
  .input(formData)
  .refusal(saveRefused)
  // A step's Next, asked before the form is sent: the same checks as the
  // save - permission, schema, relations - and nothing written or stored.
  .check(async ({ args: [path, name, id], input: form, ctx }) => {
    const saved = await written(ctx, path, name, id, form, { dry: true })

    if (saved && 'errors' in saved) fieldErrors(saved.errors)
  })
  .handler(async ({ args: [path, name, id, version], input: form, ctx }) => {
    const saved = (await written(ctx, path, name, id, form, { version }))!

    if ('errors' in saved) return fieldErrors(saved.errors)

    // The form is replaced by the list the redirect lands on, so the word
    // that it worked rides along to that page.
    const shown = shownOnceIn(saved.row)

    await sayItSaved(ctx.resource, saved.row, id === null, saved.messages)

    const to = await afterSave(ctx, path, id, saved.row)

    if (!shown) redirect(to as never)

    // Not followed yet: what is shown once is read first, and the theme goes
    // there after. What the browser holds of the list is from before the save.
    revalidate('page' as never)

    return { shown, to }
  })

/** The toast after a save: the resource's saveMessage, or that the record was created or saved. */
async function sayItSaved(
  resource: Resource,
  row: Record<string, unknown>,
  created: boolean,
  messages: Messages,
): Promise<void> {
  const { saveMessage } = resource
  const said = typeof saveMessage === 'function' ? saveMessage(row, { created }) : saveMessage

  if (typeof said === 'object') return flash(said.message, said.kind)

  await flash(said ?? format(created ? messages.created : messages.saved, nouns(resource.singular, resource.label)))
}

/** Where a save goes: the resource's afterSave, or the list - as it is for whoever may not open the record. */
async function afterSave(
  { resource, context }: Saving,
  path: string,
  id: string | null,
  row: Record<string, unknown>,
): Promise<string> {
  const { afterSave: to } = resource

  if (typeof to === 'function') return hrefUnder(path, to(row, { created: id === null }))

  const list = `${path}/${resource.name}`
  // The saved row's key, since the form may have changed it: a slug is one.
  const key = row[resource.key] ?? id

  if (to !== 'edit' || key === null || key === undefined) return list

  // Found again: what a save answers may be less than the record a permission reads.
  const saved = await resource.source.find(String(key), context)

  return saved && (await opens(resource, context, saved)) ? `${list}/${encodeURIComponent(String(key))}` : list
}

/**
 * A create from a sheet - a resource with quickCreate - bound by the page:
 * quickCreateRecord.bind(null, '/admin', 'categories', 'list' | 'pick').
 * The same save as the create page's, the resource's permission, schema,
 * tenant and relations checked alike. From the list page the table is
 * refreshed under it and the toast shown in place; from a relation's + the
 * new record comes back as the option to pick, and the page is left as it is.
 */
export const quickCreateRecord = onResource
  .args(args('string', 'string', 'string'))
  .input(formData)
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, from], input: form, ctx }) => {
    if (!ctx.resource.quickCreate) notAllowed(`[press] ${name} is not created in a sheet`)

    const saved = (await written(ctx, path, name, null, form))!

    if ('errors' in saved) return fieldErrors(saved.errors)

    const { resource } = ctx
    const answer = answered(saved.row)

    if (from === 'list') {
      await sayItSaved(resource, saved.row, true, saved.messages)
      revalidate('admin-table' as never)

      return answer
    }

    return {
      value: String(saved.row[resource.key] ?? ''),
      label: String(saved.row[resource.title] ?? ''),
      ...answer,
    }
  })

/** What a run or a save asked to be shown once, for the theme; undefined for the rest. */
function answered(said: unknown): Answered | undefined {
  const shown = shownOnceIn(said)

  return shown ? { shown } : undefined
}

type Saving = Awaited<ReturnType<typeof resourceIn>> & { panel: ReturnType<typeof panelAt> }

/**
 * A record checked and written, the panel told: its errors instead, for a
 * save the schema or the source refused. Dry, only checked: null when it
 * would pass.
 */
async function written(
  ctx: Saving,
  path: string,
  name: string,
  id: string | null,
  form: FormData,
  { dry = false, version = null }: { dry?: boolean; version?: string | null } = {},
): Promise<{ errors: Record<string, string[]> } | { row: Record<string, unknown>; messages: Messages } | null> {
  const { resource, context, resources } = ctx

  const over = form.get(SAVE_OVER)

  form.delete(SAVE_OVER)

  const current = await saveable(resource, context, name, id)
  // The version the form was drawn from, or the one the visitor was told of
  // and chose to save over. Asked first, before a file is stored.
  const known = typeof over === 'string' ? over : version

  if (current && !dry) await mustBeUnchanged(ctx.panel, resource, current, known)

  // Not confirmed yet, the form is only checked - so what is wrong with it is
  // said first, and no file is stored for a save that is refused.
  const confirmed =
    dry || (await isConfirmed(ctx.panel, resource.confirmIdentity.includes(id === null ? 'create' : 'update')))

  const messages = await wordsAt(path)

  // What the record had is what a file field may keep without uploading again.
  const stored: StoredUpload[] = []
  const parsed = await parse(resource, form, {
    current,
    facts: await ctx.panel.facts(context),
    zone: context.timeZone,
    tenant: context.tenant,
    record: id,
    form: uploadForm(path, name),
    stored,
    messages,
    dry: dry || !confirmed,
    // A relation's value is an id the browser sent, so it is looked up as the
    // visitor: one from another tenant, or none at all, is not one of theirs.
    // Inside a block as at the top, and before a file is stored for a save
    // this refuses.
    also: (values) => unrelatedIn(resource.fields, values, resources, context, messages, current),
  })

  if (!parsed.ok) return { errors: parsed.errors }
  if (dry) return null
  if (!confirmed) return askWhoTheyAre(ctx.panel)

  // Without what the form marks write-only: a plugin is told a user
  // changed, not the password they were given.
  const values = tellable(resource.fields, parsed.values as Record<string, unknown>)
  const tell = (changed: string) =>
    tellAll(
      panelAt(path),
      {
        panel: path,
        resource: name,
        id: changed,
        change: id === null ? 'created' : 'updated',
        values,
        tenant: context.tenant,
      },
      context,
    )

  let writing = context

  // Asked again right before it is written: storing files and asking about
  // relations takes a while, and the record may have changed meanwhile.
  if (id !== null && resource.version) {
    try {
      const row = (await saveable(resource, context, name, id))!

      await mustBeUnchanged(ctx.panel, resource, row, known)
      // As find answered it: an update compares it with the column itself.
      writing = { ...context, version: row[resource.version] }
    } catch (error) {
      await discard(stored)

      throw error
    }
  }

  const row = await (
    id === null ? resource.source.create(parsed.values, context) : resource.source.update(id, parsed.values, writing)
  ).catch(async (error: unknown) => {
    // Written, and then something failed: the record names the files now,
    // so they stay. An edit is still told - its id is known; a new record's
    // is not, and the editor reads the error.
    if (error instanceof WrittenError) {
      if (id !== null) await tell(id)

      throw error
    }

    // The source threw, or refused a field: the save did not
    // happen, and the files stored for it are taken back.
    await discard(stored)

    if (id !== null && resource.version && error instanceof RecordChangedError) {
      await mustBeUnchanged(ctx.panel, resource, (await saveable(resource, context, name, id))!, known)

      // Still what it was, so no save would ever pass: most often a column
      // that keeps microseconds, compared with a Date, which cannot.
      throw new Error(
        `[press] ${name}'s update said ${id} changed, and its ${resource.version} is what it was: context.version must equal the column exactly, and a Date holds only milliseconds`,
      )
    }

    throw error
  })

  await tell(id ?? String(row[resource.key] ?? ''))

  return { row: row as Record<string, unknown>, messages }
}

/**
 * The relations a form names that the visitor cannot see. A relation's value
 * is an id the browser sent, so it is looked up as the visitor: one from
 * another tenant, or none at all, is not one of theirs.
 */
async function unrelatedIn(
  fields: Field[],
  values: Record<string, unknown>,
  resources: Resource[],
  context: SourceContext,
  messages: Messages,
  current: Record<string, unknown> | null = null,
): Promise<Record<string, string[]>> {
  const unrelated: Record<string, string[]> = {}
  const held = heldIn(fields, current)

  for (const { path: at, relation, value, where, only, beside } of relatedIn(fields, values)) {
    const related = resources.find((candidate) => candidate.name === relation)
    const row = related ? await related.source.find(String(value), context) : null
    // Narrowed by where: the row must belong to what the other fields say.
    const narrowed = Object.entries(where ?? {}).every(
      ([column, field]) => String(row?.[column] ?? '') === String(beside[field] ?? ''),
    )

    // Held to a fixed value by only: the record keeps a row it already named.
    const allowed = !row || holds(row, only) || held.get(relation)?.includes(String(value))

    if (!row || !narrowed || !allowed) {
      unrelated[at] = [
        format(messages.relationUnlisted, nouns(related?.singular ?? relation, related?.label ?? relation)),
      ]
    }
  }

  return unrelated
}

/**
 * Deleting from the table refreshes the table, and nothing else on the page;
 * from the record's own page - `from` - it goes to the list. The page binds
 * the panel and resource once and sends the row's id, so the id is the
 * visitor's to write: it is found as the visitor first, like a bulk action's,
 * and one from another tenant, or already gone, deletes nothing.
 */
export const deleteRecord = onResource
  .args(args('string', 'string', 'string'))
  .input(one('string'))
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, from], input: id, ctx }) => {
    const { resource, context } = ctx
    const row = await resource.source.find(id, context)

    if (!row) return

    await mustBeAllowed(resource, 'delete', context, row)
    await mustBeConfirmed(ctx.panel, resource.confirmIdentity.includes('delete'))
    await resource.source.delete(id, context)
    await tellAll(
      panelAt(path),
      { panel: path, resource: name, id, change: 'deleted', tenant: context.tenant },
      context,
    )
    await flash(format((await wordsAt(path)).deleted, nouns(resource.singular, resource.label)))
    if (from === 'record') redirect(`${path}/${name}` as never)
    revalidate('admin-table' as never)
  })

/**
 * The rows ticked in the table, deleted or handed to one of the resource's
 * bulk actions. Each id is found as the visitor first, so one from another
 * tenant, or already gone, is left out rather than acted on.
 */
export const bulkRecords = onResource
  .args(args('string', 'string', 'string'))
  .input(one('strings'))
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, action], input: ids, ctx }) => {
    const { resource, context } = ctx
    const bulk = action === 'delete' ? null : resource.bulkActions.find((candidate) => candidate.name === action)

    if (bulk === undefined) throw new Error(`[press] ${name} has no bulk action ${action}`)

    if (bulk && !(await granted(bulk.can, context))) notAllowed(`[press] not allowed to ${bulk.label}`)

    const asked = [...new Set(ids)]

    if (asked.length > resource.bulkLimit) {
      throw new Error(
        `[press] a bulk action on ${name} takes ${resource.bulkLimit} rows at a time, and this one was sent ${asked.length}`,
      )
    }

    const found = await Promise.all(asked.map(async (id) => [id, await resource.source.find(id, context)] as const))
    const theirs = found.filter(([, row]) => row !== null && row !== undefined)
    // A delete is asked about each row: one that may not go is left where it
    // is, and none that may is a refusal.
    const may = bulk ? [] : await Promise.all(theirs.map(([, row]) => allows(resource, 'delete', context, row)))
    const rows = bulk ? theirs : theirs.filter((_, index) => may[index])

    if (theirs.length > 0 && rows.length === 0) notAllowed(`[press] not allowed to delete ${lowered(resource.label)}`)

    await mustBeConfirmed(ctx.panel, bulk ? bulk.confirmIdentity : resource.confirmIdentity.includes('delete'))

    const messages = await wordsAt(path)
    let answer: Answered | undefined

    if (bulk === null) {
      let deleted = 0

      try {
        for (const [id] of rows) {
          await resource.source.delete(id, context)
          deleted++
          await tellAll(
            panelAt(path),
            { panel: path, resource: name, id, change: 'deleted', tenant: context.tenant },
            context,
          )
        }
      } catch (error) {
        // A row the source refused stops the rest, but the ones before it are
        // gone: the table is refreshed and says how many, beside the refusal.
        if (deleted > 0) {
          await flash(format(messages.bulkDeleted, counted(deleted, resource.singular, resource.label)))
          revalidate('admin-table' as never)
        }

        throw error
      }

      await flash(format(messages.bulkDeleted, counted(rows.length, resource.singular, resource.label)))
    } else {
      const said = await bulk.run(
        rows.map(([, row]) => row),
        context,
      )

      const { count, noun } = counted(rows.length, resource.singular, resource.label)

      answer = answered(said)
      await flash(typeof said === 'string' ? said : bulkToast(bulk, count, noun, messages))
    }

    revalidate('admin-table' as never)

    return answer
  })

/**
 * One row's action. The row is found as the visitor, so an id from another
 * tenant is not there; `can` and `when` are asked again, since what the menu
 * offered is only what it offered.
 */
export const rowAction = acting
  .args(args('string', 'string', 'string', 'string'))
  .input(one('string'))
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, from, action], input: id, ctx }) => {
    const offered = ctx.resource.rowActions.find((candidate) => candidate.name === action)

    if (!offered) throw new Error(`[press] ${name} has no row action ${action}`)
    // One that asks for input is run with it, through its form, and never without.
    if (offered.input) throw new Error(`[press] ${offered.label} asks for input first`)

    return ranOnRow(ctx, path, from, offered, id, await rowFor(ctx, offered, id), undefined)
  })

/**
 * A row action that asks for input first: its form, posted from the sheet the
 * row's menu opens. The row and the action are bound, the form is the input,
 * and the action's schema checks it as a resource's checks its form - a
 * refusal is that field's error, and nothing ran.
 */
export const rowActionInput = acting
  .args(args('string', 'string', 'string', 'string', 'string'))
  .input(formData)
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, from, action, id], input: form, ctx }) => {
    const offered = ctx.resource.rowActions.find((candidate) => candidate.name === action)

    if (!offered) throw new Error(`[press] ${name} has no row action ${action}`)
    if (!offered.input) throw new Error(`[press] ${offered.label} asks for no input`)

    const row = await rowFor(ctx, offered, id)
    const parsed = await inputOf(ctx, path, offered, form, row)

    if (!parsed.ok) return fieldErrors(parsed.errors)

    return ranOnRow(ctx, path, from, offered, id, row, parsed.values)
  })

/** What an action's sheet posted, checked by the action's schema as a resource's form is by its own. */
async function inputOf(
  ctx: { panel: PanelVisit; context: SourceContext; resources: Resource[] },
  path: string,
  action: Pick<RowAction, 'input' | 'fields'>,
  form: FormData,
  row?: Record<string, unknown>,
) {
  const messages = await wordsAt(path)
  const fields = row ? fieldsOfRow(actionFields(action), row) : actionFields(action)

  return parse({ schema: action.input!, fields }, form, {
    current: null,
    facts: await ctx.panel.facts(ctx.context),
    zone: ctx.context.timeZone,
    tenant: ctx.context.tenant,
    messages,
    also: (values) => unrelatedIn(fields, values, ctx.resources, ctx.context, messages),
  })
}

/** The row the visitor's id names for a row action, found as the visitor, with can and when asked again. */
async function rowFor(
  { resource, context }: { resource: Resource; context: SourceContext },
  offered: RowAction,
  id: string,
): Promise<Record<string, unknown>> {
  if (!(await granted(offered.can, context))) notAllowed(`[press] not allowed to ${offered.label}`)

  const row = await resource.source.find(id, context)

  if (row === null || row === undefined) throw new Error(`[press] no ${lowered(resource.singular)} ${id}`)
  if (offered.when && !(await offered.when(row, context)))
    throw new Error(`[press] ${offered.label} is not offered for this ${lowered(resource.singular)}`)

  return row
}

/** A row action run on its row. */
async function ranOnRow(
  ctx: { resource: Resource; context: SourceContext; panel: PanelVisit },
  path: string,
  from: string,
  offered: RowAction,
  id: string,
  row: Record<string, unknown>,
  input: unknown,
): Promise<Answered | undefined> {
  const { resource, context } = ctx

  await mustBeConfirmed(ctx.panel, offered.confirmIdentity)

  const said = await offered.run(row, context, input)
  const answer = answered(said)
  const messages = await wordsAt(path)

  await flash(
    typeof said === 'string'
      ? said
      : offered.done
        ? format(messages.rowDone, { ...nouns(resource.singular, resource.label), done: offered.done })
        : format(messages.rowRan, { label: offered.label, title: String(row[resource.title]) }),
  )

  if (from !== 'record') {
    revalidate('admin-table' as never)

    return answer
  }

  // The record's own page: drawn again, or left for the list when the action
  // took the record away - archived, moved to another tenant.
  const list = `${path}/${resource.name}`
  const gone = !(await resource.source.find(id, context))

  if (gone && !answer) redirect(list as never)
  // Drawn again, the page of a record that is gone is a 404 under what is
  // being read: it is left for the list once that is done with.
  if (!gone) revalidate('page' as never)

  return answer && gone ? { ...answer, to: list } : answer
}

/**
 * An action of the whole resource: a button above its table. Its name is
 * bound with the rest, not sent: the button is a form, and what a form sends
 * is its FormData, which was taken for the name and refused.
 */
export const resourceAction = acting
  .args(args('string', 'string', 'string'))
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, action], ctx }) => {
    const offered = ctx.resource.resourceActions.find((candidate) => candidate.name === action)

    if (!offered) throw new Error(`[press] ${name} has no action ${action}`)
    // One that asks for input is run with it, through its form, and never without.
    if (offered.input) throw new Error(`[press] ${offered.label} asks for input first`)

    return ranOnResource(ctx, path, offered, undefined)
  })

/** A resource action that asks for input first: its form, posted from the sheet its button opens, as rowActionInput's is. */
export const resourceActionInput = acting
  .args(args('string', 'string', 'string'))
  .input(formData)
  .refusal(identityAsked)
  .handler(async ({ args: [path, name, action], input: form, ctx }) => {
    const offered = ctx.resource.resourceActions.find((candidate) => candidate.name === action)

    if (!offered) throw new Error(`[press] ${name} has no action ${action}`)
    if (!offered.input) throw new Error(`[press] ${offered.label} asks for no input`)

    const parsed = await inputOf(ctx, path, offered, form)

    if (!parsed.ok) return fieldErrors(parsed.errors)

    return ranOnResource(ctx, path, offered, parsed.values)
  })

/** A resource action run, with can asked again. */
async function ranOnResource(
  ctx: { resource: Resource; context: SourceContext; panel: PanelVisit },
  path: string,
  offered: ResourceAction,
  input: unknown,
): Promise<Answered | undefined> {
  if (!(await granted(offered.can, ctx.context))) notAllowed(`[press] not allowed to ${offered.label}`)

  await mustBeConfirmed(ctx.panel, offered.confirmIdentity)

  const said = await offered.run(ctx.context, input)

  await flash(typeof said === 'string' ? said : format((await wordsAt(path)).resourceRan, { label: offered.label }))
  // Settings have no table: what the action changed is in the form.
  revalidate((ctx.resource.single ? 'page' : 'admin-table') as never)

  return answered(said)
}

/** The switcher's choice, checked against the visitor's own tenants, then the dashboard. */
export const switchTenant = inPanel
  .args(args('string'))
  .input(one('string'))
  .handler(async ({ args: [path], input: id, ctx: { panel } }) => {
    if (!panel.tenancy) notAllowed('[press] not allowed')

    const theirs = await panel.tenancy.tenants()

    if (!theirs.some((tenant) => tenant.id === id)) throw new Error("[press] not one of this visitor's tenants")

    // A tenant the url names is switched by going to its url; one the app
    // remembers is told, and the dashboard drawn again.
    const to =
      panel.tenancy.param === undefined ? path : pathAt(panel.path, { ...panel.params, [panel.tenancy.param]: id })

    if (to === null) throw new Error(`[press] ${JSON.stringify(id)} cannot be a url segment`)
    if (panel.tenancy.param === undefined) await panel.tenancy.switch(id)
    // The team's name and nav are in the layout, which a redirect keeps as it
    // was unless the action says what it changed.
    revalidate('all' as never)
    redirect(to as never)
  })

/**
 * A new tenant, from the registration page: the url it was bound under says
 * which panel's, and the visitor must be let into that panel and allowed by
 * the registration's own authorize - asked here, on every call, not only by
 * the page that drew the form. Then the visitor is in it: its url, or
 * switched to and the dashboard.
 */
const registering = pressAction.use(async ({ args: bound, next }) => {
  const at = (bound as unknown[] | undefined)?.[0]
  const panel = typeof at === 'string' ? registrationAt(at) : null

  if (!panel || !(await mayRegister(panel))) notAllowed('[press] not allowed')

  return next({ ctx: { panel, register: panel.tenancy!.register! } })
})

export const registerTenant = registering
  .args(args('string'))
  .input(formData)
  .handler(async ({ input: form, ctx: { panel, register } }) => {
    const tenancy = panel.tenancy!
    // A logo uploads with the form, kept by the field's storage as it is
    // read; a create that then fails leaves no file behind.
    const stored: StoredUpload[] = []
    const parsed = await parse({ schema: register.form, fields: fieldsOfTenant(register) }, form, {
      current: null,
      form: 'tenant:register',
      stored,
      messages: await panel.messages(panel.params),
    })

    if (!parsed.ok) return fieldErrors(parsed.errors)

    const tenant = await saying(panel, () =>
      keepingOnlyIfSaved(stored, () => register.create(parsed.values as Record<string, unknown>)),
    )
    const to = pathAt(
      panel.path,
      tenancy.param === undefined ? panel.params : { ...panel.params, [tenancy.param]: tenant.id },
    )

    if (to === null) throw new Error(`[press] ${JSON.stringify(tenant.id)} cannot be a url segment`)
    if (tenancy.param === undefined) await tenancy.switch(tenant.id)

    revalidate('all' as never)
    redirect(to as never)
  })

/** A tenant's save, a refusal of Better Auth's said over the form in the panel's words. */
async function saying<T>(panel: PanelVisit, save: () => Promise<T>): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (error instanceof OrganizationRefusal) return refuse((await panel.messages(panel.params))[error.says])

    throw error
  }
}

/** The save, with the files its form stored discarded if it throws - unless it wrote first and said so. */
async function keepingOnlyIfSaved<T>(stored: StoredUpload[], save: () => T | Promise<T>): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (!(error instanceof WrittenError)) await discard(stored)

    throw error
  }
}

/**
 * The current tenant's settings, saved. Which tenant is never posted: it is
 * the one the url or the app says the visitor is in, and one of theirs, or
 * the save is refused - and then the profile's authorize, with that tenant.
 */
export const updateTenant = inPanel
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [path], input: form, ctx: { panel } }) => {
    const profile = panel.tenancy?.profile
    const context = profile ? await contextOf(panel) : null

    if (!profile || !context?.tenant || !(await mayEditTenant(panel, context.tenant))) notAllowed('[press] not allowed')

    const tenant = context.tenant
    const stored: StoredUpload[] = []
    // What it has now: a logo left as it was is kept, not cleared.
    const parsed = await parse({ schema: profile.form, fields: fieldsOfTenant(profile) }, form, {
      current: { ...(await profile.values(tenant)) },
      zone: context.timeZone,
      tenant,
      record: tenant.id,
      form: 'tenant:profile',
      stored,
      messages: await wordsAt(path),
    })

    if (!parsed.ok) return fieldErrors(parsed.errors)

    await saying(panel, () =>
      keepingOnlyIfSaved(stored, () => profile.update(tenant, parsed.values as Record<string, unknown>)),
    )
    await flash((await wordsAt(path)).tenantSaved)
    // The switcher shows the tenant's name, in the layout.
    revalidate('all' as never)
    redirect(`${path}/tenant` as never)
  })

/**
 * Signing yourself out is anyone's to do: it ends the session of whoever
 * calls it, and asks nothing of the panel's authorize - a visitor it has
 * stopped letting in can still leave.
 */
export const signOut = pressAction
  .public()
  .args(args('string'))
  .handler(async ({ args: [path] }) => {
    const panel = panelAt(path)

    await panel.signOut?.()
    redirect((panel.auth?.pages?.login ?? '/') as never)
  })

/** A manifest url, fetched and checked, then shown for review. Nothing is installed yet. */
export const reviewPlugin = managing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [path], input: form, ctx: { panel } }) => {
    const url = String(form.get('manifest') ?? '').trim()

    try {
      await fetchManifest(
        url,
        panel.installs?.allow,
        panel.resources.map((resource) => resource.name),
      )
    } catch (error) {
      return fieldErrors({
        manifest: error instanceof Error ? error.message : (await wordsAt(path)).manifestUnreadable,
      })
    }

    redirect(`${path}/plugins?review=${encodeURIComponent(url)}` as never)
  })

/**
 * Install what was reviewed. The manifest is fetched again and must match the
 * digest the review page showed: a plugin that changed its scopes between the
 * review and the click is refused, not installed with scopes nobody read.
 */
export const installPlugin = managing
  .args(args('string', 'string', 'string'))
  .handler(async ({ args: [path, url, digest], ctx }) => {
    const { panel, installs, context } = ctx
    const host = panel.resources.map((resource) => resource.name)
    const manifest = await fetchManifest(url, panel.installs?.allow, host)
    const messages = await wordsAt(path)

    if ((await digestOf(manifest)) !== digest) {
      await flash(messages.pluginChanged, 'error')
      redirect(`${path}/plugins?review=${encodeURIComponent(url)}` as never)
    }

    const installed = await installs.store.list(context.tenant)
    const taken = new Set([
      ...host,
      ...installed.flatMap((installation) => installation.manifest.resources.map((resource) => resource.name)),
    ])

    if (installed.some((installation) => installation.manifest.name === manifest.name)) {
      await flash(format(messages.pluginAlreadyInstalled, { plugin: manifest.label }), 'error')
      redirect(`${path}/plugins` as never)
    }

    const clash = manifest.resources.find((resource) => taken.has(resource.name))

    if (clash) {
      await flash(format(messages.pluginClash, { resource: clash.name }), 'error')
      redirect(`${path}/plugins` as never)
    }

    await installs.store.add(context.tenant, newInstallation(url, manifest))
    await flash(format(messages.pluginInstalled, { plugin: manifest.label }))
    // Re-rendered in place, not redirected: its resources join the sidebar,
    // which is in a layout a redirect keeps mounted from before the install.
    // The review it came from closes itself once the manifest is installed.
    revalidate('all' as never)
  })

/** Uninstalled: its secret goes with it, so every call it could have answered stops at once. */
export const uninstallPlugin = managing
  .args(args('string', 'string'))
  .handler(async ({ args: [path, id], ctx: { installs, context } }) => {
    const installation = (await installs.store.list(context.tenant)).find((candidate) => candidate.id === id)

    if (!installation) return

    await installs.store.remove(context.tenant, id)
    await flash(format((await wordsAt(path)).pluginUninstalled, { plugin: installation.manifest.label }))
    revalidate('all' as never)
  })

/** The secret was copied into the plugin; the plugins page stops showing it. */
export const secretCopied = managing
  .args(args('string', 'string'))
  .handler(async ({ args: [path, id], ctx: { installs, context } }) => {
    await installs.store.seen(context.tenant, id)
    redirect(`${path}/plugins` as never)
  })
