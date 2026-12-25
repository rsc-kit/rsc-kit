import { Suspense } from 'react'
import { Stream } from '../../components/Stream'
import Total from './total.section'

// What changes under an open page: a section refreshed on a name, and a stream.
export default function Live() {
  return (
    <main>
      <h1>Live</h1>
      <Suspense fallback={<p>counting</p>}>
        <Total />
      </Suspense>
      <Stream />
      <a id="elsewhere" href="http://127.0.0.1:4610/oauth/authorize?state=1">
        elsewhere
      </a>
    </main>
  )
}
