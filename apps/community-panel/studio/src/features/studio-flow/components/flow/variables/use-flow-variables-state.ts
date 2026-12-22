import type { CompositionComponentDetail, FlowVariableSummary } from "@apeyron-engineering/shared-types";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useServerNavigationGuard, useServerSave } from "@/components/navigation/server-save-guard";
import { ApiError } from "@/lib/api-transport";
import { buildPendingStoryResource } from "@/features/studio-flow/components/story/story-node-state-creator";
import type { VariableStateResetTarget } from "@/features/studio-flow/components/flow/variables/variable-state-reset";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import {
  type VariableDraft,
  newVariableDraft,
  draftChanged,
  variableDraft,
  validateVariableDraft,
  hasVariableErrors,
} from "@/features/studio-flow/components/flow/variables/variable-draft";
import { variableToStoryResource } from "@/features/studio-flow/components/flow/variables/variable-model";
import { errorMessage } from "@/lib/error-message";
import { useLatestCallback } from "@/hooks/use-latest-callback";

function useReloadDraftWhenStoredVariableChanges(
  { selectedVariableId, detail }: { selectedVariableId: string | null; detail: CompositionComponentDetail | null },
  reload: () => void,
) {
  const reloadFromStored = useLatestCallback(reload);
  useEffect(() => {
    reloadFromStored();
  }, [detail?.id, detail?.lockVersion, selectedVariableId, reloadFromStored]);
}

export function useFlowVariablesState({
  projection,
  search,
  onSave,
  onCreate,
  selectedVariableId = null,
  detail = null,
  typeFilter = "",
  onReloadDetail,
}: FlowVariablesWorkspaceProps) {
  const t = useTranslations("FlowVariables");
  const [editing, setEditing] = useState<CompositionComponentDetail | null>(null);
  const [draft, setDraft] = useState<VariableDraft | null>(null);
  const [creating, setCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState<VariableDraft>(() => newVariableDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CompositionComponentDetail | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<VariableStateResetTarget>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const catalogItems = useMemo(
    () =>
      (Array.isArray(projection?.items) ? projection.items : []).filter(
        (item): item is { variable: FlowVariableSummary } => !!item?.variable && typeof item.variable.id === "string",
      ),
    [projection?.items],
  );
  const selectedItem = catalogItems.find((item) => item.variable.id === selectedVariableId);
  const selectedVariable = detail ?? selectedItem?.variable ?? null;
  const hasCatalogFilter = !!(search || typeFilter);
  const resources = useMemo(
    () => catalogItems.map(({ variable }) => variableToStoryResource(variable)),
    [catalogItems],
  );
  const dirty = creating || (!!editing && !!draft && draftChanged(editing, draft));
  const historyGuardSupported = useServerSave({
    publicationScope: "studio:quests",
    dirty,
    saving: busy,
    onSave: creating ? createVariable : saveDraft,
  });
  const { requestTransition } = useServerNavigationGuard();

  useReloadDraftWhenStoredVariableChanges({ selectedVariableId, detail }, () => {
    setError(null);
    setConflict(false);
    setCreating(false);
    if (!selectedVariableId || !detail || detail.id !== selectedVariableId) {
      setEditing(null);
      setDraft(null);
      return;
    }
    setEditing(detail);
    setDraft(variableDraft(detail));
  });

  async function saveDraft() {
    if (!editing || !draft || !draft.label.trim()) return;
    const validation = validateVariableDraft(draft, t);
    if (hasVariableErrors(validation)) {
      setError(null);
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const saved = await onSave(editing, {
        label: draft.label.trim(),
        body: draft.body,
        schemaVersion: editing.schemaVersion,
        expectedLockVersion: editing.lockVersion,
      });
      const next = saved ?? {
        ...editing,
        label: draft.label.trim(),
        body: draft.body,
      };
      setEditing(next);
      setDraft(variableDraft(next));
    } catch (cause) {
      setError(variableErrorMessage(cause, t("errors.saveFailed")));
      setConflict(cause instanceof ApiError && cause.status === 409);
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  async function createVariable() {
    const validation = validateVariableDraft(createDraft, t);
    if (hasVariableErrors(validation)) {
      setError(null);
      return;
    }
    const pending = buildPendingStoryResource(
      createDraft.label,
      createDraft.body.type,
      createDraft.body.scope,
      resources,
    );
    const { publicAlias } = pending;
    if (createDraft.kind === "external-value" && !publicAlias) {
      setError(t("errors.createFailed"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        ...pending,
        kind: createDraft.kind === "external-value" ? "external" : "variable",
        body:
          createDraft.kind === "external-value" && publicAlias
            ? { ...createDraft.body, publicAlias }
            : createDraft.body,
      });
      setCreating(false);
      setCreateDraft(newVariableDraft());
    } catch (cause) {
      setError(variableErrorMessage(cause, t("errors.createFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function mutate(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(variableErrorMessage(cause, t("errors.changeFailed")));
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  function requestDelete(variable: CompositionComponentDetail) {
    setDeleteTarget(variable);
  }

  function reloadSelectedVariable() {
    setError(null);
    setConflict(false);
    onReloadDetail?.();
  }

  return {
    t,
    busy,
    dirty,
    setCreating,
    setEditing,
    setError,
    setResetError,
    setResetTarget,
    setResetOpen,
    error,
    conflict,
    reloadSelectedVariable,
    catalogItems,
    hasCatalogFilter,
    creating,
    createDraft,
    setCreateDraft,
    createVariable,
    requestTransition,
    selectedVariable,
    editing,
    draft,
    setDraft,
    saveDraft,
    requestDelete,
    deleteTarget,
    setDeleteTarget,
    mutate,
    resetOpen,
    resetTarget,
    resetError,
    historyGuardSupported,
  };
}

export type FlowVariablesState = ReturnType<typeof useFlowVariablesState>;

function variableErrorMessage(cause: unknown, fallback: string): string {
  const details =
    cause instanceof ApiError
      ? (cause.details as {
          error?: {
            usages?: Array<{ pageLabel?: string; nodeLabel?: string }>;
          };
        })
      : undefined;
  const usage = details?.error?.usages
    ?.map((entry) => `${entry.pageLabel ?? ""} / ${entry.nodeLabel ?? ""}`)
    .join("; ");
  const suffix = usage ? `: ${usage}` : "";
  return `${errorMessage(cause, fallback)}${suffix}`;
}
