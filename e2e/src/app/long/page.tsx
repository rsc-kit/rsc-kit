import { Suspense } from 'react'
import { connection } from '@rsc-kit/core/request'

// A boundary with more in it than React sends inline: past 12,800 bytes it
// arrives as the fallback, the content beside it, and a script to swap them.
async function Long() {
  await connection()

  return (
    <ul id="long">
      {Array.from({ length: 400 }, (_, i) => (
        <li key={i}>Row {i}: something a search engine came here to read.</li>
      ))}
    </ul>
  )
}

export default function LongPage() {
  return (
    <main>
      <h1>Long</h1>
      <Suspense fallback={<p id="long-loading">loading…</p>}>
        <Long />
      </Suspense>
    </main>
  )
}
