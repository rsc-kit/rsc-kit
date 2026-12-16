"use client";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FormStatusContext } from "./Form.js";
import { confirming, guard, LEAVE_MESSAGE, type Go } from "./leaving.js";

export { askToLeave } from "./leaving.js";

export interface LeaveRequest {
  /** Whether someone is trying to leave. */
  open: boolean;
  /** Stay on the page. */
  stay: () => void;
  /** Leave it, to wherever they were going. */
  leave: () => void;
}

type UnsavedChangesProps =
  /** The app's own dialog, inside a `<Form>` or with `when`. */
  | { children: (request: LeaveRequest) => ReactNode; when?: boolean; message?: undefined }
  /** An editor that is not a `<Form>`, asked about with window.confirm. */
  | { when: boolean; message?: string; children?: undefined };

/**
 * Ask before what was typed is lost, where `<Form warnUnsaved>` is not enough:
 * with a dialog of the app's own, drawn by `children` inside the form, or for
 * an editor that is not a form, with `when`.
 *
 * Asks on a link, a reload and the tab closing - not on back: the router
 * holds the page with its state, so forward has it again. A reload or a close
 * is always the browser's own dialog, in the browser's words: no page may
 * draw that one.
 */
export function UnsavedChanges({ when, message = LEAVE_MESSAGE, children }: UnsavedChangesProps) {
  const form = useContext(FormStatusContext);
  // Not while it saves: the save's own redirect may load a document.
  const unsaved = when ?? (form.dirty && !form.pending);
  const [go, setGo] = useState<Go | null>(null);
  const drawn = children !== undefined;
  const words = useRef(message);

  words.current = message;

  useEffect(() => {
    if (unsaved) return guard(drawn ? (next) => setGo(() => next) : confirming(() => words.current));
  }, [unsaved, drawn]);

  return children?.({
    open: go !== null,
    stay: () => setGo(null),
    leave: () => {
      setGo(null);
      go?.();
    },
  });
}

export default UnsavedChanges;
