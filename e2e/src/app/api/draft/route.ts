import { draftMode } from '@rsc-kit/core/draft'

// What a CMS's preview link reaches: draft mode on, then the page.
export async function GET(request: Request): Promise<Response> {
  await (await draftMode()).enable()

  return Response.redirect(new URL('/draft', request.url), 303)
}
