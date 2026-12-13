"use client";

import type { ComponentType, ReactNode } from "react";
import { DashboardLayout } from "./dashboard-layout";
import type { SidebarSlots } from "./sidebar/sidebar-slots";
import { useAuthorization } from "@/components/auth/authorization";
import { ServerSaveGuardProvider } from "@/components/navigation/server-save-guard";

export interface WorkspaceChromeSlots {
  Providers?: ComponentType<{ children: ReactNode }>;
  rail?: SidebarSlots;
  beforeContent?: ReactNode;
  overlays?: ReactNode;
}

export function WorkspaceChrome({ slots = {}, children }: {
  slots?: WorkspaceChromeSlots;
  children: ReactNode;
}) {
  const { role } = useAuthorization();
  const Providers = slots.Providers;
  const frame = (
    <DashboardLayout menuKey={role} slots={slots.rail}>
      {slots.beforeContent}
      {children}
      {slots.overlays}
    </DashboardLayout>
  );
  return (
    <ServerSaveGuardProvider>
      {Providers ? <Providers>{frame}</Providers> : frame}
    </ServerSaveGuardProvider>
  );
}
