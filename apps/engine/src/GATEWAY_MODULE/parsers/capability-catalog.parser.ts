import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  NPC_CAPABILITY_CATALOG,
  NPC_ENTITY_TYPE_CATALOG,
  NPC_ENTITY_TYPE_CATALOG_HASH,
  NPC_ENTITY_TYPE_CATALOG_VERSION,
  NPC_ENTITY_TYPE_MINECRAFT_VERSION,
  PAPER_1_21_4_PROPERTY_CATALOG,
  type ContentCapabilityCatalog,
  type NamespacedKey,
  type NpcCapabilityCatalog,
} from "@apeyron-engineering/shared-types";

const NAMESPACED_KEY = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const SHA_256 = /^[a-f0-9]{64}$/;

const namespacedKeySchema = z
  .string()
  .regex(NAMESPACED_KEY)
  .transform((value) => value as NamespacedKey);
const primitiveSchema = z.union([z.string(), z.number(), z.boolean()]);
const constraintsSchema = z.record(z.string(), primitiveSchema);

const contentPropertySchema = z.object({
  key: namespacedKeySchema,
  paperConstant: z.string().optional(),
  label: z.string().min(1),
  group: z.string().min(1),
  valueKind: z.enum([
    "flag",
    "boolean",
    "integer",
    "decimal",
    "text",
    "rich-text",
    "namespaced-key",
    "color",
    "list",
    "object",
  ]),
  support: z.enum(["editable", "derived", "read-only", "unsupported-with-reason"]),
  mode: z.enum(["essential", "advanced", "expert"]),
  description: z.string().optional(),
  reason: z.string().optional(),
  module: z.string().optional(),
  sinceMinecraft: z.string().optional(),
  constraints: constraintsSchema.optional(),
  requires: z.array(namespacedKeySchema).optional(),
  conflicts: z.array(namespacedKeySchema).optional(),
});

const contentCapabilitySchema = z.object({
  id: namespacedKeySchema,
  version: z.number().int(),
  label: z.string().min(1),
  description: z.string().optional(),
  compatiblePresets: z
    .array(z.enum(["item", "block", "tool", "weapon", "armor", "consumable", "furniture", "special", "blank"]))
    .optional(),
});

const npcEntityTypeSchema = z.object({
  key: namespacedKeySchema,
  labelIt: z.string().min(1),
  categoryIt: z.string().min(1),
  aliases: z.array(z.string().min(1)),
  locomotion: z.enum(["ground", "aquatic", "flying", "amphibious", "special"]),
  previewKey: namespacedKeySchema,
  capabilities: z.object({
    families: z.array(
      z.enum([
        "living",
        "humanoid",
        "animal",
        "tamable",
        "ageable",
        "merchant",
        "hostile",
        "golem",
        "boss",
        "aquatic",
        "flying",
        "special",
      ]),
    ),
    locomotion: z.enum(["ground", "aquatic", "flying", "amphibious", "special"]),
    previewKey: namespacedKeySchema,
    equipmentSlots: z.array(z.enum(["head", "chest", "legs", "feet", "mainhand", "offhand"])),
    inventory: z.enum(["none", "cosmetic", "usable"]),
    combat: z.array(z.enum(["none", "passive", "defensive", "hunt"])),
    genericPropertyKeys: z.array(namespacedKeySchema),
  }),
  runtime: z.object({
    available: z.boolean(),
    minecraftVersion: z.string().min(1),
  }),
});

const npcPropertySchema = z.object({
  key: namespacedKeySchema,
  label: z.string().min(1),
  section: z.string().min(1),
  group: z.string().min(1),
  valueKind: z.enum([
    "flag",
    "boolean",
    "integer",
    "decimal",
    "text",
    "rich-text",
    "namespaced-key",
    "color",
    "list",
    "object",
  ]),
  support: z.enum(["editable", "derived", "read-only", "requires-capability", "unsupported-with-reason"]),
  sourceCapability: namespacedKeySchema,
  runtimeCost: z.enum(["constant", "event", "spatial-index", "bounded-periodic"]),
  description: z.string().optional(),
  reason: z.string().optional(),
  entityTypes: z.array(namespacedKeySchema).optional(),
  sinceMinecraft: z.string().optional(),
  constraints: constraintsSchema.optional(),
});

