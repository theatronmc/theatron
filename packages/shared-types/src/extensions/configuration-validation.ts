import { extensionStandardSchema } from "./standard-schema";
import { canonicalExtensionJson, EXTENSION_LIMITS } from "./canonical";
import type { ExtensionConfiguration, ExtensionDiagnostic, ExtensionSchemaNode } from "./types";

const DECIMAL = /^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,9})?$/u;
const RESOURCE_KEY = new RegExp(extensionStandardSchema.$defs.resourceKey.pattern, "u");
const LOCAL_KEY = /^[a-z][a-zA-Z0-9_]{0,63}$/u;
export function decimalUnits(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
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
    switch (node.kind) {
      case "boolean":
        if (typeof input !== "boolean") fail("Expected boolean");
        break;
      case "integer":
        if (
          typeof input !== "number" ||
          !Number.isSafeInteger(input) ||
          (node.minimum !== undefined && input < node.minimum) ||
          (node.maximum !== undefined && input > node.maximum)
        )
          fail("Expected integer within bounds");
        break;
      case "decimal":
        if (typeof input !== "string" || !DECIMAL.test(input))
          fail("Expected decimal string with at most 18 whole and 9 fractional digits");
        else if (
          (node.minimum !== undefined && decimalUnits(input) < decimalUnits(node.minimum)) ||
          (node.maximum !== undefined && decimalUnits(input) > decimalUnits(node.maximum))
        )
          fail("Decimal is outside bounds");
        break;
      case "string":
        if (typeof input !== "string" || [...input].length > node.maxLength)
          fail("Expected string within length bound");
        break;
      case "enum":
        if (typeof input !== "string" || !node.values.includes(input)) fail("Unknown enum value");
        break;
      case "reference":
        if (
          !input ||
          typeof input !== "object" ||
          Array.isArray(input) ||
          Object.keys(input).length !== 2 ||
          !Object.hasOwn(input, "kind") ||
          !Object.hasOwn(input, "key") ||
          (input as Record<string, unknown>).kind !== node.target ||
          typeof (input as Record<string, unknown>).key !== "string" ||
          !RESOURCE_KEY.test((input as Record<string, string>).key)
        )
          fail("Reference must identify the declared resource kind and a local key");
        break;
      case "list":
        if (!Array.isArray(input) || input.length > node.maxItems) {
          fail("Expected bounded list");
          break;
        }
        input.forEach((item, i) => visit(node.items, item, `${path}[${i}]`, depth + 1));
        break;
      case "object": {
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          fail("Expected object");
          break;
        }
        const fields = new Map(node.fields.map((f) => [f.key, f]));
        for (const key of Object.keys(input)) if (!fields.has(key)) fail(`Unknown field: ${key}`);
        for (const field of node.fields) {
          if (Object.hasOwn(input, field.key))
            visit(field.schema, (input as Record<string, unknown>)[field.key], `${path}.${field.key}`, depth + 1);
          else if (field.required) fail(`Missing field: ${field.key}`);
        }
        break;
      }
      case "choice": {
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          fail("Expected tagged choice");
          break;
        }
        const choice = input as Record<string, unknown>;
        const variant = node.variants.find((v) => v.key === choice.tag);
        if (
          Object.keys(choice).length !== 2 ||
          !Object.hasOwn(choice, "tag") ||
          !Object.hasOwn(choice, "value") ||
          !variant
        ) {
          fail("Choice requires supported tag and value");
          break;
        }
        visit(variant.schema, choice.value, `${path}.value`, depth + 1);
        break;
      }
    }
  }
  visit(root, value, "$", 0);
  return errors;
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
    if (!complete.has(node.id)) fail(node.id, "Unreachable schema node");
    if (!LOCAL_KEY.test(node.id) || ["constructor", "prototype", "__proto__"].includes(node.id))
      fail(node.id, "Reserved schema identifier");
    if (node.kind === "object" || node.kind === "choice") {
      const keys = node.kind === "object" ? node.fields.map((f) => f.key) : node.variants.map((v) => v.key);
      if (new Set(keys).size !== keys.length || keys.some((k) => ["constructor", "prototype", "__proto__"].includes(k)))
        fail(node.id, "Duplicate or reserved field/variant key");
    }
    if (
      node.kind === "integer" &&
      node.minimum !== undefined &&
      node.maximum !== undefined &&
      node.minimum > node.maximum
    )
      fail(node.id, "Reversed integer bounds");
    if (
      node.kind === "decimal" &&
      node.minimum !== undefined &&
      node.maximum !== undefined &&
      decimalUnits(node.minimum) > decimalUnits(node.maximum)
    )
      fail(node.id, "Reversed decimal bounds");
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
