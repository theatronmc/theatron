"use client";

import { Suspense } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Plus, Server } from "lucide-react";
import { ResourceListScreen } from "@/components/admin/resource-list-screen";
import { useTenantName } from "@/api/tenants";
import { Button } from "@/components/ui/button";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useServerColumns, useServerMobileCard } from "./columns";
import ServersProvider, { useServerDialogs } from "@/features/servers/context/servers-context";
import { ServerDialogs } from "./server-dialogs";
import { useServersByPresence, useServerLinks } from "@/features/servers/api/server-fleet";
import { useServers as useServersQuery } from "@/api/servers";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerCapacity } from "@/api/workspace-policy";
import { useListParams } from "@/hooks/use-list-params";

function ServersTable({ enabled, tenantId }: { enabled: boolean; tenantId?: string }) {
  const {
    search,
    currentPage,
    offset,
    limit,
    pageSize,
    onSearchChange,
    onPageChange,
    onPageSizeChange,
  } = useListParams();
  const t = useTranslations("ServersTable");
  const { actionDialog } = useServerDialogs();
  const { data: tenantName } = useTenantName(tenantId ?? null);

  // The presence API reads the caller’s own tenant. Named tenant views use the core listing.
  const selfTenant = !tenantId;
  const coreQuery = useServersQuery(
    { limit, offset, search: search || undefined, tenantId },
    { enabled: enabled && !selfTenant, placeholderData: keepPreviousData },
  );
  const presenceQuery = useServersByPresence(
    { limit, offset, search: search || undefined },
    { enabled: enabled && selfTenant, placeholderData: keepPreviousData },
  );
  const { data, isLoading } = selfTenant ? presenceQuery : coreQuery;

  const linksEnabled = enabled && !tenantId;
  const { data: links } = useServerLinks({ enabled: linksEnabled });

  const linkByServer = useMemo(
    () => new Map((links?.data ?? []).map((row) => [row.serverId, row])),
    [links],
  );
  const columns = useServerColumns(linksEnabled ? linkByServer : undefined, linksEnabled);
  const mobileCard = useServerMobileCard(linksEnabled ? linkByServer : undefined, linksEnabled);

  const total = data?.total ?? 0;

  // Platform operators bypass the cap when acting on a named tenant.
  const { isWorkspaceAdmin: isAdmin } = useAuthorization();
  const capacity = useServerCapacity(data?.total, selfTenant);
  const message = useTranslations("WorkspaceLimits");
  const blocked = capacity !== "available" && capacity !== "unlimited";

  return (
    <ResourceListScreen
      title={t("title")}
      description={tenantName ? t("descriptionIn", { count: total, name: tenantName }) : t("description", { count: total })}
      headerActions={
        isAdmin ? (
          <Button
            onClick={() => actionDialog.setOpen(true)}
            disabled={blocked}
            title={blocked ? message(capacity) : undefined}
          >
            <Plus />
            {t("addServer")}
          </Button>
        ) : undefined
      }
      columns={columns}
      mobileCard={mobileCard}
      data={data?.data ?? []}
      searchValue={search}
      onSearchChange={onSearchChange}
      searchPlaceholder={t("searchPlaceholder")}
      total={total}
      currentPage={currentPage}
      pageSize={pageSize}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      isLoading={isLoading || !enabled}
      staggerRows
      loadingLabel={t("loading")}
      emptyLabel={t("empty")}
      emptyIcon={Server}
      emptyDescription={isAdmin ? t("emptyDescription") : undefined}
      emptyAction={
        isAdmin ? (
          <Button variant="secondary" size="sm" onClick={() => actionDialog.setOpen(true)} disabled={blocked}>
            <Plus />
            {t("addServer")}
          </Button>
        ) : undefined
      }
    >
      <ServerDialogs />
    </ResourceListScreen>
  );
}

/**
 * @param tenantId set by `/admin/tenants/:id/servers`; omitted on `/workspace/servers`.
 */
export function ServersScreen({
  enabled = true,
  tenantId,
}: {
  enabled?: boolean;
  tenantId?: string;
}) {
  return (
    <ServersProvider tenantId={tenantId}>
      {/* useSearchParams requires Suspense to preserve static rendering. */}
      <Suspense fallback={null}>
        <ServersTable enabled={enabled} tenantId={tenantId} />
      </Suspense>
    </ServersProvider>
  );
}
