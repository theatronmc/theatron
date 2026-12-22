import { load, JSON_SCHEMA } from "js-yaml";
import { ITEM_BUNDLE_LIMITS } from "./bundle";

export function parseExternalItemYaml(text: string): unknown {
  if (text.length > ITEM_BUNDLE_LIMITS.yamlBytes) throw new Error("The YAML file exceeds 1 MiB.");
  return load(text, { schema: JSON_SCHEMA, json: true });
}
