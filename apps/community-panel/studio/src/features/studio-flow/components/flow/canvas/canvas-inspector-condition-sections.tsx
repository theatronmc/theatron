"use client";

import { useTranslations } from "next-intl";
import type { FlowPageBody, FlowPageNode, StoryCondition } from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import { FlowConditionFields } from "@/features/studio-flow/components/flow/flow-condition-fields";
import { withNodeConfigPatch } from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

interface CanvasInspectorConditionSectionsProps {
  page: FlowPageBody;
  node: FlowPageNode;
  storyResources: StoryAuthoringResource[];
  selectedGateHasInput: CanvasState["selectedGateHasInput"];
  selectedGateHasCondition: CanvasState["selectedGateHasCondition"];
  selectedGateHasExecution: CanvasState["selectedGateHasExecution"];
  onChange: (page: FlowPageBody) => boolean;
  onStageStoryResource?: (resource: PendingStoryResource) => void;
}

export function CanvasInspectorConditionSections({
  page,
  node,
  storyResources,
  selectedGateHasInput,
  selectedGateHasCondition,
  selectedGateHasExecution,
  onChange,
  onStageStoryResource,
}: Readonly<CanvasInspectorConditionSectionsProps>) {
  const t = useTranslations("FlowCanvas");
  const conditionFields = (
    <FlowConditionFields
      key={node.id}
      value={(node.config.condition as StoryCondition | undefined) ?? undefined}
      resources={storyResources}
      onStageResource={onStageStoryResource}
      onChange={(condition) => onChange(withNodeConfigPatch(page, node.id, { condition: condition ?? null }))}
    />
  );
  const isGate = node.nodeType === "condition.gate";

  return (
    <>
      {isGate && !selectedGateHasInput ? (
        <div role="status" className="rounded-xs border border-dashed border-border bg-muted/30 p-4">
          <p className="text-sm font-semibold">{t("connectInput")}</p>
        </div>
      ) : null}
      {isGate && selectedGateHasCondition ? (
        <p className="text-xs text-muted-foreground">
          {selectedGateHasExecution ? t("conditionPicksBranch") : t("conditionPicksBranchAndConnect")}
        </p>
      ) : null}
      {isGate && selectedGateHasInput && !selectedGateHasCondition ? conditionFields : null}
      {node.nodeType === "condition.comparison" ? conditionFields : null}
    </>
  );
}
