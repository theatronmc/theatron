"use client";

import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export type RegionAuthoringSection = "flow" | "behaviors";

export function regionAuthoringHref(input: {
  serverId: string;
  regionHandle: string;
  worldKey: string;
  section: RegionAuthoringSection;
}): string {
  const query = new URLSearchParams({ worldKey: input.worldKey });
  return `/workspace/servers/${encodeURIComponent(input.serverId)}/studio/regions/${encodeURIComponent(input.regionHandle)}/${input.section}?${query}`;
}

export function RegionAuthoringActions({
  disabled = false,
  openingSection = null,
  onOpen,
}: {
  disabled?: boolean;
  openingSection?: RegionAuthoringSection | null;
  onOpen: (section: RegionAuthoringSection) => void;
}) {
  const t = useTranslations("MapRegionActions");
  return (
    <nav aria-label={t("nav")}>
      <div className="grid grid-cols-2 gap-2">
        {(["flow", "behaviors"] as const).map((section) => (
          <Button
            key={section}
            type="button"
            variant="secondary"
            size="sm"
            className="min-w-0 justify-center gap-2 px-3"
            disabled={disabled || openingSection !== null}
            aria-busy={openingSection === section}
            onClick={() => onOpen(section)}
          >
            {openingSection === section ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            ) : null}
            <span className="truncate">
              {t(openingSection === section ? `opening.${section}` : `section.${section}`)}
            </span>
          </Button>
        ))}
      </div>
      {disabled ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {t("saveFirst")}
        </p>
      ) : null}
    </nav>
  );
}
