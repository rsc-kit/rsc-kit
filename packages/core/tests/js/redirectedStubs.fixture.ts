// What the build generates for a backend action, standing in for it: the test
// replaces this module, so the component under test imports it as it would the
// real server-actions module.
import type { HostResult } from '../../src/action'

export async function appsPause(_id: string): Promise<HostResult<void>> {
  return {} as HostResult<void>
}
export async function invitesAccept(_token: string): Promise<HostResult<string>> {
  return {} as HostResult<string>
}
