import Form from '@rsc-kit/core/form'
import Link from '@rsc-kit/core/Link'
import { UnsavedChanges } from '@rsc-kit/core/unsaved-changes'
import { saveAndLeave } from '../../actions'

// A server component, with nothing of its own in the browser.
export default function UnsavedPage() {
  return (
    <main>
      <h1>Unsaved</h1>
      <Form action={saveAndLeave}>
        <input id="title" name="title" defaultValue="Lamp" />
        <UnsavedChanges message="Leave the lamp?" />
        <button id="save" type="submit">save</button>
      </Form>
      <Link href="/about">about</Link> <a id="plain" href="/honeypot">plain</a>
    </main>
  )
}
