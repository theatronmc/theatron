import type {
  CompositionComponentDetail,
  FlowVariableSummary,
  ExternalValueBody,
} from "@apeyron-engineering/shared-types";
import type { StoryVariableBody } from "@/features/studio-flow/components/story/story-authoring-model";
import { defaultStoryVariableBody } from "@/features/studio-flow/components/story/story-authoring-model";
import {
  externalVariableFieldErrors,
  type FlowVariablesT,
} from "@/features/studio-flow/components/flow/external-variable-form";

export type VariableDraft =
  | { label: string; kind: "variable"; body: StoryVariableBody }
  | { label: string; kind: "external-value"; body: ExternalValueBody };

export type VariableField =
  "name" | "placeholder" | "type" | "scope" | "initialValue" | "min" | "max" | "scale" | "enumValues";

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
    variable && variable.key === key ? (variable.body as { initialValue?: unknown } | null)?.initialValue : undefined;
  if (initial === undefined || initial === null) {
    return t("resetDialog.descriptionOne");
  }
  let printed = String(initial);
  if (typeof initial === "boolean") printed = initial ? t("yes") : t("no");
  return t("resetDialog.descriptionOneWithInitial", { initial: printed });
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

export function draftChanged(variable: CompositionComponentDetail, draft: VariableDraft): boolean {
  return variable.label !== draft.label || JSON.stringify(variable.body) !== JSON.stringify(draft.body);
}

export function newVariableDraft(): VariableDraft {
  return { label: "", kind: "variable", body: defaultStoryVariableBody("boolean", "player") };
}

export function variableDraft(variable: CompositionComponentDetail): VariableDraft {
  return variable.kind === "external-value"
    ? {
        label: variable.label,
        kind: "external-value",
        body: structuredClone(variable.body) as unknown as ExternalValueBody,
      }
    : { label: variable.label, kind: "variable", body: structuredClone(variable.body) as StoryVariableBody };
}

const CANONICAL_DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function isCanonicalDecimal(value: unknown): value is string {
  return typeof value === "string" && CANONICAL_DECIMAL.test(value);
}

function isSafeIntegerValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function validateIntegerVariable(
  body: Extract<StoryVariableBody, { type: "integer" }>,
  constraints: Record<string, unknown>,
  errors: VariableFieldErrors,
  t: FlowVariablesT,
): VariableFieldErrors {
  const initial = body.initialValue;
  const min = constraints.min;
  const max = constraints.max;
  if (!isSafeIntegerValue(initial)) errors.initialValue = t("errors.wholeNumber");
  if (!isSafeIntegerValue(min)) errors.min = t("errors.wholeNumber");
  if (!isSafeIntegerValue(max)) errors.max = t("errors.wholeNumber");
  if (hasVariableErrors(errors)) return errors;
  if ((min as number) > (max as number)) {
    errors.min = t("errors.minAboveMax");
    return errors;
  }
  if (initial < (min as number) || initial > (max as number)) {
    errors.initialValue = t("errors.initialOutside");
  }
  return errors;
}

function validateDecimalVariable(
  body: Extract<StoryVariableBody, { type: "decimal" }>,
  constraints: Record<string, unknown>,
  errors: VariableFieldErrors,
  t: FlowVariablesT,
): VariableFieldErrors {
  const initial = body.initialValue;
  const min = constraints.min;
  const max = constraints.max;
  const scale = constraints.scale;
  const decimalError = t("errors.canonicalDecimal");
  if (!isCanonicalDecimal(initial)) errors.initialValue = decimalError;
  if (!isCanonicalDecimal(min)) errors.min = decimalError;
  if (!isCanonicalDecimal(max)) errors.max = decimalError;
  if (!(typeof scale === "number" && Number.isInteger(scale) && scale >= 0 && scale <= 8)) {
    errors.scale = t("errors.precisionRange");
  }
  if (hasVariableErrors(errors)) return errors;
  if (decimalPlaces(initial) > (scale as number)) errors.initialValue = t("errors.precisionLow");
  if (decimalPlaces(min as string) > (scale as number)) errors.min = t("errors.precisionLow");
  if (decimalPlaces(max as string) > (scale as number)) errors.max = t("errors.precisionLow");
  if (hasVariableErrors(errors)) return errors;
  if (compareDecimalStrings(min as string, max as string) > 0) {
    errors.min = t("errors.minAboveMax");
    return errors;
  }
  if (compareDecimalStrings(initial, min as string) < 0 || compareDecimalStrings(initial, max as string) > 0) {
    errors.initialValue = t("errors.initialOutside");
  }
  return errors;
}

function validateEnumVariable(
  body: Extract<StoryVariableBody, { type: "enum" }>,
  constraints: Record<string, unknown>,
  errors: VariableFieldErrors,
  t: FlowVariablesT,
): VariableFieldErrors {
  const values = Array.isArray(constraints.values) ? constraints.values : [];
  if (
    !values.length ||
    values.length > 64 ||
    values.some((value) => typeof value !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(value))
  ) {
    errors.enumValues = t("errors.enumInvalid");
  } else if (new Set(values).size !== values.length) {
    errors.enumValues = t("errors.enumUnique");
  }
  if (!values.includes(String(body.initialValue))) {
    errors.initialValue = t("errors.initialNotInList");
  }
  return errors;
}

export function validateVariableDraft(draft: VariableDraft, t: FlowVariablesT): VariableFieldErrors {
  if (draft.kind === "external-value") return externalVariableFieldErrors(draft.label, draft.body, t);
  const errors: VariableFieldErrors = {};
  if (!draft.label.trim()) errors.name = t("errors.nameRequired");
  const body = draft.body;
  if (!["boolean", "integer", "decimal", "enum"].includes(body.type)) {
    errors.type = t("errors.invalidType");
    return errors;
  }
  if (!["player", "server"].includes(body.scope)) {
    errors.scope = t("errors.invalidScope");
    return errors;
  }
  const constraints = variableConstraints(body);
  switch (body.type) {
    case "boolean":
      if (typeof body.initialValue !== "boolean") errors.initialValue = t("errors.invalidInitial");
      return errors;
    case "integer":
      return validateIntegerVariable(body, constraints, errors, t);
    case "decimal":
      return validateDecimalVariable(body, constraints, errors, t);
    case "enum":
      return validateEnumVariable(body, constraints, errors, t);
  }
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
  let result = 0;
  if (aValue < bValue) result = -1;
  else if (aValue > bValue) result = 1;
  return a.negative ? -result : result;
}
