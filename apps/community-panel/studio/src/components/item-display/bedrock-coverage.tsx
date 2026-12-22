"use client";

import {
  bedrockCoverage,
  bedrockHeldModelBindings,
  normalizeItemModel,
  type BedrockCoverage,
  type BedrockCoverageItem,
  type BedrockCoverageLevel,
  type ItemDraftBody,
} from "@apeyron-engineering/shared-types";
import { Ban, Box } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { badgeVariants, type BadgeTone } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/components/ui/utils";

export const BEDROCK_COVERAGE_COPY: Record<BedrockCoverageLevel, { mark: ReactNode; tone: BadgeTone }> = {
  full: {
    mark: <Box aria-hidden />,
    tone: "success",
  },
  partial: {
    mark: <span aria-hidden>◐</span>,
    tone: "warning",
  },
  none: {
    mark: <Ban aria-hidden />,
    tone: "danger",
  },
};

export function draftBedrockCoverage(item: BedrockCoverageItem, modelFiles: readonly unknown[]): BedrockCoverage {
  return bedrockCoverage(
    item,
    modelFiles.flatMap((file) => {
      const model = normalizeItemModel(file, "theatron:preview");
      return model ? [model] : [];
    }),
  );
}

/** The saved variant models a Bedrock player holds; the editors load them beside the base model being edited. */
export function heldVariantModelHashes(body: Pick<ItemDraftBody, "presentation" | "assets">): string[] {
  return bedrockHeldModelBindings(body)
    .filter((binding) => binding.id !== "model")
    .map((binding) => binding.sha256 ?? binding.assetId);
}

/**
 * The badge, green, yellow or red by level. With differences it is the trigger of what they are:
 * hovered, focused from the keyboard or tapped, it lists them. Nothing opens in place, so a dialog
 * holding it never changes height.
 */
export function BedrockCoverageBadge({
  coverage,
  className: sizing,
}: Readonly<{
  coverage: BedrockCoverage;
  /** Its size beside other pills, e.g. a catalogue card's rarity. */
  className?: string;
}>) {
  const t = useTranslations("BedrockCoverage");
  const copy = BEDROCK_COVERAGE_COPY[coverage.level];
  const meaning = t(coverage.level);
  const className = cn(badgeVariants({ tone: copy.tone }), sizing);
  if (!coverage.reasons.length) {
    return (
      <span aria-label={t("aria", { meaning })} className={className}>
        {copy.mark} {t("bedrock")}
      </span>
    );
  }
  return <BedrockDifferences coverage={coverage} className={className} />;
}

function BedrockDifferences({ coverage, className }: Readonly<{ coverage: BedrockCoverage; className: string }>) {
  const t = useTranslations("BedrockCoverage");
  const [open, setOpen] = useState(false);
  const copy = BEDROCK_COVERAGE_COPY[coverage.level];
  const meaning = t(coverage.level);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        type="button"
        aria-label={t("aria", { meaning })}
        // Above a card's stretched link, so it can be hovered and tapped there.
        className={cn(className, "relative z-10 cursor-help")}
        // A touch has no hover: the tap opens it (Radix's own click would close it).
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        // A dialog focuses its first control on open: only a keyboard's focus opens it.
        onFocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible")) event.preventDefault();
        }}
      >
        {copy.mark} {t("bedrock")}
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={6}
        className="max-w-xs text-left"
        aria-label={[`${meaning}.`, ...coverage.reasons].join(" ")}
      >
        <p className="font-medium">{meaning}</p>
        <ul aria-label={t("differences")} className="mt-1 list-disc space-y-0.5 pl-4">
          {coverage.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
