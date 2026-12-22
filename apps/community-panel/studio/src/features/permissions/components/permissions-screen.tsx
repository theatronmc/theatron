"use client";

import { ImmersivePage } from "@/components/layouts/immersive-page";
import { useEffect, useState } from "react";
import { GitBranch, Layers3, RefreshCw, Shield } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  NewPermissionRoleDialog,
  NewPermissionTrackDialog,
} from "@/features/permissions/components/permission-create-dialogs";
import { PermissionOperations } from "@/features/permissions/components/permission-operations";
import {
  PermissionPresetsError,
  PermissionPresetsPanel,
} from "@/features/permissions/components/permission-presets-panel";
import { PermissionProviderHeader } from "@/features/permissions/components/permission-provider-panels";
import { PermissionRolesTab } from "@/features/permissions/components/permission-roles-tab";
import { PermissionRoleRetirementDialog } from "@/features/permissions/components/permission-retirement-dialog";
import { PermissionTracksPanel } from "@/features/permissions/components/permission-tracks-panel";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissionAction } from "@/features/permissions/api/permission-action";
import { usePermissionPresets } from "@/features/permissions/api/permission-catalog";
import { useResolvePermissionConflict } from "@/features/permissions/api/permission-draft";
import { usePermissionCatalogBrowser } from "@/features/permissions/hooks/use-permission-catalog-browser";
import { usePermissionDraftWorkspace } from "@/features/permissions/hooks/use-permission-draft-workspace";
import { usePermissionRetirement } from "@/features/permissions/hooks/use-permission-retirement";
import type { PermissionWorkspaceSection } from "@/features/permissions/types/permission-workspace";
import { useServerPermissions } from "@/api/server-permissions";

