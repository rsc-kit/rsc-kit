'use client'

import { createContext } from 'react'
import type { Field } from '../resource.js'

/**
 * The record a resource's form edits, for its custom fields: null on a create
 * page and outside a resource's form. Apart from the field, so a form without
 * one does not load the field's code to provide it.
 */
export const RecordKey = createContext<string | null>(null)

/** What the form is about, for its custom fields: a row action's describe, in its sheet. */
export const About = createContext<string | null>(null)

/**
 * The form's fields and the values it opened with, for a custom field's
 * `values`: read by the fields, as the save reads them.
 */
export const FormFields = createContext<{ fields: Field[]; values: Record<string, unknown> }>({
  fields: [],
  values: {},
})
