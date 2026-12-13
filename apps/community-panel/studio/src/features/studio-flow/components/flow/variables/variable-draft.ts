import type { CompositionComponentDetail, FlowVariableSummary, ExternalValueBody } from "@apeyron-engineering/shared-types";
import type { StoryVariableBody, StoryValueScope, StoryValueType } from "@/features/studio-flow/components/story/story-authoring-model";
import { defaultStoryVariableBody } from "@/features/studio-flow/components/story/story-authoring-model";
import { externalVariableFieldErrors, type FlowVariablesT } from "@/features/studio-flow/components/flow/external-variable-form";

export type VariableDraft =
  | { label: string; kind: "variable"; body: StoryVariableBody }
  | { label: string; kind: "external-value"; body: ExternalValueBody };

export type VariableField =
  | "name"
  | "placeholder"
  | "type"
  | "scope"
  | "initialValue"
  | "min"
  | "max"
  | "scale"
  | "enumValues";

export type VariableFieldErrors = Partial<Record<VariableField, string>>;

export function hasVariableErrors(errors: VariableFieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

export function resetOneDescription(
  variable: CompositionComponentDetail | FlowVariableSummary | null,
  key: string,
  t: FlowVariablesT,
): string {
  const initial =
    variable && variable.key === key
      ? (variable.body as { initialValue?: unknown } | null)?.initialValue
      : undefined;
  if (initial === undefined || initial === null) {
    return t("resetDialog.descriptionOne");
  }
  return t("resetDialog.descriptionOneWithInitial", {
    initial: typeof initial === "boolean" ? (initial ? t("yes") : t("no")) : String(initial),
  });
}

export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function variableConstraints(body: StoryVariableBody): Record<string, unknown> {
  return "constraints" in body ? asRecord(body.constraints) : {};
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function draftChanged(
  variable: CompositionComponentDetail,
  draft: VariableDraft,
): boolean {
  return (
    variable.label !== draft.label ||
    JSON.stringify(variable.body) !== JSON.stringify(draft.body)
  );
}

export function newVariableDraft(): VariableDraft {
  return { label: "", kind: "variable", body: defaultStoryVariableBody("boolean", "player") };
}

export function variableDraft(variable: CompositionComponentDetail): VariableDraft {
  return variable.kind === "external-value"
    ? { label: variable.label, kind: "external-value", body: structuredClone(variable.body) as unknown as ExternalValueBody }
    : { label: variable.label, kind: "variable", body: structuredClone(variable.body) as StoryVariableBody };
}

export function validateVariableDraft(
  draft: VariableDraft,
  t: FlowVariablesT,
): VariableFieldErrors {
  if (draft.kind === "external-value") return externalVariableFieldErrors(draft.label, draft.body, t);
  const errors: VariableFieldErrors = {};
  if (!draft.label.trim()) errors.name = t("errors.nameRequired");
  const type = draft.body.type as StoryValueType;
  const scope = draft.body.scope as StoryValueScope;
  if (!["boolean", "integer", "decimal", "enum"].includes(type)) {
    errors.type = t("errors.invalidType");
    return errors;
  }
  if (!["player", "server"].includes(scope)) {
    errors.scope = t("errors.invalidScope");
    return errors;
  }
  const constraints = variableConstraints(draft.body);
  if (type === "boolean" && typeof draft.body.initialValue !== "boolean") {
    errors.initialValue = t("errors.invalidInitial");
    return errors;
  }
  if (type === "integer") {
    const initial = draft.body.initialValue;
    const min = constraints.min;
    const max = constraints.max;
    if (!(typeof initial === "number" && Number.isSafeInteger(initial))) {
      errors.initialValue = t("errors.wholeNumber");
    }
    if (!(typeof min === "number" && Number.isSafeInteger(min))) {
      errors.min = t("errors.wholeNumber");
    }
    if (!(typeof max === "number" && Number.isSafeInteger(max))) {
      errors.max = t("errors.wholeNumber");
    }
    if (hasVariableErrors(errors)) return errors;
    if ((min as number) > (max as number)) {
      errors.min = t("errors.minAboveMax");
      return errors;
    }
    if ((initial as number) < (min as number) || (initial as number) > (max as number)) {
      errors.initialValue = t("errors.initialOutside");
    }
    return errors;
  }
  if (type === "decimal") {
    const initial = draft.body.initialValue;
    const min = constraints.min;
    const max = constraints.max;
    const scale = constraints.scale;
    const decimalError = t("errors.canonicalDecimal");
    if (!(typeof initial === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(initial))) {
      errors.initialValue = decimalError;
    }
    if (!(typeof min === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(min))) {
      errors.min = decimalError;
    }
    if (!(typeof max === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(max))) {
      errors.max = decimalError;
    }
    if (!(typeof scale === "number" && Number.isInteger(scale) && scale >= 0 && scale <= 8)) {
      errors.scale = t("errors.precisionRange");
    }
    if (hasVariableErrors(errors)) return errors;
    if (decimalPlaces(initial as string) > (scale as number)) {
      errors.initialValue = t("errors.precisionLow");
    }
    if (decimalPlaces(min as string) > (scale as number)) {
      errors.min = t("errors.precisionLow");
    }
    if (decimalPlaces(max as string) > (scale as number)) {
      errors.max = t("errors.precisionLow");
    }
    if (hasVariableErrors(errors)) return errors;
    if (compareDecimalStrings(min as string, max as string) > 0) {
      errors.min = t("errors.minAboveMax");
      return errors;
    }
    if (
      compareDecimalStrings(initial as string, min as string) < 0 ||
      compareDecimalStrings(initial as string, max as string) > 0
    ) {
      errors.initialValue = t("errors.initialOutside");
    }
    return errors;
  }
  if (type === "enum") {
    const values = Array.isArray(constraints.values) ? constraints.values : [];
    if (
      !values.length ||
      values.length > 64 ||
      values.some(
        (value) =>
          typeof value !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(value),
      )
    ) {
      errors.enumValues = t("errors.enumInvalid");
    } else if (new Set(values).size !== values.length) {
      errors.enumValues = t("errors.enumUnique");
    }
    if (!values.includes(String(draft.body.initialValue))) {
      errors.initialValue = t("errors.initialNotInList");
    }
  }
  return errors;
}

export function decimalPlaces(value: string): number {
  return value.split(".")[1]?.length ?? 0;
}

export function compareDecimalStrings(left: string, right: string): number {
  const parse = (value: string) => {
    const negative = value.startsWith("-");
    const unsigned = negative ? value.slice(1) : value;
    const [integer, fraction = ""] = unsigned.split(".");
    return {
      negative,
      coefficient: BigInt(`${integer}${fraction}`),
      scale: fraction.length,
    };
  };
  const a = parse(left);
  const b = parse(right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const scale = Math.max(a.scale, b.scale);
  const aValue = a.coefficient * 10n ** BigInt(scale - a.scale);
  const bValue = b.coefficient * 10n ** BigInt(scale - b.scale);
  const result = aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
  return a.negative ? -result : result;
}
