/**
 * Ask for the runtime's own file until it comes.
 *
 * A component's file that fails is asked for again by keepLoading.ts, which is
 * in the runtime and so cannot ask for the runtime. Its import is one line of
 * the boot script, and on a connection that dropped it once the page was never
 * interactive: readable, its buttons dead, nothing in the console but the one
 * failed request.
 *
 * Two quick tries first, then the document again, once - a deploy may have
 * replaced the file - unless something was typed that loading would lose. After
 * that it is asked for slowly, for as long as the page is open. Offline counts
 * as nothing: there is no document to load.
 *
 * Only for a file that did not arrive. An error the runtime throws as it
 * starts is the app's, and is left for the console.
 *
 * The same bytes on every page of a build, so one hash allows the boot script.
 * `start` is the bundler's `import("/assets/index-….js")`; anything else is
 * left as it is. No backticks: it lives in a template.
 */
export function startUntil(start: string): string {
  if (!/^\s*import\([^)]*\);?\s*$/.test(start)) return start

  return (
    `(function b(n){${start.trim().replace(/;$/, '')}.catch(function(e){` +
    // Chrome's and Firefox's words for it, then Safari's.
    'if(!/dynamically imported module|module script failed/i.test(e&&e.message))throw e;' +
    "var t=performance.getEntriesByType('navigation')[0];" +
    "if(n===3&&navigator.onLine&&!(t&&t.type==='reload')&&" +
    "![].some.call(document.querySelectorAll('input,textarea'),function(f){return f.value!==f.defaultValue||f.checked!==f.defaultChecked}))" +
    'return location.reload();' +
    'setTimeout(b,n<3?300*n:5000,navigator.onLine?n+1:n)})})(1)'
  )
}
