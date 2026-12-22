"use client";

import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useServerDialogs } from "@/features/servers/context/servers-context";
import { useTenantName } from "@/api/tenants";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUpdateServer } from "@/api/servers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: ServerSummary | null;
}

export function ServerStatusDialog({ open, onOpenChange, server }: Props) {
  const t = useTranslations("ServerStatusDialog");
  const updateServer = useUpdateServer({ meta: { errorFallback: t("updateFailed") } });
  const { tenantId } = useServerDialogs();
  const { data: tenantName } = useTenantName(tenantId ?? null);

  if (!server) return null;

  const isCurrentlyActive = server.active ?? true;
  const where = tenantId ? (tenantName ?? t("thisTenant")) : null;

  async function onConfirm() {
    if (!server) return false;
    try {
      await updateServer.mutateAsync({
        id: server.id,
        input: { active: !server.active },
        tenantId,
      });
      toast.success(server.active ? t("deactivated") : t("activated"));
    } catch (error) {
      console.error("Error while updating the status:", error);
      return false;
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isCurrentlyActive ? t("deactivateTitle") : t("activateTitle")}
      description={
        isCurrentlyActive
          ? where
            ? t("deactivateDescriptionIn", { name: server.name, tenant: where })
            : t("deactivateDescription", { name: server.name })
          : where
            ? t("activateDescriptionIn", { name: server.name, tenant: where })
            : t("activateDescription", { name: server.name })
      }
      cancelLabel={t("cancel")}
      confirmLabel={isCurrentlyActive ? t("deactivateTitle") : t("activateTitle")}
      destructive={isCurrentlyActive}
      onConfirm={onConfirm}
    />
  );
}
