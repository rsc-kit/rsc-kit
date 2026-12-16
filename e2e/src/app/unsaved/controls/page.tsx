import Form from '@rsc-kit/core/form'
import Link from '@rsc-kit/core/Link'
import { saveAndLeave } from '../../../actions'

// Every native control, so that a form nobody touched is seen to read as it was sent.
export default function UnsavedControlsPage() {
  return (
    <main>
      <h1>Unsaved controls</h1>
      <Form action={saveAndLeave} warnUnsaved="Leave the lamp?">
        <input name="title" defaultValue="Lamp" />
        <input name="price" type="number" defaultValue="1.50" />
        <input name="colour" type="color" defaultValue="#FFAA00" />
        <input name="level" type="range" defaultValue="500" />
        <input name="on" type="date" defaultValue="2026-12-16" />
        <input name="photo" type="file" />
        <input name="kind" type="hidden" defaultValue="lamp" />
        <input id="live" name="live" type="checkbox" defaultChecked />
        <input name="draft" type="checkbox" value="yes" />
        <input name="size" type="radio" value="s" defaultChecked />
        <input id="large" name="size" type="radio" value="l" />
        <textarea id="note" name="note" />
        <textarea name="body" defaultValue={'\none\ntwo'} />
        <select id="room" name="room" defaultValue="hall">
          <option value="den">den</option>
          <option value="hall">hall</option>
        </select>
        <select name="none">
          <option value="a">a</option>
          <option value="b">b</option>
        </select>
        <select id="tags" name="tags" multiple defaultValue={['x']}>
          <option value="x">x</option>
          <option value="y">y</option>
        </select>
      </Form>
      <Link href="/about">about</Link>
    </main>
  )
}
