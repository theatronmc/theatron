"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { AlertTriangle, MapPinned, Route, Star } from "lucide-react";
import type { ScopedFlow, ScopedFlowOwnerSummary } from "@apeyron-engineering/shared-types";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { EmptyState } from "@/components/ui/empty-state";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import { FlowEditorLoading } from "./flow-editor-loading";
import type { ScopedFlowEditorProps } from "./scoped/scoped-flow-editor-props";

const FLOW_SCOPE_ICON: Record<ScopedFlowOwnerSummary["scope"], typeof MapPinned> = {
  region: MapPinned,
  point: Route,
  spawn: Star,
};

const ScopedFlowEditor = dynamic(
  () => import("./scoped/scoped-flow-editor").then((module) => module.ScopedFlowEditor),
  { loading: FlowEditorLoading },
);

export function ScopedFlowContent({
  loading,
  loadError,
  notFound,
  owner,
  flow,
  serverId,
  worldKey,
  ownerHandle,
  derivedScope,
  destinations,
  storyResources,
  onCreateStoryResource,
  onChange,
}: Readonly<{
  loading: boolean;
  loadError: boolean;
  notFound: boolean;
  owner: ScopedFlowOwnerSummary | null | undefined;
  flow: ScopedFlow | null;
  serverId: string;
  worldKey: string;
  ownerHandle: string;
  derivedScope: ScopedFlowOwnerSummary["scope"];
  destinations: ScopedFlowEditorProps["destinations"];
  storyResources: ScopedFlowEditorProps["storyResources"];
  onCreateStoryResource: (resource: PendingStoryResource) => void;
  onChange: (flow: ScopedFlow) => void;
}>) {
  const t = useTranslations("FlowScoped");

  if (loading) return <p className="text-muted-foreground p-4 text-sm">{t("screen.loading")}</p>;
  if (loadError) {
    return (
      <EmptyState
        tone="error"
        icon={AlertTriangle}
        title={t("screen.flowLoadErrorTitle")}
        description={t("screen.flowLoadErrorDescription")}
      />
    );
  }
  if (owner && flow) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SectionErrorBoundary
          key={JSON.stringify([serverId, worldKey, derivedScope, ownerHandle])}
          name={t("editorName")}
        >
          <ScopedFlowEditor
            serverId={serverId}
            vocabulary={derivedScope}
            flow={flow}
            destinations={destinations}
            storyResources={storyResources}
            onCreateStoryResource={onCreateStoryResource}
            onChange={onChange}
          />
        </SectionErrorBoundary>
      </div>
    );
  }
  if (notFound || !owner) {
    return (
      <EmptyState
        icon={FLOW_SCOPE_ICON[derivedScope]}
        title={t(`scope.${derivedScope}.notFoundTitle`)}
        description={t("screen.contentNotFoundDescription")}
      />
    );
  }
  return null;
}
