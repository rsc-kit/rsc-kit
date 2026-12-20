import { redirect } from '../../../../../src/redirect'
import { load } from '../../data'

// A guard that asks the app's data, rather than deciding by itself.
//
// `!== true` rather than falsy, deliberately: data that is merely truthy is
// not permission.
export default async function guard() {
  const allowed = await load('Auth.check')

  if (allowed !== true) redirect('/login')
}
