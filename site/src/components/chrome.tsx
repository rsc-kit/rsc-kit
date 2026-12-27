export const DOCS = 'https://docs.rsc-kit.dev'
export const REPO = 'https://github.com/rsc-kit/rsc-kit'

/** A page in four parts, one of them the browser’s. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 20 20" aria-hidden="true">
      <rect x="1" y="1" width="8" height="8" />
      <rect x="11" y="1" width="8" height="8" />
      <rect x="1" y="11" width="8" height="8" />
      <rect className="lit" x="11" y="11" width="8" height="8" />
    </svg>
  )
}

export function Masthead() {
  return (
    <header className="masthead wide">
      <a className="wordmark" href="/">
        <Mark />
        rsc-kit
      </a>
      <nav aria-label="Primary">
        <a href={DOCS}>Docs</a>
        <a href={`${DOCS}/press`}>Press</a>
        <a href={`${REPO}/tree/main/bench`} target="_blank" rel="noreferrer">
          Benchmarks
        </a>
        <a href={REPO} target="_blank" rel="noreferrer">
          GitHub
        </a>
      </nav>
    </header>
  )
}

export function Footer({ children }: { children?: React.ReactNode }) {
  return (
    <footer className="foot">
      <div className="wide">
        {children}
        <div className="links">
          <a className="wordmark" href="/">
            <Mark />
            rsc-kit
          </a>
          <a href={DOCS}>Docs</a>
          <a href={`${REPO}/releases`} target="_blank" rel="noreferrer">
            Releases
          </a>
          <a href="/blog/react-without-javascript">React without the JavaScript</a>
          <a href="https://www.npmjs.com/package/@rsc-kit/core">npm</a>
          <a href={`${DOCS}/llms.txt`}>llms.txt</a>
          <span>MIT licence</span>
        </div>
      </div>
    </footer>
  )
}
