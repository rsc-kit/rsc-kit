// Reads nothing itself: stored whole, whatever the middleware beside it reads.
export default function GuardedPage() {
  return (
    <main>
      <h1>Guarded</h1>
      <p id="outside">Members only.</p>
    </main>
  )
}
