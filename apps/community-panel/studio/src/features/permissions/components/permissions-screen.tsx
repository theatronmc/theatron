"use client";

import { ImmersivePage } from "@/components/layouts/immersive-page";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  PermissionDraft,
  PermissionNodePresentation,
  PermissionPresetView,
  PermissionRole,
} from "@apeyron-engineering/shared-types";
import { GitBranch, Layers3, Plus, RefreshCw, Shield } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  NewPermissionRoleDialog,
  NewPermissionTrackDialog,
  type NewRoleFormValue,
  type NewTrackFormValue,
} from "@/features/permissions/components/permission-create-dialogs";
import {
  addPermissionRole,
  applyPermissionPreset,
  createPermissionRole,
  createPermissionTrack,
  deletePermissionRole,
  initialPermissionRoleId,
  initialPermissionTrackId,
} from "@/features/permissions/utils/permission-draft-model";
import { PermissionOperations } from "@/features/permissions/components/permission-operations";
import {
  PermissionPresetsError,
  PermissionPresetsPanel,
} from "@/features/permissions/components/permission-presets-panel";
import { PermissionProviderHeader } from "@/features/permissions/components/permission-provider-panels";
import { PermissionRoleEditor } from "@/features/permissions/components/permission-role-editor";
import { PermissionRoleList } from "@/features/permissions/components/permission-role-list";
import { PermissionRoleRetirementDialog } from "@/features/permissions/components/permission-retirement-dialog";
import { PermissionTracksPanel } from "@/features/permissions/components/permission-tracks-panel";
import { normalizePermissionNode } from "@/features/permissions/utils/permission-presentation-model";
import { countPermissionDraftChanges } from "@/features/permissions/utils/permission-draft-changes";
import { useServerSave } from "@/components/navigation/server-save-guard";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissionAction } from "@/features/permissions/api/permission-action";
import { usePermissionCatalog, useCuratedPermissionCatalog, usePermissionPresets } from "@/features/permissions/api/permission-catalog";
import { usePermissionRetirementImpact, useRetirePermissionRole } from "@/features/permissions/api/permission-retirement";
import { useResolvePermissionConflict, useSaveServerPermissions } from "@/features/permissions/api/permission-draft";
import { useServerPermissions } from "@/api/server-permissions";
import { useDebouncedValue } from "@/hooks/debounce";

type WorkspaceSection = "roles" | "tracks" | "presets" | "reconciliation";

interface PendingRetirement {
  role: PermissionRole;
  players: number;
  childRoles: number;
  tracks: number;
}

