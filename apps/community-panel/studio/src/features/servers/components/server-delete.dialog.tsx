"use client";

import { useServerDialogs } from "@/features/servers/context/servers-context";
import { useTenantName } from "@/api/tenants";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useDeleteServer } from "@/features/servers/api/server-lifecycle";
import { useUpdateServer } from "@/api/servers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: ServerSummary | null;
}

export function ServerDeleteDialog({ open, onOpenChange, server }: Props) {
  const t = useTranslations("ServerDeleteDialog");
  const deleteServer = useDeleteServer({ meta: { errorFallback: t("removeFailed") } });
  const updateServer = useUpdateServer({ meta: { errorFallback: t("deactivateFailed") } });
  const { tenantId } = useServerDialogs();
  const { data: tenantName } = useTenantName(tenantId ?? null);

  if (!server) return null;

  async function onConfirm() {
    if (!server) return false;
    try {
      await deleteServer.mutateAsync({ id: server.id, tenantId });
      toast.success(t("removed"));
    } catch {
      // The global mutation handler already toasted the failure.
      return false;
    }
  }

  async function onDeactivate() {
    if (!server) return false;
    try {
      await updateServer.mutateAsync({ id: server.id, input: { active: false }, tenantId });
      toast.success(t("deactivated"));
    } catch {
      // The global mutation handler already toasted the failure.
      return false;
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={
        tenantId
          ? t("descriptionIn", { name: server.name, tenant: tenantName ?? t("thisTenant") })
          : t("description", { name: server.name })
      }
      consequences={[t("body")]}
      consequencesLabel={t("consequencesLabel")}
      cancelLabel={t("cancel")}
      confirmLabel={t("confirm")}
      onConfirm={onConfirm}
      alternateAction={server.active === false ? undefined : { label: t("deactivateInstead"), onClick: onDeactivate }}
    />
  );
}
