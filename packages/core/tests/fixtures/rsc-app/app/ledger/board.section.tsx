import { section } from '@rsc-kit/core/section'
import { renderingAsNobody } from '../../../../../src/request'

let renders = 0

// Passed by shorthand, `{ refreshOn }`, which the build must see as well.
const refreshOn = ['board']

/** The same for everyone who may see the ledger: one render per change answers every tab. */
export default section(
  'board',
  async function Board() {
    renders++

    // Said, so a test can tell whose session the shared render carried.
    return <div id="board">board render #{renders} as {renderingAsNobody() ? 'nobody' : 'a visitor'}</div>
  },
  { refreshOn, shared: true },
)
