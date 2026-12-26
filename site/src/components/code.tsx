/** Code, coloured while the page is built. Yellow is the browser's: only "use client" gets it. */
const TOKENS =
  /(?<client>'use client')|(?<comment>\/\/[^\n]*)|(?<string>'[^'\n]*')|(?<keyword>\b(?:import|from|export|default|async|function|const|return|await)\b(?!:))|(?<tag><\/?[A-Za-z][\w.]*|\/?>)/g

export function Code({ file, note, children }: { file: string; note?: React.ReactNode; children: string }) {
  const parts: React.ReactNode[] = []
  let last = 0

  for (const match of children.matchAll(TOKENS)) {
    const kind = Object.entries(match.groups ?? {}).find(([, text]) => text !== undefined)?.[0]

    parts.push(children.slice(last, match.index))
    parts.push(
      <span key={match.index} className={`t-${kind}`}>
        {match[0]}
      </span>,
    )
    last = match.index + match[0].length
  }

  return (
    <figure className="code">
      <figcaption>
        <span>{file}</span>
        {note && <span>{note}</span>}
      </figcaption>
      <pre>
        <code>
          {parts}
          {children.slice(last)}
        </code>
      </pre>
    </figure>
  )
}
