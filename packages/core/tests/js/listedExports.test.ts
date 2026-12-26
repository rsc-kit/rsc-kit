// The methods a route.ts exports in braces. Missed, the build said the file
// answers nothing, or answered 405 for a method that was there.

import { expect, test } from 'bun:test'
import { listedExports } from '../../src/vite'

const names = (source: string) => [...listedExports(source)]

test('a list leaves under the name after as', () => {
  expect(names('const answer = 1\nexport { answer as POST, GET }')).toEqual(['POST', 'GET'])
  expect(names("export {\n  answer as POST, // the form\n  read as GET,\n} from './handlers'")).toEqual(['POST', 'GET'])
})

test('a destructured const leaves under the name it binds', () => {
  expect(names('export const { GET, POST } = toHandlers(auth)')).toEqual(['GET', 'POST'])
  expect(names('export const { read: GET, POST = fallback } = handlers')).toEqual(['GET', 'POST'])
})

test('a type, a comment and a renamed-away method are not exports of it', () => {
  expect(names('export type { GET }')).toEqual([])
  expect(names('export { type GET, POST as handler }')).toEqual(['handler'])
  expect(names('// export { a as POST }')).toEqual([])
  expect(names('export { /* GET, */ a as POST }')).toEqual(['POST'])
})
