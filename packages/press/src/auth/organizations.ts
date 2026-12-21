/**
 * Tenants from Better Auth's organization plugin: a tenancy given no tenants()
 * of its own lists, switches, creates and edits the visitor's organizations.
 * Better Auth keeps the memberships and the active one, on the session, and
 * its own rules - allowUserToCreateOrganization, organizationLimit, the hooks,
 * who may update one - are asked by it on every call.
 */

import { cache } from '@rsc-kit/core/cache'
import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'
import { notAllowed } from '../admin/registry.js'
import type { OrganizationTenancy, Tenancy } from '../admin/registry.js'
import { slugify } from '../conditions.js'
import type { FormSchema, Tenant } from '../resource.js'
import { callOf, codeOf, sessionOf } from './better-auth.js'
import type { BetterAuthInstance } from './better-auth.js'

interface Organization {
  id: string | number
  name: string
  logo?: string | null
  createdAt?: Date | string | null
  [field: string]: unknown
}

/** Better Auth's no to a form that was filled in right: said over it, in the panel's words. */
export class OrganizationRefusal extends Error {
  constructor(readonly says: 'tenantTaken' | 'tenantLimit') {
    super(`[press] Better Auth refused the organization: ${says}`)
  }
}

/** The form of a tenancy that gives none: a name. */
const named = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate(value: unknown) {
      const given = (value as { name?: unknown } | null)?.name
      const name = typeof given === 'string' ? given.trim() : ''

      if (name === '') return { issues: [{ message: 'Required', path: ['name'] }] }
      if (name.length > 255) return { issues: [{ message: 'At most 255 characters', path: ['name'] }] }

      return { value: { name } }
    },
    jsonSchema: {
      input: () => ({
        type: 'object',
        properties: { name: { type: 'string', minLength: 1, maxLength: 255 } },
        required: ['name'],
      }),
    },
  },
} as unknown as StandardSchemaV1<{ name: string }, { name: string }> as FormSchema

/** Asked once a request, however many parts of the page want them. The first made is first. */
const organizationsOf = cache(async (auth: BetterAuthInstance): Promise<Organization[]> => {
  const found = (await callOf(auth)<Organization[] | null>('listOrganizations')) ?? []
  const made = (each: Organization) => (each.createdAt ? new Date(each.createdAt).getTime() : 0)

  return [...found].sort((a, b) => made(a) - made(b))
})

const tenantOf = ({ id, name, logo }: Organization): Tenant => ({
  id: String(id),
  name,
  ...(logo ? { avatar: logo } : {}),
})

/** Better Auth's refusals of a create or an update, by its code; anything else is thrown as it is. */
async function heard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    switch (codeOf(error)) {
      case 'ORGANIZATION_ALREADY_EXISTS':
      case 'ORGANIZATION_SLUG_ALREADY_TAKEN':
        throw new OrganizationRefusal('tenantTaken')
      case 'YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS':
        throw new OrganizationRefusal('tenantLimit')
      case 'YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION':
      case 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION':
        return notAllowed('[press] not allowed')
      default:
        throw error
    }
  }
}

