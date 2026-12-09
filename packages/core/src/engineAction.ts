// The engine's own server actions are declared here, out of an app's reach.
//
// Every export of a "use server" module must be declared - guarded or public
// - or it does not build and does not run (action.ts, ActionStanding). The
// engine has one action of its own, the form a page posts before its runtime
// loads (formSubmit.ts), which forwards to an action that is checked in its
// turn. It is neither guarded nor public, so it is marked as the engine's.
//
// Not in package.json's exports: nothing an app imports can set this.

const ENGINE_MARK = Symbol.for('@rsc-kit/core.action-engine')

export function engineAction<F extends Function>(fn: F): F {
  Object.defineProperty(fn, ENGINE_MARK, { value: true })

  return fn
}
