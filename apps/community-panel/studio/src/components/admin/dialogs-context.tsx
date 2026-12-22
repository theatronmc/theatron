"use client";

import { createContext, useContext } from "react";

export function createDialogsContext<T>(hookName: string) {
  const Context = createContext<T | undefined>(undefined);

  function useDialogs(): T {
    const ctx = useContext(Context);
    if (!ctx) {
      throw new Error(`${hookName} must be used within its provider`);
    }
    return ctx;
  }

  return [Context, useDialogs] as const;
}
