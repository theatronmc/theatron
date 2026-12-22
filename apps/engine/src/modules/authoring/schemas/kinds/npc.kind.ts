import { z } from "zod";
import {
  CONTENT_KIND,
  NPC_CAPABILITIES,
  NPC_SCHEMA_VERSION_V2,
  validateNpcDefinitionV2,
} from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";
import { normalizeNpcScaleProperties } from "engine/modules/authoring/schemas/npc-scale.schema.ts";

const namespacedKey = z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/);

const propertyValue = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flag") }).strict(),
  z.object({ type: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ type: z.literal("integer"), value: z.number().int() }).strict(),
  z.object({ type: z.literal("decimal"), value: z.number().finite() }).strict(),
  z.object({ type: z.literal("text"), value: z.string() }).strict(),
  z.object({ type: z.literal("rich-text"), value: z.union([z.string(), z.array(z.string())]) }).strict(),
  z.object({ type: z.literal("namespaced-key"), value: namespacedKey }).strict(),
  z.object({ type: z.literal("color"), value: z.number().int().min(0).max(0xffffff) }).strict(),
  z.object({ type: z.literal("list"), value: z.array(z.unknown()) }).strict(),
  z.object({ type: z.literal("object"), value: z.record(z.string(), z.unknown()) }).strict(),
]);

const npcV2Schema = z
  .object({
    schemaVersion: z.literal(NPC_SCHEMA_VERSION_V2),
    id: namespacedKey,
    name: z.string().trim().min(1).max(64),
    entityType: namespacedKey,
    lifecycle: z
      .object({
        mode: z.enum(["persistent", "temporary", "unspawned", "per-viewer"]),
        ttlSeconds: z.number().int().min(1).optional(),
        respawn: z
          .object({
            enabled: z.boolean(),
            delaySeconds: z.number().int().min(0).max(86_400),
          })
          .strict(),
      })
      .strict(),
    properties: z.record(namespacedKey, propertyValue),
    traits: z
      .array(
        z
          .object({
            id: namespacedKey,
            version: z.number().int().min(1),
            config: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(64),
    tags: z.array(namespacedKey).max(64).optional(),
    extensions: z.record(namespacedKey, z.unknown()).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const issue of validateNpcDefinitionV2(value).issues) {
      ctx.addIssue({
        code: "custom",
        path: issue.path ? issue.path.split(".") : [],
        message: issue.message,
        params: { npcCode: issue.code },
      });
    }
  });

/**
 * Universal NPC Definition v2 (ADR-0058): one portable document composed from typed
 * capabilities. Placement remains outside this body, and what the NPC does lives on its page
 * (Sprint 154e-3d), while unknown namespaced extension data is preserved. The Studio receives the
 * same schema through the generic kind registry.
 */
export const npcKind: ContentKindSpec = {
  kind: CONTENT_KIND.NPC,
  label: "NPC",
  hint: "Complete character: identity, life, movement, appearance, physics, combat, events and traits",
  schemaVersion: NPC_SCHEMA_VERSION_V2,
  requiredCapabilities: [...NPC_CAPABILITIES],
  schema: npcV2Schema,
  normalize: (body) => ({
    ...body,
    properties: normalizeNpcScaleProperties(body.properties as Record<string, unknown>),
  }),
};
