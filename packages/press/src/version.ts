/**
 * The version of press this is. Written by scripts/versions.mjs with every
 * package.json, so a release's build carries the tag's number; checked by
 * `version:check` and by tests/version.test.ts. A constant rather than a read
 * of package.json at runtime, which a bundler would have to follow.
 */
export const version = '0.1.0'
