import { z } from "zod";
import {
  CONTENT_KIND,
  DEFAULT_REGION_POLICY,
  REGION_PERMISSION_FIELDS,
  REGION_CAPABILITIES,
  REGION_POLICY_STATE_FIELDS,
  REGION_SCHEMA_VERSION,
  normalizeRegionPolicy,
  type RegionPolicyStateField,
} from "@apeyron-engineering/shared-types";
import { regionSpatialSchema } from "../region-spatial.schema.ts";
import type { ContentKindSpec } from "../content-kind.ts";
import { scopedFlowSchema } from "../scoped-flow.schema.ts";

const statePolicy = z
  .enum(["inherit", "allow", "deny", "on", "off"])
  .default("inherit");
const statePolicyShape = Object.fromEntries(
  REGION_POLICY_STATE_FIELDS.map((field) => [field, statePolicy]),
) as Record<RegionPolicyStateField, typeof statePolicy>;
const minimumRankPolicy = z
  .object({
    trackId: z.string().trim().min(1).max(129),
    minimumRoleId: z.string().trim().min(1).max(129),
  })
  .passthrough();
const permissionPolicy = z.union([
  statePolicy,
  z.object({ mode: z.literal("inherit") }).passthrough(),
  z.object({ mode: z.literal("everyone") }).passthrough(),
  z.object({ mode: z.literal("nobody") }).passthrough(),
  z
    .object({
      mode: z.literal("roles"),
      roleIds: z.array(z.string().trim().min(1).max(129)).max(64),
      minimumRank: minimumRankPolicy.optional(),
    })
    .passthrough()
    .refine(
      (rule) => rule.roleIds.length > 0 || rule.minimumRank !== undefined,
      {
        message: "Select at least one role or a minimum rank",
      },
    ),
]);
for (const field of REGION_PERMISSION_FIELDS)
  statePolicyShape[field] = permissionPolicy as never;
const messagePolicy = z.union([
  z.object({ mode: z.literal("inherit") }).passthrough(),
  z.object({ mode: z.literal("silent") }).passthrough(),
  z
    .object({ mode: z.literal("custom"), text: z.string().min(1).max(240) })
    .passthrough(),
  z.string().max(240),
  z.null(),
]);
const entitySetPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("inherit") }).passthrough(),
  z
    .object({
      mode: z.literal("custom"),
      entities: z.array(z.string().regex(/^minecraft:[a-z0-9_./-]+$/)).max(128),
    })
    .passthrough(),
]);
const periodicHealthPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.enum(["inherit", "disabled"]) }).passthrough(),
  z
    .object({
      mode: z.enum(["heal", "damage"]),
      amount: z.number().positive().multipleOf(0.5),
      intervalSeconds: z.number().int().positive(),
      threshold: z.number().min(0).max(10).multipleOf(0.5),
    })
    .passthrough(),
]);
const periodicHungerPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.enum(["inherit", "disabled"]) }).passthrough(),
  z
    .object({
      mode: z.enum(["feed", "drain"]),
      amount: z.number().int().positive().max(20),
      intervalSeconds: z.number().int().positive(),
      threshold: z.number().int().min(0).max(20),
    })
    .passthrough(),
]);

/**
 * `region` — a place on the map with turnkey flags and attached modules.
 *
 * ## The shape
 *
 * A simple polygon in world X/Z. WorldGuard extrudes it through the world's complete vertical
 * range; authored Y bounds remain deliberately unavailable until the map gains a vertical mode.
 *
 * ## Flags are authored here and projected to WorldGuard
 *
 * pvp / build / entry / entryTitle / exitTitle are translated by the WorldGuard provider.
 * `inherit` means
 * "leave the WorldGuard flag unset" and is the default, so a fresh region changes nothing until
 * an author opts in. WorldGuard is mandatory for protected Region behavior; Theatron no longer
 * maintains a second protection engine.
 *
 * ## Modules are the open axis
 *
 * `modules` is where "in this region you can do whatever you want" lives. Each entry is an
 * instance of a registered {@link ModuleSpec} (the n8n idea: unlimited pluggable behaviours).
 * The region schema only checks the SHAPE of an instance — id, type, config-as-object; the
 * real gate is the {@link ModuleRegistry}, run by the service, which validates each `config`
 * against its module's own schema and stamps its version. Keeping the per-module gate out of
 * here is what stops the region kind from having to know what a module does.
 */
export const regionKind: ContentKindSpec = {
  kind: CONTENT_KIND.REGION,
  label: "Region",
  hint: "An area on the map: flags (pvp, build…) and modules that give it behavior",
  schemaVersion: REGION_SCHEMA_VERSION,
  // The region itself renders nothing; its modules declare what they need. Capabilities are
  // computed from the attached modules at package time, never typed here.
  requiredCapabilities: [...REGION_CAPABILITIES],
  schema: z
    .object({
      key: z.string().min(1).max(129).optional(),
      label: z.string().min(1).max(160).optional(),
      ...regionSpatialSchema.shape,
      /** Higher wins where nested regions disagree on a flag. */
      priority: z.number().int().min(0).max(1000).default(0),
      /** Portable authored key of the optional parent Region. Resolved at snapshot compile time. */
      parentKey: z.string().trim().min(1).max(129).nullable().default(null),
      flags: z
        .object({
          ...statePolicyShape,
          gameMode: z
            .enum(["inherit", "survival", "adventure", "creative", "spectator"])
            .default("inherit"),
          weather: z
            .enum(["inherit", "clear", "rain", "thunder"])
            .default("inherit"),
          denySpawn: entitySetPolicy.default({ mode: "inherit" }),
          periodicHealth: periodicHealthPolicy.default({ mode: "inherit" }),
          periodicHunger: periodicHungerPolicy.default({ mode: "inherit" }),
          denyMessage: messagePolicy.default({ mode: "inherit" }),
          entryDenyMessage: messagePolicy.default({ mode: "inherit" }),
          exitDenyMessage: messagePolicy.default({ mode: "inherit" }),
          entryTitle: messagePolicy.default({ mode: "inherit" }),
          entrySubtitle: messagePolicy.default({ mode: "inherit" }),
          exitTitle: messagePolicy.default({ mode: "inherit" }),
          exitSubtitle: messagePolicy.default({ mode: "inherit" }),
        })
        .passthrough()
        .default(DEFAULT_REGION_POLICY as never),
      /**
       * Attached behaviours. Only the shape is checked here; the ModuleRegistry validates each
       * `config` and stamps `schemaVersion`. `config` is a free object so a module the region
       * schema never heard of still round-trips.
       */
      modules: z
        .array(
          z
            .object({
              id: z.string().min(1),
              type: z.string().min(1),
              schemaVersion: z.number().int().optional(),
              config: z.record(z.string(), z.unknown()).default({}),
            })
            .passthrough(),
        )
        .default([]),
      flow: scopedFlowSchema.optional(),
    })
    .passthrough(),
  normalize: (body) => {
    const flags = normalizeRegionPolicy(body.flags);
    delete flags.greeting;
    return { ...body, flags };
  },
};
