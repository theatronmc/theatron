import type { useTranslations } from "next-intl";
import {
  isGenericObjectiveNode,
  objectiveProgressCandidates,
  resolveObjectiveProgress,
  type FlowNodeReferenceInput,
  type FlowPageBody,
  type FlowPageNode,
  type ObjectiveProgressResolution,
  type StoryOperand,
} from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";

export type ObjectiveProgressT = ReturnType<typeof useTranslations<"FlowInspectorReference">>;

export interface ObjectiveProgressInspection {
  resolution?: ObjectiveProgressResolution;
  candidates: string[];
  suggestion?: { id: string; label: string };
}

export function inspectObjectiveProgress(
  page: FlowPageBody,
  node: FlowPageNode,
  t: ObjectiveProgressT,
): ObjectiveProgressInspection | undefined {
  if (!isGenericObjectiveNode(node.nodeType)) return undefined;
  const ref = node.config.progressRef;
  const candidates = objectiveProgressCandidates(page, node.id);
  const single = candidates.length === 1 ? page.nodes.find((entry) => entry.id === candidates[0]) : undefined;
  return {
    ...(typeof ref === "string" && ref ? { resolution: resolveObjectiveProgress(page, node.id, ref) } : {}),
    candidates,
    ...(single ? { suggestion: { id: single.id, label: String(single.config.label ?? t("comparison")) } } : {}),
  };
}

export function objectiveProgressReferenceProps(
  input: FlowNodeReferenceInput,
  progress: ObjectiveProgressInspection | undefined,
  resources: StoryAuthoringResource[] = [],
  t: ObjectiveProgressT,
) {
  if (input.configKey !== "progressRef" || !progress) return {};
  return {
    candidates: progress.candidates,
    suggestion: progress.suggestion,
    description: t("progressDescription", { value: "{value}", target: "{target}" }),
    issue: progress.resolution?.ok === false ? progress.resolution.message : undefined,
    preview: progress.resolution?.ok
      ? `${operandLabel(progress.resolution.progress.current, resources)} → ${operandLabel(progress.resolution.progress.target, resources)}`
      : undefined,
  };
}

/** The Variable, External Value or literal an operand names, for a brief on-card preview. */
function operandLabel(operand: StoryOperand, resources: StoryAuthoringResource[]): string {
  if (operand.kind === "literal") return String(operand.value);
  const key = operand.kind === "variable" ? operand.variableKey : operand.externalKey;
  return resources.find((resource) => resource.key === key)?.label ?? key;
}
