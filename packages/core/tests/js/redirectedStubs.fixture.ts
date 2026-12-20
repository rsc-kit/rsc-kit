// A module of actions, standing in for the app's: the test replaces it, so the
// component under test imports it as it would the real "use server" module.
import type { ActionResult } from '../../src/action'

export async function appsPause(_id: string): Promise<ActionResult<void>> {
  return {} as ActionResult<void>
}
export async function invitesAccept(_token: string): Promise<ActionResult<string>> {
  return {} as ActionResult<string>
}
