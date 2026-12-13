"use client";

import { useTranslations } from "next-intl";
import { TextSwap } from "@apeyron-engineering/shared-components/motion";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

/**
 * Save and discard controls for a page with staged edits. The bar is visible while edits
 * differ from the saved data or a save is in progress.
 *
 * Pass `dirty` when the screen can detect edits without counting them. `sticky` pins the bar
 * to the bottom of its scroll container. Server workspaces position it with `ServerActionBar`.
 */
export function ActionBar({
  count,
  dirty,
  saving = false,
  saveDisabled = false,
  saveLabel,
  discardLabel,
  onSave,
  onDiscard,
  sticky = false,
  className,
}: {
  /** Number of staged changes. Absent (or 0) while `dirty` is set means "some, uncounted". */
  count?: number;
  /** Whether anything is staged. Defaults to `count > 0`; pass it when the page knows better than its count. */
  dirty?: boolean;
  saving?: boolean;
  /** Holds Save for a reason other than being clean (a field is invalid). */
  saveDisabled?: boolean;
  /** Defaults to "Save"; use "Publish" where the commit publishes. */
  saveLabel?: string;
  discardLabel?: string;
  onSave: () => void;
  /** Without it the bar offers no Discard. */
  onDiscard?: () => void;
  sticky?: boolean;
  className?: string;
}) {
  const t = useTranslations("UiActionBar");
  const isDirty = dirty ?? (count !== undefined && count > 0);
  if (!isDirty && !saving) return null;

  const changes = count !== undefined && count > 0 ? count : undefined;
  const state = saving ? "saving" : "dirty";
  const summary = saving
    ? t("saving")
    : changes === undefined ? t("unknownCount") : t("count", { count: changes });

  const bar = (
    <div
      role="group"
      aria-label={t("label")}
      data-slot="action-bar"
      data-state={state}
      className={cn(
        "glass pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-md p-2 pl-4 sm:rounded-full",
        className,
      )}
    >
      <span
        aria-live="polite"
        data-slot="action-bar-summary"
        className="text-label text-foreground"
      >
        {/* Keyed by state: the line swaps when the state does, a ticking count just updates. */}
        <TextSwap
          swapKey={state}
          value={summary}
        />
      </span>
      <div className="flex items-center gap-1">
        {onDiscard ? (
          <Button type="button" variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>
            {discardLabel ?? t("discard")}
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onSave} disabled={saving || saveDisabled} loading={saving}>
          {saveLabel ?? t("save")}
        </Button>
      </div>
    </div>
  );

  if (!sticky) return bar;
  return <div className="pointer-events-none sticky bottom-6 z-30 flex justify-center px-4">{bar}</div>;
}