export function PermissionsScreen({ serverId }: Readonly<{ serverId: string }>) {
  const t = useTranslations("ServerPermissionsPage");
  const query = useServerPermissions(serverId);
  const enable = usePermissionAction("enable");
  const disable = usePermissionAction("disable");
  const decide = usePermissionAction("import-decision");
  const startImport = usePermissionAction("import");
  const refresh = usePermissionAction("refresh");
  const repair = usePermissionAction("repair");
  const resolveConflict = useResolvePermissionConflict();
  const [section, setSection] = useState<PermissionWorkspaceSection>("roles");
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [trackDialogOpen, setTrackDialogOpen] = useState(false);
  const state = query.data;
  const catalogBrowser = usePermissionCatalogBrowser(serverId, state?.catalogRevision ?? null);
  const presets = usePermissionPresets(serverId);
  const workspace = usePermissionDraftWorkspace(serverId, query, setSection);
  const { draft, dirty, setDirty, setSelectedRoleId } = workspace;
  const retirement = usePermissionRetirement(serverId, state?.lockVersion, (roleId) => {
    setDirty(false);
    setSelectedRoleId((current) => (current === roleId ? null : current));
  });

  useEffect(() => {
    if (!state?.enabled) return;
    const providerCompatible =
      state.provider.state === "operator_compatible" || state.provider.state === "provisioned_compatible";
    if (
      !providerCompatible ||
      (state.provider.state === "operator_compatible" && state.importDecision === "unanswered")
    ) {
      setSection("reconciliation");
    }
  }, [state?.enabled, state?.importDecision, state?.provider.state]);

  const refetchPresets = presets.refetch;
  useEffect(() => {
    if (state?.operation?.status === "completed") void refetchPresets();
  }, [refetchPresets, state?.operation?.status]);

  if (query.isLoading || !state || !draft) {
    // Keep the reveal mounted across loading and loaded states.
    return (
      <ImmersivePage>
        <SkeletonReveal loading skeleton={<PermissionsSkeleton />}>
          {null}
        </SkeletonReveal>
        <p role="status" className="sr-only">
          {t("loading")}
        </p>
      </ImmersivePage>
    );
  }

  const compatible =
    state.provider.state === "operator_compatible" || state.provider.state === "provisioned_compatible";
  const busy =
    workspace.saving ||
    enable.isPending ||
    disable.isPending ||
    decide.isPending ||
    startImport.isPending ||
    refresh.isPending ||
    repair.isPending ||
    resolveConflict.isPending ||
    retirement.busy;
  const selectedRole = draft.roles.find((role) => role.id === workspace.selectedRoleId) ?? null;
  const canRefresh =
    state.enabled &&
    compatible &&
    !!state.providerFingerprint &&
    (!!state.activeDeploymentId || state.lockedRoleIds.length > 0);

  return (
    <ImmersivePage>
      <SkeletonReveal loading={false} skeleton={<PermissionsSkeleton />}>
        <div className="flex flex-col gap-5">
          <PermissionProviderHeader
            enabled={state.enabled}
            connected
            busy={busy}
            draftChanges={dirty ? workspace.changeCount : 0}
            onEnable={() => enable.mutate({ serverId })}
            onDisable={() => disable.mutate({ serverId })}
          />

          {state.enabled ? (
            <Tabs value={section} onValueChange={(value) => setSection(value as PermissionWorkspaceSection)}>
              <div className="flex flex-wrap items-center justify-between gap-4 px-1 pb-5">
                <TabsList aria-label={t("sectionsLabel")} className="max-w-full overflow-x-auto">
                  <TabsTrigger value="roles" disabled={!compatible}>
                    <Shield /> {t("roles")}
                  </TabsTrigger>
                  <TabsTrigger value="tracks" disabled={!compatible}>
                    <GitBranch /> {t("tracks")}
                  </TabsTrigger>
                  <TabsTrigger value="presets" disabled={!compatible}>
                    <Layers3 /> {t("presets")}
                  </TabsTrigger>
                  <TabsTrigger
                    value="reconciliation"
                    count={state.conflicts.length > 0 ? state.conflicts.length : undefined}
                  >
                    <RefreshCw /> {t("sync")}
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="roles" className="mt-0">
                <PermissionRolesTab
                  draft={draft}
                  selectedRole={selectedRole}
                  selectedRoleId={workspace.selectedRoleId}
                  catalog={catalogBrowser.editorProps}
                  authoritativePresentations={state.permissionPresentations}
                  transientPresentations={workspace.selectedPermissionPresentations}
                  lockedRoleIds={state.lockedRoleIds}
                  retirementDisabled={busy || dirty}
                  onSelectRole={(roleId) => {
                    setSelectedRoleId(roleId);
                    catalogBrowser.reset();
                  }}
                  onCreateRole={() => setRoleDialogOpen(true)}
                  onSelectPresentation={workspace.selectPresentation}
                  onChangeRole={workspace.updateRole}
                  onDefaultChange={workspace.setDefaultRole}
                  onDeleteRole={workspace.deleteRole}
                  onRetireRole={(role) => void retirement.prepareRetirement(role)}
                />
              </TabsContent>

              <TabsContent value="tracks" className="mt-0">
                <PermissionTracksPanel
                  roles={draft.roles}
                  tracks={draft.tracks}
                  selectedTrackId={workspace.selectedTrackId}
                  onSelect={workspace.setSelectedTrackId}
                  onChange={(tracks) => workspace.editDraft({ ...draft, tracks })}
                  onCreate={() => setTrackDialogOpen(true)}
                  onDelete={workspace.deleteTrack}
                />
              </TabsContent>

              <TabsContent value="presets" className="mt-0">
                <SkeletonReveal loading={presets.isPending} skeleton={<Skeleton className="h-64 rounded-[28px]" />}>
                  {presets.isError ? <PermissionPresetsError onRetry={() => void presets.refetch()} /> : null}
                  {!presets.isError && presets.data ? (
                    <PermissionPresetsPanel
                      catalogue={presets.data}
                      onApply={workspace.applyPreset}
                      onSynchronize={() => setSection("reconciliation")}
                    />
                  ) : null}
                </SkeletonReveal>
              </TabsContent>

              <TabsContent value="reconciliation" className="mt-0">
                <PermissionOperations
                  importDecision={state.importDecision}
                  conflicts={state.conflicts}
                  roles={draft.roles}
                  repairRequired={state.repairRequired}
                  operation={state.operation}
                  dirty={dirty}
                  provider={{
                    name: "LuckPerms",
                    version: state.provider.providerVersion,
                    state: state.provider.state,
                    requiredApiVersion: state.provider.requiredApiVersion,
                    reason: state.provider.reason,
                  }}
                  providerObserved={!!state.providerFingerprint}
                  canRefresh={canRefresh}
                  busy={busy}
                  onAcceptImport={() => void importFromLuckPerms()}
                  onDeclineImport={() => decide.mutate({ serverId, decision: "declined" })}
                  onResolveConflict={(kind, id, choice) =>
                    resolveConflict.mutate(
                      {
                        serverId,
                        kind,
                        id,
                        expectedLockVersion: state.lockVersion,
                        choice,
                      },
                      {
                        onSuccess: () => {
                          setDirty(false);
                          setSection("roles");
                        },
                      },
                    )
                  }
                  onRepair={() => repair.mutate({ serverId })}
                  onRetry={(kind) =>
                    ({ import: startImport, refresh, repair })[kind].mutate({
                      serverId,
                    })
                  }
                  onRefresh={() => refresh.mutate({ serverId })}
                />
              </TabsContent>
            </Tabs>
          ) : (
            <section className="bg-surface rounded-[28px] p-6 sm:p-8">
              <h2 className="font-semibold">{t("unavailableTitle")}</h2>
              <p className="text-muted-foreground mt-2 max-w-2xl text-sm">{t("unavailableBody")}</p>
            </section>
          )}
        </div>
      </SkeletonReveal>

      <NewPermissionRoleDialog
        open={roleDialogOpen}
        onOpenChange={setRoleDialogOpen}
        roles={draft.roles}
        onCreate={workspace.createRole}
      />
      <NewPermissionTrackDialog
        open={trackDialogOpen}
        onOpenChange={setTrackDialogOpen}
        roles={draft.roles}
        onCreate={workspace.createTrack}
      />
      <PermissionRoleRetirementDialog
        open={!!retirement.pendingRetirement}
        role={retirement.pendingRetirement?.role ?? null}
        roles={draft.roles}
        impact={retirement.pendingRetirement}
        pending={retirement.retirePending}
        onOpenChange={(open) => {
          if (!open) retirement.clearPendingRetirement();
        }}
        onConfirm={retirement.confirmRetirement}
      />
    </ImmersivePage>
  );

  async function importFromLuckPerms() {
    try {
      await decide.mutateAsync({ serverId, decision: "accepted" });
      await startImport.mutateAsync({ serverId });
    } catch {
      toast.error(t("importFailed"));
      return;
    }
    setDirty(false);
    setSection("roles");
  }
}

function PermissionsSkeleton() {
  return (
    <div className="flex flex-col gap-5 [&_[data-slot=skeleton]]:animate-none">
      <div className="flex items-start gap-3 px-1">
        <Skeleton className="size-10 rounded-[14px]" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-40" />
        </div>
      </div>
      <Skeleton className="h-11 w-96 max-w-full rounded-full" />
      <div className="grid gap-4 lg:grid-cols-[minmax(20rem,0.62fr)_minmax(0,1fr)]">
        <Skeleton className="h-[640px] rounded-lg" />
        <Skeleton className="h-[640px] rounded-[28px]" />
      </div>
    </div>
  );
}
