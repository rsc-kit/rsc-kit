# rsc-kit.dev

The landing page, built with the framework it describes.

One route, no client components, so the build stores it without the runtime —
the page's own line in the build output is the claim it makes. It is an export
(`output: 'export'`): `dist/` holds files, and Cloudflare serves them with no
Worker code. Nitro is for `npm run dev` only. Every url the documentation used
to live at answers with a 301 to `docs.rsc-kit.dev`, from `public/_redirects`;
the headers are in `public/_headers`.

```sh
npm install
npm run build     # prints:  ○  /  no js
npm run check     # typecheck, lint, and a test of the files in dist/
npm run preview   # dist/ as Cloudflare serves it, redirects and headers too
npm run deploy
```

A normal consumer of the published packages, on purpose — `@rsc-kit/core` from
npm, not the workspace — so what this builds is what a user gets.
