// A shared section's render is keyed on the change it was asked for. The
// header naming it is the visitor's text, so the key is what the engine reads
// for those names now - never a version the visitor made up.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { installVersionSource, memoryVersions } from '../../src/changed'
import { sharedChange } from '../../src/sharedRenders'

let versions: ReturnType<typeof memoryVersions>

beforeEach(() => {
  versions = memoryVersions()
  installVersionSource(versions)
})

afterEach(() => {
  installVersionSource(null)
})

test('a change as current as the source says is shared, keyed on what the source read', async () => {
  await versions.bump(['stock'])

  const now = (await versions.changed({ stock: 0 }, 0)).stock

  expect(await sharedChange(`stock@${now},orders@0`)).toBe(`"orders"@0,"stock"@${now}`)
  // Order is the header's, not the change's.
  expect(await sharedChange(`orders@0,stock@${now}`)).toBe(await sharedChange(`stock@${now},orders@0`))
})

// Asked with a version the name has not reached, the render of today's data
// was kept under tomorrow's change and handed to every tab that asked about it.
test('a version that is not the current one is not shared', async () => {
  expect(await sharedChange('stock@99999999999999')).toBeNull()

  await versions.bump(['stock'])

  expect(await sharedChange('stock@0')).toBeNull()
})

test('text that is not a change is not shared', async () => {
  for (const header of [
    '',
    'stock',
    '@1',
    'stock@x',
    'stock@1e3',
    Array.from({ length: 33 }, (_, i) => `n${i}@0`).join(','),
  ]) {
    expect(await sharedChange(header)).toBeNull()
  }
})
