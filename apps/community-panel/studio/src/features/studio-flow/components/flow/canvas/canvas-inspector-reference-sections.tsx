"use client";

import { useTranslations } from "next-intl";
import type { FlowBookNodeIndexEntry, FlowPageBody, FlowPageNode } from "@apeyron-engineering/shared-types";
import { FlowNodeReferenceInputControl } from "@/features/studio-flow/components/flow/flow-node-reference-input";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { objectiveProgressReferenceProps } from "@/features/studio-flow/components/flow/objective-progress-reference";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import {
  withNodeConfigPatch,
  withNodeReference,
} from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

interface CanvasInspectorReferenceSectionsProps {
  page: FlowPageBody;
  allPages: FlowPageBody[];
  node: FlowPageNode;
  nodeIndex: FlowBookNodeIndexEntry[];
  storyResources: StoryAuthoringResource[];
  completionReferenceInput: CanvasState["completionReferenceInput"];
  referenceInputs: CanvasState["referenceInputs"];
  objectiveProgress: CanvasState["objectiveProgress"];
  onChange: (page: FlowPageBody) => boolean;
  onOpenNode?: (pageId: string, nodeId: string) => void;
}

export function CanvasInspectorReferenceSections({
  page,
  allPages,
  node,
  nodeIndex,
  storyResources,
  completionReferenceInput,
  referenceInputs,
  objectiveProgress,
  onChange,
  onOpenNode,
}: Readonly<CanvasInspectorReferenceSectionsProps>) {
  const referenceT = useTranslations("FlowInspectorReference");
  const { kindLabel } = useFlowNodeText();

  return (
    <>
      {completionReferenceInput ? (
        <div data-completion-reference-control="true" className="space-y-2">
          <p className="text-primary text-xs font-semibold">{kindLabel("event.quest-completed", "Quest completed")}</p>
          <FlowNodeReferenceInputControl
            input={completionReferenceInput}
            nodeId={node.id}
            value={node.config[completionReferenceInput.configKey]}
            nodeIndex={nodeIndex}
            onOpen={(pageId, nodeId) => onOpenNode?.(pageId, nodeId)}
            onChange={(value) =>
              onChange(withNodeConfigPatch(page, node.id, { [completionReferenceInput.configKey]: value }))
            }
          />
        </div>
      ) : null}
      {referenceInputs.map((input) => (
        <FlowNodeReferenceInputControl
          key={`${node.id}:${input.configKey}`}
          input={input}
          nodeId={node.id}
          value={node.config[input.configKey]}
          nodeIndex={nodeIndex}
          {...objectiveProgressReferenceProps(input, objectiveProgress, storyResources, referenceT)}
          onChange={(value) => onChange(withNodeReference(page, allPages, node.id, input.configKey, value))}
        />
      ))}
    </>
  );
}
