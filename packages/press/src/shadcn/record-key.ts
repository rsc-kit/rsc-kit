'use client'

import { createContext } from 'react'

/**
 * The record a resource's form edits, for its custom fields: null on a create
 * page and outside a resource's form. Apart from the field, so a form without
 * one does not load the field's code to provide it.
 */
export const RecordKey = createContext<string | null>(null)
