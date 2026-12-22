import type { ReactNode } from "react";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";
import { VariableInspector } from "@/features/studio-flow/components/flow/variables/variable-inspector";
import { newVariableDraft } from "@/features/studio-flow/components/flow/variables/variable-draft";

export function FlowVariablesInspectorPanel({
  props,
  state,
}: Readonly<{
  props: FlowVariablesWorkspaceProps;
  state: FlowVariablesState;
}>) {
  const {
    serverId,
    selectedVariableId = null,
    detail = null,
    detailLoading = false,
    detailError = null,
    onCloseInspector,
    onReloadDetail,
    stateReset,
  } = props;
  const {
    t,
    busy,
    dirty,
    setCreating,
    setEditing,
    setResetError,
    setResetTarget,
    setResetOpen,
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
  } = state;
  let panel: ReactNode = null;
  if (creating) {
    panel = (
      <VariableInspector
        serverId={serverId}
        title={t("inspector.newTitle")}
        draft={createDraft}
        creating
        busy={busy}
        onDraftChange={setCreateDraft}
        onSave={() => void createVariable()}
        onCancel={() =>
          requestTransition(() => {
            setCreating(false);
            setCreateDraft(newVariableDraft());
          })
        }
        onClose={() =>
          requestTransition(() => {
            setCreating(false);
            setCreateDraft(newVariableDraft());
          })
        }
      />
    );
  } else if (selectedVariableId) {
    panel = (
      <VariableInspector
        serverId={serverId}
        title={selectedVariable?.label ?? t("inspector.fallbackTitle")}
        variable={selectedVariable}
        detail={detail}
        draft={editing && draft ? draft : null}
        busy={busy}
        detailLoading={detailLoading}
        detailError={detailError}
        onDraftChange={(next) => {
          if (editing) setDraft(next);
        }}
        dirty={dirty}
        onSave={editing && draft ? saveDraft : undefined}
        onClose={() => {
          requestTransition(() => {
            setEditing(null);
            setDraft(null);
            onCloseInspector?.();
          });
        }}
        onDelete={() => {
          if (detail) requestDelete(detail);
        }}
        onResetState={
          stateReset && selectedVariable?.kind === "variable"
            ? () => {
                setResetError(null);
                setResetTarget({
                  key: selectedVariable.key,
                  label: selectedVariable.label,
                });
                setResetOpen(true);
              }
            : undefined
        }
        resetStateUnavailableReason={stateReset?.unavailableReason ?? null}
        onReloadDetail={onReloadDetail}
      />
    );
  }
  return (
    <InspectorReveal
      open={creating || Boolean(selectedVariableId)}
      contentKey={creating ? "new" : selectedVariableId}
      className="absolute inset-y-0 right-0 z-20 md:relative"
    >
      {panel}
    </InspectorReveal>
  );
}
