# __NAME__

An admin panel on React Server Components: [rsc-kit](https://docs.rsc-kit.dev)
and [@rsc-kit/press](https://docs.rsc-kit.dev/press/), with a small
sample shop in it.

```sh
__RUN__ dev      # http://localhost:5173, and the panel at /admin
__RUN__ check    # types, lint and tests
__RUN__ build    # then `__RUN__ start` serves it on http://localhost:3000
```

The first admin is `admin@example.com`; the password was shown when the app
was made. Lost it? Delete `database/app.sqlite` and run `__RUN__ db:seed`,
which adds the sample data again and shows a new one. To choose it yourself,
put `ADMIN_PASSWORD` in `.env` first, and `ADMIN_EMAIL` for another address.

To sign in to a build on this machine, set `BETTER_AUTH_URL` in `.env` to
`http://localhost:3000`.

## Where things go

    src/admin/panel.ts        the panel: its resources, sign-in and roles
    src/admin/resources/      one file per screen: products, orders, users, ...
    src/admin/source.ts       a Drizzle table as a resource's data
    src/admin/roles.ts        what an admin, an editor and a viewer may do
    src/lib/auth.ts           Better Auth: the ways in, and its plugins
    src/admin/plugins/        the dashboard's cards
    src/admin/uploads.ts      where uploaded photos are kept
    src/app/admin/            the panel's pages, one line each
    src/app/page.tsx          the shop's front page
    src/components/           what it is drawn with: shadcn/ui, to add to
    public/shop/              the sample products' pictures
    src/lib/database/         the database, its schema and the sample data
    database/migrations/      the SQL, written by db:generate

## What to look at

- **Products**: a photo, sections, a field required only when another is on, filters, bulk publish, duplicate and CSV export.
- **Categories**: searched and sorted in the browser, and created in a sheet.
- **Orders**: a list of lines in the form, and Ship, which asks for a tracking number first.
- **Profile**, in the menu at the bottom of the sidebar: your own name and password, and where you are signed in.
- **Users**: three roles, and Suspend. Add a viewer, sign in as them, and the buttons are gone.
- **Security**, in the same menu: an authenticator app and passkeys.

## Adding a screen

1. Add a table to `src/lib/database/shop.ts`, then `__RUN__ db:generate`. The
   app applies the migration when it next opens the database.
2. Copy a file in `src/admin/resources/` and change its columns and form.
3. Add it to `resources` in `src/admin/panel.ts`.
4. Name it in `src/admin/roles.ts`, with what each role may do to it. Until
   then it is refused.

Starting on your own? Delete the sample's resources, its tables, the plugin,
`public/shop` and `seed.ts`.

## Deploying

Deploy `database/migrations` with the app, and keep `database/` and
`storage/uploads/` on a disk that outlives a deploy. Set the variables in
`.env.example`; a build with none set needs `SKIP_ENV_VALIDATION=1`, which the
server never does.
