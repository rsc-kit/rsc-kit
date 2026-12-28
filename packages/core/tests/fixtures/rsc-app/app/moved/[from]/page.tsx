import { cache } from '../../../../../../src/cache'
import { redirect } from '../../../../../../src/redirect'
import { cookies } from '../../../../../../src/request'

/** Old urls from a list, as an app that keeps its redirects in a database has them. */
const find = cache(async (from: string) => `/now/${from}`, {
  key: 'fixture.moved',
  revalidate: 3600,
  tags: ['redirects'],
})

export default async function Moved({
  params,
  searchParams,
}: {
  params: Promise<{ from: string }>
  searchParams: Promise<URLSearchParams>
}) {
  const { from } = await params
  const campaign = (await searchParams).get('utm_source')

  if (from === 'mine') cookies()

  const to = await find(from)

  redirect((campaign ? `${to}?utm_source=${campaign}` : to) as never, from === 'for-now' ? 307 : 308)
}
