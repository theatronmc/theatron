import type { FlowValueType } from "./flow";

/** A bounded, provider-neutral value reference used by Flow payloads. */
export type FlowValueRef =
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "context"; key: string }
  | { kind: "event"; key: string }
  | { kind: "story-variable"; variableKey: string };

export const FLOW_VALUE_CONTEXT_KEYS = [
  "player",
  "player.name",
  "player_uuid",
  "player.uuid",
  "world",
  "x",
  "y",
  "z",
  "npc",
  "region",
  "point",
] as const;

export const GLOBAL_FLOW_VALUE_CONTEXT_KEYS = [
  "player",
  "player.name",
  "player_uuid",
  "player.uuid",
  "world",
  "x",
  "y",
  "z",
] as const;

export const FLOW_VALUE_LIMITS = {
  text: 4096,
  key: 160,
  refs: 32,
} as const;

const semanticKey = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
const contextKey = /^[a-z][a-zA-Z0-9_.-]{0,63}$/;
const placeholder = /\{([^{}]+)\}/g;
const knownContextTypes: Readonly<Record<string, FlowValueType>> = {
  player: "player",
  "player.name": "string",
  player_uuid: "string",
  "player.uuid": "string",
  world: "string",
  x: "number",
  y: "number",
  z: "number",
  npc: "npc-key",
  region: "region-key",
  point: "point-key",
};

export function isFlowValueRef(value: unknown): value is FlowValueRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === "literal") {
    return (
      Object.keys(candidate).length === 2 &&
      (typeof candidate.value === "string" ||
        (typeof candidate.value === "number" && Number.isFinite(candidate.value)) ||
        typeof candidate.value === "boolean")
    );
  }
  if (candidate.kind === "context" || candidate.kind === "event")
    return Object.keys(candidate).length === 2 && typeof candidate.key === "string" && contextKey.test(candidate.key);
  return (
    candidate.kind === "story-variable" &&
    Object.keys(candidate).length === 2 &&
    typeof candidate.variableKey === "string" &&
    semanticKey.test(candidate.variableKey)
  );
}

export function flowValueRefIssues(
  value: unknown,
  expected: FlowValueType = "any",
  availableContext: readonly string[] = FLOW_VALUE_CONTEXT_KEYS,
  availableEventKeys?: readonly string[],
  availableEventTypes?: Readonly<Record<string, FlowValueType>>,
): string[] {
  if (!isFlowValueRef(value)) return ["value must be a FlowValueRef"];
  const ref = value;
  const keyIssues = unknownKeyIssues(ref, expected, availableContext, availableEventKeys, availableEventTypes);
  if (keyIssues.length > 0) return keyIssues;
  if (ref.kind === "story-variable" && expected === "variable-key")
    return ["story variable reference cannot be used as a variable key"];
  // An NPC, Region or Point comes from the node that is it, along a port.
  if (["npc", "region", "point"].includes(expected) && (ref.kind === "literal" || ref.kind === "story-variable"))
    return [`${expected} comes only from a node's port`];
  if (expected === "any" || expected === "story-value" || expected === "flow" || expected === "interaction-context")
    return [];
  if (ref.kind === "context") {
    const actual = knownContextTypes[ref.key];
    if (actual && !flowValueTypesCompatible(actual, expected))
      return [`context ${ref.key} is not compatible with ${expected}`];
  }
  if (ref.kind !== "literal") return [];
  return literalIssues(ref.value, expected);
}

function unknownKeyIssues(
  ref: FlowValueRef,
  expected: FlowValueType,
  availableContext: readonly string[],
  availableEventKeys: readonly string[] | undefined,
  availableEventTypes: Readonly<Record<string, FlowValueType>> | undefined,
): string[] {
  if (ref.kind === "context" && !availableContext.includes(ref.key)) return [`unknown context key: ${ref.key}`];
  if (ref.kind !== "event") return [];
  if (!contextKey.test(ref.key) || (availableEventKeys !== undefined && !availableEventKeys.includes(ref.key)))
    return [`unknown event key: ${ref.key}`];
  if (availableEventTypes === undefined) return [];
  const actual = availableEventTypes[ref.key];
  if (!actual) return [`unknown event key: ${ref.key}`];
  if (expected !== "any" && !flowValueTypesCompatible(actual, expected))
    return [`event ${ref.key} is not compatible with ${expected}`];
  return [];
}

