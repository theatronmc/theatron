"use client";

import { createContext, useContext, useMemo } from "react";

interface AuthoringServerValue {
  serverId: string;
}

const AuthoringServerContext = createContext<AuthoringServerValue | undefined>(
  undefined,
);

/** Supplies the current server identity shared by operational and Studio screens. */
export function AuthoringServerProvider({
  serverId,
  children,
}: AuthoringServerValue & { children: React.ReactNode }) {
  const value = useMemo(() => ({ serverId }), [serverId]);
  return (
    <AuthoringServerContext.Provider value={value}>
      {children}
    </AuthoringServerContext.Provider>
  );
}

function useAuthoringServerValue(): AuthoringServerValue {
  const value = useContext(AuthoringServerContext);
  if (!value) {
    throw new Error(
      "Authoring screens must render inside an <AuthoringServerProvider> so the current server is defined.",
    );
  }
  return value;
}

export function useAuthoringServer(): { serverId: string } {
  const { serverId } = useAuthoringServerValue();
  return useMemo(() => ({ serverId }), [serverId]);
}

export function useAuthoringBasePath(): string {
  const { serverId } = useAuthoringServerValue();
  return useMemo(
    () => `/workspace/servers/${encodeURIComponent(serverId)}/studio`,
    [serverId],
  );
}
