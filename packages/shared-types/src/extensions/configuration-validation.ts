import { extensionStandardSchema } from "./standard-schema";
import { canonicalExtensionJson, EXTENSION_LIMITS } from "./canonical";
import type { ExtensionConfiguration, ExtensionDiagnostic, ExtensionSchemaNode } from "./types";

const DECIMAL = /^-?(0|[1-9]\d{0,17})(\.\d{1,9})?$/u;
const RESOURCE_KEY = new RegExp(extensionStandardSchema.$defs.resourceKey.pattern, "u");
const LOCAL_KEY = /^[a-z]\w{0,63}$/u;
export function decimalUnits(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? value.slice(1) : value).split(".");
  return (BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, "0"))) * (negative ? -1n : 1n);
}
export const schemaChildren = (node: ExtensionSchemaNode): string[] =>
  node.kind === "list"
    ? [node.items]
    : node.kind === "object"
      ? node.fields.map((f) => f.schema)
      : node.kind === "choice"
        ? node.variants.map((v) => v.schema)
        : [];

type SchemaNodeOf<K extends ExtensionSchemaNode["kind"]> = Extract<ExtensionSchemaNode, { kind: K }>;
type LeafSchemaNode = Exclude<ExtensionSchemaNode, SchemaNodeOf<"list" | "object" | "choice">>;
type Fail = (message: string) => unknown;
type VisitChild = (id: string, input: unknown, path: string) => void;

const RESERVED_KEYS = ["constructor", "prototype", "__proto__"];

function isPlainObject(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}

function integerFailure(node: SchemaNodeOf<"integer">, input: unknown): string | null {
  const outside =
    typeof input !== "number" ||
    !Number.isSafeInteger(input) ||
    (node.minimum !== undefined && input < node.minimum) ||
    (node.maximum !== undefined && input > node.maximum);
  return outside ? "Expected integer within bounds" : null;
}

function decimalFailure(node: SchemaNodeOf<"decimal">, input: unknown): string | null {
  if (typeof input !== "string" || !DECIMAL.test(input))
    return "Expected decimal string with at most 18 whole and 9 fractional digits";
  const outside =
    (node.minimum !== undefined && decimalUnits(input) < decimalUnits(node.minimum)) ||
    (node.maximum !== undefined && decimalUnits(input) > decimalUnits(node.maximum));
  return outside ? "Decimal is outside bounds" : null;
}

function referenceFailure(node: SchemaNodeOf<"reference">, input: unknown): string | null {
  const identifiesResource =
    isPlainObject(input) &&
    Object.keys(input).length === 2 &&
    Object.hasOwn(input, "kind") &&
    Object.hasOwn(input, "key") &&
    input.kind === node.target &&
    typeof input.key === "string" &&
    RESOURCE_KEY.test(input.key);
  return identifiesResource ? null : "Reference must identify the declared resource kind and a local key";
}

function leafFailure(node: LeafSchemaNode, input: unknown): string | null {
  switch (node.kind) {
    case "boolean":
      return typeof input === "boolean" ? null : "Expected boolean";
    case "integer":
      return integerFailure(node, input);
    case "decimal":
      return decimalFailure(node, input);
    case "string":
      return typeof input !== "string" || [...input].length > node.maxLength
        ? "Expected string within length bound"
        : null;
    case "enum":
      return typeof input !== "string" || !node.values.includes(input) ? "Unknown enum value" : null;
    case "reference":
      return referenceFailure(node, input);
  }
}

function visitObject(node: SchemaNodeOf<"object">, input: unknown, path: string, fail: Fail, visitChild: VisitChild) {
  if (!isPlainObject(input)) {
    fail("Expected object");
    return;
  }
  const fields = new Map(node.fields.map((f) => [f.key, f]));
  for (const key of Object.keys(input)) if (!fields.has(key)) fail(`Unknown field: ${key}`);
  for (const field of node.fields) {
    if (Object.hasOwn(input, field.key)) visitChild(field.schema, input[field.key], `${path}.${field.key}`);
    else if (field.required) fail(`Missing field: ${field.key}`);
  }
}

function visitChoice(node: SchemaNodeOf<"choice">, input: unknown, path: string, fail: Fail, visitChild: VisitChild) {
  if (!isPlainObject(input)) {
    fail("Expected tagged choice");
    return;
  }
  const variant = node.variants.find((v) => v.key === input.tag);
  if (Object.keys(input).length !== 2 || !Object.hasOwn(input, "tag") || !Object.hasOwn(input, "value") || !variant) {
    fail("Choice requires supported tag and value");
    return;
  }
  visitChild(variant.schema, input.value, `${path}.value`);
}

