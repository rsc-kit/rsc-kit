import { Late } from '../../components/Late'
import { OwnBoundary } from '../../components/OwnBoundary'

export default function LatePage() {
  return (
    <main>
      <h1>Late</h1>
      <Late id="want" />
      <OwnBoundary>
        <Late id="want-in-boundary" />
      </OwnBoundary>
    </main>
  )
}
