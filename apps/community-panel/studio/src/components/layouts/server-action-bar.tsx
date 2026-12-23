"use client";

import { useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Save } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ActionBar } from "@/components/ui/action-bar";
import { Button } from "@/components/ui/button";
import { SaveStatus, type SaveStatusState } from "@/components/ui/save-status";
import {
  ServerSaveGuardContext,
  type ActionBarT,
  type ServerSaveGuardValue,
  type SaveState,
} from "@/components/navigation/server-save-guard";
import { useHasUnpublishedChanges } from "@/hooks/use-server-publication-state";
import { publicationScopesOf } from "@/lib/server-publication-state";
import { canonicalPublishPath } from "@/lib/studio-route-contract";

export function UnsupportedHistoryGuardNotice() {
  const t = useTranslations("ServerActionBar");
  return (
    <p role="alert" className="p-6 text-sm">
      {t("unsupportedHistory")}
    </p>
  );
}

function useSavedNotPublished(serverId: string | undefined, ctx: ServerSaveGuardValue | null): boolean {
  const save = ctx?.save ?? null;
  const reviewed = useHasUnpublishedChanges(serverId, save?.publicationScope);
  const justSaved = publicationScopesOf(save?.publicationScope).some((area) => ctx?.savedAwaitingReview.includes(area));
  return !!serverId && (reviewed || justSaved);
}

export function InlineServerSaveButton({ serverId }: Readonly<{ serverId?: string }>) {
  const t = useTranslations("ServerActionBar");
  const ctx = useContext(ServerSaveGuardContext);
  const save = ctx?.save ?? null;
  const unpublished = useSavedNotPublished(serverId, ctx);
  if (!save) return null;
  if (!save.dirty && !save.saving) {
    return unpublished && serverId ? (
      <SaveStatus
        status="saved-unpublished"
        publishHref={canonicalPublishPath(serverId)}
        className="hidden shrink-0 lg:inline-flex"
      />
    ) : null;
  }

  return (
    <Button
      className="hidden shrink-0 lg:inline-flex"
      onClick={() => void ctx?.runSave()}
      disabled={save.saving || !save.dirty || save.canSave === false}
    >
      <Save />
      {save.saving ? t("saving") : t("saveChanges")}
    </Button>
  );
}

function saveStatusOf(
  save: { saving: boolean; dirty: boolean },
  saveFailed: boolean,
  unpublished: boolean,
): SaveStatusState {
  if (save.saving) return "saving";
  if (save.dirty) return saveFailed ? "error" : "unsaved";
  return unpublished ? "saved-unpublished" : "saved";
}

export function ServerSaveStatus({
  serverId,
  compact,
  className,
}: Readonly<{ serverId: string; compact?: boolean; className?: string }>) {
  const ctx = useContext(ServerSaveGuardContext);
  const save = ctx?.save ?? null;
  const unpublished = useSavedNotPublished(serverId, ctx);
  if (!ctx || !save) return null;
  const status = saveStatusOf(save, ctx.saveFailed, unpublished);
  return (
    <SaveStatus
      status={status}
      publishHref={canonicalPublishPath(serverId)}
      compact={compact}
      className={className}
      onRetry={status === "error" && save.canSave !== false ? () => void ctx.runSave() : undefined}
    />
  );
}

export function ServerActionBar() {
  const t = useTranslations("ServerActionBar");
  const ctx = useContext(ServerSaveGuardContext);
  const save = ctx?.save ?? null;
  const placement = ctx?.placement ?? "bottom";
  const atTop = placement === "top";

  // Portaled to the body: an ancestor with a `transform` (the route `animate-rise-in` template)
  // turns `position: fixed` into "fixed to that box", which parked the bar mid-page on a short
  // screen. Rendering into the body escapes every such ancestor. Mount-gated for SSR.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const visible = !!save && (save.dirty || save.saving);
  const inlineHidden = placement === "inline" ? "lg:hidden" : "";

  if (!mounted) return null;

  return createPortal(
    <MotionConfig reducedMotion="user">
      <div
        className={
          atTop
            ? "pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4"
            : `pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 lg:bottom-6 ${inlineHidden}`
        }
      >
        <AnimatePresence>
          {visible && save && (
            <motion.div
              layout
              initial={{ opacity: 0, y: atTop ? -24 : 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: atTop ? -24 : 24 }}
              transition={{ type: "spring", stiffness: 400, damping: 32 }}
              className="pointer-events-auto"
            >
              <ActionBar
                count={save.changeCount}
                dirty={save.dirty}
                saving={save.saving}
                saveDisabled={save.canSave === false}
                saveLabel={t("saveChanges")}
                onSave={() => void ctx?.runSave()}
                onDiscard={save.onRevert ? () => void revert(save, t) : undefined}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>,
    document.body,
  );
}

async function revert(state: SaveState, t: ActionBarT): Promise<void> {
  try {
    await state.onRevert?.();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("discardFailed"));
  }
}
