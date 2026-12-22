import type { ExtensionConfiguration } from "@apeyron-engineering/shared-types/extensions";

export interface EntryResourceReference {
  kind: string;
  key: string;
  path: string;
}

/** Traverse only admitted schemas and already shape-validated configuration. */
export function entryResourceReferences(schema: ExtensionConfiguration, input: unknown): EntryResourceReference[] {
  const nodes = new Map(schema.nodes.map((node) => [node.id, node]));
  const references: EntryResourceReference[] = [];
  function visit(id: string, value: unknown, path: string) {
    const node = nodes.get(id)!;
    if (node.kind === "reference") references.push({ ...(value as { kind: string; key: string }), path });
    else if (node.kind === "object") {
      const data = value as Record<string, unknown>;
      for (const field of node.fields)
        if (Object.hasOwn(data, field.key)) visit(field.schema, data[field.key], `${path}.${field.key}`);
    } else if (node.kind === "list")
      (value as unknown[]).forEach((item, index) => visit(node.items, item, `${path}[${index}]`));
    else if (node.kind === "choice") {
      const choice = value as { tag: string; value: unknown };
      visit(node.variants.find((variant) => variant.key === choice.tag)!.schema, choice.value, `${path}.value`);
    }
  }
  visit(schema.root, input, "$");
  return references;
}
