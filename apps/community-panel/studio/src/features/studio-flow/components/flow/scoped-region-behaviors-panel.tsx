"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { AlertTriangle, MapPinned } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { ComboboxItem } from "@/components/ui/combobox";
import { FlowEditorLoading } from "./flow-editor-loading";
import type { RegionBehaviorAuthoring } from "./region-behavior-authoring/use-region-behavior-authoring";

const RegionBehaviorsEditor = dynamic(
  () => import("./region-behaviors-editor").then((module) => module.RegionBehaviorsEditor),
  { loading: FlowEditorLoading },
);

export function ScopedRegionBehaviorsPanel({
  authoring,
  roleOptions,
}: Readonly<{
  authoring: RegionBehaviorAuthoring;
  roleOptions: ComboboxItem[];
}>) {
  const t = useTranslations("FlowScoped");
  const { state } = authoring;

  switch (state.status) {
    case "loading":
      return <p className="text-muted-foreground p-4 text-sm">{t("screen.loading")}</p>;
    case "not-found":
      return (
        <EmptyState
          icon={MapPinned}
          title={t("scope.region.notFoundTitle")}
          description={t("screen.regionNotFoundDescription")}
        />
      );
    case "unsupported-format":
      return (
        <EmptyState
          tone="warning"
          icon={AlertTriangle}
          title={t("screen.unsupportedRegionTitle")}
          description={state.message}
        />
      );
    case "error":
      return (
        <EmptyState
          tone="error"
          icon={AlertTriangle}
          title={t("screen.regionLoadErrorTitle")}
          description={state.message}
        />
      );
    case "ready":
      return (
        <RegionBehaviorsEditor
          regionLabel={state.region.label}
          regionKey={state.region.key}
          behaviors={state.behaviors}
          available={state.available}
          issues={state.issues}
          disabled={state.saving}
          onAdd={authoring.addBehavior}
          onUpdate={authoring.updateBehavior}
          onRemove={authoring.removeBehavior}
          onMove={authoring.moveBehavior}
          roleOptions={roleOptions}
        />
      );
  }
}
