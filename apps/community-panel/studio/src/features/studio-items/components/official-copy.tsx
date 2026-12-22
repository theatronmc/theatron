"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Lock, ShieldCheck, X } from "lucide-react";
import type { OfficialCopyInfo } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { ignoreBrowserRefusal } from "@/lib/ignore-browser-refusal";

export function OfficialCopyBadge({ copy }: Readonly<{ copy: OfficialCopyInfo }>) {
  const t = useTranslations("OfficialCopy");
  return (
    <span
      data-testid="official-copy-badge"
      title={t("badgeTitle", { version: String(copy.version), slug: copy.platformItemSlug })}
      className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
    >
      <ShieldCheck className="size-3.5" aria-hidden />
      {t("badge")}
    </span>
  );
}

export function droppedRecipeNoticeText(
  dropped: Array<{ missingIngredient: string }>,
  t: ReturnType<typeof useTranslations<"OfficialCopy">>,
): string {
  const keys = [...new Set(dropped.map((entry) => entry.missingIngredient))].join(", ");
  return t("droppedNotice", { keys });
}

const noticeKey = (itemId: string) => `theatron:dropped-recipe-notice:${itemId}`;

export function DroppedRecipeNotice({
  itemId,
  dropped,
}: Readonly<{
  itemId: string;
  dropped: Array<{ recipeId: string; missingIngredient: string }>;
}>) {
  const t = useTranslations("OfficialCopy");
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(noticeKey(itemId)) === "1");
    } catch {
      setDismissed(false);
    }
  }, [itemId]);
  if (dismissed || !dropped.length) return null;
  return (
    <p
      role="status"
      data-testid="dropped-recipe-notice"
      className="flex shrink-0 items-center justify-between gap-3 rounded-[28px] bg-status-warning/10 px-5 py-3 text-sm"
    >
      <span>{droppedRecipeNoticeText(dropped, t)}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={t("closeNotice")}
        onClick={() => {
          ignoreBrowserRefusal(() => window.localStorage.setItem(noticeKey(itemId), "1"));
          setDismissed(true);
        }}
      >
        <X className="size-4" />
      </Button>
    </p>
  );
}

export function LockedGameplayPanel() {
  const t = useTranslations("OfficialCopy");
  return (
    <section
      aria-label={t("lockedAria")}
      data-testid="official-copy-gameplay-locked"
      className="grid min-h-0 flex-1 place-items-center rounded-[28px] bg-surface p-6 sm:p-10"
    >
      <div className="max-w-md text-center">
        <span className="mx-auto mb-5 grid size-16 place-items-center rounded-md bg-primary/10 text-primary">
          <Lock className="size-7" aria-hidden />
        </span>
        <h2 className="text-xl font-semibold">{t("lockedTitle")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("lockedBody")}</p>
      </div>
    </section>
  );
}
