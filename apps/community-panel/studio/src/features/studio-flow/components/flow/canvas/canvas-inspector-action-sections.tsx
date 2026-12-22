"use client";

import {
  isQuestObjectiveNode,
  smartObjectiveType,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { flowOwnerKeys } from "@/features/studio-flow/components/flow/flow-inspector-presentation";
import { FlowActionFields } from "@/features/studio-flow/components/flow/flow-action-fields";
import { FlowObjectiveFields } from "@/features/studio-flow/components/flow/flow-objective-fields";
import { FlowQuestRewardFields } from "@/features/studio-flow/components/flow/flow-quest-reward-fields";
import { FlowVariableFields } from "@/features/studio-flow/components/flow/flow-variable-fields";
import {
  GlobalEventFields,
  isGlobalGameplayEventNode,
} from "@/features/studio-flow/components/flow/global-event-fields";
import {
  withNodeConfig,
  withNodeConfigKeepingLabel,
} from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

interface CanvasInspectorActionSectionsProps {
  page: FlowPageBody;
  allPages: FlowPageBody[];
  node: FlowPageNode;
  compositionId?: string;
  serverId?: string;
  storyResources: StoryAuthoringResource[];
  selectedSpec: CanvasState["selectedSpec"];
  eventValues: CanvasState["eventValues"];
  eventReferences: CanvasState["eventReferences"];
  playerAvailability: CanvasState["playerAvailability"];
  parentQuest: CanvasState["parentQuest"];
  siblings: CanvasState["siblings"];
  onChange: (page: FlowPageBody) => boolean;
  onStageStoryResource?: (resource: PendingStoryResource) => void;
  onExpandObjective?: (nodeId: string) => void;
  onReorderObjective?: (nodeId: string, position: number) => void | Promise<void>;
}

export function CanvasInspectorActionSections({
  page,
  allPages,
  node,
  compositionId,
  serverId,
  storyResources,
  selectedSpec,
  eventValues,
  eventReferences,
  playerAvailability,
  parentQuest,
  siblings,
  onChange,
  onStageStoryResource,
  onExpandObjective,
  onReorderObjective,
}: Readonly<CanvasInspectorActionSectionsProps>) {
  const keepingLabel = (config: Record<string, unknown>) => onChange(withNodeConfigKeepingLabel(page, node.id, config));
  const replacing = (config: Record<string, unknown>) => onChange(withNodeConfig(page, node.id, config));

  return (
    <>
      {selectedSpec?.variableAccess === "mutation" ? (
        <FlowVariableFields
          key={`mutation:${node.id}`}
          onStage={onStageStoryResource}
          eventValues={eventValues}
          config={node.config}
          resources={storyResources}
          onChange={keepingLabel}
        />
      ) : null}
      {isGlobalGameplayEventNode(node.nodeType) ? (
        <GlobalEventFields
          nodeType={node.nodeType}
          config={node.config}
          resources={storyResources}
          pages={allPages}
          compositionId={compositionId}
          serverId={serverId}
          onChange={keepingLabel}
        />
      ) : null}
      {node.nodeType.startsWith("action.") ? (
        <FlowActionFields
          key={node.id}
          compositionId={compositionId}
          serverId={serverId}
          storyResources={storyResources}
          eventValues={eventValues}
          contextKeys={flowOwnerKeys(page, node.id)}
          playerAvailability={playerAvailability}
          nodeType={node.nodeType}
          config={node.config}
          eventReferences={eventReferences}
          onChange={keepingLabel}
        />
      ) : null}
      {node.nodeType === "action.quest-reward-item" || node.nodeType === "action.quest-reward-experience" ? (
        <FlowQuestRewardFields node={node} serverId={serverId} onChange={replacing} />
      ) : null}
      {isQuestObjectiveNode(node.nodeType) ? (
        <FlowObjectiveFields
          key={node.id}
          sequential={parentQuest?.config.objectiveMode === "sequential"}
          position={siblings.findIndex((sibling) => sibling.id === node.id)}
          objectiveCount={siblings.length}
          onReorder={(position) => {
            void onReorderObjective?.(node.id, position);
          }}
          onStage={onStageStoryResource}
          node={node}
          resources={storyResources}
          compositionId={compositionId}
          serverId={serverId}
          onChange={replacing}
          onExpand={
            smartObjectiveType(node.nodeType) && onExpandObjective ? () => onExpandObjective(node.id) : undefined
          }
        />
      ) : null}
    </>
  );
}