function literalIssues(literal: unknown, expected: FlowValueType): string[] {
  if (expected === "boolean" && typeof literal !== "boolean") return ["literal must be boolean"];
  if (expected === "number" && (typeof literal !== "number" || !Number.isFinite(literal)))
    return ["literal must be finite number"];
  if (expected === "integer" && (typeof literal !== "number" || !Number.isSafeInteger(literal)))
    return ["literal must be integer"];
  if (
    [
      "string",
      "block-key",
      "block-interaction",
      "item-key",
      "npc-key",
      "region-key",
      "variable-key",
      "entity-type",
    ].includes(expected) &&
    typeof literal !== "string"
  )
    return ["literal must be string"];
  if (expected === "block-interaction" && literal !== "right-click" && literal !== "left-click")
    return ["invalid block interaction"];
  if (
    ["block-key", "item-key", "npc-key", "region-key", "point-key", "variable-key"].includes(expected) &&
    !semanticKey.test(literal as string)
  )
    return ["literal must be semantic key"];
  return [];
}

function flowValueTypesCompatible(actual: FlowValueType, expected: FlowValueType): boolean {
  if (actual === expected) return true;
  if (
    expected === "string" &&
    [
      "block-key",
      "item-key",
      "npc-key",
      "region-key",
      "point-key",
      "entity-type",
      "variable-key",
      "block-interaction",
    ].includes(actual)
  )
    return true;
  if (expected === "number" && actual === "integer") return true;
  return false;
}

/** Return placeholders in authored text. Unknown syntax is rejected by validators. */
export function flowTextReferences(text: unknown): string[] {
  if (typeof text !== "string" || text.length > FLOW_VALUE_LIMITS.text || hasControlCharacters(text)) return [];
  const refs: string[] = [];
  let match: RegExpExecArray | null;
  placeholder.lastIndex = 0;
  while ((match = placeholder.exec(text)) !== null) {
    refs.push(match[1] ?? "");
  }
  return refs;
}

export function flowTextReferenceIssues(
  text: unknown,
  availableContext: readonly string[] = FLOW_VALUE_CONTEXT_KEYS,
  availableEventKeys?: readonly string[],
): string[] {
  if (typeof text !== "string" || text.length === 0 || text.length > FLOW_VALUE_LIMITS.text)
    return ["text is required and bounded"];
  if (hasControlCharacters(text)) return ["text contains control characters"];
  const refs = flowTextReferences(text);
  if (refs.length > FLOW_VALUE_LIMITS.refs) return ["too many value references"];
  const issues: string[] = [];
  for (const ref of refs) {
    if (availableContext.includes(ref)) continue;
    if (
      ref.startsWith("event.") &&
      contextKey.test(ref.slice("event.".length)) &&
      (availableEventKeys === undefined || availableEventKeys.includes(ref.slice("event.".length)))
    )
      continue;
    if (ref.startsWith("variable:") && semanticKey.test(ref.slice("variable:".length))) continue;
    if (ref.startsWith("external:") && semanticKey.test(ref.slice("external:".length))) continue;
    issues.push(`unknown value reference: ${ref}`);
  }
  if ((text.match(/\{/g)?.length ?? 0) !== (text.match(/\}/g)?.length ?? 0))
    issues.push("unbalanced placeholder braces");
  return issues;
}

function hasControlCharacters(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export type FlowValueResolver = (ref: FlowValueRef) => string | number | boolean | null | undefined;

export function resolveFlowValue(ref: FlowValueRef, resolver: FlowValueResolver): string | number | boolean {
  if (!isFlowValueRef(ref)) throw new TypeError("Invalid FlowValueRef");
  const value = resolver(ref);
  if (value === undefined || value === null) throw new Error("Flow value unavailable");
  return value;
}

export function resolveFlowText(text: string, resolver: FlowValueResolver): string {
  const issues = flowTextReferenceIssues(text);
  if (issues.length > 0) throw new Error(issues[0]);
  return text.replace(placeholder, (_, token: string) => {
    const ref: FlowValueRef = token.startsWith("event.")
      ? { kind: "event", key: token.slice("event.".length) }
      : token.startsWith("variable:") || token.startsWith("external:")
        ? { kind: "story-variable", variableKey: token.slice(token.indexOf(":") + 1) }
        : { kind: "context", key: token };
    return String(resolveFlowValue(ref, resolver));
  });
}
