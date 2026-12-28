import { defineConfig } from 'astro/config'
import tailwindcss from '@tailwindcss/vite'
import nimbus, { defineConfig as defineNimbusConfig } from '@cloudflare/nimbus-docs'
import { tableScroll } from '@cloudflare/nimbus-docs/markdown'

const nimbusConfig = defineNimbusConfig({
  site: 'https://docs.rsc-kit.dev',
  title: 'rsc-kit',
  description: 'React Server Components as a Vite plugin — deploy to Bun, Node, Workers, Vercel or Deno.',
  locale: 'en',
  github: 'https://github.com/rsc-kit/rsc-kit',
  socialImageAlt: 'rsc-kit documentation',
  sidebar: {
    items: [
      { label: 'Introduction', link: '/introduction' },
      { label: 'Quick start', link: '/quick-start' },
      { label: 'Installation', link: '/installation' },
      { label: 'Getting started', link: '/getting-started' },
      { label: 'Coming from Next.js', link: '/coming-from-next' },
      { label: 'Tutorial', autogenerate: { directory: 'tutorial' } },
      {
        label: 'Guides',
        // Grouped by when a reader needs them, not alphabetically: a flat
        // list put "Admin plugins" first, and "Pages from blocks" (Press)
        // where someone looking for pages would click. Every guide is in
        // exactly one group - packages/mcp/tests/docsSidebar.test.ts holds
        // the list to that, so a new guide cannot go missing from it.
        items: [
          {
            label: 'Essentials',
            items: [
              { label: 'Routing', link: '/guides/routing' },
              { label: 'Navigation', link: '/guides/navigation' },
              { label: 'Queries', link: '/guides/queries' },
              { label: 'Server actions', link: '/guides/server-actions' },
              { label: 'Forms', link: '/guides/forms' },
              { label: 'Validation', link: '/guides/validation' },
              { label: 'Errors and 404s', link: '/guides/errors' },
              { label: 'Page metadata', link: '/guides/metadata' },
              { label: 'Redirects', link: '/guides/redirects' },
              { label: 'API routes', link: '/guides/api-routes' },
            ],
          },
          {
            label: 'More on forms',
            collapsed: true,
            items: [
              { label: 'Field names and values', link: '/guides/form-fields' },
              { label: 'Unsaved changes', link: '/guides/unsaved-changes' },
              { label: 'Double saves and bots', link: '/guides/form-safety' },
              { label: 'Search and filter forms', link: '/guides/search-forms' },
              { label: 'With shadcn/ui', link: '/guides/forms-with-shadcn' },
              { label: 'File uploads', link: '/guides/file-uploads' },
            ],
          },
          {
            label: 'Signing in and access',
            items: [
              { label: 'Authentication', link: '/guides/authentication' },
              { label: 'Authorization', link: '/guides/authorization' },
              { label: 'Rate limiting', link: '/guides/rate-limiting' },
            ],
          },
          {
            label: 'Rendering and caching',
            items: [
              { label: 'Static generation', link: '/guides/static-generation' },
              { label: 'Rendering per request', link: '/guides/connection' },
              { label: 'Partial prerendering', link: '/guides/ppr' },
              { label: 'Asking once per request', link: '/guides/caching' },
              { label: 'ISR', link: '/guides/isr' },
            ],
          },
          {
            label: 'Live updates',
            items: [
              { label: 'Live data', link: '/guides/live-data' },
              { label: 'Sections', link: '/guides/sections' },
            ],
          },
          {
            label: 'Building out',
            collapsed: true,
            items: [
              { label: 'Images', link: '/guides/images' },
              { label: 'Fonts', link: '/guides/fonts' },
              { label: 'Emails and other HTML', link: '/guides/emails' },
              { label: 'Internationalisation', link: '/guides/internationalisation' },
              { label: 'robots, sitemap and llms.txt', link: '/guides/seo-files' },
              { label: 'Third-party scripts', link: '/guides/third-party-scripts' },
              { label: 'Typed routes', link: '/guides/typed-routes' },
              { label: 'Typed URLs', link: '/guides/url-validation' },
              { label: 'Testing', link: '/guides/testing' },
              { label: 'Commands', link: '/guides/commands' },
              { label: 'Working with an AI agent', link: '/guides/mcp' },
            ],
          },
          {
            label: 'Advanced',
            collapsed: true,
            items: [
              { label: 'Edge caching', link: '/guides/edge-caching' },
              { label: 'Live data in production', link: '/guides/live-data-in-production' },
              { label: 'WebSockets', link: '/guides/websockets' },
              { label: 'Draft mode', link: '/guides/draft-mode' },
              { label: 'A page with no JavaScript', link: '/guides/no-javascript' },
              { label: 'Web vitals', link: '/guides/web-vitals' },
              { label: 'Headers and cookies', link: '/guides/response-headers' },
              { label: 'Content Security Policy', link: '/guides/content-security-policy' },
              { label: 'Fetching a given url', link: '/guides/fetching-urls' },
              { label: 'Domains and subdomains', link: '/guides/domains' },
              { label: 'Route interception', link: '/guides/route-interception' },
              { label: 'View transitions', link: '/guides/view-transitions' },
              { label: 'Progressive web apps', link: '/guides/pwa' },
              { label: 'Offline', link: '/guides/offline' },
              { label: 'Feature flags', link: '/guides/feature-flags' },
              { label: 'Startup', link: '/guides/instrumentation' },
              { label: 'React Compiler', link: '/guides/react-compiler' },
              { label: 'OpenAPI', link: '/guides/openapi' },
              { label: 'Tools for AI apps', link: '/guides/ai-tools' },
            ],
          },
        ],
      },
      {
        label: 'Hosts',
        items: [
          'hosts/where-it-runs',
          { label: 'Deploying', collapsed: true, autogenerate: { directory: 'hosts/deployment' } },
          { label: 'JavaScript', collapsed: true, autogenerate: { directory: 'hosts/js' } },
          'hosts/bun',
        ],
      },
      { label: 'Reference', autogenerate: { directory: 'reference' } },
      // The other product. Its pages show this group alone and every other
      // page shows the rest: see src/lib/products.ts.
      {
        label: 'Press',
        items: [
          { label: 'Introduction', link: '/press' },
          { label: 'Installation', link: '/press/installation' },
          {
            label: 'Resources',
            items: [
              { label: 'Tables', link: '/press/tables' },
              { label: "A record's page", link: '/press/records' },
              { label: 'Data sources', link: '/press/data-sources' },
              { label: 'Files and images', link: '/press/uploads' },
              { label: 'Settings', link: '/press/settings' },
            ],
          },
          {
            label: 'Forms',
            items: [
              { label: 'A form', link: '/press/forms' },
              { label: 'Kinds of field', link: '/press/fields' },
              { label: 'Choices, relations and rows', link: '/press/choices' },
              { label: 'Fields you draw yourself', link: '/press/custom-fields' },
              { label: 'Saving', link: '/press/saving' },
            ],
          },
          {
            label: 'People',
            items: [
              { label: 'Users and tenants', link: '/press/tenants' },
              { label: 'Sign-in pages', link: '/press/sign-in' },
              { label: 'Add a team', link: '/press/team' },
            ],
          },
          {
            label: 'Make it yours',
            items: [
              { label: 'Pages of your own', link: '/press/your-pages' },
              { label: 'Themes', link: '/press/themes' },
              { label: 'Translating', link: '/press/translating' },
              { label: 'Plugins', link: '/press/plugins' },
            ],
          },
          {
            label: 'Outside the panel',
            items: [
              { label: 'Blueprints', link: '/press/blueprints' },
              { label: 'Pages from blocks', link: '/press/pages' },
            ],
          },
          { label: 'Testing', link: '/press/testing' },
        ],
      },
    ],
  },
})

export default defineConfig({
  output: 'static',
  // The landing page is rsc-kit.dev, built with the framework itself (site/).
  // This host is the documentation, and its root is the first page of it -
  // redirected at the edge by public/_redirects, not by an Astro redirect,
  // which is a page with a meta refresh and paints before it leaves.
  // Tailwind v4 via its Vite plugin (the integration Astro recommends for
  // Tailwind v4 — replaces the PostCSS plugin, which doesn't build under
  // Astro 7's Vite 8 bundler).
  vite: {
    plugins: [tailwindcss()],
  },
  // Hover-prefetch link targets so full-page navigations feel instant without
  // a client-side router.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover',
  },
  integrations: [
    nimbus(nimbusConfig, {
      rules: {
        'nimbus/frontmatter-shape': 'error',
        'nimbus/internal-link': 'error',
      },
      // Wrap wide tables so they scroll instead of overflowing the page
      // (styled by `.nb-table-scroll` in src/styles/prose.css). The
      // configuration and commands references both carry wide tables.
      markdown: {
        hastPlugins: [tableScroll()],
      },
    }),
  ],
})
