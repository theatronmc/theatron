import { nodeFamily, type NodeReference } from "./families";

export function configPathValue(config: Record<string, unknown>, path: string): unknown {
  let value: unknown = config;
  for (const field of path.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, field)) return undefined;
    value = (value as Record<string, unknown>)[field];
  }
  return value;
}

function setPath(config: Record<string, unknown>, path: string, value: string): void {
  const fields = path.split(".");
  let record = config;
  for (const field of fields.slice(0, -1)) {
    const child = record[field];
    if (!child || typeof child !== "object" || Array.isArray(child)) record[field] = {};
    record = record[field] as Record<string, unknown>;
  }
  record[fields.at(-1)!] = value;
}

/** Family-owned identity allocation; labels, literal text and foreign references are preserved. */
export function allocatedNodeConfig(
  type: string,
  nodeId: string,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const family = nodeFamily(type);
  if (!family) throw new Error(`Unknown node family: ${type}`);
  const config = structuredClone({ ...family.defaultConfig, ...input });
  for (const identity of family.identities) {
    const value = identity.prefix + (identity.compact ? nodeId.replaceAll("-", "") : nodeId);
    for (const field of identity.fields) setPath(config, field, value);
    for (const field of identity.optionalFields ?? [])
      if (configPathValue(config, field) !== undefined) setPath(config, field, value);
  }
  return config;
}

/** Read/remap declared reference fields without touching labels, literals or other configuration. */
export function remapNodeConfigReferences(
  type: string,
  input: Record<string, unknown>,
  resolve: (value: string, reference: NodeReference) => string,
): Record<string, unknown> {
  const config = structuredClone(input);
  for (const reference of nodeFamily(type)?.references ?? []) {
    const value = configPathValue(config, reference.path);
    if (typeof value === "string") setPath(config, reference.path, resolve(value, reference));
    else if (Array.isArray(value) && reference.kind === "node") {
      // Reference inputs can contain a list of node identities. Preserve invalid values for grammar diagnostics.
      let parent = config;
      const fields = reference.path.split(".");
      for (const field of fields.slice(0, -1)) parent = parent[field] as Record<string, unknown>;
      parent[fields.at(-1)!] = value.map((entry) => (typeof entry === "string" ? resolve(entry, reference) : entry));
    }
  }
  return config;
}
