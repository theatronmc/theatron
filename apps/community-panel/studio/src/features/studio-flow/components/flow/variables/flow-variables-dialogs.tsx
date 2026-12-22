import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";
import { resetOneDescription } from "@/features/studio-flow/components/flow/variables/variable-draft";

export function FlowVariablesDialogs({
  props,
  state,
}: Readonly<{
  props: FlowVariablesWorkspaceProps;
  state: FlowVariablesState;
}>) {
  const { onDelete, onCloseInspector, stateReset } = props;
  const {
    t,
    setResetError,
    deleteTarget,
    setDeleteTarget,
    mutate,
    resetOpen,
    setResetOpen,
    resetTarget,
    resetError,
    selectedVariable,
  } = state;
  return (
    <>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? t("deleteDialog.title", { label: deleteTarget.label }) : t("deleteDialog.titleFallback")}
        description={t("deleteDialog.description")}
        confirmLabel={t("deleteDialog.confirm")}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await mutate(() => onDelete(deleteTarget));
          } catch {
            return;
          }
          setDeleteTarget(null);
          onCloseInspector?.();
        }}
      />
      {stateReset ? (
        <ConfirmDialog
          open={resetOpen}
          onOpenChange={setResetOpen}
          title={resetTarget ? t("resetDialog.titleOne", { label: resetTarget.label }) : t("resetDialog.titleAll")}
          description={
            <>
              {resetTarget
                ? resetOneDescription(selectedVariable, resetTarget.key, t)
                : t("resetDialog.descriptionAll")}
              {resetError ? (
                <span role="alert" className="text-destructive-text mt-2 block">
                  {resetError}
                </span>
              ) : null}
            </>
          }
          confirmLabel={resetTarget ? t("resetDialog.confirmOne") : t("resetStateAll")}
          onConfirm={async () => {
            setResetError(null);
            const outcome = await stateReset.onReset(resetTarget);
            if (!outcome.ok) {
              setResetError(outcome.message);
              return false;
            }
            setResetOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