/** A tenancy as the panel keeps it: the app's own, or one filled from Better Auth's organizations. */
export function tenancyOf(given: Tenancy | OrganizationTenancy, auth: BetterAuthInstance | null): Tenancy {
  if (given.tenants !== undefined) return given as Tenancy

  const settings = (auth?.options ?? {}) as {
    plugins?: readonly { id?: unknown; options?: Record<string, unknown> }[]
    disabledPaths?: readonly string[]
  }
  const plugin = settings.plugins?.find((each) => each.id === 'organization')

  if (!auth || !plugin)
    throw new Error(
      `[press] a tenancy with no tenants() is Better Auth's organizations: ` +
        (auth
          ? `add organization() from 'better-auth/plugins' to betterAuth's plugins, or give tenants()`
          : `give definePanel the app's betterAuth() instance as auth, or give tenants()`),
    )

  const own: { current?: unknown; switch?: unknown } = given

  if (own.current !== undefined || own.switch !== undefined)
    throw new Error(
      `[press] a tenancy with no tenants() keeps the current one on Better Auth's session: leave out current() and switch(), or give tenants() too`,
    )

  const { register, profile, param, label } = given as OrganizationTenancy
  const allow = plugin.options?.allowUserToCreateOrganization

  if (register && allow === false)
    throw new Error(
      `[press] tenancy.register creates an organization and organization({ allowUserToCreateOrganization: false }) refuses it: leave one out`,
    )

  // What the form checks, and who may post it, are the panel's: Better Auth
  // still answering these over HTTP is a way round both.
  const open = [
    ...(register && (register.form || register.authorize || register.organization) ? ['/organization/create'] : []),
    ...(profile && (profile.form || profile.authorize || profile.organization) ? ['/organization/update'] : []),
  ].filter((path) => !settings.disabledPaths?.includes(path))

  if (open.length > 0)
    throw new Error(
      `[press] Better Auth still answers ${open.join(', ')} over HTTP, a way round the panel's form: ` +
        `add ${open.length > 1 ? 'them' : 'it'} to betterAuth({ disabledPaths: [${open.map((path) => `'${path}'`).join(', ')}] }). ` +
        `The panel calls auth.api, which disabledPaths leaves alone`,
    )

  const call = callOf(auth)
  const tenants = async () => (await organizationsOf(auth)).map(tenantOf)

  const filled = {
    ...(label === undefined ? {} : { label }),
    tenants,
    ...(param === undefined
      ? {
          // The session's, when it is still theirs. A new session names none,
          // and one they have left names someone else's: then the first.
          current: async () => {
            const active = (await sessionOf(auth))?.session?.activeOrganizationId
            const theirs = await tenants()

            return theirs.find((tenant) => tenant.id === String(active)) ?? theirs[0] ?? null
          },
          switch: async (id: string) => void (await call('setActiveOrganization', { body: { organizationId: id } })),
        }
      : { param }),
    ...(register
      ? {
          register: {
            path: register.path,
            ...(register.title === undefined ? {} : { title: register.title }),
            ...(register.fields ? { fields: register.fields } : {}),
            form: register.form ?? named,
            authorize: async () => {
              const user = (await sessionOf(auth))?.user

              if (!user || (typeof allow === 'function' && (await allow(user)) !== true)) return false

              return register.authorize ? register.authorize() : true
            },
            create: async (values: Record<string, unknown>) => {
              const body = register.organization ? await register.organization(values) : values
              const made = (slug: unknown) =>
                heard(() => call<Organization>('createOrganization', { body: { ...body, slug } }))

              if (body.slug !== undefined) return tenantOf(await made(body.slug))

              // No slug of the app's: the name's, and when another has it, the
              // name's with a few letters after - never a refusal over a
              // field the form does not have.
              const base = slugify(String(body.name ?? '')).slice(0, 60)
              const suffixed = () => [base, crypto.randomUUID().slice(0, 8)].filter(Boolean).join('-')

              try {
                return tenantOf(await made(base || suffixed()))
              } catch (error) {
                if (!(error instanceof OrganizationRefusal) || error.says !== 'tenantTaken') throw error

                return tenantOf(await made(suffixed()))
              }
            },
          },
        }
      : {}),
    ...(profile
      ? {
          profile: {
            ...(profile.title === undefined ? {} : { title: profile.title }),
            ...(profile.fields ? { fields: profile.fields } : {}),
            form: profile.form ?? named,
            // Better Auth's own permission, which its update asks again.
            authorize: async (tenant: Tenant) => {
              const { success } = await call<{ success: boolean }>('hasPermission', {
                body: { organizationId: tenant.id, permissions: { organization: ['update'] } },
              })

              if (!success) return false

              return profile.authorize ? profile.authorize(tenant) : true
            },
            values: async (tenant: Tenant) => {
              const organization = (await organizationsOf(auth)).find((each) => String(each.id) === tenant.id)

              if (!organization) return {}

              return profile.values ? profile.values(organization) : organization
            },
            update: async (tenant: Tenant, values: Record<string, unknown>) => {
              const data = profile.organization ? await profile.organization(values) : values

              await heard(() => call('updateOrganization', { body: { organizationId: tenant.id, data } }))
            },
          },
        }
      : {}),
  }

  return filled as unknown as Tenancy
}
