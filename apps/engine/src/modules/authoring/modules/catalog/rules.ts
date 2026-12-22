import { z } from "zod";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";

/**
 * RULES — modules that gate what may happen in a region beyond the turnkey flags: entry
 * conditions, item-use limits, inventory handling.
 */
export const ruleModules: ModuleSpec[] = [
  {
    type: "entry-requirement",
    label: "Entry requirement",
    hint: "Anyone entering must have one of the chosen roles or an item, or they are pushed back",
    category: "rules",
    schemaVersion: 3,
    requiredCapabilities: ["player"],
    targets: ["region"],
    schema: z
      .object({
        /** Provider keys of server roles. Any matching role satisfies this requirement. */
        requiredRoleKeys: z.array(z.string().min(1).max(64)).max(32).default([]),
        /** The `key` of an item the player must hold, or null. */
        requiresItemKey: z.string().max(120).nullable().default(null),
      })
      .refine((value) => value.requiredRoleKeys.length > 0 || Boolean(value.requiresItemKey), {
        message: "Choose at least one required role or item",
      }),
  },
  {
    type: "item-use-restriction",
    label: "Allowed items",
    hint: "Decides which items can be used or placed in the Region",
    category: "rules",
    schemaVersion: 3,
    requiredCapabilities: ["player"],
    targets: ["region"],
    schema: z
      .object({
        mode: z.enum(["allow-all", "deny-all", "allow-list", "deny-list"]).default("allow-all"),
        /** Portable item keys selected by the creator. */
        items: z.array(z.string().min(1).max(120)).max(128).default([]),
      })
      .refine((value) => !["allow-list", "deny-list"].includes(value.mode) || value.items.length > 0, {
        path: ["items"],
        message: "Add at least one item to the list",
      }),
  },
  {
    type: "keep-inventory",
    label: "Keep inventory",
    hint: "Keeps inventory, levels and experience on death",
    category: "rules",
    schemaVersion: 1,
    requiredCapabilities: ["player"],
    targets: ["region"],
    // Presence is the setting: removing the module restores normal death drops.
    schema: z.object({}),
  },
];
