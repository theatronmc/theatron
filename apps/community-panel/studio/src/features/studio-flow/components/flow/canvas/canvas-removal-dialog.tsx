"use client";

import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import type { PendingRemoval } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-removal";

interface CanvasRemovalDialogProps {
  pendingRemoval: PendingRemoval | null;
  onDismiss: () => void;
  onRemoveWithDialogues: () => void;
  onRemoveKeepingDialogues: () => void;
}

export function CanvasRemovalDialog({
  pendingRemoval,
  onDismiss,
  onRemoveWithDialogues,
  onRemoveKeepingDialogues,
}: Readonly<CanvasRemovalDialogProps>) {
  const t = useTranslations("FlowCanvas");
  const { kindLabel } = useFlowNodeText();
  const onlyDialogue = pendingRemoval?.dialogues.length === 1 ? pendingRemoval.dialogues[0] : undefined;

  return (
    <ConfirmDialog
      open={pendingRemoval !== null}
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
      title={
        onlyDialogue
          ? t("alsoDeleteOne", { name: String(onlyDialogue.config.label ?? t("dialogue")) })
          : t("alsoDeleteMany")
      }
      description={t("alsoDeleteDescription", { opener: kindLabel("action.conversation", "Open dialogue") })}
      confirmLabel={t("deleteDialogueToo")}
      onConfirm={onRemoveWithDialogues}
      alternateAction={{ label: t("keepDialogue"), onClick: onRemoveKeepingDialogues }}
    />
  );
}
