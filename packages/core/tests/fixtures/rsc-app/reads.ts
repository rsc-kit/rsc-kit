'use server'

// Two reads in one module, and a page that imports one of them: a page is
// asked only the queries it imports, not their neighbours in the file.
import { createActionClient } from '../../../src/action'

const open = createActionClient().public()

export const openTotals = open.query(async () => ({ total: 3 }))

export const ledgerSecret = open.query(async () => ({ secret: 'not for /reads' }))
