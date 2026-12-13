import { load, JSON_SCHEMA } from "js-yaml";
import { ITEM_BUNDLE_LIMITS } from "./bundle";

/**
 * Parses a vendor YAML with the JSON schema only: no custom tags, no functions, no anchors resolved
 * into code. Runs in the browser worker and on the engine alike; both parse the same bytes.
 */
export function parseExternalItemYaml(text: string): unknown {
  if (text.length > ITEM_BUNDLE_LIMITS.yamlBytes) throw new Error("The YAML file exceeds 1 MiB.");
  return load(text, { schema: JSON_SCHEMA, json: true });
}
