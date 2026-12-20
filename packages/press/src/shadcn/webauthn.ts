// The browser's half of a passkey, loaded when a passkey button is pressed:
// the options the server made, handed to navigator.credentials, and the
// credential back as the JSON Better Auth verifies. No client library - the
// one thing it would do here is this conversion.

type Json = Record<string, unknown>

const toBytes = (value: string): ArrayBuffer => {
  const base64 = value
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

  return bytes.buffer
}

const toText = (value: ArrayBuffer | null | undefined): string | undefined => {
  if (!value) return undefined

  let binary = ''

  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte)

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const withIds = (list: unknown) =>
  Array.isArray(list) ? list.map((item: Json) => ({ ...item, id: toBytes(item.id as string) })) : list

/** Whether this browser can use a passkey at all. */
export const supported = (): boolean =>
  typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials

/** The credential as JSON: the browser's own toJSON where it has one, else by hand. */
function answer(credential: PublicKeyCredential): Json {
  if (typeof credential.toJSON === 'function') return credential.toJSON() as unknown as Json

  const response = credential.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse

  return {
    id: credential.id,
    rawId: toText(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: toText(response.clientDataJSON),
      attestationObject: toText(response.attestationObject),
      authenticatorData: toText(response.authenticatorData),
      signature: toText(response.signature),
      userHandle: toText(response.userHandle),
      transports: typeof response.getTransports === 'function' ? response.getTransports() : undefined,
    },
  }
}

/** Sign in: the server's challenge, answered by a passkey the visitor picks. */
export async function sign(options: unknown): Promise<Json> {
  const given = options as Json
  const credential = (await navigator.credentials.get({
    publicKey: {
      ...given,
      challenge: toBytes(given.challenge as string),
      allowCredentials: withIds(given.allowCredentials),
    } as PublicKeyCredentialRequestOptions,
  })) as PublicKeyCredential | null

  if (!credential) throw new Error('no passkey')

  return answer(credential)
}

/** Add one: a new passkey for the signed-in visitor. */
export async function create(options: unknown): Promise<Json> {
  const given = options as Json
  const user = given.user as Json
  const credential = (await navigator.credentials.create({
    publicKey: {
      ...given,
      challenge: toBytes(given.challenge as string),
      user: { ...user, id: toBytes(user.id as string) },
      excludeCredentials: withIds(given.excludeCredentials),
    } as PublicKeyCredentialCreationOptions,
  })) as PublicKeyCredential | null

  if (!credential) throw new Error('no passkey')

  return answer(credential)
}
