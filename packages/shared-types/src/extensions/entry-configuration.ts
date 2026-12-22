import { decimalUnits, validateExtensionConfiguration } from "./configuration-validation";
import { EXTENSION_LIMITS } from "./canonical";
import type { ExtensionDiagnostic, ExtensionEntry, ExtensionSchemaNode } from "./types";

type EntryConstraint = ExtensionEntry["constraints"][number];

function constraintHolds(
  constraint: EntryConstraint,
  data: Record<string, unknown>,
  leftNode: ExtensionSchemaNode,
): boolean {
  const left = data[constraint.left],
    right = data[constraint.right];
  if (constraint.operator === "requires") return left !== true || Object.hasOwn(data, constraint.right);
  if (!Object.hasOwn(data, constraint.left) || !Object.hasOwn(data, constraint.right)) return true;
  const a = leftNode.kind === "decimal" ? decimalUnits(left as string) : left;
  const b = leftNode.kind === "decimal" ? decimalUnits(right as string) : right;
  return constraint.operator === "equal" ? a === b : (a as number | bigint) <= (b as number | bigint);
}

/** Bounded, declarative sibling constraints; no expressions or user-supplied validators. */
export function validateExtensionEntryConfiguration(
  entry: ExtensionEntry,
  input: unknown,
  root = entry.configuration.root,
): ExtensionDiagnostic[] {
  const errors = validateExtensionConfiguration(entry.configuration, input, root);
  if (errors.length) return errors;
  const nodes = new Map(entry.configuration.nodes.map((n) => [n.id, n]));
  function visit(id: string, value: unknown, path: string): void {
    if (errors.length >= EXTENSION_LIMITS.diagnostics) return;
    const node = nodes.get(id)!;
    if (node.kind === "object") {
      const data = value as Record<string, unknown>;
      for (const constraint of entry.constraints.filter((c) => c.schema === id)) {
        const leftNode = nodes.get(node.fields.find((f) => f.key === constraint.left)!.schema)!;
        if (!constraintHolds(constraint, data, leftNode))
          errors.push({
            code: "extension.constraint",
            path: `${path}.${constraint.left}`,
            message: constraint.message,
          });
      }
      for (const field of node.fields)
        if (Object.hasOwn(data, field.key)) visit(field.schema, data[field.key], `${path}.${field.key}`);
    } else if (node.kind === "list") {
      (value as unknown[]).forEach((item, index) => visit(node.items, item, `${path}[${index}]`));
    } else if (node.kind === "choice") {
      const choice = value as { tag: string; value: unknown };
      visit(node.variants.find((v) => v.key === choice.tag)!.schema, choice.value, `${path}.value`);
    }
  }
  visit(root, input, "$");
  return errors.slice(0, EXTENSION_LIMITS.diagnostics);
}
