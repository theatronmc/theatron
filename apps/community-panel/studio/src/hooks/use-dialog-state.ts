"use client";

import { useState } from "react";

export interface DialogState<T> {
  open: boolean;
  row: T | null;
  setOpen: (open: boolean) => void;
  setRow: (row: T | null) => void;
}

export function useDialogState<T>(): DialogState<T> {
  const [state, setState] = useState<DialogState<T>>({
    open: false,
    row: null,
    setOpen: (open) => setState((prev) => (open ? { ...prev, open } : { ...prev, open, row: null })),
    setRow: (row) => setState((prev) => ({ ...prev, row })),
  });
  return state;
}
