'use client'

import { useContext, useEffect, useRef, useState } from 'react'
import { FileIcon } from 'lucide-react'
import type { Field as FieldSpec } from '../resource.js'
import { fileName, sizeOf } from '../uploads.js'
import { Button } from './components/ui/button.js'
import { Input } from './components/ui/input.js'
import { format } from '../admin/messages.js'
import { useMessages } from './messages.js'
import { BlockKind, sendDirect, UploadRefused, Uploads } from './upload.js'

/**
 * A file or image field: what it holds now, and a file input to replace it.
 * The value it holds goes back with the form in a hidden input under the
 * same name, so a save that chooses nothing keeps it; the server keeps it
 * only if the record already had it. A file over the size limit is refused
 * as it is chosen, through the input's own validity, so it shows as any
 * other field's message and never makes the trip.
 *
 * A `direct` field's file goes to storage as it is chosen. The hidden input
 * then holds its token, and the file input loses its name, so the file itself
 * is not posted; until it is there, or if it fails, the same validity keeps
 * the form from being sent without it. Before this has run - or with no
 * JavaScript - it is an ordinary file input, and the file comes with the form.
 */
export function FileControl({
  id,
  field,
  value,
  invalid,
}: {
  id: string
  field: FieldSpec
  value: unknown
  invalid: boolean
}) {
  const [kept, setKept] = useState(typeof value === 'string' ? value : '')
  const [preview, setPreview] = useState<string | null>(null)
  const [token, setToken] = useState('')
  const [status, setStatus] = useState<{ failed: boolean; text: string } | null>(null)
  const sending = useRef<AbortController | null>(null)
  const uploads = useContext(Uploads)
  const block = useContext(BlockKind)
  const messages = useMessages()

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )
  useEffect(() => () => sending.current?.abort(), [])

  /** What keeps the form from being sent, or nothing. The event has the form read it again, for a message already shown. */
  const refuse = (input: HTMLInputElement, why: string) => {
    input.setCustomValidity(why)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const send = async (input: HTMLInputElement, file: File) => {
    const controller = new AbortController()

    sending.current = controller
    setStatus({ failed: false, text: messages.uploading })
    refuse(input, messages.uploadUnfinished)

    try {
      const sent = await sendDirect(uploads!, {
        field: field.name,
        block,
        file,
        failed: messages.uploadFailed,
        signal: controller.signal,
      })

      // Another file was chosen meanwhile, or the field is gone.
      if (controller.signal.aborted) return

      refuse(input, '')
      setToken(sent ?? '')
      setStatus(null)
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof UploadRefused)) console.error(error)

      const why = error instanceof UploadRefused ? error.message : messages.uploadFailed

      refuse(input, why)
      setPreview(null)
      setStatus({ failed: true, text: why })
    }
  }

  const choose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    const tooLarge =
      file && field.maxSize !== undefined && file.size > field.maxSize
        ? format(messages.fileTooLarge, { size: sizeOf(field.maxSize) })
        : ''

    sending.current?.abort()
    setToken('')
    setStatus(null)
    refuse(input, tooLarge)
    setPreview(file && field.type === 'image' && input.validity.valid ? URL.createObjectURL(file) : null)

    if (file && field.direct && uploads && input.validity.valid) void send(input, file)
  }

  const shown = preview ?? (kept || null)

  return (
    <div className="flex flex-col gap-3">
      {shown && field.type === 'image' && (
        <img src={shown} alt="" className="h-32 w-fit max-w-full rounded-md border object-cover" />
      )}
      {kept && !preview && field.type === 'file' && (
        <a
          href={kept}
          target="_blank"
          rel="noreferrer"
          className="flex w-fit items-center gap-2 text-sm underline-offset-4 hover:underline"
        >
          <FileIcon className="size-4" />
          {fileName(kept)}
        </a>
      )}
      <div className="flex items-center gap-2">
        <Input
          id={id}
          name={token ? undefined : field.name}
          type="file"
          accept={field.accept}
          required={field.required && !kept && !token}
          aria-invalid={invalid || undefined}
          onChange={choose}
        />
        {kept && field.nullable && (
          <Button type="button" variant="outline" onClick={() => setKept('')}>
            {messages.remove}
          </Button>
        )}
      </div>
      {/* Once the form has shown the same refusal under the field, once is enough. */}
      {status && !(status.failed && invalid) && (
        <p role="status" className={status.failed ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
          {status.text}
        </p>
      )}
      <input type="hidden" name={field.name} value={token || kept} />
    </div>
  )
}
