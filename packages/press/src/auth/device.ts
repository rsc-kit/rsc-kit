/**
 * A sign-in's browser and system, from the User-Agent it was made with. Enough
 * to tell one's own devices apart, and no more: a browser may say it is any
 * other, so nothing is decided by it.
 */

// The first that matches. Edge, Opera and Samsung's also say Chrome, and Chrome also says Safari.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\b(OPR|OPT|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
]

// An iPhone says it is like Mac OS X, and Android that it is Linux.
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMacintosh\b/, 'Mac'],
  [/\bLinux\b/, 'Linux'],
]

export interface Device {
  browser: string | null
  system: string | null
}

const first = (among: [RegExp, string][], agent: string) => among.find(([says]) => says.test(agent))?.[1] ?? null

export function deviceOf(agent: string | null | undefined): Device {
  return { browser: first(BROWSERS, agent ?? ''), system: first(SYSTEMS, agent ?? '') }
}
