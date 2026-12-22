import type { AuthoringResourceDiagnostic } from "./authoring";

type StoryComparisonSelection =
  | { comparisons: "all" }
  | { comparisons: "without-variables" }
  | { comparisons: "reading-variable"; variableKey: string };

export function storyConditionTypeIssue(
  value: unknown,
  variables: Map<string, Record<string, unknown>>,
  externalValues: Map<string, Record<string, unknown>>,
  selection: StoryComparisonSelection = { comparisons: "all" },
): string | null {
  if (!value || typeof value !== "object") return "The Story condition is malformed.";
  const condition = value as Record<string, unknown>;
  if (condition.op === "not") return storyConditionTypeIssue(condition.condition, variables, externalValues, selection);
  if ((condition.op === "and" || condition.op === "or") && Array.isArray(condition.conditions)) {
    for (const child of condition.conditions) {
      const issue = storyConditionTypeIssue(child, variables, externalValues, selection);
      if (issue) return issue;
    }
    return null;
  }
  const left = asRecord(condition.left);
  const right = asRecord(condition.right);
  const referencedKeys = [left, right]
    .filter((operand) => operand.kind === "variable")
    .map((operand) => operand.variableKey);
  if (!comparisonIsSelected(selection, referencedKeys)) return null;
  const referenceType = (operand: Record<string, unknown>): string | null => {
    if (operand.kind === "variable" && typeof operand.variableKey === "string")
      return String(variables.get(operand.variableKey)?.type ?? "");
    if (operand.kind === "external" && typeof operand.externalKey === "string")
      return String(externalValues.get(operand.externalKey)?.type ?? "");
    return null;
  };
  const leftType = referenceType(left);
  const rightType = referenceType(right);
  const expected = leftType || rightType;
  if (leftType && rightType && leftType !== rightType) return "The Story condition operands have incompatible types.";
  if (!expected) return "A Story comparison needs at least one typed Variable or External Value.";
  const literalValid = (operand: Record<string, unknown>): boolean =>
    operand.kind !== "literal" ||
    (expected === "boolean" && typeof operand.value === "boolean") ||
    (expected === "integer" && typeof operand.value === "number" && Number.isSafeInteger(operand.value)) ||
    ((expected === "decimal" || expected === "enum") && typeof operand.value === "string");
  if (!literalValid(left) || !literalValid(right)) return `The Story condition needs ${expected} operands.`;
  if (["gt", "gte", "lt", "lte"].includes(String(condition.op)) && expected !== "integer" && expected !== "decimal") {
    return `Ordering is not allowed for the ${expected} type.`;
  }
  return null;
}

function comparisonIsSelected(selection: StoryComparisonSelection, referencedKeys: readonly unknown[]): boolean {
  if (selection.comparisons === "without-variables") return referencedKeys.length === 0;
  if (selection.comparisons === "reading-variable") return referencedKeys.includes(selection.variableKey);
  return true;
}

function valueFitsVariableType(type: unknown, value: unknown, constraints: unknown): boolean {
  if (type === "boolean") return typeof value === "boolean";
  if (type === "integer") return typeof value === "number" && Number.isSafeInteger(value);
  if (type === "decimal")
    return (
      (typeof value === "number" && Number.isFinite(value)) ||
      (typeof value === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))
    );
  if (type === "enum")
    return (
      typeof value === "string" &&
      Array.isArray((constraints as Record<string, unknown>)?.values) &&
      ((constraints as Record<string, unknown>).values as unknown[]).includes(value)
    );
  return false;
}

export function storyMutationValueDiagnostic(
  body: Record<string, unknown>,
  config: Record<string, unknown>,
  path: string,
  code: string,
): AuthoringResourceDiagnostic | null {
  const operation = config.operation ?? "set";
  const type = body.type;
  const value = config.value;
  const numeric = type === "integer" || type === "decimal";
  if (operation === "add" && !numeric)
    return {
      code,
      path: `${path}.operation`,
      message: "Add needs a numeric Variable.",
    };
  const compatible = valueFitsVariableType(type, value, body.constraints);
  if (!compatible)
    return {
      code,
      path: `${path}.value`,
      message: `The value is not compatible with the ${String(type)} Variable.`,
    };
  if (operation === "set" && (type === "integer" || type === "decimal")) {
    const constraints = body.constraints as Record<string, unknown>;
    const number = Number(value);
    const min = Number(constraints.min);
    const max = Number(constraints.max);
    if (number < min || number > max)
      return {
        code,
        path: `${path}.value`,
        message: "The value does not respect the Variable limits.",
      };
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function trimTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits.charCodeAt(end - 1) === 48) end--;
  return digits.slice(0, end);
}

export function storyValueConstraintIssue(
  body: Record<string, unknown>,
  value: unknown,
  operation = "set",
): string | null {
  const constraints = asRecord(body.constraints);
  if (body.type === "enum" && Array.isArray(constraints.values) && !constraints.values.includes(value))
    return "The value is not one of the Variable options.";
  if (
    body.type === "integer" &&
    operation === "set" &&
    typeof value === "number" &&
    (value < Number(constraints.min) || value > Number(constraints.max))
  )
    return "The value does not respect the Variable limits.";
  if (body.type !== "decimal") return null;
  const decimal = String(value);
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(decimal) || decimal.length > 1000)
    return "The value needs a canonical decimal.";
  const fraction = trimTrailingZeros(decimal.split(".")[1] ?? "");
  const scale = Number(constraints.scale);
  if (fraction.length > scale) return "The value exceeds the Variable scale.";
  const coefficient = (raw: string) => {
    const [integer, fractional = ""] = raw.split(".");
    return BigInt(`${integer}${trimTrailingZeros(fractional).padEnd(scale, "0")}`);
  };
  if (operation === "set") {
    const number = coefficient(decimal);
    if (number < coefficient(String(constraints.min)) || number > coefficient(String(constraints.max)))
      return "The value does not respect the Variable limits.";
  }
  return null;
}

export function storyConditionConstraintIssue(
  value: unknown,
  variables: Map<string, Record<string, unknown>>,
  variableKey?: string,
): string | null {
  const condition = asRecord(value);
  if (condition.op === "not") return storyConditionConstraintIssue(condition.condition, variables, variableKey);
  if (Array.isArray(condition.conditions)) {
    for (const child of condition.conditions) {
      const issue = storyConditionConstraintIssue(child, variables, variableKey);
      if (issue) return issue;
    }
    return null;
  }
  const left = asRecord(condition.left);
  const right = asRecord(condition.right);
  for (const [reference, literal] of [
    [left, right],
    [right, left],
  ]) {
    if (reference?.kind !== "variable" || literal?.kind !== "literal") continue;
    if (variableKey && reference.variableKey !== variableKey) continue;
    const body = variables.get(String(reference.variableKey));
    if (body) {
      const issue = storyValueConstraintIssue(body, literal.value);
      if (issue) return issue;
    }
  }
  return null;
}
