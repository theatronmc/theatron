import { present } from "engine/shared/present.ts";
import type { ExtensionConfiguration } from "@apeyron-engineering/shared-types/extensions";

export interface EntryResourceReference {
  kind: string;
  key: string;
  path: string;
}

export function entryResourceReferences(schema: ExtensionConfiguration, input: unknown): EntryResourceReference[] {
  const nodes = new Map(schema.nodes.map((node) => [node.id, node]));
  const references: EntryResourceReference[] = [];
  function visit(id: string, value: unknown, path: string) {
    const node = present(nodes.get(id), `schema node ${id}`);
    if (node.kind === "reference") references.push({ ...(value as { kind: string; key: string }), path });
    else if (node.kind === "object") {
      const data = value as Record<string, unknown>;
      for (const field of node.fields)
        if (Object.hasOwn(data, field.key)) visit(field.schema, data[field.key], `${path}.${field.key}`);
    } else if (node.kind === "list")
      (value as unknown[]).forEach((item, index) => visit(node.items, item, `${path}[${index}]`));
    else if (node.kind === "choice") {
      const choice = value as { tag: string; value: unknown };
      const variant = present(
        node.variants.find((candidate) => candidate.key === choice.tag),
        `schema variant ${choice.tag}`,
      );
      visit(variant.schema, choice.value, `${path}.value`);
    }
  }
  visit(schema.root, input, "$");
  return references;
}
