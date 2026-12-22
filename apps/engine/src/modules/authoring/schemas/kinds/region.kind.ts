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
import { regionSpatialSchema } from "engine/modules/authoring/schemas/region-spatial.schema.ts";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";
import { scopedFlowSchema } from "engine/modules/authoring/schemas/scoped-flow.schema.ts";

const statePolicy = z.enum(["inherit", "allow", "deny", "on", "off"]).default("inherit");
const statePolicyShape = Object.fromEntries(REGION_POLICY_STATE_FIELDS.map((field) => [field, statePolicy])) as Record<
  RegionPolicyStateField,
  typeof statePolicy
>;
const minimumRankPolicy = z
  .object({
    trackId: z.string().trim().min(1).max(129),
    minimumRoleId: z.string().trim().min(1).max(129),
  })
  .loose();
const permissionPolicy = z.union([
  statePolicy,
  z.object({ mode: z.literal("inherit") }).loose(),
  z.object({ mode: z.literal("everyone") }).loose(),
  z.object({ mode: z.literal("nobody") }).loose(),
  z
    .object({
      mode: z.literal("roles"),
      roleIds: z.array(z.string().trim().min(1).max(129)).max(64),
      minimumRank: minimumRankPolicy.optional(),
    })
    .loose()
    .refine((rule) => rule.roleIds.length > 0 || rule.minimumRank !== undefined, {
      message: "Select at least one role or a minimum rank",
    }),
]);
for (const field of REGION_PERMISSION_FIELDS) statePolicyShape[field] = permissionPolicy as never;
const messagePolicy = z.union([
  z.object({ mode: z.literal("inherit") }).loose(),
  z.object({ mode: z.literal("silent") }).loose(),
  z.object({ mode: z.literal("custom"), text: z.string().min(1).max(240) }).loose(),
  z.string().max(240),
  z.null(),
]);
const entitySetPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("inherit") }).loose(),
  z
    .object({
      mode: z.literal("custom"),
      entities: z.array(z.string().regex(/^minecraft:[a-z0-9_./-]+$/)).max(128),
    })
    .loose(),
]);
const periodicHealthPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.enum(["inherit", "disabled"]) }).loose(),
  z
    .object({
      mode: z.enum(["heal", "damage"]),
      amount: z.number().positive().multipleOf(0.5),
      intervalSeconds: z.number().int().positive(),
      threshold: z.number().min(0).max(10).multipleOf(0.5),
    })
    .loose(),
]);
const periodicHungerPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.enum(["inherit", "disabled"]) }).loose(),
  z
    .object({
      mode: z.enum(["feed", "drain"]),
      amount: z.number().int().positive().max(20),
      intervalSeconds: z.number().int().positive(),
      threshold: z.number().int().min(0).max(20),
    })
    .loose(),
]);

export const regionKind: ContentKindSpec = {
  kind: CONTENT_KIND.REGION,
  label: "Region",
  hint: "An area on the map: flags (pvp, build…) and modules that give it behavior",
  schemaVersion: REGION_SCHEMA_VERSION,
  requiredCapabilities: [...REGION_CAPABILITIES],
  schema: z
    .object({
      key: z.string().min(1).max(129).optional(),
      label: z.string().min(1).max(160).optional(),
      ...regionSpatialSchema.shape,
      priority: z.number().int().min(0).max(1000).default(0),
      parentKey: z.string().trim().min(1).max(129).nullable().default(null),
      flags: z
        .object({
          ...statePolicyShape,
          gameMode: z.enum(["inherit", "survival", "adventure", "creative", "spectator"]).default("inherit"),
          weather: z.enum(["inherit", "clear", "rain", "thunder"]).default("inherit"),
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
        .loose()
        .default(DEFAULT_REGION_POLICY as never),
      modules: z
        .array(
          z
            .object({
              id: z.string().min(1),
              type: z.string().min(1),
              schemaVersion: z.number().int().optional(),
              config: z.record(z.string(), z.unknown()).default({}),
            })
            .loose(),
        )
        .default([]),
      flow: scopedFlowSchema.optional(),
    })
    .loose(),
  normalize: (body) => {
    const flags = normalizeRegionPolicy(body.flags);
    delete flags.greeting;
    return { ...body, flags };
  },
};
