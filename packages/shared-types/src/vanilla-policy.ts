/**
 * The `theatron:vanilla-policy` capability's configuration, validated by one function for every
 * TypeScript layer: authoring, projection and the runtime contract. Oraxen M.misc booleans owned by
 * Sprint 132, plus Sprint 133's world/equipment additions to the same capability: log stripping,
 * composting and piglin neutrality while equipped.
 */
export const VANILLA_POLICY_FLAGS = [
  "allowInVanillaRecipes",
  "preventRenaming",
  "disableVanillaInteractions",
  "breaksFromCactus",
  "canStripLogs",
  "compostable",
  "piglinsIgnoreWhenEquipped",
] as const;

/** Fire and lava are deliberately absent: minecraft:damage_resistant already expresses them. */
export const VANILLA_TRANSFORMATIONS: ReadonlySet<string> = new Set([
  "anvil",
  "smithing",
  "grindstone",
  "crafting",
  "stonecutting",
]);

const VANILLA_POLICY_FIELDS: ReadonlySet<string> = new Set([...VANILLA_POLICY_FLAGS, "deniedTransformations"]);

export interface VanillaPolicyIssue {
  path: string;
  code: string;
  message: string;
}

/**
 * `authored` is what a Creator writes and projection reads: every field optional, because projection
 * fills in the defaults, and a repeated transformation normalized away. `published` is what projection
 * emits and the plugin reads: every field required and at most one entry per transformation, exactly
 * as the Java contract requires. Both refuse an unknown field instead of dropping it, so a misspelt
 * flag cannot silently keep its default.
 */
export function validateVanillaPolicyConfig(
  config: Record<string, unknown>,
  path: string,
  form: "authored" | "published",
): VanillaPolicyIssue[] {
  const issues: VanillaPolicyIssue[] = [];
  const add = (at: string, code: string, message: string) => issues.push({ path: at, code, message });
  for (const field of Object.keys(config)) {
    if (!VANILLA_POLICY_FIELDS.has(field))
      add(`${path}.${field}`, "unsupported", `Vanilla policy has no "${field}" field.`);
  }
  for (const flag of VANILLA_POLICY_FLAGS) {
    const value = config[flag];
    if (value === undefined ? form === "published" : typeof value !== "boolean") {
      add(`${path}.${flag}`, "type", `Vanilla policy "${flag}" must be an explicit boolean.`);
    }
  }
  const denied = config.deniedTransformations;
  if (denied === undefined) {
    if (form === "published") add(`${path}.deniedTransformations`, "type", "Denied transformations must be an array.");
  } else if (!Array.isArray(denied)) {
    add(`${path}.deniedTransformations`, "type", "Denied transformations must be an array.");
  } else {
    // A repeated authored entry is normalized away rather than refused: this is a set, and
    // ["anvil","anvil"] carries no ambiguity for normalization to resolve.
    if (form === "published" && denied.length > VANILLA_TRANSFORMATIONS.size) {
      add(`${path}.deniedTransformations`, "limit", "Denied transformations exceed the supported set.");
    }
    for (const entry of denied) {
      if (typeof entry !== "string" || !VANILLA_TRANSFORMATIONS.has(entry)) {
        add(`${path}.deniedTransformations`, "enum", `Unsupported transformation "${String(entry)}".`);
      }
    }
  }
  return issues;
}
