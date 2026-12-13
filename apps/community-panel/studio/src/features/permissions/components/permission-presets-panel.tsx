"use client";

import {
  AlertTriangle,
  GitBranch,
  GitMerge,
  Layers3,
  RefreshCw,
  Shield,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  PermissionPresetCatalogueView,
  PermissionPresetView,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function PermissionPresetsError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("PermissionPresets");
  return (
    <section className="bg-surface flex flex-col items-start gap-4 rounded-[28px] p-7">
      <div>
        <h2 className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="text-destructive-text size-4" /> {t("loadFailed")}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">{t("loadFailedHint")}</p>
      </div>
      <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
        {t("tryAgain")}
      </Button>
    </section>
  );
}

export function PermissionPresetsPanel({
  catalogue,
  onApply,
  onSynchronize,
}: {
  catalogue: PermissionPresetCatalogueView;
  onApply: (preset: PermissionPresetView) => void;
  onSynchronize: () => void;
}) {
  const t = useTranslations("PermissionPresets");
  return (
    <section className="bg-surface rounded-[28px] p-4 sm:p-5">
      <div className="flex items-center gap-2 px-1">
        <Layers3 className="text-primary size-4" />
        <h2 className="text-xs font-semibold tracking-[0.14em] uppercase">
          {t("title")}
        </h2>
      </div>
      <div
        aria-label={t("listLabel")}
        className="mt-5 grid gap-4"
        style={{
          gridTemplateColumns: "repeat(auto-fill, minmax(320px, 420px))",
        }}
      >
        {catalogue.presets.map((preset) => {
          const unavailable =
            preset.canApply && preset.unavailableAbilities.length > 0
              ? ` ${t("unavailable", { abilities: preset.unavailableAbilities.join(", ") })}`
              : "";
          return (
            <Card
              key={preset.key}
              className="bg-background/35 gap-5 rounded-md border-0 py-7 shadow-none"
            >
              <CardHeader className="gap-3 px-7">
                <CardTitle role="heading" aria-level={2} className="text-xl">
                  {preset.title}
                </CardTitle>
                <p className="text-muted-foreground flex items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1">
                    <Shield className="size-3.5" /> {t("roles", { count: preset.roles.length })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <GitBranch className="size-3.5" /> {t("tracks", { count: preset.tracks.length })}
                  </span>
                </p>
                <CardDescription className="max-w-2xl leading-6">
                  {preset.description}
                  {unavailable}
                </CardDescription>
              </CardHeader>
              <CardFooter className="px-7">
                {preset.canApply ? (
                  <Button
                    type="button"
                    className="px-8"
                    onClick={() => onApply(preset)}
                  >
                    <GitMerge /> {t("addToDraft")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-8"
                    onClick={onSynchronize}
                  >
                    <RefreshCw /> {t("sync")}
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
