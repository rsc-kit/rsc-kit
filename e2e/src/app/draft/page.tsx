import { draftMode } from '@rsc-kit/core/draft'
import { leaveDraft } from '../../actions'

// Stored at build, where draft mode is off: everyone is served that copy. An
// editor in draft mode is rendered this page now, on every request.
export default async function Draft() {
  const { isEnabled } = await draftMode()

  return (
    <main>
      <h1>Draft</h1>
      <p id="mode">{isEnabled ? 'draft' : 'published'}</p>
      <form action={leaveDraft}>
        <button id="leave" type="submit">
          Leave draft mode
        </button>
      </form>
    </main>
  )
}
