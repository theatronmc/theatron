"use client";

import { useState } from "react";

export interface DialogState<T> {
  open: boolean;
  /** The row the dialog is acting on, or `null` in create mode. */
  row: T | null;
  setOpen: (open: boolean) => void;
  setRow: (row: T | null) => void;
}

export function useDialogState<T>(): DialogState<T> {
  const [state, setState] = useState<DialogState<T>>({
    open: false,
    row: null,
    setOpen: (open) =>
      setState((prev) =>
        // Clearing the row on close is what lets ONE dialog serve create and edit both: a
        // stale row left behind would reopen the form in edit mode. It also matters for
        // security — the server license dialog holds a revealed credential, and a row left
        // addressable after close keeps that credential reachable.
        open ? { ...prev, open } : { ...prev, open, row: null },
      ),
    setRow: (row) => setState((prev) => ({ ...prev, row })),
  });
  return state;
}
