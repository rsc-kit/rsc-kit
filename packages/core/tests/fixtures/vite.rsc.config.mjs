// Vite config for the fixture app the JS suite builds.
//
// The build runs a project's own config and generates nothing, so the tests
// supply one the same way a real project does.
import { fileURLToPath } from 'node:url'
import { rscKit } from '../../src/vite.ts'

export default {
  // The alias is what lets the fixture import the client runtime by name while
  // the package is not installed in node_modules: Vite's own, since the plugin
  // has none - installed, the name resolves by itself.
  //
  // sourceDir: the suite builds several app trees with this one config, and
  // says which through FIXTURE_SOURCE_DIR. The plugin reads no such variable;
  // an app names its source directory in its own config, as here.
  //
  // prerender: false, because this app contains a route that throws on purpose
  // — app/throws-in-boundary — and the build refuses to finish with a route it
  // could not store. prerender.test.ts renders the fixture itself, with that
  // route filtered out for the ordinary cases and alone for the one that wants
  // the failure, so a build-time pass would be both duplicate and fatal.
  //
  // It got away with prerendering before only because it never happened: the
  // step looked for the rsc bundle at a path this build does not write to.
  //
  // hosts: the names the tests address the engine by, declared as the site's
  // own the way a staging or internal name is in a real app - otherwise, with
  // a [domain] tree in the fixture, app.test would be a tenant called
  // "app.test". The root layout's metadataBase (fixture.test) is own without
  // being listed.
  resolve: {
    alias: [{ find: /^@rsc-kit\/core\/(.*)$/, replacement: fileURLToPath(new URL('../../src/js/', import.meta.url)) + '$1' }],
  },
  plugins: [rscKit({ sourceDir: process.env.FIXTURE_SOURCE_DIR || undefined, prerender: false, hosts: ['app.test', 'x.test', 'x', 'internal.lb'] })],
}
