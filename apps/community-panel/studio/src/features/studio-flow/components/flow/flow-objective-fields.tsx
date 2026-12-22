"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  isGenericObjectiveNode,
  smartObjectiveType,
  STORY_TEXT_CONTEXT,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { Button } from "@/components/ui/button";
import { QuestEntityPicker } from "@/features/studio-flow/components/quests/quest-entity-picker";
import {
  QuestLocationPicker,
  QuestPlacementPicker,
} from "@/features/studio-flow/components/quests/quest-placement-picker";
import type { ReachLocationTarget } from "@/features/studio-flow/components/quests/quest-editor-model";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StoryNodeStateCreator } from "@/features/studio-flow/components/story/story-node-state-creator";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";

export function FlowObjectiveFields({
  node,
  resources,
  compositionId,
  serverId = "",
  onChange,
  onExpand,
  onStage,
  sequential = false,
  position = 0,
  objectiveCount = 0,
  onReorder,
}: Readonly<{
  node: FlowPageNode;
  resources: StoryAuthoringResource[];
  compositionId?: string;
  serverId?: string;
  onChange: (config: Record<string, unknown>) => void;
  onExpand?: () => void;
  onStage?: (resource: PendingStoryResource) => void;
  sequential?: boolean;
  position?: number;
  objectiveCount?: number;
  onReorder?: (position: number) => void;
}>) {
  const t = useTranslations("FlowInspectorStory");
  const [creatingProgress, setCreatingProgress] = useState(false);
  const type = smartObjectiveType(node.nodeType);
  const generic = isGenericObjectiveNode(node.nodeType);
  if (!type && !generic) return null;
  const config = node.config;
  const progressField = type === "kill-entity" ? "progressVariableKey" : "completionVariableKey";
  const progressType = type === "kill-entity" ? "integer" : "boolean";
  const progressKey = String(config[progressField] ?? "");
  const compatible = resources.filter(
    (resource) => resource.kind === "variable" && resource.scope === "player" && resource.type === progressType,
  );
  if (creatingProgress && onStage)
    return (
      <div className="space-y-3">
        <button type="button" className="text-primary text-sm" onClick={() => setCreatingProgress(false)}>
          {t("backToObjective")}
        </button>
        <StoryNodeStateCreator
          existing={resources}
          request={{
            allowExternal: false,
            allowedTypes: [progressType],
            allowedScopes: ["player"],
            useResource: () => {},
          }}
          onCreate={(resource) => {
            onStage(resource);
            onChange({ ...config, [progressField]: resource.key });
            setCreatingProgress(false);
          }}
        />
      </div>
    );
  return (
    <section className="space-y-3" aria-label={t("objectiveSettings")}>
      <label className="grid gap-1 text-xs font-medium">
        {t("objectiveName")}
        <Input
          aria-label={t("objectiveName")}
          maxLength={128}
          value={String(config.name ?? "")}
          onInput={(event) => {
            const name = event.currentTarget.value;
            onChange({ ...config, label: name.trim() || t("newObjective"), name });
          }}
        />
      </label>
      <label className="grid gap-1 text-xs font-medium">
        {t("playerText")}
        <StoryTextField
          context={STORY_TEXT_CONTEXT["quest-display"]}
          aria-label={t("playerText")}
          maxLength={256}
          value={String(config.display ?? "")}
          onInput={(event) => onChange({ ...config, display: event.currentTarget.value })}
        />
      </label>
      {sequential ? (
        <label className="grid gap-1 text-xs font-medium">
          {t("step")}
          <Select value={String(position)} onValueChange={(order) => onReorder?.(Number(order))}>
            <SelectTrigger aria-label={t("objectiveStep")} className="w-full">
              <SelectValue>{t("stepNumber", { number: String(position + 1) })}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: objectiveCount }, (_, index) => (
                <SelectItem key={index} value={String(index)}>
                  {t("stepNumber", { number: String(index + 1) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">{t("stepHelp")}</span>
        </label>
      ) : null}
      {type === "kill-entity" ? (
        <>
          <QuestEntityPicker
            value={String(config.entityType ?? "")}
            onValueChange={(entityType) => onChange({ ...config, entityType })}
          />
          <label className="grid gap-1 text-xs font-medium">
            {t("amount")}
            <Input
              aria-label={t("amount")}
              type="number"
              min={1}
              max={1_000_000}
              value={config.target === undefined ? "" : Number(config.target)}
              onInput={(event) =>
                onChange({
                  ...config,
                  target: event.currentTarget.value === "" ? undefined : Number(event.currentTarget.value),
                })
              }
            />
          </label>
        </>
      ) : null}
      {type === "interact-npc" ? (
        <QuestPlacementPicker
          compositionId={compositionId}
          serverId={serverId}
          kind="npc"
          value={String(config.npcKey ?? "")}
          onValueChange={(npcKey) => onChange({ ...config, npcKey })}
        />
      ) : null}
      {type === "reach-location" ? (
        <QuestLocationPicker
          compositionId={compositionId}
          serverId={serverId}
          value={config.target as ReachLocationTarget | undefined}
          onValueChange={(target) => onChange({ ...config, target })}
        />
      ) : null}
      {type && type !== "condition" ? (
        <label className="grid gap-1 text-xs font-medium">
          {t("progressVariable")}
          <Select
            value={progressKey ? `variable:${progressKey}` : "unset"}
            onValueChange={(value) =>
              onChange({ ...config, [progressField]: value === "unset" ? undefined : value.slice("variable:".length) })
            }
          >
            <SelectTrigger aria-label={t("progressVariable")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unset">{t("choosePlayerVariable")}</SelectItem>
              {progressKey && !compatible.some((resource) => resource.key === progressKey) ? (
                <SelectItem value={`variable:${progressKey}`}>{t("missingVariable")}</SelectItem>
              ) : null}
              {compatible.map((resource) => (
                <SelectItem key={resource.key} value={`variable:${resource.key}`}>
                  {resource.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      ) : null}
      {type && type !== "condition" && onStage ? (
        <button type="button" className="text-primary text-xs" onClick={() => setCreatingProgress(true)}>
          {t("createProgressVariable")}
        </button>
      ) : null}
      {type && type !== "condition" ? (
        <div className="mt-3 space-y-2 border-t border-border/50 pt-4">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={!onExpand || config.tracking === "external"}
            onClick={onExpand}
          >
            {config.tracking === "external" ? t("expanded") : t("expand")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
