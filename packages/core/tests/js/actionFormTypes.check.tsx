// Typechecked, never run (tsconfig includes tests): a declared action is a
// <form action>, and one with bound arguments is not until they are bound.
import { createActionClient } from '../../src/action'

const open = createActionClient().public()
const save = open.handler(async () => 1)
const oneString: {
  '~standard': {
    version: 1
    vendor: string
    validate: (v: unknown) => { value: [string] }
    types?: { input: [string]; output: [string] }
  }
} = {
  '~standard': { version: 1, vendor: 't', validate: (v) => ({ value: v as [string] }) },
}
const forOne = open.args(oneString).handler(async () => 1)

export const fine = [<form action={save} />, <button formAction={save} />, <form action={forOne.bind(null, 'a')} />]

// @ts-expect-error - the bound argument is still owed
export const owed = <form action={forOne} />

// @ts-expect-error - not an action's shape: a plain function that returns something
export const other = <form action={async (_: FormData) => 1} />
