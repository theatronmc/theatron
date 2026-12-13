import { isRecord } from "../is-record";
import type { ExtensionSchemaNode } from "./types";

export function missingSuggestions(
  schema: Extract<ExtensionSchemaNode, { kind: "object" }>,
  value: Record<string, unknown>,
  nodes: Map<string, ExtensionSchemaNode>,
) {
  const defaults = isRecord(schema.default) ? schema.default : null;
  return Object.fromEntries(
    schema.fields.flatMap((field) => {
      if (Object.hasOwn(value, field.key)) return [];
      if (defaults && Object.hasOwn(defaults, field.key))
        return [[field.key, defaults[field.key]]];
      const child = nodes.get(field.schema);
      return child && Object.hasOwn(child, "default")
        ? [[field.key, child.default]]
        : [];
    }),
  );
}
