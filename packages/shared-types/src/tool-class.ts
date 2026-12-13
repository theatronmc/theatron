/**
 * The `theatron:tool-class` capability's configuration, validated by one function for every TypeScript layer: the qualified class
 * key a Custom Item declares itself as, which break rules match. The reference ranks a free-form type string as a mining tier;
 * Theatron matches a class and expresses progression through rule order and native materials and tags.
 */
export const TOOL_CLASS_CAPABILITY = "theatron:tool-class";

export const TOOL_CLASS_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;

const TOOL_CLASS_FIELDS: ReadonlySet<string> = new Set(["classKey"]);

export interface ToolClassIssue {
  path: string;
  code: string;
  message: string;
}

/** Both forms require the key (projection has no default to invent) and refuse an unknown field and a key in the `minecraft:`
 * namespace, reserved for native materials and tags. */
export function validateToolClassConfig(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
): ToolClassIssue[] {
  const issues: ToolClassIssue[] = [];
  const add = (at: string, code: string, message: string) => issues.push({ path: at, code, message });
  for (const field of Object.keys(config)) {
    if (!TOOL_CLASS_FIELDS.has(field)) add(`${path}.${field}`, "unsupported", `Tool class has no "${field}" field.`);
  }
  const classKey = config.classKey;
  if (classKey === undefined) {
    add(`${path}.classKey`, "type", `A qualified tool class key is required (${form}).`);
  } else if (typeof classKey !== "string" || !TOOL_CLASS_KEY.test(classKey)) {
    add(`${path}.classKey`, "format", "Tool class key must be a namespaced key.");
  } else if (classKey.startsWith("minecraft:")) {
    add(`${path}.classKey`, "reserved", "Tool class key cannot use the minecraft namespace.");
  }
  return issues;
}
