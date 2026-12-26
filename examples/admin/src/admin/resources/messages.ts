import { Mail, Reply, Trash2 } from 'lucide-react'
import * as z from 'zod'
import { defineResource } from '@rsc-kit/press'
import { contact, inbox } from '@/forms/contact'
import type { Message } from '@/forms/contact'

export type { Message }

/** What visitors sent from the contact page, edited with the contact page's own form. */
export const messages = defineResource<Message>()({
  name: 'messages',
  key: 'id',
  title: 'name',
  icon: Mail,
  description: 'What visitors sent from the contact page, edited with the same form.',
  source: inbox,
  table: (col) => [col.text('name').searchable(), col.text('email').searchable(), col.text('message')],
  form: contact,
  // Asks for the reply in a sheet, and is handed what the schema checked.
  rowActions: [
    {
      name: 'reply',
      label: 'Reply',
      icon: Reply,
      input: z.object({ reply: z.string().min(3, 'Say a little more.') }),
      fields: { reply: { type: 'textarea', label: 'Your reply' } },
      run: (message: Message, _context, input: { reply: string }) => `Replied to ${message.email}: “${input.reply}”`,
    },
  ],
  // Asked about first: it cannot be undone.
  resourceActions: [
    {
      name: 'clear',
      label: 'Clear inbox',
      icon: Trash2,
      destructive: true,
      run: async (context) => {
        const { rows } = await inbox.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, context)

        for (const row of rows) await inbox.delete(String(row.id), context)

        return 'Inbox cleared.'
      },
    },
  ],
})
