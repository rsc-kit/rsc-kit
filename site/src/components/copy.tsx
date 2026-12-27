'use client'

import { Fragment, useState } from 'react'

function Copied({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Refused: the text is still there to select.
    }
  }

  return (
    <button type="button" className={`command ${className ?? ''}`} onClick={copy}>
      <code>
        {/* A flag stays on one line: a browser breaks after its hyphens. */}
        {text.split(' ').map((word, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <i>{word}</i>
          </Fragment>
        ))}
      </code>
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

const CREATE = 'bun create rsc-kit@latest my-app --press'
const PROMPT = `Run "${CREATE} --yes", read its AGENTS.md, then build me a dashboard for my bike shop.`

/** How to start: a prompt for an agent, or the command for a person. */
export function Start() {
  const [agent, setAgent] = useState(true)

  return (
    <div className="begin">
      <div role="group" aria-label="How to start">
        <button type="button" aria-pressed={agent} onClick={() => setAgent(true)}>
          Ask your agent
        </button>
        <button type="button" aria-pressed={!agent} onClick={() => setAgent(false)}>
          Terminal
        </button>
      </div>
      <Copied key={String(agent)} text={agent ? PROMPT : CREATE} className={agent ? 'prompt' : undefined} />
    </div>
  )
}
