import { CheckCircle2, MapPin, MessageCircle, Swords, type LucideIcon } from "lucide-react";
import type { useTranslations } from "next-intl";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import {
  contextualResourceIdentity,
  type StoryAuthoringResource,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import {
  blankObjective,
  type ObjectiveType,
  type QuestObjective,
  type ReachLocationTarget,
} from "./quest-editor-model";
import { conditionReferencesExist } from "./quest-condition-inspector";

type ObjectiveConfig = {
  type: ObjectiveType;
  icon: LucideIcon;
  tone: string;
  ready: (objective: QuestObjective, resources: StoryAuthoringResource[]) => boolean;
  progress?: { field: "progressVariableKey" | "completionVariableKey"; type: "integer" | "boolean" };
};

export type ObjectiveProgress = NonNullable<ObjectiveConfig["progress"]>;

const OBJECTIVE_CONFIG: Record<ObjectiveType, ObjectiveConfig> = {
  "reach-location": {
    type: "reach-location",
    icon: MapPin,
    tone: "bg-info/12 text-info",
    ready: (objective) => {
      const target = objective.target as ReachLocationTarget | undefined;
      return !!target && (target.kind === "region" || target.kind === "poi") && !!target.key.trim();
    },
    progress: { field: "completionVariableKey", type: "boolean" },
  },
  "interact-npc": {
    type: "interact-npc",
    icon: MessageCircle,
    tone: "bg-status-online/12 text-status-online",
    ready: (objective) => !!String(objective.npcKey ?? "").trim(),
    progress: { field: "completionVariableKey", type: "boolean" },
  },
  "kill-entity": {
    type: "kill-entity",
    icon: Swords,
    tone: "bg-status-warning/12 text-status-warning",
    ready: (objective) =>
      /^([a-z0-9_.-]+):([a-z0-9_./-]+)$/.test(String(objective.entityType ?? "")) &&
      Number.isInteger(objective.target) &&
      Number(objective.target) > 0 &&
      Number(objective.target) <= 1_000_000,
    progress: { field: "progressVariableKey", type: "integer" },
  },
  condition: {
    type: "condition",
    icon: CheckCircle2,
    tone: "bg-primary/12 text-primary",
    ready: (objective, resources) =>
      !!objective.completedWhen && conditionReferencesExist(objective.completedWhen as StoryCondition, resources),
  },
};

export const OBJECTIVE_CHOICES = Object.values(OBJECTIVE_CONFIG);

export function objectiveForType(type: ObjectiveType, current: QuestObjective | null): QuestObjective {
  if (!current) return blankObjective(type);
  if (current.type === type) return structuredClone(current);
  return {
    ...blankObjective(type),
    key: current.key,
    publicAlias: current.publicAlias,
    type,
    name: current.name,
    display: current.display,
    visibleWhen: current.visibleWhen && structuredClone(current.visibleWhen),
  };
}

export function objectiveReadyForApply(
  objective: QuestObjective,
  resources: StoryAuthoringResource[],
  locationTargetValid: boolean,
): boolean {
  if (!String(objective.display ?? "").trim()) return false;
  if (objective.visibleWhen && !conditionReferencesExist(objective.visibleWhen, resources)) return false;
  if (objective.type === "reach-location" && !locationTargetValid) return false;
  return OBJECTIVE_CONFIG[objective.type].ready(objective, resources);
}

export function prepareObjective(
  objective: QuestObjective,
  resources: StoryAuthoringResource[],
  t: ReturnType<typeof useTranslations<"QuestObjectiveInspector">>,
): { objective: QuestObjective; pending: PendingStoryResource[] } {
  const next: QuestObjective = { ...objective, name: objective.name.trim() || String(objective.display ?? "").trim() };
  const progress = OBJECTIVE_CONFIG[next.type].progress;
  if (!progress) return { objective: next, pending: [] };
  const { field, type } = progress;
  const currentKey = String(next[field] ?? "").trim();
  const currentResource = resources.find((resource) => resource.key === currentKey);
  if (currentResource?.kind === "variable" && currentResource.scope === "player" && currentResource.type === type)
    return { objective: next, pending: [] };

  const label = t(type === "integer" ? "autoProgress" : "autoCompletionName", { name: next.name });
  const aliases = new Set(
    resources.map((resource) => resource.publicAlias).filter((alias): alias is string => !!alias),
  );
  const identity = contextualResourceIdentity(label, "variable", aliases);
  let key = identity.key;
  let suffix = 2;
  while (resources.some((resource) => resource.key === key)) key = `${identity.key}-${suffix++}`;
  const body =
    type === "integer"
      ? {
          type,
          scope: "player",
          initialValue: 0,
          constraints: { min: 0, max: 1_000_000 },
          publicAlias: identity.publicAlias,
        }
      : { type, scope: "player", initialValue: false, publicAlias: identity.publicAlias };
  const resource: PendingStoryResource = {
    ...identity,
    key,
    label,
    kind: "variable",
    type,
    scope: "player",
    pending: true,
    body,
  };
  return { objective: { ...next, [field]: key }, pending: [resource] };
}
