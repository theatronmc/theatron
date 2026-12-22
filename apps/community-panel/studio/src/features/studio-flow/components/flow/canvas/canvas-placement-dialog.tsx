"use client";

import { useTranslations } from "next-intl";
import { applyPageNodeCommands, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NpcPlacementForm } from "@/features/studio-flow/components/flow/npc-placement-form";

interface CanvasPlacementDialogProps {
  subjectNodeId: string | null;
  serverId?: string;
  page: FlowPageBody;
  onChange: (page: FlowPageBody) => boolean;
  onClose: () => void;
}

export function CanvasPlacementDialog({
  subjectNodeId,
  serverId,
  page,
  onChange,
  onClose,
}: Readonly<CanvasPlacementDialogProps>) {
  const t = useTranslations("FlowCanvas");

  return (
    <Dialog
      open={subjectNodeId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("newPlacement")}</DialogTitle>
        </DialogHeader>
        {subjectNodeId ? (
          <NpcPlacementForm
            serverId={serverId}
            page={page}
            subjectNodeId={subjectNodeId}
            onCancel={onClose}
            onApply={(commands) => {
              const accepted = onChange(applyPageNodeCommands(page, commands) as FlowPageBody);
              if (accepted) onClose();
              return accepted;
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
