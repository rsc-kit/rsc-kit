import Form from '@rsc-kit/core/form'
import Link from '@rsc-kit/core/Link'
import { saveAndLeave } from '../../actions'

// A server component, with nothing of its own in the browser.
export default function UnsavedPage() {
  return (
    <main>
      <h1>Unsaved</h1>
      <Form action={saveAndLeave} warnUnsaved="Leave the lamp?">
        <input id="title" name="title" defaultValue="Lamp" />
        <button id="save" type="submit">
          save
        </button>
      </Form>
      <Link href="/about">about</Link>{' '}
      <a id="plain" href="/honeypot">
        plain
      </a>
    </main>
  )
}
