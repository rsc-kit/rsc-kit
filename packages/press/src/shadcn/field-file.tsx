import { useEffect, useState } from 'react'
import { FileIcon } from 'lucide-react'
import type { Field as FieldSpec } from '../resource.js'
import { fileName, sizeOf } from '../uploads.js'
import { Button } from './components/ui/button.js'
import { Input } from './components/ui/input.js'
import { format } from '../admin/messages.js'
import { useMessages } from './messages.js'

/**
 * A file or image field: what it holds now, and a file input to replace it.
 * The value it holds goes back with the form in a hidden input under the
 * same name, so a save that chooses nothing keeps it; the server keeps it
 * only if the record already had it. A file over the size limit is refused
 * as it is chosen, through the input's own validity, so it shows as any
 * other field's message and never makes the trip.
 */
export function FileControl({ id, field, value, invalid }: { id: string; field: FieldSpec; value: unknown; invalid: boolean }) {
  const [kept, setKept] = useState(typeof value === 'string' ? value : '')
  const [preview, setPreview] = useState<string | null>(null)
  const messages = useMessages()

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const choose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]

    input.setCustomValidity(file && field.maxSize !== undefined && file.size > field.maxSize ? format(messages.fileTooLarge, { size: sizeOf(field.maxSize) }) : '')
    setPreview(file && field.type === 'image' && input.validity.valid ? URL.createObjectURL(file) : null)
  }

  const shown = preview ?? (kept || null)

  return (
    <div className="flex flex-col gap-3">
      {shown && field.type === 'image' && <img src={shown} alt="" className="h-32 w-fit max-w-full rounded-md border object-cover" />}
      {kept && !preview && field.type === 'file' && (
        <a href={kept} target="_blank" rel="noreferrer" className="flex w-fit items-center gap-2 text-sm underline-offset-4 hover:underline">
          <FileIcon className="size-4" />
          {fileName(kept)}
        </a>
      )}
      <div className="flex items-center gap-2">
        <Input
          id={id}
          name={field.name}
          type="file"
          accept={field.accept}
          required={field.required && !kept}
          aria-invalid={invalid || undefined}
          onChange={choose}
        />
        {kept && field.nullable && (
          <Button type="button" variant="outline" onClick={() => setKept('')}>
            {messages.remove}
          </Button>
        )}
      </div>
      <input type="hidden" name={field.name} value={kept} />
    </div>
  )
}
