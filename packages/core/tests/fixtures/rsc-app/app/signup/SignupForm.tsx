'use client'

import Form from '../../../../../src/js/Form'
import { signup } from '../../actions'

// The guide's form: a server action, uncontrolled fields, the error read
// from the render props. What a visitor without javascript posts and sees:
// the refusal under the field with what they typed still in it, or the
// form's word that it went through.
export function SignupForm() {
  return (
    <Form action={signup as never}>
      {({ error, formError, data, succeeded }) =>
        succeeded ? (
          <p id="signed-up">Check your inbox.</p>
        ) : (
          <>
            <input name="email" defaultValue={(data as { email?: string }).email} />
            <input name="password" type="password" />
            <p id="email-error">{error('email') ?? ''}</p>
            <p id="form-error">{formError ?? ''}</p>
            <button type="submit">Sign up</button>
          </>
        )
      }
    </Form>
  )
}
