// press's actions, called the way the tests were written against them: a
// refusal or a failure rejects, the data resolves. Each is the real action -
// declared, guarded or public, its checks run - with its result read back.
import { ActionValidationError } from '@rsc-kit/core/action'
import * as admin from '../src/admin/actions'
import * as forms from '../src/forms/actions'

type Result = { data?: unknown; validationErrors?: Record<string, string[]>; serverError?: string }

function thrown<A extends unknown[]>(action: (...args: A) => Promise<Result>) {
  return async (...args: A): Promise<unknown> => {
    const result = await action(...args)

    if (result.validationErrors) throw new ActionValidationError(result.validationErrors)
    if (result.serverError !== undefined) throw new Error(result.serverError)

    return result.data
  }
}

const save = thrown(admin.saveRecord)

/** A save as a page binds it, with the version of the record the form was drawn from where a test is of that. */
export const saveRecord = (
  path: string,
  name: string,
  id: string | null,
  form: FormData,
  version: string | null = null,
) => save(path, name, id, version, form)
export const deleteRecord = thrown(admin.deleteRecord)
export const bulkRecords = thrown(admin.bulkRecords)
export const previewRecord = thrown(admin.previewRecord)
export const switchTenant = thrown(admin.switchTenant)
export const submitForm = thrown(forms.submitForm)
export const rowAction = thrown(admin.rowAction)
export const resourceAction = thrown(admin.resourceAction)
export const resourceActionInput = thrown(admin.resourceActionInput)
export const signRecordUpload = thrown(admin.signRecordUpload)
export const fetchRecordUpload = thrown(admin.fetchRecordUpload)
export const keepRecordUpload = thrown(admin.keepRecordUpload)
export const relationChoices = thrown(admin.relationChoices)
export const formSummary = thrown(admin.formSummary)
export const actionChoices = thrown(admin.actionChoices)
export const filterChoices = thrown(admin.filterChoices)
export const signFormUpload = thrown(forms.signFormUpload)
export const keepFormUpload = thrown(forms.keepFormUpload)
export const quickCreateRecord = thrown(admin.quickCreateRecord)
export const rowActionInput = thrown(admin.rowActionInput)
export const registerTenant = thrown(admin.registerTenant)
export const updateTenant = thrown(admin.updateTenant)
