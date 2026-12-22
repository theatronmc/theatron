"use client";

import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useServerDialogs } from "@/features/servers/stores/servers-context";
import { useTenantName } from "@/api/tenants";
import { ConfirmDialog, HANDLED_FAILURE } from "@/components/ui/confirm-dialog";
import { useUpdateServer } from "@/api/servers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: ServerSummary | null;
}

export function ServerStatusDialog({ open, onOpenChange, server }: Readonly<Props>) {
  const t = useTranslations("ServerStatusDialog");
  const updateServer = useUpdateServer({ meta: { errorFallback: t("updateFailed") } });
  const { tenantId } = useServerDialogs();
  const { data: tenantName } = useTenantName(tenantId ?? null);

  if (!server) return null;

  const isCurrentlyActive = server.active ?? true;
  const where = tenantId ? (tenantName ?? t("thisTenant")) : null;

  const verb = isCurrentlyActive ? "deactivate" : "activate";
  const description = where
    ? t(`${verb}DescriptionIn`, { name: server.name, tenant: where })
    : t(`${verb}Description`, { name: server.name });

  async function onConfirm() {
    if (!server) return false;
    try {
      await updateServer.mutateAsync({
        id: server.id,
        input: { active: !server.active },
        tenantId,
      });
      toast.success(server.active ? t("deactivated") : t("activated"));
    } catch {
      return HANDLED_FAILURE;
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isCurrentlyActive ? t("deactivateTitle") : t("activateTitle")}
      description={description}
      cancelLabel={t("cancel")}
      confirmLabel={isCurrentlyActive ? t("deactivateTitle") : t("activateTitle")}
      destructive={isCurrentlyActive}
      onConfirm={onConfirm}
    />
  );
}
