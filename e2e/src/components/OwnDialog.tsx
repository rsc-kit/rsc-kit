'use client'

import Form from '@rsc-kit/core/form'
import { askToLeave, UnsavedChanges } from '@rsc-kit/core/unsaved-changes'
import { navigate } from '@rsc-kit/core/navigate'
import { saveAndLeave } from '../actions'

export function OwnDialog() {
  return (
    <>
      <Form action={saveAndLeave}>
        <input id="title" name="title" defaultValue="Lamp" />
        <UnsavedChanges>
          {({ open, stay, leave }) =>
            open && (
              <div role="alertdialog">
                <button id="stay" type="button" onClick={stay}>
                  stay
                </button>
                <button id="leave" type="button" onClick={leave}>
                  leave
                </button>
              </div>
            )
          }
        </UnsavedChanges>
      </Form>
      <button id="go" type="button" onClick={() => askToLeave(() => void navigate('/about' as never))}>
        go
      </button>
    </>
  )
}
