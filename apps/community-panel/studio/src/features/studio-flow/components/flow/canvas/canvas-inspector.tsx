"use client";

import type { KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Focus } from "lucide-react";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InspectorPanel } from "@/components/ui/inspector-panel";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { cn } from "@/components/ui/utils";
import {
  flowPageNodeSpec,
  type FlowBookNodeIndexEntry,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import type { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import { editingFlowText } from "@/features/studio-flow/components/flow/flow-clipboard";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import type { FlowPageCanvasProps } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { withNodeConfigPatch } from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";
import { CanvasInspectorActionSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-action-sections";
import { CanvasInspectorConditionSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-condition-sections";
import { CanvasInspectorNodeSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-node-sections";
import { CanvasInspectorNpcSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-npc-sections";
import { CanvasInspectorQuestSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-quest-sections";
import { CanvasInspectorReferenceSections } from "@/features/studio-flow/components/flow/canvas/canvas-inspector-reference-sections";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

interface CanvasInspectorProps extends Pick<
  FlowPageCanvasProps,
  | "compositionId"
  | "serverId"
  | "disabled"
  | "onStageStoryResource"
  | "onExpandObjective"
  | "onReorderObjective"
  | "onOpenNode"
> {
  page: FlowPageBody;
  state: ReturnType<typeof usePageCanvasState>;
  catalog: ReturnType<typeof useFlowPageExtensionCatalog>;
  storyResources: StoryAuthoringResource[];
  nodeIndex: FlowBookNodeIndexEntry[];
  onChange: (page: FlowPageBody) => boolean;
  onClose: () => void;
  onLocate: (node: FlowPageNode) => void;
  onRemove: (nodeIds: Set<string>) => void;
}

export function CanvasInspector({
  page,
  state,
  catalog,
  storyResources,
  nodeIndex,
  compositionId,
  serverId,
  disabled,
  onChange,
  onClose,
  onLocate,
  onRemove,
  onStageStoryResource,
  onExpandObjective,
  onReorderObjective,
  onOpenNode,
}: Readonly<CanvasInspectorProps>) {
  const t = useTranslations("FlowCanvas");
  const { kindLabel } = useFlowNodeText();
  const { dirty } = useServerNavigationGuard();
  const { selected, selectedPresentation, selectedSpec, SelectedIcon, connectionError } = state;
  const specLabel = selectedSpec ? kindLabel(selectedSpec.type, selectedSpec.label) : undefined;
  const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || editingFlowText(event.target)) return;
    event.stopPropagation();
    onClose();
  };

  return (
    <InspectorReveal
      open={Boolean(selected && selectedPresentation)}
      contentKey={selected?.id}
      width="26rem"
      maxWidth="calc(100vw - 1.5rem)"
      className={cn(
        "absolute top-[calc(var(--workspace-header-height,0px)+var(--space-3))] right-3 z-20 md:relative md:inset-auto md:order-2 md:mt-[calc(var(--workspace-header-height,0px)+var(--space-3))] md:mr-3",
        dirty ? "bottom-[5.5rem] md:mb-[5.5rem] lg:mb-3" : "bottom-3 md:mb-3",
      )}
    >
      {selected && selectedPresentation ? (
        <InspectorPanel
          as="aside"
          aria-label={t("nodeSettings")}
          className="h-full w-full"
          icon={SelectedIcon}
          iconClassName={cn(selectedPresentation.iconClass, "rounded-xs")}
          overline={specLabel ?? t("node")}
          title={
            selected.nodeType !== "npc" &&
            (flowPageNodeSpec(selected.nodeType) || typeof selected.config.label === "string") ? (
              <Input
                aria-label={t("nodeName")}
                maxLength={160}
                value={String(selected.config.label ?? "")}
                onInput={(event) => {
                  const label = event.currentTarget.value;
                  onChange(withNodeConfigPatch(page, selected.id, { label }));
                }}
                className="h-8 border-0 bg-transparent px-0 text-base font-semibold shadow-none focus-visible:ring-0"
              />
            ) : undefined
          }
          onClose={onClose}
          onKeyDown={closeOnEscape}
          closeLabel={t("closeNodeSettings")}
          secondary={
            <Button size="sm" variant="ghost" onClick={() => onLocate(selected)}>
              <Focus aria-hidden />
              {t("locateOnCanvas")}
            </Button>
          }
          destructive={
            <DestructiveConfirmButton
              variant="destructive"
              className="bg-destructive-text hover:bg-destructive-text/90"
              label={t("deleteNodeButton")}
              title={t("deleteNodeTitle", { name: String(selected.config.label ?? "") || (specLabel ?? t("node")) })}
              consequences={[t("deleteNodeConsequenceEdges")]}
              onConfirm={() => onRemove(new Set([selected.id]))}
              testId="flow-node-delete"
              returnFocus={state.canvasRef}
            />
          }
        >
          <div className="space-y-5">
            <CanvasInspectorNpcSections
              page={page}
              node={selected}
              serverId={serverId}
              onChange={onChange}
              npcSheetHref={state.npcSheetHref}
              onAddPlacement={state.setPlacementSubject}
            />
            <CanvasInspectorNodeSections
              page={page}
              node={selected}
              serverId={serverId}
              disabled={disabled}
              catalog={catalog}
              selectedExtension={state.selectedExtension}
              onChange={onChange}
              onOpenEditor={state.setEditorNodeId}
            />
            <CanvasInspectorReferenceSections
              page={page}
              allPages={state.allPages}
              node={selected}
              nodeIndex={nodeIndex}
              storyResources={storyResources}
              completionReferenceInput={state.completionReferenceInput}
              referenceInputs={state.referenceInputs}
              objectiveProgress={state.objectiveProgress}
              onChange={onChange}
              onOpenNode={onOpenNode}
            />
            <CanvasInspectorActionSections
              page={page}
              allPages={state.allPages}
              node={selected}
              compositionId={compositionId}
              serverId={serverId}
              storyResources={storyResources}
              selectedSpec={selectedSpec}
              eventValues={state.eventValues}
              eventReferences={state.eventReferences}
              playerAvailability={state.playerAvailability}
              parentQuest={state.parentQuest}
              siblings={state.siblings}
              onChange={onChange}
              onStageStoryResource={onStageStoryResource}
              onExpandObjective={onExpandObjective}
              onReorderObjective={onReorderObjective}
            />
            {selected.nodeType === "quest" ? (
              <CanvasInspectorQuestSections
                page={page}
                allPages={state.allPages}
                node={selected}
                onChange={onChange}
                onOpenNode={onOpenNode}
                onReorderObjective={onReorderObjective}
              />
            ) : null}
            <CanvasInspectorConditionSections
              page={page}
              node={selected}
              storyResources={storyResources}
              selectedGateHasInput={state.selectedGateHasInput}
              selectedGateHasCondition={state.selectedGateHasCondition}
              selectedGateHasExecution={state.selectedGateHasExecution}
              onChange={onChange}
              onStageStoryResource={onStageStoryResource}
            />
            {connectionError ? (
              <p role="alert" className="text-destructive-text text-xs">
                {connectionError}
              </p>
            ) : null}
          </div>
        </InspectorPanel>
      ) : null}
    </InspectorReveal>
  );
}
