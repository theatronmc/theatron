import type { CompositionComponentDetail, FlowVariableSummary } from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource, StoryValueScope, StoryValueType } from "@/features/studio-flow/components/story/story-authoring-model";
import { type FlowVariablesT } from "@/features/studio-flow/components/flow/external-variable-form";
import { isRecord } from "@/features/studio-flow/components/flow/variables/variable-draft";

export function variableToStoryResource(
  variable: CompositionComponentDetail | FlowVariableSummary,
): StoryAuthoringResource {
  return {
    key: variable.key,
    label: variable.label,
    kind: variable.kind === "external-value" ? "external" : "variable",
    type: variable.body.type as StoryValueType,
    scope: variable.body.scope as StoryValueScope,
    publicAlias:
      typeof variable.body.publicAlias === "string"
        ? variable.body.publicAlias
        : undefined,
  };
}

export function typeLabel(type: string, t: FlowVariablesT): string {
  return type === "boolean"
    ? t("types.boolean")
    : type === "integer"
      ? t("types.integer")
      : type === "decimal"
        ? t("types.decimal")
        : t("types.enum");
}

export function hasGeneratedOrigin(metadata: Record<string, unknown>): boolean {
  return isRecord(metadata.generatedByObjective);
}
