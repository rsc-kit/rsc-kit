// Every action module of the fixture, imported by one page: the page the
// engine's own tests post their actions to. A build answers an action only at
// a page whose files reach it, so this is what lets each be called at all.
import * as actions from '../../actions'
import * as ui from '../../uiActions'

export default function ActionsPage() {
  return <p id="actions">{Object.keys(actions).length + Object.keys(ui).length} actions</p>
}
