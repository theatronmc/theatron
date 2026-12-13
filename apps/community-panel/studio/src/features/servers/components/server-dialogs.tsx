"use client";

import { useServerDialogs } from "@/features/servers/context/servers-context";
import { ServerActionDialog } from "./server-action.dialog";
import { ServerStatusDialog } from "./server-status.dialog";
import { ServerDeleteDialog } from "./server-delete.dialog";

export function ServerDialogs() {
  const { actionDialog } = useServerDialogs();

  return (
    <>
      <ServerActionDialog
        open={actionDialog.open}
        onOpenChange={actionDialog.setOpen}
        server={actionDialog.row}
      />
      <ServerLifecycleDialogs />
    </>
  );
}

export function ServerLifecycleDialogs() {
  const { statusDialog, removeDialog } = useServerDialogs();

  return (
    <>
      <ServerStatusDialog
        open={statusDialog.open}
        onOpenChange={statusDialog.setOpen}
        server={statusDialog.row}
      />
      <ServerDeleteDialog
        open={removeDialog.open}
        onOpenChange={removeDialog.setOpen}
        server={removeDialog.row}
      />
    </>
  );
}
