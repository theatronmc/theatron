"use client";

import type {
  PermissionDraft,
  PermissionNodePresentation,
  PermissionPresetView,
  PermissionRole,
} from "@apeyron-engineering/shared-types";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { useServerPermissions } from "@/api/server-permissions";
import { useServerSave } from "@/components/navigation/server-save-guard";
import { useSaveServerPermissions } from "@/features/permissions/api/permission-draft";
import type { NewRoleFormValue, NewTrackFormValue } from "@/features/permissions/components/permission-create-dialogs";
import type { PermissionWorkspaceSection } from "@/features/permissions/types/permission-workspace";
import { countPermissionDraftChanges } from "@/features/permissions/utils/permission-draft-changes";
import {
  addPermissionRole,
  applyPermissionPreset,
  createPermissionRole,
  createPermissionTrack,
  deletePermissionRole,
  initialPermissionRoleId,
  initialPermissionTrackId,
} from "@/features/permissions/utils/permission-draft-model";
import { normalizePermissionNode } from "@/features/permissions/utils/permission-presentation-model";

export function usePermissionDraftWorkspace(
  serverId: string,
  query: ReturnType<typeof useServerPermissions>,
  setSection: (section: PermissionWorkspaceSection) => void,
) {
  const t = useTranslations("ServerPermissionsPage");
  const save = useSaveServerPermissions();
  const state = query.data;
  const [draft, setDraft] = useState<PermissionDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [selectedPermissionPresentations, setSelectedPermissionPresentations] = useState<PermissionNodePresentation[]>(
    [],
  );

  useEffect(() => {
    if (!state || dirty) return;
    const nextDraft = structuredClone(state.draft);
    setDraft(nextDraft);
    setSelectedPermissionPresentations([]);
    setSelectedRoleId((current) =>
      nextDraft.roles.some((role) => role.id === current) ? current : initialPermissionRoleId(nextDraft),
    );
    setSelectedTrackId((current) => initialPermissionTrackId(nextDraft, current));
  }, [state, dirty]);

  useEffect(() => {
    setSelectedPermissionPresentations([]);
  }, [serverId]);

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

  function editDraft(next: PermissionDraft) {
    setDraft(next);
    setDirty(true);
  }

  function selectPresentation(presentation: PermissionNodePresentation) {
    setSelectedPermissionPresentations((current) => [
      ...current.filter(
        (candidate) => normalizePermissionNode(candidate.node) !== normalizePermissionNode(presentation.node),
      ),
      presentation,
    ]);
  }

  function updateRole(nextRole: PermissionRole) {
    if (!draft) return;
    editDraft({
      ...draft,
      roles: draft.roles.map((role) => (role.id === nextRole.id ? nextRole : role)),
    });
  }

  function setDefaultRole(defaultRoleId: string | null) {
    if (!draft) return;
    editDraft({ ...draft, defaultRoleId });
  }

  function createRole(value: NewRoleFormValue) {
    if (!draft) return;
    const role = createPermissionRole({
      id: crypto.randomUUID(),
      displayName: value.displayName.trim(),
      existingProviderKeys: draft.roles.map((candidate) => candidate.providerKey),
      weight: value.weight === "" ? null : Number(value.weight),
      parentRoleId: value.parentRoleId || null,
    });
    editDraft(addPermissionRole(draft, role, value.makeDefault));
    setSelectedRoleId(role.id);
    setSection("roles");
  }

  function createTrack(value: NewTrackFormValue) {
    if (!draft) return;
    const track = {
      ...createPermissionTrack({
        id: crypto.randomUUID(),
        displayName: value.displayName.trim(),
        existingProviderKeys: draft.tracks.map((candidate) => candidate.providerKey),
      }),
      roleIds: value.roleIds,
    };
    editDraft({ ...draft, tracks: [...draft.tracks, track] });
    setSelectedTrackId(track.id);
    setSection("tracks");
  }

  function deleteTrack(track: PermissionDraft["tracks"][number]) {
    if (!draft) return;
    const index = draft.tracks.findIndex((candidate) => candidate.id === track.id);
    const tracks = draft.tracks.filter((candidate) => candidate.id !== track.id);
    editDraft({ ...draft, tracks });
    setSelectedTrackId(tracks[index]?.id ?? tracks[index - 1]?.id ?? null);
  }

  function deleteRole(role: PermissionRole) {
    if (!draft) return;
    const index = draft.roles.findIndex((candidate) => candidate.id === role.id);
    const next = deletePermissionRole(draft, role.id);
    editDraft(next);
    setSelectedRoleId(next.roles[index]?.id ?? next.roles[index - 1]?.id ?? null);
    setSelectedTrackId((current) => initialPermissionTrackId(next, current));
  }

  function applyPreset(preset: PermissionPresetView) {
    if (!draft) return;
    try {
      const applied = applyPermissionPreset(draft, preset);
      editDraft(applied.draft);
      setSelectedRoleId(applied.roleIdsByKey.helper ?? null);
      setSelectedTrackId((current) => initialPermissionTrackId(applied.draft, current));
      setSection("roles");
    } catch {
      toast.error(t("presetFailed"));
    }
  }

  return {
    draft,
    dirty,
    setDirty,
    saving: save.isPending,
    changeCount,
    selectedRoleId,
    setSelectedRoleId,
    selectedTrackId,
    setSelectedTrackId,
    selectedPermissionPresentations,
    selectPresentation,
    editDraft,
    updateRole,
    setDefaultRole,
    createRole,
    createTrack,
    deleteTrack,
    deleteRole,
    applyPreset,
  };
}