/** Shape/default validation; resource ownership and entry existence are catalog checks. */
export function validateExtensionConfiguration(
  schema: ExtensionConfiguration,
  value: unknown,
  root = schema.root,
): ExtensionDiagnostic[] {
  const errors: ExtensionDiagnostic[] = [];
  try {
    canonicalExtensionJson(value);
  } catch (error) {
    return [{ code: "extension.config-json", path: "$", message: String(error) }];
  }
  const nodes = new Map(schema.nodes.map((n) => [n.id, n]));
  let visits = 0;
  function visit(id: string, input: unknown, path: string, depth: number): void {
    if (errors.length >= EXTENSION_LIMITS.diagnostics) return;
    const fail = (message: string) => errors.push({ code: "extension.config", path, message });
    if (++visits > EXTENSION_LIMITS.values || depth > EXTENSION_LIMITS.depth) {
      fail("Configuration exceeds evaluation limits");
      return;
    }
    const node = nodes.get(id);
    if (!node) {
      fail(`Unknown schema node: ${id}`);
      return;
    }
    const visitChild: VisitChild = (childId, childInput, childPath) => visit(childId, childInput, childPath, depth + 1);
    switch (node.kind) {
      case "list":
        if (!Array.isArray(input) || input.length > node.maxItems) fail("Expected bounded list");
        else input.forEach((item, i) => visitChild(node.items, item, `${path}[${i}]`));
        break;
      case "object":
        visitObject(node, input, path, fail, visitChild);
        break;
      case "choice":
        visitChoice(node, input, path, fail, visitChild);
        break;
      default: {
        const message = leafFailure(node, input);
        if (message) fail(message);
      }
    }
  }
  visit(root, value, "$", 0);
  return errors;
}

function definitionNodeFailures(node: ExtensionSchemaNode, reachable: boolean): string[] {
  const failures: string[] = [];
  if (!reachable) failures.push("Unreachable schema node");
  if (!LOCAL_KEY.test(node.id) || RESERVED_KEYS.includes(node.id)) failures.push("Reserved schema identifier");
  if (node.kind === "object" || node.kind === "choice") {
    const keys = node.kind === "object" ? node.fields.map((f) => f.key) : node.variants.map((v) => v.key);
    if (new Set(keys).size !== keys.length || keys.some((k) => RESERVED_KEYS.includes(k)))
      failures.push("Duplicate or reserved field/variant key");
  }
  if (
    node.kind === "integer" &&
    node.minimum !== undefined &&
    node.maximum !== undefined &&
    node.minimum > node.maximum
  )
    failures.push("Reversed integer bounds");
  if (
    node.kind === "decimal" &&
    node.minimum !== undefined &&
    node.maximum !== undefined &&
    decimalUnits(node.minimum) > decimalUnits(node.maximum)
  )
    failures.push("Reversed decimal bounds");
  return failures;
}

export function validateConfigurationDefinition(schema: ExtensionConfiguration): ExtensionDiagnostic[] {
  const errors: ExtensionDiagnostic[] = [];
  const fail = (path: string, message: string) => {
    if (errors.length < EXTENSION_LIMITS.diagnostics) errors.push({ code: "extension.schema", path, message });
  };
  const nodes = new Map(schema.nodes.map((n) => [n.id, n]));
  if (nodes.size !== schema.nodes.length) fail("nodes", "Duplicate schema ID");
  if (nodes.get(schema.root)?.kind !== "object") fail("root", "Configuration root must be an object");
  const complete = new Map<string, number>();
  const active = new Set<string>();
  function walk(id: string): number {
    if (complete.has(id)) return complete.get(id)!;
    if (active.has(id)) {
      fail(id, "Recursive schema is forbidden");
      return EXTENSION_LIMITS.depth + 1;
    }
    const node = nodes.get(id);
    if (!node) {
      fail(id, "Missing schema reference");
      return 1;
    }
    active.add(id);
    const depth = 1 + Math.max(0, ...schemaChildren(node).map(walk));
    active.delete(id);
    complete.set(id, depth);
    if (depth > 16) fail(id, "Schema depth exceeds 16");
    return depth;
  }
  walk(schema.root);
  for (const node of schema.nodes) {
    for (const message of definitionNodeFailures(node, complete.has(node.id))) fail(node.id, message);
  }
  // Avoid evaluating defaults against an already invalid/cyclic schema.
  if (!errors.length)
    for (const node of schema.nodes)
      if (Object.hasOwn(node, "default")) {
        for (const error of validateExtensionConfiguration(schema, node.default, node.id))
          fail(`${node.id}.default${error.path.slice(1)}`, error.message);
      }
  return errors;
}
