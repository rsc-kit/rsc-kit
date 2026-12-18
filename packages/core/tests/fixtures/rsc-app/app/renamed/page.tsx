import { currentName } from '../../renamed'
import { renameAfterRead } from '../../actions'

export default async function RenamedPage() {
  return (
    <main id="renamed">
      name: {await currentName()}
      {/* The rename the engine's tests post to this page. */}
      <form action={renameAfterRead as never} hidden />
    </main>
  )
}