const npcCapabilitySchema = z.object({
  id: namespacedKeySchema,
  version: z.number().int(),
  available: z.boolean(),
  reason: z.string().optional(),
});

const registriesSchema = z.record(z.string().regex(NAMESPACED_KEY), z.array(namespacedKeySchema));
const registryConstraintsSchema = z.record(
  z.string().regex(NAMESPACED_KEY),
  z.record(
    z.string().regex(NAMESPACED_KEY),
    z.object({
      maxLevel: z.number().int().min(1).max(255).optional(),
      maxDurability: z.number().int().min(0).max(2_147_483_647).optional(),
    }),
  ),
);

function hasUniqueKeys(entries: readonly { key: string }[]): boolean {
  return new Set(entries.map((entry) => entry.key)).size === entries.length;
}

const contentCapabilityCatalogSchema: z.ZodType<ContentCapabilityCatalog> = z.object({
  schemaVersion: z.literal(1),
  minecraftVersion: z.string().min(1),
  paperVersion: z.string().min(1),
  hash: z.string().regex(SHA_256),
  generatedAt: z.string().min(1),
  properties: z
    .array(contentPropertySchema)
    .length(PAPER_1_21_4_PROPERTY_CATALOG.length)
    .refine(hasUniqueKeys, "Property keys must be unique"),
  registries: registriesSchema,
  registryConstraints: registryConstraintsSchema.optional(),
  capabilities: z.array(contentCapabilitySchema),
});

const canonicalEntityTypes = NPC_ENTITY_TYPE_CATALOG.map((descriptor) => descriptor.key);

const npcCapabilityCatalogSchema: z.ZodType<NpcCapabilityCatalog> = z.object({
  schemaVersion: z.literal(1),
  minecraftVersion: z.literal(NPC_ENTITY_TYPE_MINECRAFT_VERSION),
  provider: z.string().min(1),
  providerVersion: z.string().min(1),
  hash: z.string().regex(SHA_256),
  generatedAt: z.string().min(1),
  entityTypeCatalogVersion: z.literal(NPC_ENTITY_TYPE_CATALOG_VERSION),
  entityTypeCatalogHash: z.literal(NPC_ENTITY_TYPE_CATALOG_HASH),
  entityTypeDescriptors: z
    .array(npcEntityTypeSchema)
    .length(NPC_ENTITY_TYPE_CATALOG.length)
    .refine(
      (descriptors) => isDeepStrictEqual(descriptors, NPC_ENTITY_TYPE_CATALOG),
      "Entity type descriptors do not match the canonical catalog",
    ),
  entityTypes: z
    .array(namespacedKeySchema)
    .length(canonicalEntityTypes.length)
    .refine(
      (entityTypes) => isDeepStrictEqual(entityTypes, canonicalEntityTypes),
      "Entity type keys do not match the canonical catalog",
    ),
  properties: z
    .array(npcPropertySchema)
    .length(NPC_CAPABILITY_CATALOG.length)
    .refine(hasUniqueKeys, "Property keys must be unique"),
  registries: registriesSchema,
  capabilities: z.array(npcCapabilitySchema),
});

export type CatalogParseResult<T> = { success: true; data: T } | { success: false; reason: string };

function parse<T>(schema: z.ZodType<T>, input: unknown): CatalogParseResult<T> {
  const result = schema.safeParse(input);
  if (result.success) return { success: true, data: result.data };

  const reason = result.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "catalog"}: ${issue.message}`)
    .join("; ");
  return { success: false, reason };
}

export function parseContentCapabilityCatalog(input: unknown): CatalogParseResult<ContentCapabilityCatalog> {
  return parse(contentCapabilityCatalogSchema, input);
}

export function parseNpcCapabilityCatalog(input: unknown): CatalogParseResult<NpcCapabilityCatalog> {
  return parse(npcCapabilityCatalogSchema, input);
}
