import Link from '@rsc-kit/core/Link'
import { Counter } from '../../components/Counter'

// A page long enough to be scrolled, for what Back returns to.
export default function Feed() {
  return (
    <main>
      <h1>Feed</h1>
      <a href="#row-90" id="to-90">
        to row 90
      </a>
      <Counter />
      <ul>
        {Array.from({ length: 120 }, (_, i) => (
          <li key={i} id={`row-${i}`} className="feed-row">
            <Link href={`/feed/${i}`}>row {i}</Link>
          </li>
        ))}
      </ul>
      <a id="elsewhere" href="http://127.0.0.1:4610/oauth/authorize?state=1">
        elsewhere
      </a>
    </main>
  )
}
