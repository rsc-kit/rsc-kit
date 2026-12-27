import { refuse } from '@rsc-kit/core/action'
import { requestClientIp } from '@rsc-kit/core/request'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import type { PanelHandle } from '../admin/registry.js'
import type { Attempt, SignInSetup } from './contract.js'

/** Refused with 429 when the app's limit says this attempt must wait. */
export async function limited(
  panel: PanelHandle & { auth: SignInSetup },
  attempt: Omit<Attempt, 'ip'>,
  words: () => Promise<Messages> = () => panel.messages({}),
): Promise<Attempt> {
  const asked: Attempt = { ...attempt, ip: requestClientIp() }
  const seconds = (await panel.auth.limit?.attempt(asked)) ?? 0

  if (seconds > 0)
    refuse(format((await words()).tooManyAttempts, { seconds: Math.ceil(seconds) }), undefined, {
      status: 429,
      retryAfter: Math.ceil(seconds),
    })

  return asked
}
