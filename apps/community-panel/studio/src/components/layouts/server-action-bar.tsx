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

/** Saved work of the registered unit that is not on the server yet: from the review, or just saved and awaiting it. */
function useSavedNotPublished(serverId: string | undefined, ctx: ServerSaveGuardValue | null): boolean {
  const save = ctx?.save ?? null;
  const reviewed = useHasUnpublishedChanges(serverId, save?.publicationScope);
  const justSaved = publicationScopesOf(save?.publicationScope).some((area) => ctx?.savedAwaitingReview.includes(area));
  return !!serverId && (reviewed || justSaved);
}

/**
 * Render the registered Save Unit inside an editor header while retaining the shared save pipeline.
 * The global action bar is the narrow-screen fallback for an `inline` placement. Pass `serverId`
 * to also show the publication status after saving.
 */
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

/**
 * The registered Save Unit as a `SaveStatus` chip, for an editor's header slot: Saved / Unsaved
 * changes / Saving… / Couldn't save + Retry, and "Saved · not on the server yet" + Review and publish
 * while the unit's scope holds Unpublished Changes. It reports the unit the open screen registered, so it
 * renders nothing outside a screen that called `useServerSave`.
 */
export function ServerSaveStatus({ serverId, className }: Readonly<{ serverId: string; className?: string }>) {
  const ctx = useContext(ServerSaveGuardContext);
  const save = ctx?.save ?? null;
  const unpublished = useSavedNotPublished(serverId, ctx);
  if (!ctx || !save) return null;
  const status = saveStatusOf(save, ctx.saveFailed, unpublished);
  return (
    <SaveStatus
      status={status}
      publishHref={canonicalPublishPath(serverId)}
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
            ? // clears the 48px EditorTopBar the immersive pages carry
              "pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4"
            : // `z-50` so the cluster sits ABOVE the mobile bottom nav (`z-40`) rather than being
              // painted over by it; `bottom-24` clears that nav on a phone, `lg:bottom-6` on desktop.
              `pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 lg:bottom-6 ${inlineHidden}`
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
