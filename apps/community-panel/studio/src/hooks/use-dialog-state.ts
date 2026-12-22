"use client";

import { useState } from "react";

export interface DialogState<T> {
  open: boolean;
  row: T | null;
  setOpen: (open: boolean) => void;
  setRow: (row: T | null) => void;
}

function closedWithoutRow<T>(state: DialogState<T>): DialogState<T> {
  return { ...state, open: false, row: null };
}

export function useDialogState<T>(): DialogState<T> {
  const [state, setState] = useState<DialogState<T>>({
    open: false,
    row: null,
    setOpen: (open) => setState((prev) => (open ? { ...prev, open } : closedWithoutRow(prev))),
    setRow: (row) => setState((prev) => ({ ...prev, row })),
  });
  return state;
}
