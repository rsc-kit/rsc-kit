#!/usr/bin/env bash
# A compiled binary resumes a partially prerendered page - checked on an app
# scaffolded the way a user gets one, because that is the shape that broke.
#
# Compiled with --splitting and with a command in it, because that is the
# scaffold a worker's app has: the engine's modules are then in more than one
# chunk, and a resume must still find each component by the name it was frozen
# under.
#
# A replay matches each slot by component name, and bun build --compile merges
# module scopes and renames what collides. On a fresh scaffold the engine's own
# PathnameProvider collided: the shell said <PathnameProvider>, the binary
# rendered <PathnameProvider2>, and every hole went to the browser. An app with
# a different shape bundles differently and may never collide - this one did,
# every time, until the names were pinned at build.
#
# With --aot, the same checks on the binary compile:aot makes: Bun 1.5's
# machine code, which loads no code the build did not see, and then serves
# the pages it stored.
#
# Needs e2e/.core.tgz (bun run core).
set -euo pipefail

aot=${1:-}

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
# What the binary said, on any failure: a curl that exits early says only how
# the connection ended, and the cause is in the server's log.
# Waits for the server to go: it drains for six seconds in CI, and the next run
# of this script takes the same port.
trap 'status=$?; if [ "$status" != 0 ] && [ -f "$work/app/server.log" ]; then echo "--- server.log"; tail -50 "$work/app/server.log"; fi; kill "${pid:-}" 2>/dev/null || true; wait "${pid:-}" 2>/dev/null || true; rm -rf "$work"' EXIT

cd "$work"
bun "$here/../packages/create/src/index.ts" app --yes --host=bun --no-git --no-install >/dev/null
cd app
# The engine as a user installs it: packed, into node_modules.
sed -i.bak "s|\"@rsc-kit/core\": \"[^\"]*\"|\"@rsc-kit/core\": \"file:$here/.core.tgz\"|" package.json && rm package.json.bak
bun install >/dev/null

mkdir -p src/components/one src/components/two "src/app/shelf/[id]"
printf "'use client'\nexport function Label({ children }: { children: React.ReactNode }) { return <b>{children}</b> }\n" > src/components/one/Label.tsx
printf "'use client'\nexport function Label({ children }: { children: React.ReactNode }) { return <i>{children}</i> }\n" > src/components/two/Label.tsx
cat > "src/app/shelf/[id]/page.tsx" <<'PAGE'
import { Suspense } from 'react'
import { Label as One } from '@/components/one/Label'
import { Label as Two } from '@/components/two/Label'

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <p>Shelf {id}</p>
}

export default function Shelf({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main>
      <One>first</One>
      <Two>second</Two>
      <Suspense fallback={<span>loading</span>}>
        <Detail params={params} />
      </Suspense>
    </main>
  )
}
PAGE

# A command, so that --splitting has a chunk to make: with none, compile.mjs has
# only static imports and the flag changes nothing, which would prove nothing.
mkdir -p src/commands
printf "export const description = 'Says it ran'\nexport default async function () { console.log('noop ran') }\n" > src/commands/noop.ts

grep -q -- '--splitting' package.json || { echo "::error::the scaffold's compile script has no --splitting"; exit 1; }

if [ "$aot" = --aot ]; then
  bun run build >/dev/null
  bun run compile:aot >/dev/null
else
  bun run compile >/dev/null
fi
PORT=4690 ./dist/app > server.log 2>&1 &
pid=$!
for _ in $(seq 1 50); do curl -sf -o /dev/null http://localhost:4690/ && break; sleep 0.2; done

failed=0
for id in 1 2 3; do
  html=$(curl -s "http://localhost:4690/shelf/$id")
  if ! grep -Eq "Shelf (<!-- -->)?$id" <<<"$html"; then
    echo "::error::/shelf/$id: the hole was not filled at the origin"
    failed=1
  fi
done

# The command runs from the same binary that is serving, and is not the server.
if ! ./dist/app noop 2>&1 | grep -q "noop ran"; then
  echo "::error::the binary did not run its command"
  failed=1
fi

if ! ./dist/app --help 2>&1 | grep -q "noop"; then
  echo "::error::the binary does not list its command"
  failed=1
fi

# A page the build stored is served from the binary as stored.
if ! curl -sI http://localhost:4690/ | grep -qi "^x-rsc-kit: stored"; then
  echo "::error::/ was not served as a stored page"
  failed=1
fi

if grep -q "instead it rendered" server.log; then
  echo "::error::the binary refused the replay:"
  grep -oE "Expected the resume to render <[A-Za-z0-9_$]+> in this slot but instead it rendered <[A-Za-z0-9_$]+>" server.log | head -1
  failed=1
fi

[ "$failed" = 0 ] && echo "binary resume${aot:+ ($aot)}: holes filled at the origin, stored page served, no mismatch"
exit "$failed"
