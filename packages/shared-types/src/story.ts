import { compareCodeUnits } from "./code-unit-order";

/** Exact Story decimal strings: bounded to the extension value domain, with authored scale at most eight. */
export const STORY_DECIMAL_PATTERN = /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,8})?$/;

export type StoryScalar = boolean | number | string;
export type StoryOperand =
  | { kind: "variable"; variableKey: string }
  | { kind: "external"; externalKey: string }
  | { kind: "literal"; value: StoryScalar };

export type StoryCondition =
  | { op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte"; left: StoryOperand; right: StoryOperand }
  | { op: "and" | "or"; conditions: StoryCondition[] }
  | { op: "not"; condition: StoryCondition };

/** Ordered, portable completion effects owned by a Quest definition. */
export type QuestReward = QuestItemReward | QuestExperienceReward;

export interface QuestItemReward {
  /** Stable authoring identity; list position is presentation and delivery order only. */
  key: string;
  type: "item";
  itemKey: string;
  amount: number;
}

export interface QuestExperienceReward {
  /** Stable authoring identity; list position is presentation and delivery order only. */
  key: string;
  type: "experience";
  mode: "points" | "levels";
  amount: number;
}

export const STORY_CONDITION_LIMITS = {
  depth: 8,
  operands: 64,
  references: 32,
  dependencyFanOut: 64,
} as const;

export interface StoryConditionAnalysis {
  depth: number;
  operands: number;
  references: Set<string>;
  externalReferences: Set<string>;
}

/** Structural and complexity validation; type compatibility is checked by the Engine catalog. */
export function analyzeStoryCondition(value: unknown): StoryConditionAnalysis {
  const references = new Set<string>();
  const externalReferences = new Set<string>();
  let operands = 0;
  const visitOperand = (operand: unknown): void => {
    if (!operand || typeof operand !== "object") throw new TypeError("Story condition operand is required");
    const item = operand as Record<string, unknown>;
    if (item.kind === "variable" && typeof item.variableKey === "string" && item.variableKey.length > 0) {
      references.add(item.variableKey);
    } else if (item.kind === "external" && typeof item.externalKey === "string" && item.externalKey.length > 0) {
      externalReferences.add(item.externalKey);
    } else if (item.kind !== "literal" || !["boolean", "number", "string"].includes(typeof item.value)) {
      throw new TypeError("Story condition operand is invalid");
    }
    operands++;
  };
  const visit = (condition: unknown, depth: number): number => {
    if (depth > STORY_CONDITION_LIMITS.depth || !condition || typeof condition !== "object") {
      throw new TypeError("Story condition exceeds its depth or is malformed");
    }
    const item = condition as Record<string, unknown>;
    if (["eq", "neq", "gt", "gte", "lt", "lte"].includes(String(item.op))) {
      visitOperand(item.left);
      visitOperand(item.right);
      return depth;
    }
    if (item.op === "not") return Math.max(depth, visit(item.condition, depth + 1));
    if (
      (item.op === "and" || item.op === "or") &&
      Array.isArray(item.conditions) &&
      item.conditions.length >= 1 &&
      item.conditions.length <= STORY_CONDITION_LIMITS.operands
    ) {
      return Math.max(depth, ...item.conditions.map((child) => visit(child, depth + 1)));
    }
    throw new TypeError("Story condition operator is invalid");
  };
  const depth = visit(value, 1);
  if (operands > STORY_CONDITION_LIMITS.operands) throw new TypeError("Story condition has too many operands");
  if (references.size + externalReferences.size > STORY_CONDITION_LIMITS.references)
    throw new TypeError("Story condition has too many references");
  return { depth, operands, references, externalReferences };
}

/** Flow Book's strict authored envelope; legacy/scoped condition acceptance stays unchanged. */
export function isStrictStoryCondition(value: unknown): boolean {
  try {
    analyzeStoryCondition(value);
  } catch {
    return false;
  }
  const exactKeys = (record: Record<string, unknown>, expected: string[]) =>
    Object.keys(record).sort(compareCodeUnits).join(",") === expected.toSorted(compareCodeUnits).join(",");
  const key = (value: unknown) =>
    typeof value === "string" && /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(value);
  const operand = (value: unknown): boolean => {
    const item = value as Record<string, unknown>;
    if (item.kind === "variable") return exactKeys(item, ["kind", "variableKey"]) && key(item.variableKey);
    if (item.kind === "external") return exactKeys(item, ["kind", "externalKey"]) && key(item.externalKey);
    return (
      exactKeys(item, ["kind", "value"]) &&
      (typeof item.value === "boolean" ||
        (typeof item.value === "number" && Number.isFinite(item.value)) ||
        (typeof item.value === "string" && item.value.length <= 1000))
    );
  };
  const condition = (value: unknown): boolean => {
    const item = value as Record<string, unknown>;
    if (item.op === "not") return exactKeys(item, ["op", "condition"]) && condition(item.condition);
    if (item.op === "and" || item.op === "or")
      return exactKeys(item, ["op", "conditions"]) && (item.conditions as unknown[]).every(condition);
    return exactKeys(item, ["op", "left", "right"]) && operand(item.left) && operand(item.right);
  };
  return condition(value);
}
