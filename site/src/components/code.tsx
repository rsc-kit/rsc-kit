/** Code, coloured while the page is built.  */
const TOKENS =
  /(?<client>'use client')|(?<string>'[^'\n]*')|(?<keyword>\b(?:import|from|export|default|async|function|const|return|await)\b(?!:))/g

function Line({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let last = 0

  for (const match of text.matchAll(TOKENS)) {
    const kind = Object.entries(match.groups ?? {}).find(([, found]) => found !== undefined)?.[0]

    parts.push(text.slice(last, match.index))
    parts.push(
      <span key={match.index} className={`t-${kind}`}>
        {match[0]}
      </span>,
    )
    last = match.index + match[0].length
  }

  return (
    <>
      {parts}
      {text.slice(last)}
    </>
  )
}

export function Code({
  file,
  note,
  marked,
  children,
}: {
  file: string
  note?: string
  /** The lines to run the marker over. */
  marked?: RegExp
  children: string
}) {
  return (
    <figure className="code">
      <figcaption>
        <span>{file}</span>
        {note && <span>{note}</span>}
      </figcaption>
      <pre>
        <code>
          {children.split('\n').map((line, i) => (
            <span key={i} className={marked?.test(line) ? 'line js' : 'line'}>
              <Line text={line} />
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  )
}
