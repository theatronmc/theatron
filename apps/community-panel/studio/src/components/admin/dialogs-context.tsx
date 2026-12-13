"use client";

import { createContext, useContext } from "react";

/**
 * The context skeleton every admin feature repeated: a `createContext`, a `useX` guard that
 * throws outside its provider, and the same "must be used within" error. This makes the
 * context + guard once; the provider stays per-feature, because each one wires a DIFFERENT
 * set of `useDialogState` hooks (and sometimes a `tenantId`) and those must be called
 * statically, not in a loop.
 *
 * ```ts
 * const [ServersContext, useServers] = createDialogsContext<ServersContextValue>("useServers");
 * ```
 */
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