export function PermissionsScreen({ serverId }: { serverId: string }) {
  const t = useTranslations("ServerPermissionsPage");
  const query = useServerPermissions(serverId);
  const save = useSaveServerPermissions();
  const enable = usePermissionAction("enable");
  const disable = usePermissionAction("disable");
  const decide = usePermissionAction("import-decision");
  const startImport = usePermissionAction("import");
  const refresh = usePermissionAction("refresh");
  const repair = usePermissionAction("repair");
  const resolveConflict = useResolvePermissionConflict();
  const retire = useRetirePermissionRole();
  const retirementImpact = usePermissionRetirementImpact();
  const [draft, setDraft] = useState<PermissionDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [section, setSection] = useState<WorkspaceSection>("roles");
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogBrowserOpen, setCatalogBrowserOpen] = useState(false);
  const [selectedPermissionPresentations, setSelectedPermissionPresentations] =
    useState<PermissionNodePresentation[]>([]);
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [trackDialogOpen, setTrackDialogOpen] = useState(false);
  const [pendingRetirement, setPendingRetirement] =
    useState<PendingRetirement | null>(null);
  const catalogQuery = useDebouncedValue(catalogSearch.trim(), 275);
  const catalogRevision = query.data?.catalogRevision ?? null;
  const catalog = usePermissionCatalog(serverId, catalogQuery, catalogRevision);
  const curatedCatalog = useCuratedPermissionCatalog(
    serverId,
    catalogRevision,
    { enabled: catalogBrowserOpen },
  );
  const presets = usePermissionPresets(serverId);
  const state = query.data;

  useEffect(() => {
    if (!state || dirty) return;
    const nextDraft = structuredClone(state.draft);
    setDraft(nextDraft);
    setSelectedPermissionPresentations([]);
    setSelectedRoleId((current) =>
      nextDraft.roles.some((role) => role.id === current)
        ? current
        : initialPermissionRoleId(nextDraft),
    );
    setSelectedTrackId((current) =>
      initialPermissionTrackId(nextDraft, current),
    );
  }, [state, dirty]);

  useEffect(() => {
    setSelectedPermissionPresentations([]);
  }, [serverId]);

  useEffect(() => {
    if (!state?.enabled) return;
    const providerCompatible =
      state.provider.state === "operator_compatible" ||
      state.provider.state === "provisioned_compatible";
    if (
      !providerCompatible ||
      (state.provider.state === "operator_compatible" &&
        state.importDecision === "unanswered")
    ) {
      setSection("reconciliation");
    }
  }, [state?.enabled, state?.importDecision, state?.provider.state]);

  useEffect(() => {
    if (state?.operation?.status === "completed") void presets.refetch();
  }, [presets.refetch, state?.operation?.status]);

  const persist = useCallback(async () => {
    if (!state || !draft) return;
    await save.mutateAsync({
      serverId,
      expectedLockVersion: state.lockVersion,
      draft,
    });
    setSelectedPermissionPresentations([]);
    setDirty(false);
  }, [draft, save, serverId, state]);

  const reloadAfterConflict = useCallback(async () => {
    const result = await query.refetch();
    if (result.data) {
      const nextDraft = structuredClone(result.data.draft);
      setDraft(nextDraft);
      setSelectedRoleId(initialPermissionRoleId(nextDraft));
      setSelectedTrackId(initialPermissionTrackId(nextDraft));
      setSelectedPermissionPresentations([]);
    }
    setDirty(false);
  }, [query]);

  const changeCount = useMemo(
    () => (state && draft ? countPermissionDraftChanges(state.draft, draft) : 0),
    [state, draft],
  );

  // Back to what the server holds: the draft effect refills from `state.draft` once `dirty` clears.
  const revertDraft = useCallback(() => {
    if (!state) return;
    const savedDraft = structuredClone(state.draft);
    setDraft(savedDraft);
    setSelectedRoleId(initialPermissionRoleId(savedDraft));
    setSelectedTrackId(initialPermissionTrackId(savedDraft));
    setSelectedPermissionPresentations([]);
    setDirty(false);
  }, [state]);

  useServerSave({
    dirty,
    changeCount,
    publicationScope: "permissions",
    saving: save.isPending,
    canSave: !!draft,
    onSave: persist,
    onRevert: revertDraft,
    onConflictReload: reloadAfterConflict,
  });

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
    state.provider.state === "operator_compatible" ||
    state.provider.state === "provisioned_compatible";
  const busy =
    save.isPending ||
    enable.isPending ||
    disable.isPending ||
    decide.isPending ||
    startImport.isPending ||
    refresh.isPending ||
    repair.isPending ||
    resolveConflict.isPending ||
    retire.isPending ||
    retirementImpact.isPending;
  const selectedRole =
    draft.roles.find((role) => role.id === selectedRoleId) ?? null;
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
          draftChanges={dirty ? changeCount : 0}
          onEnable={() => enable.mutate({ serverId })}
          onDisable={() => disable.mutate({ serverId })}
        />

        {state.enabled ? (
          <Tabs
            value={section}
            onValueChange={(value) => setSection(value as WorkspaceSection)}
          >
            <div className="flex flex-wrap items-center justify-between gap-4 px-1 pb-5">
              <TabsList
                aria-label={t("sectionsLabel")}
                className="max-w-full overflow-x-auto"
              >
                <TabsTrigger
                  value="roles"
                  disabled={!compatible}
                >
                  <Shield /> {t("roles")}
                </TabsTrigger>
                <TabsTrigger
                  value="tracks"
                  disabled={!compatible}
                >
                  <GitBranch /> {t("tracks")}
                </TabsTrigger>
                <TabsTrigger
                  value="presets"
                  disabled={!compatible}
                >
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
              <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(20rem,0.62fr)_minmax(0,1fr)]">
                <PermissionRoleList
                  roles={draft.roles}
                  defaultRoleId={draft.defaultRoleId}
                  selectedRoleId={selectedRoleId}
                  onSelect={(roleId) => {
                    setSelectedRoleId(roleId);
                    setCatalogBrowserOpen(false);
                    setCatalogSearch("");
                  }}
                  onCreate={() => setRoleDialogOpen(true)}
                />
                {selectedRole ? (
                  <CrossFade contentKey={selectedRole.id} className="min-w-0">
                  <PermissionRoleEditor
                    role={selectedRole}
                    roles={draft.roles}
                    defaultRoleId={draft.defaultRoleId}
                    curatedCatalogItems={curatedCatalog.data?.items ?? []}
                    catalogItems={catalog.data?.items ?? []}
                    presentationOverlay={{
                      authoritative: state.permissionPresentations,
                      transient: selectedPermissionPresentations,
                      onSelect: (presentation) =>
                        setSelectedPermissionPresentations((current) => [
                          ...current.filter(
                            (candidate) =>
                              normalizePermissionNode(candidate.node) !==
                              normalizePermissionNode(presentation.node),
                          ),
                          presentation,
                        ]),
                    }}
                    catalogSearch={catalogSearch}
                    catalogOpen={catalogBrowserOpen}
                    catalogPending={
                      catalogSearch.trim().length > 0
                        ? catalogSearch.trim() !== catalogQuery ||
                          catalog.isFetching
                        : curatedCatalog.isFetching
                    }
                    catalogError={
                      catalogSearch.trim().length > 0
                        ? catalog.isError
                        : curatedCatalog.isError
                    }
                    onCatalogOpenChange={(open) => {
                      setCatalogBrowserOpen(open);
                      if (!open) setCatalogSearch("");
                    }}
                    onCatalogRetry={() => {
                      if (catalogSearch.trim()) void catalog.refetch();
                      else void curatedCatalog.refetch();
                    }}
                    onCatalogSearchChange={setCatalogSearch}
                    onChange={updateRole}
                    onDefaultChange={(selected) =>
                      editDraft({
                        ...draft,
                        defaultRoleId: selected ? selectedRole.id : null,
                      })
                    }
                    onDelete={() => deleteRole(selectedRole)}
                    onRetire={() => void prepareRetirement(selectedRole)}
                    disposable={!state.lockedRoleIds.includes(selectedRole.id)}
                    retirementDisabled={busy || dirty}
                  />
                  </CrossFade>
                ) : (
                  <section className="bg-surface flex h-[640px] flex-col items-center justify-center gap-4 rounded-[28px] p-8 text-center">
                    <Shield className="text-muted-foreground size-8 opacity-60" />
                    <div className="space-y-1">
                      <h3 className="font-medium">
                        {draft.roles.length === 0
                          ? t("noRoles")
                          : t("noRoleSelected")}
                      </h3>
                      <p className="text-muted-foreground max-w-sm text-sm">
                        {draft.roles.length === 0
                          ? t("noRolesHint")
                          : t("noRoleSelectedHint")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      className="px-8"
                      onClick={() => setRoleDialogOpen(true)}
                    >
                      <Plus /> {t("newRole")}
                    </Button>
                  </section>
                )}
              </div>
            </TabsContent>

            <TabsContent value="tracks" className="mt-0">
              <PermissionTracksPanel
                roles={draft.roles}
                tracks={draft.tracks}
                selectedTrackId={selectedTrackId}
                onSelect={setSelectedTrackId}
                onChange={(tracks) => editDraft({ ...draft, tracks })}
                onCreate={() => setTrackDialogOpen(true)}
                onDelete={deleteTrack}
              />
            </TabsContent>

            <TabsContent value="presets" className="mt-0">
              <SkeletonReveal loading={presets.isPending} skeleton={<Skeleton className="h-64 rounded-[28px]" />}>
                {presets.isError ? (
                  <PermissionPresetsError
                    onRetry={() => void presets.refetch()}
                  />
                ) : presets.data ? (
                  <PermissionPresetsPanel
                    catalogue={presets.data}
                    onApply={applyPreset}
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
                onDeclineImport={() =>
                  decide.mutate({ serverId, decision: "declined" })
                }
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
            <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
              {t("unavailableBody")}
            </p>
          </section>
        )}
      </div>
      </SkeletonReveal>

      <NewPermissionRoleDialog
        open={roleDialogOpen}
        onOpenChange={setRoleDialogOpen}
        roles={draft.roles}
        onCreate={createRole}
      />
      <NewPermissionTrackDialog
        open={trackDialogOpen}
        onOpenChange={setTrackDialogOpen}
        roles={draft.roles}
        onCreate={createTrack}
      />
      <PermissionRoleRetirementDialog
        open={!!pendingRetirement}
        role={pendingRetirement?.role ?? null}
        roles={draft.roles}
        impact={pendingRetirement}
        pending={retire.isPending}
        onOpenChange={(open) => {
          if (!open) setPendingRetirement(null);
        }}
        onConfirm={confirmRetirement}
      />
    </ImmersivePage>
  );

  function editDraft(next: PermissionDraft) {
    setDraft(next);
    setDirty(true);
  }

  function updateRole(nextRole: PermissionRole) {
    editDraft({
      ...draft!,
      roles: draft!.roles.map((role) =>
        role.id === nextRole.id ? nextRole : role,
      ),
    });
  }

  function createRole(value: NewRoleFormValue) {
    const role = createPermissionRole({
      id: crypto.randomUUID(),
      displayName: value.displayName.trim(),
      existingProviderKeys: draft!.roles.map(
        (candidate) => candidate.providerKey,
      ),
      weight: value.weight === "" ? null : Number(value.weight),
      parentRoleId: value.parentRoleId || null,
    });
    editDraft(addPermissionRole(draft!, role, value.makeDefault));
    setSelectedRoleId(role.id);
    setSection("roles");
  }

  function createTrack(value: NewTrackFormValue) {
    const track = {
      ...createPermissionTrack({
        id: crypto.randomUUID(),
        displayName: value.displayName.trim(),
        existingProviderKeys: draft!.tracks.map(
          (candidate) => candidate.providerKey,
        ),
      }),
      roleIds: value.roleIds,
    };
    editDraft({ ...draft!, tracks: [...draft!.tracks, track] });
    setSelectedTrackId(track.id);
    setSection("tracks");
  }

  function deleteTrack(track: PermissionDraft["tracks"][number]) {
    const index = draft!.tracks.findIndex(
      (candidate) => candidate.id === track.id,
    );
    const tracks = draft!.tracks.filter(
      (candidate) => candidate.id !== track.id,
    );
    editDraft({ ...draft!, tracks });
    setSelectedTrackId(tracks[index]?.id ?? tracks[index - 1]?.id ?? null);
  }

  function deleteRole(role: PermissionRole) {
    const index = draft!.roles.findIndex(
      (candidate) => candidate.id === role.id,
    );
    const next = deletePermissionRole(draft!, role.id);
    editDraft(next);
    setSelectedRoleId(
      next.roles[index]?.id ?? next.roles[index - 1]?.id ?? null,
    );
    setSelectedTrackId((current) => initialPermissionTrackId(next, current));
  }

  function applyPreset(preset: PermissionPresetView) {
    try {
      const applied = applyPermissionPreset(draft!, preset);
      editDraft(applied.draft);
      setSelectedRoleId(applied.roleIdsByKey.helper ?? null);
      setSelectedTrackId((current) =>
        initialPermissionTrackId(applied.draft, current),
      );
      setSection("roles");
    } catch {
      toast.error(t("presetFailed"));
    }
  }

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

  async function prepareRetirement(role: PermissionRole) {
    try {
      const impact = await retirementImpact.mutateAsync({
        serverId,
        roleId: role.id,
      });
      setPendingRetirement({
        role,
        players: impact.players,
        childRoles: impact.childRoles.length,
        tracks: impact.tracks.length,
      });
    } catch {
      toast.error(t("impactFailed"));
    }
  }

  async function confirmRetirement(replacementRoleId: string | null) {
    if (!pendingRetirement) return;
    await retire.mutateAsync({
      serverId,
      roleId: pendingRetirement.role.id,
      expectedLockVersion: state!.lockVersion,
      replacementRoleId,
      remove: !replacementRoleId,
    });
    setDirty(false);
    setSelectedRoleId((current) =>
      current === pendingRetirement.role.id ? null : current,
    );
    toast.success(t("retirementAdded"));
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
