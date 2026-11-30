import { isLocale, negotiate } from '../i18n'

// / is the one url that reads the request. Every page under [locale] is stored.
export function GET(request: Request): Response {
  const saved = /(?:^|;\s*)locale=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1]
  const locale = isLocale(saved) ? saved : negotiate(request.headers.get('accept-language'))

  return new Response(null, {
    status: 307,
    headers: { Location: `/${locale}`, Vary: 'Accept-Language, Cookie' },
  })
}
