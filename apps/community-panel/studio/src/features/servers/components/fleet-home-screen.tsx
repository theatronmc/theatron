"use client";

import { useMemo, useState, type ReactNode } from "react";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { deriveFleetView, type FleetTab } from "@/components/ui/fleet-model";
import { FleetDashboard, FleetGrid, FleetToolbar, NewServerCard, fleetStatItems } from "@/components/ui/fleet-dashboard";
import { useTranslations } from "next-intl";
import { useFleetLabels } from "@/i18n/shared-component-labels";
import { useServerCapacity } from "@/api/workspace-policy";
import { useWorkspaceLimits } from "@/components/auth/workspace-limits";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuthorization } from "@/components/auth/authorization";
import { FirstServerPanel } from "@/features/servers/components/first-server-panel";
import { useSound } from "@/components/ui/sound";
import { ServerActionDialog } from "@/features/servers/components/server-action.dialog";
import ServersProvider from "@/features/servers/context/servers-context";
import { useFleetServers, useServerLinks } from "@/features/servers/api/server-fleet";
import { FleetCard } from "@/features/servers/components/fleet-card";
import { ServerLifecycleDialogs } from "./server-dialogs";
import { FleetSkeleton } from "@/features/servers/components/fleet-skeleton";

export function WorkspaceHomeScreen({ extras }: { extras: ReactNode }) {
  const t = useTranslations("FleetHome");
  const labels = useFleetLabels();
  const { data, isLoading, refetch, isFetching } = useFleetServers();
  const { data: links } = useServerLinks();
  const { play } = useSound();

  const servers = useMemo(() => data ?? [], [data]);
  const linkByServer = useMemo(
    () => new Map((links?.data ?? []).map((row) => [row.serverId, row])),
    [links],
  );

  const [filter, setFilter] = useState<FleetTab | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const { counts, total, activeFilter, stats, visible, filters } = useMemo(
    () => deriveFleetView(servers, linkByServer, filter, labels.filters),
    [servers, linkByServer, filter, labels.filters],
  );
  const { isWorkspaceAdmin: isAdmin } = useAuthorization();
  const capacity = useServerCapacity(data?.length);
  const ServerLimit = useWorkspaceLimits()?.ServerLimit;
  const message = useTranslations("WorkspaceLimits");
  const canCreate = capacity === "available" || capacity === "unlimited";
  const statItems = fleetStatItems(stats, counts.online, total, labels.stats);

  return (
    <SkeletonReveal loading={isLoading} skeleton={<FleetSkeleton />}>
      <ServersProvider>
        <FleetDashboard
          stats={statItems}
          extras={extras}
          toolbar={total > 0 && (
            <FleetToolbar
              total={total}
              online={counts.online}
              filters={filters}
              value={activeFilter}
              onValueChange={setFilter}
              onRefresh={() => void refetch()}
              refreshing={isFetching}
              onSound={play}
              labels={labels.toolbar}
            />
          )}
        >
          {servers.length > 0 && visible.length === 0 ? (
            <EmptyState
              title={t("emptyTitle")}
              description={t("emptyDescription")}
            />
          ) : servers.length === 0 && isAdmin && canCreate ? (
            <FirstServerPanel
              onConnect={() => {
                play("click");
                setCreateOpen(true);
              }}
            />
          ) : (
            // Remount the grid on filter changes to restart its entrance stagger.
            <FleetGrid key={activeFilter}>
              {visible.map((server, i) => (
                <FleetCard
                  key={server.id}
                  server={server}
                  link={linkByServer.get(server.id)}
                  index={i}
                />
              ))}

              {isAdmin &&
                (!canCreate ? (
                  capacity === "exhausted" && ServerLimit
                    ? <ServerLimit index={visible.length} />
                    : <p role="status">{message(capacity)}</p>
                ) : (
                  <NewServerCard
                    label={t("newServer")}
                    index={visible.length}
                    onClick={() => {
                      play("click");
                      setCreateOpen(true);
                    }}
                    onPointerEnter={() => play("hover")}
                  />
                ))}
            </FleetGrid>
          )}
        </FleetDashboard>
        <ServerActionDialog open={createOpen} onOpenChange={setCreateOpen} />
        <ServerLifecycleDialogs />
      </ServersProvider>
    </SkeletonReveal>
  );
}
