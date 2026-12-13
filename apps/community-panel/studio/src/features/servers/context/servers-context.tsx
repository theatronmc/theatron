"use client";

import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useDialogState, type DialogState } from "@/hooks/use-dialog-state";
import { createDialogsContext } from "@/components/admin/dialogs-context";

interface ServersContextValue {
  /** Named tenant for platform operations. Omit to use the caller’s tenant. */
  tenantId?: string;
  actionDialog: DialogState<ServerSummary>;
  statusDialog: DialogState<ServerSummary>;
  removeDialog: DialogState<ServerSummary>;
}

const [ServersContext, useServerDialogs] = createDialogsContext<ServersContextValue>("useServerDialogs");

export { useServerDialogs };

export default function ServersProvider({
  tenantId,
  children,
}: {
  tenantId?: string;
  children: React.ReactNode;
}) {
  const actionDialog = useDialogState<ServerSummary>();
  const statusDialog = useDialogState<ServerSummary>();
  const removeDialog = useDialogState<ServerSummary>();

  return (
    <ServersContext.Provider
      value={{ tenantId, actionDialog, statusDialog, removeDialog }}
    >
      {children}
    </ServersContext.Provider>
  );
}
