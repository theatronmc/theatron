"use client";

import { extensionStandardSchema, type ExtensionEntry } from "@apeyron-engineering/shared-types/extensions";
import { useResourceNameBatches } from "@/features/studio-flow/api/resource-catalog";
import { settingObject } from "./setting-values";
import { ApiError } from "@/lib/api-transport";
import { compareStrings } from "@/lib/compare-strings";

const RESOURCE_KEY = new RegExp(extensionStandardSchema.$defs.resourceKey.pattern, "u");

export type ResourceName = {
  state: "loading" | "unavailable" | "missing" | "found";
  label?: string;
  unsupported?: boolean;
};

function references(entry: Pick<ExtensionEntry, "configuration">, value: unknown) {
  const nodes = new Map(entry.configuration.nodes.map((node) => [node.id, node]));
  const kinds = new Map<string, Set<string>>();
  let remaining = 50_000;
  let count = 0;
  function visit(id: string, current: unknown, depth: number) {
    if (--remaining < 0 || depth > 32 || count >= 128) return;
    const schema = nodes.get(id);
    const object = settingObject(current);
    if (
      schema?.kind === "reference" &&
      object?.kind === schema.target &&
      typeof object.key === "string" &&
      RESOURCE_KEY.test(object.key)
    ) {
      const keys = kinds.get(schema.target) ?? new Set<string>();
      if (!keys.has(object.key)) count++;
      keys.add(object.key);
      kinds.set(schema.target, keys);
    } else if (schema?.kind === "object" && object) {
      for (const field of schema.fields) {
        if (remaining < 0 || count >= 128) break;
        if (Object.hasOwn(object, field.key)) visit(field.schema, object[field.key], depth + 1);
      }
    } else if (schema?.kind === "list" && Array.isArray(current)) {
      for (const item of current) {
        if (remaining < 0 || count >= 128) break;
        visit(schema.items, item, depth + 1);
      }
    } else if (schema?.kind === "choice" && object) {
      const variant = schema.variants.find((row) => row.key === object.tag);
      if (variant) visit(variant.schema, object.value, depth + 1);
    }
  }
  visit(entry.configuration.root, value, 0);
  return [...kinds]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, keys]) => ({ kind, keys: [...keys].sort(compareStrings) }));
}

export function useResourceNames(serverId: string, entry: Pick<ExtensionEntry, "configuration">, value: unknown) {
  const batches = references(entry, value);
  const results = useResourceNameBatches(serverId, batches);
  return (kind: string, key: string): ResourceName => {
    const index = batches.findIndex((batch) => batch.kind === kind && batch.keys.includes(key));
    const result = results[index];
    if (!result || result.isError)
      return {
        state: "unavailable",
        unsupported: result?.error instanceof ApiError && result.error.status === 404,
      };
    if (result.isPending) return { state: "loading" };
    const found = result.data.items.find((row) => row.key === key);
    return found ? { state: "found", label: found.label } : { state: "missing" };
  };
}
