import { cookies } from '@rsc-kit/core/request'
import { redirect } from '@rsc-kit/core/redirect'

export default async function middleware() {
  if ((await cookies()).get('banned')) redirect('/badge')
}
