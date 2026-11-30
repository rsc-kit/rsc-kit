import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'

export type Issue = { message: string; path: string[] }

export type Checked<T> = { value: T } | { issues: Issue[] }

/** A hand-written schema, and the JSON Schema it describes itself with, when it does. */
export type PressSchema<T> = StandardSchemaV1<Record<string, unknown>, T> & {
  '~standard': { jsonSchema?: { input: () => unknown; output: () => unknown } }
}

/**
 * A Standard Schema written by hand, since press depends on no validation
 * library: the engine and the form read any schema through `~standard`,
 * whichever made it. Given `json`, it also says what it accepts as JSON
 * Schema, which is where a form's browser checks come from - the same as a
 * zod schema's would.
 */
export function standardSchema<T>(validate: (value: unknown) => Checked<T>, json?: () => unknown): PressSchema<T> {
  return {
    '~standard': {
      version: 1,
      vendor: '@rsc-kit/press',
      validate,
      ...(json ? { jsonSchema: { input: json, output: json } } : {}),
    },
  }
}
