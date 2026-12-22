"use client";

import { useTranslations } from "next-intl";
import { Minus, Plus } from "lucide-react";
import type { QuestSidebarFormat } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";

type GapKey = "titleGap" | "objectiveGap";

function GapStepper({
  gapKey,
  caption,
  format,
  onChange,
}: Readonly<{
  gapKey: GapKey;
  caption: string;
  format: QuestSidebarFormat;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  return (
    <div className="rounded-2xl bg-surface-raised/50 p-5">
      <div>
        <h3 className="text-base font-medium">{gapKey === "titleGap" ? t("belowTitle") : t("betweenObjectives")}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {gapKey === "titleGap" ? t("belowTitleHelp") : t("betweenObjectivesHelp")}
        </p>
      </div>
      <div className="mt-4 flex items-center justify-between rounded-2xl bg-background/40 p-2">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="grid shrink-0 place-items-center p-0"
          aria-label={t("decrease", { caption })}
          disabled={!(format[gapKey] ?? 0)}
          onClick={() => onChange({ ...format, [gapKey]: (format[gapKey] ?? 0) - 1 })}
        >
          <Minus className="size-4" aria-hidden="true" />
        </Button>
        <div className="flex min-w-24 flex-col items-center gap-1 [&_output]:text-3xl [&_output]:font-medium [&_output]:tabular-nums [&_span]:text-[10px] [&_span]:text-muted-foreground">
          <output aria-label={caption}>{format[gapKey] ?? 0}</output>
          <span>{t("emptyLines", { count: format[gapKey] ?? 0 })}</span>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="grid shrink-0 place-items-center p-0"
          aria-label={t("increase", { caption })}
          disabled={(format[gapKey] ?? 0) >= 3}
          onClick={() => onChange({ ...format, [gapKey]: (format[gapKey] ?? 0) + 1 })}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function QuestSidebarSpacingTab({
  format,
  onChange,
}: Readonly<{
  format: QuestSidebarFormat;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  return (
    <div className="mt-7">
      <h2 className="text-xl font-semibold tracking-tight">{t("spacingTitle")}</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t("spacingHelp")}</p>
      <div className="mt-6 space-y-4">
        <GapStepper gapKey="titleGap" caption={t("spaceBelowTitle")} format={format} onChange={onChange} />
        <GapStepper gapKey="objectiveGap" caption={t("spaceBetweenObjectives")} format={format} onChange={onChange} />
      </div>
    </div>
  );
}
