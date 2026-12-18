'use server'

import { createActionClient } from '@rsc-kit/core/action'
import { cookies } from '@rsc-kit/core/request'
import { revalidate } from '@rsc-kit/core/revalidate'

// A server action, run by the Worker: the cookie it sets rides on the answer,
// and the page is rendered again with it. Every visitor counts their own
// visits, so it is public.
export const countVisit = createActionClient()
  .public()
  .handler(async () => {
    const jar = await cookies()
    const visits = Number(jar.get('visits')?.value ?? 0) + 1

    jar.set('visits', String(visits), { path: '/', httpOnly: true, sameSite: 'lax' })
    revalidate('page')
  })
