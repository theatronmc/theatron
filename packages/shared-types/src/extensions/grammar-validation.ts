import { EXTENSION_LIMITS, canonicalExtensionJson } from "./canonical";
import { extensionStandardSchema } from "./standard-schema";
import type { ExtensionDiagnostic } from "./types";

type Rule = {
  $ref?: string;
  const?: unknown;
  enum?: readonly unknown[];
  anyOf?: readonly Rule[];
  type?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  items?: Rule;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  properties?: Readonly<Record<string, Rule>>;
  required?: readonly string[];
};
const definitions: Readonly<Record<string, Rule>> = extensionStandardSchema.$defs;

/** Only the platform-owned meta-schema is executable here. User schemas never become rules. */
export function validateExtensionGrammar(
  value: unknown,
  root:
    | "manifest"
    | "release"
    | "graph"
    | "compiledGraph"
    | "dependencyLock"
    | "publicationLock"
    | "publishedGraph"
    | "port",
): ExtensionDiagnostic[] {
  const errors: ExtensionDiagnostic[] = [];
  try {
    canonicalExtensionJson(value);
  } catch (error) {
    return [{ code: "extension.json", path: "$", message: String(error) }];
  }
  function visit(rule: Rule, input: unknown, path: string, output: ExtensionDiagnostic[]): void {
    if (output.length >= EXTENSION_LIMITS.diagnostics) return;
    const fail = (message: string) => {
      if (output.length < EXTENSION_LIMITS.diagnostics) output.push({ code: "extension.grammar", path, message });
    };
    if (rule.$ref) {
      visit(definitions[rule.$ref.slice("#/$defs/".length)], input, path, output);
      return;
    }
    if (rule.anyOf) {
      if (
        !rule.anyOf.some((alternative) => {
          const candidate: ExtensionDiagnostic[] = [];
          visit(alternative, input, path, candidate);
          return candidate.length === 0;
        })
      )
        fail("No supported variant matches this value");
      return;
    }
    if (Object.hasOwn(rule, "const") && input !== rule.const) fail(`Expected ${JSON.stringify(rule.const)}`);
    if (rule.enum && !rule.enum.includes(input)) fail("Unknown value");
    switch (rule.type) {
      case "string":
        if (typeof input !== "string") {
          fail("Expected string");
          break;
        }
        if (
          (rule.minLength !== undefined && [...input].length < rule.minLength) ||
          (rule.maxLength !== undefined && [...input].length > rule.maxLength)
        )
          fail("String length is outside limits");
        if (rule.pattern && !new RegExp(rule.pattern, "u").test(input)) fail("String has invalid format");
        break;
      case "integer":
        if (typeof input !== "number" || !Number.isSafeInteger(input)) fail("Expected safe integer");
        else if (
          (rule.minimum !== undefined && input < rule.minimum) ||
          (rule.maximum !== undefined && input > rule.maximum)
        )
          fail("Integer is outside limits");
        break;
      case "boolean":
        if (typeof input !== "boolean") fail("Expected boolean");
        break;
      case "array":
        if (!Array.isArray(input)) {
          fail("Expected array");
          break;
        }
        if (
          (rule.minItems !== undefined && input.length < rule.minItems) ||
          (rule.maxItems !== undefined && input.length > rule.maxItems)
        )
          fail("Array length is outside limits");
        if (rule.uniqueItems && new Set(input.map((v) => canonicalExtensionJson(v))).size !== input.length)
          fail("Array items must be unique");
        input.forEach((item, i) => visit(rule.items!, item, `${path}[${i}]`, output));
        break;
      case "object":
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          fail("Expected object");
          break;
        }
        for (const key of Object.keys(input)) {
          if (!Object.hasOwn(rule.properties!, key)) fail(`Unknown property: ${key}`);
          else visit(rule.properties![key], (input as Record<string, unknown>)[key], `${path}.${key}`, output);
        }
        for (const key of rule.required ?? []) if (!Object.hasOwn(input, key)) fail(`Missing property: ${key}`);
        break;
    }
  }
  visit(definitions[root], value, "$", errors);
  return errors.slice(0, EXTENSION_LIMITS.diagnostics);
}
