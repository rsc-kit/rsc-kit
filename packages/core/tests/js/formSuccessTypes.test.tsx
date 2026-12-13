import { expect, test } from "bun:test";
import Form from "../../src/js/Form";
import type { ActionResult, HostResult } from "../../src/action";

// Checked by tsc (bun run typecheck), not at runtime: what onSuccess is given.

const never = async () => ({});
const stub = never as unknown as {
  (input?: Record<string, unknown>): Promise<HostResult<string>>;
  (form: FormData): Promise<void> & Promise<HostResult<string>>;
};
const jsAction = never as unknown as (form: FormData) => Promise<ActionResult<{ id: number }, { blockers: string[] }>>;

test("onSuccess's data is the action's own type once a redirect back is ruled out", () => {
  const elements = [
    <Form
      action={stub}
      onSuccess={(result) => {
        // @ts-expect-error a redirect back to this page succeeds with no data
        const early: string = result.data;

        if (result.redirected) return;

        const message: string = result.data;

        void [early, message];
      }}
    >
      <input name="email" />
    </Form>,
    <Form
      action={jsAction}
      onSuccess={(result) => {
        if (result.redirected) {
          const where: string = result.redirected;
          // @ts-expect-error nothing was returned when it redirected
          const none: { id: number } = result.data;

          return void [where, none];
        }

        const id: number = result.data.id;

        void id;
      }}
    >
      <input name="title" />
    </Form>,
  ];

  expect(elements).toHaveLength(2);
});
