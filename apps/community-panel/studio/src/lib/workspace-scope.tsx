"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { TenantSummary } from "@apeyron-engineering/shared-types";
import { useAuth } from "@/lib/auth";

export interface WorkspaceScopeValue {
  mode: "platform" | "membership" | "support";
  tenantId: string | null;
  tenant: TenantSummary | null;
  isSupportMode: boolean;
  enterSupportMode: (tenant: TenantSummary) => void;
  exitSupportMode: () => void;
  terminateSupportMode: () => void;
}

export const WorkspaceScopeContext = createContext<WorkspaceScopeValue | null>(null);

const noSupport = () => {};

export function LocalWorkspaceScope({ children }: Readonly<{ children: ReactNode }>) {
  const { activeTenant, tenants } = useAuth();
  const tenant = tenants.find(({ id }) => id === activeTenant) ?? (tenants.length === 1 ? tenants[0] : null);
  return (
    <WorkspaceScopeContext.Provider
      value={{
        mode: "membership",
        tenant: tenant ?? null,
        tenantId: tenant?.id ?? null,
        isSupportMode: false,
        enterSupportMode: noSupport,
        exitSupportMode: noSupport,
        terminateSupportMode: noSupport,
      }}
    >
      {children}
    </WorkspaceScopeContext.Provider>
  );
}

export function useWorkspaceScope(): WorkspaceScopeValue {
  const value = useContext(WorkspaceScopeContext);
  if (!value) {
    throw new Error("useWorkspaceScope must be used within WorkspaceScopeProvider");
  }
  return value;
}
