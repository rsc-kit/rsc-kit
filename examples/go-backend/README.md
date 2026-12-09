# Go behind the renderer

The JavaScript half is a scaffolded app: the config
`bun create rsc-kit --backend=http://127.0.0.1:8080` writes, with
`RSC_BACKEND` and `RSC_HOST_CALL_SECRET` in `.env`, plus `hostManifest` in
`vite.config.ts`. The Go half is `backend/main.go`, on
`github.com/rsc-kit/go` v0.25: the functions the pages call, the action the
form posts to, the guards `middleware.ts` names, and the one endpoint the
renderer posts to.

```sh
cp .env.example .env   # then set RSC_HOST_CALL_SECRET: openssl rand -base64 32
bun run backend    # go run, on 127.0.0.1:8080 (or $PORT), with RSC_DEBUG=1: a failure says where in Go
bun run dev        # vite: writes rsc-host.json from Go first, and wires rpc() to the backend
```

`.env` is yours and stays out of git. The Go server refuses to start without
`RSC_HOST_CALL_SECRET` rather than fall back to one everybody can read, and
listens on loopback, where the renderer calls it; pass `-addr :8080` when a
proxy on another machine sends backend urls straight to it.

`vite.config.ts` runs `go run . -manifest ../rsc-host.json` in `backend/` as
dev and every build start (`hostManifest`), and again under dev when anything
in `backend/` changes (`watch`). `rsc-host.json` holds Go's actions, the names
`rpc()` may be called with, and their types, so the build writes the
`"use server"` module the form imports (`src/server-actions/orders.ts`) and
types `rpc()` from Go. Both files are generated and ignored by git.

## What the code is

`backend/main.go` registers typed Go functions:

- `reg.Handle("Orders.recent", …)` — a read. The page's
  `rpc('Orders.recent', 5)` is `Order[]` without a type argument.
- `reg.HandleAction("Orders.create", …, rsckit.Public)` — a server action anyone may call; one behind a sign-in is `rsckit.Guarded(check)`
  taking `NewOrder` and answering `Created`. An empty name is a field error;
  success revalidates the page.
- `reg.Middleware("auth", …)` and `reg.Middleware("can", …)` — the guards.
  `auth` redirects to `/login` without a `session=valid` cookie.

`src/app/page.tsx` is stored whole. `reg.BuildCalls("-calls")` has the build ask
Go what `rpc()` answers, and `Orders.recent` is the same for everyone. Were it to
read the visitor through `ctx`, only the list would wait for Go, under its
`<Suspense>`; `await connection()` before the call does the same for data that
must be fresh.
`src/app/CreateOrder.tsx` passes the form's `FormData` straight to
`orders.create`, which sends the fields as Go's `NewOrder`.
`src/app/admin/middleware.ts` names `['auth', 'can:manage-orders']`.

## Trying it

Open the renderer's url. `/` reads its orders from Go; the form calls the Go
action; `/admin` is guarded by Go's `auth` and `can` and redirects to
`/login`, which Go serves and the renderer forwards to. Set a cookie
`session=valid` to get past the guard.

## Testing

`bun test` runs `tests/app.test.ts` with no Go process running.
`createTestApp({ host, backend })` answers `Orders.recent`, `Orders.create`
and the guards (`HOST_MIDDLEWARE`, refusing with `hostReply`) in the test, and
`backend` stands in for the urls Go serves, such as `/login`. It builds first
when the source is newer than the last build, and the build runs `go run` for
the manifest, so the Go toolchain still has to be installed.

## Production

`bun run build` and `bun run start`, with `RSC_BACKEND` and
`RSC_HOST_CALL_SECRET` in the process environment, and the Go binary running
beside it without `RSC_DEBUG`.
