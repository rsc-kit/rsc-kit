// The backend's schema for the action a form posts to: found by the action's
// id, loaded on first need, checked in the browser with the backend's own
// messages - and what the browser passed is what is posted.

import { registerDom } from "./dom";

registerDom();

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, describe, expect, test } from "bun:test";
import Form from "../../src/js/Form";
import { actionId, setQueryCodec } from "../../src/js/queryClient";
import { backendSchemaOf, setFormSchemas } from "../../src/js/formSchemas";

// React's own client, so the ids are read from what it really encodes.
(globalThis as Record<string, unknown>).__webpack_require__ = () => ({});
(globalThis as Record<string, unknown>).__webpack_chunk_load__ = async () => {};

const { createServerReference, encodeReply } = (await import("react-server-dom-webpack/client.browser" as string)) as {
  createServerReference: (id: string, callServer: (id: string, args: unknown[]) => Promise<unknown>) => (...args: unknown[]) => Promise<unknown>;
  encodeReply: (value: unknown) => Promise<string | FormData>;
};

const posted: { id: string; args: unknown[] }[] = [];
const callServer = async (id: string, args: unknown[]) => {
  posted.push({ id, args });

  return {};
};
const reference = (id: string) => createServerReference(id, callServer);

setQueryCodec({ deserialize: async () => null, encode: encodeReply, asAction: async () => null });

const signupSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 2 },
    notes: { type: "string", maxLength: 100 },
  },
  required: ["name"],
};
const messages = {
  name: { required: "The name field is required.", minLength: "The name field must be at least 2 characters." },
};

let loads = 0;

// As the build writes it: the stub the index imports, beside its chunk.
setFormSchemas(async () => ({
  entries: [
    [
      reference("a1b2#store"),
      async () => {
        loads++;

        return { default: { schema: signupSchema, messages } };
      },
    ],
  ],
}));

afterAll(() => setFormSchemas(null));

describe("actionId", () => {
  test("is the id React encodes, and nothing is sent to learn it", async () => {
    expect(await actionId(reference("a1b2#store"))).toBe("a1b2#store");
    expect(posted).toEqual([]);
  });

  test("is null for a function of the browser's own, which is never called", async () => {
    let ran = false;

    expect(await actionId(() => (ran = true))).toBeNull();
    expect(ran).toBe(false);
  });
});

describe("backendSchemaOf", () => {
  test("finds the schema by id, whichever reference the form was handed", async () => {
    // A reference decoded from a page payload is a different object from the
    // one the index imported; only the id is the same.
    const schema = await backendSchemaOf(reference("a1b2#store"));

    expect(await schema?.["~standard"].validate({ name: "A" })).toEqual({
      issues: [{ path: ["name"], message: "The name field must be at least 2 characters." }],
    });
  });

  test("is null for an action the backend described nothing for", async () => {
    expect(await backendSchemaOf(reference("ffff#other"))).toBeNull();
  });

  test("loads an action's chunk once", async () => {
    const before = loads;
    const action = reference("a1b2#store");

    await Promise.all([backendSchemaOf(action), backendSchemaOf(action)]);

    expect(loads - before).toBeLessThanOrEqual(1);
  });
});

describe("<Form> with no schema prop", () => {
  const mount = async () => {
    const host = document.createElement("div");
    let form: any;

    document.body.append(host);

    await act(async () => {
      createRoot(host).render(
        <Form action={reference("a1b2#store") as never}>
          {(f) => {
            form = f;

            return (
              <>
                <input name="name" />
                <input name="notes" />
                <button type="submit">Send</button>
              </>
            );
          }}
        </Form>,
      );
    });

    return { host, form: () => form };
  };

  const submit = (el: HTMLFormElement) =>
    act(async () => {
      el.dispatchEvent(new (window as never as { Event: typeof Event }).Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

  test("checks with the backend's messages, and sends nothing", async () => {
    posted.length = 0;
    const { host, form } = await mount();

    await act(async () => {
      await form().validate("name");
    });

    expect(form().error("name")).toBe("The name field is required.");

    await submit(host.querySelector("form")!);

    expect(form().error("name")).toBe("The name field is required.");
    expect(posted).toEqual([]);
  });

  test("posts what passed: a blank optional field is left out", async () => {
    posted.length = 0;
    const { host } = await mount();

    (host.querySelector('input[name="name"]') as HTMLInputElement).value = "Ada";

    await submit(host.querySelector("form")!);

    expect(posted).toHaveLength(1);

    const sent = posted[0]!.args[0] as FormData;

    expect(sent.get("name")).toBe("Ada");
    // Posted as "", Laravel's `sometimes` would see a value and fail it.
    expect(sent.has("notes")).toBe(false);
  });
});
