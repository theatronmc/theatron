import { z } from "zod";
import {
  MODULE_TYPE,
  STANCES,
  POSES,
  NAMEPLATE_COLORS,
  MOJANG_USERNAME_PATTERN,
  PRESET_SKIN_KEY_PATTERN,
  POPULATION_GENERIC_NAME_DEFAULT,
  POPULATION_GENERIC_NAME_MAX,
  POPULATION_PROFILES_MAX,
  type Equipment,
  type Goal,
  type InventoryEntry,
  type Nameplate,
  type PatrolRoute,
  type PopulationProfileField,
} from "@apeyron-engineering/shared-types";
import type { ModuleSpec } from "engine/modules/authoring/modules/module.ts";
import {
  npcScalePropertyIsValid,
  normalizeNpcScaleProperties,
} from "engine/modules/authoring/schemas/npc-scale.schema.ts";

const namespacedKey = z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/);
const npcPropertyValueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flag") }).strict(),
  z.object({ type: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ type: z.literal("integer"), value: z.number().int() }).strict(),
  z.object({ type: z.literal("decimal"), value: z.number() }).strict(),
  z.object({ type: z.literal("text"), value: z.string() }).strict(),
  z.object({ type: z.literal("rich-text"), value: z.union([z.string(), z.array(z.string())]) }).strict(),
  z.object({ type: z.literal("namespaced-key"), value: namespacedKey }).strict(),
  z.object({ type: z.literal("color"), value: z.number().int().min(0).max(0xffffff) }).strict(),
  z.object({ type: z.literal("list"), value: z.array(z.unknown()) }).strict(),
  z.object({ type: z.literal("object"), value: z.record(z.string(), z.unknown()) }).strict(),
]);

const goalSchema = z.object({
  stance: z.enum(STANCES).default("ignore"),
  targets: z.array(z.string().max(64)).max(32).default([]),
  rangeBlocks: z.number().int().min(1).max(48).default(12),
  vulnerable: z.boolean().default(false),
  respawnEnabled: z.boolean().default(false),
  respawnSeconds: z.number().int().min(1).max(3600).default(30),
});

const DEFAULT_GOAL = {
  stance: "ignore" as const,
  targets: [] as string[],
  rangeBlocks: 12,
  vulnerable: false,
  respawnEnabled: false,
  respawnSeconds: 30,
};

const npcSkinSourceSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("mojang-account"),
      username: z.string().regex(MOJANG_USERNAME_PATTERN),
    })
    .strict(),
  z
    .object({
      type: z.literal("preset"),
      presetKey: z.string().regex(PRESET_SKIN_KEY_PATTERN),
    })
    .strict(),
]);

type GoalConforms = z.infer<typeof goalSchema> extends Goal ? true : never;
const _goalConforms: GoalConforms = true;

const inventoryEntrySchema = z.object({
  slot: z.number().int().min(0).max(35),
  key: z.string().min(1).max(120),
  amount: z.number().int().min(1).max(64).default(1),
});

type InventoryEntryConforms = z.infer<typeof inventoryEntrySchema> extends InventoryEntry ? true : never;
const _inventoryEntryConforms: InventoryEntryConforms = true;

const equipmentSchema = z
  .object({
    hand: z.string().max(120).nullable().default(null),
    offhand: z.string().max(120).nullable().default(null),
    head: z.string().max(120).nullable().default(null),
    chest: z.string().max(120).nullable().default(null),
    legs: z.string().max(120).nullable().default(null),
    feet: z.string().max(120).nullable().default(null),
  })
  .default({
    hand: null,
    offhand: null,
    head: null,
    chest: null,
    legs: null,
    feet: null,
  });

type EquipmentConforms = z.infer<typeof equipmentSchema> extends Equipment ? true : never;
const _equipmentConforms: EquipmentConforms = true;

const nameplateSchema = z
  .object({
    visible: z.boolean().default(true),
    lines: z
      .array(
        z.object({
          text: z.string().min(1).max(64),
          color: z.enum(NAMEPLATE_COLORS).default("white"),
        }),
      )
      .max(3)
      .default([]),
  })
  .nullable()
  .default(null);

type NameplateConforms = NonNullable<z.infer<typeof nameplateSchema>> extends Nameplate ? true : never;
const _nameplateConforms: NameplateConforms = true;

const inhabitantSchema = z
  .object({
    index: z.number().int().min(0).max(49),
    name: z.string().max(32).nullable().default(null),
    skin: z.string().max(32).nullable().default(null),
    skinSource: npcSkinSourceSchema.nullable().default(null),
    character: z.enum(["calm", "busy", "lazy", "social", "sentry"]).nullable().default(null),
    movement: z.enum(["roam", "idle", "patrol"]).nullable().default(null),
    speed: z.enum(["slow", "normal", "fast"]).nullable().default(null),
    pauseSeconds: z.number().int().min(0).max(120).nullable().default(null),
    equipment: equipmentSchema,
    lookClose: z.boolean().nullable().default(null),
    pose: z.enum(POSES).nullable().default(null),
    nameplate: nameplateSchema,
    goal: goalSchema.nullable().default(null),
    patrol: z
      .object({
        enabled: z.boolean().default(false),
        points: z
          .array(
            z.object({
              x: z.number(),
              y: z.number().nullable().default(null),
              z: z.number(),
            }),
          )
          .max(24)
          .default([]),
        pauseSeconds: z.number().int().min(0).max(120).default(2),
      })
      .nullable()
      .default(null),
    inventory: z.array(inventoryEntrySchema).max(36).default([]),
    properties: z.record(namespacedKey, npcPropertyValueSchema).optional(),
  })
  .superRefine((value, ctx) => {
    if (!npcScalePropertyIsValid(value.properties)) {
      ctx.addIssue({
        code: "custom",
        path: ["properties", "theatron:npc.appearance.scale"],
        message: "NPC scale must be a finite value between 0.0625 and 16",
      });
      return;
    }
    if (value.properties) value.properties = normalizeNpcScaleProperties(value.properties);
  });

type PatrolConforms = NonNullable<z.infer<typeof inhabitantSchema>["patrol"]> extends PatrolRoute ? true : never;
const _patrolConforms: PatrolConforms = true;

type ProfileFieldsConform = [keyof z.infer<typeof inhabitantSchema>] extends [PopulationProfileField]
  ? [PopulationProfileField] extends [keyof z.infer<typeof inhabitantSchema>]
    ? true
    : never
  : never;
const _profileFieldsConform: ProfileFieldsConform = true;

export const populationCrowdSchema = z.object({
  genericName: z.string().min(1).max(POPULATION_GENERIC_NAME_MAX).default(POPULATION_GENERIC_NAME_DEFAULT),
  goal: goalSchema.default(DEFAULT_GOAL),
  inhabitants: z.array(inhabitantSchema).max(POPULATION_PROFILES_MAX).default([]),
});

const populationRegionSchema = z.object({
  count: z.number().int().min(1).max(50).default(8),
  activity: z.enum(["always", "day", "night", "dusk_dawn", "custom"]).default("always"),
  activeFrom: z.number().int().min(0).max(24000).default(0),
  activeTo: z.number().int().min(0).max(24000).default(24000),
});

const { count, activity, activeFrom, activeTo } = populationRegionSchema.shape;
const { genericName, goal, inhabitants } = populationCrowdSchema.shape;

const populationConfigSchema = z.object({ count, genericName, activity, activeFrom, activeTo, goal, inhabitants });

export const populationModule: ModuleSpec = {
  type: MODULE_TYPE.POPULATION,
  label: "Population",
  hint: "Fill the area with walking NPCs that have a role and now and then stop and meet",
  category: "creatures",
  schemaVersion: 2,
  requiredCapabilities: ["npc"],
  targets: ["region"],
  schema: populationConfigSchema,
  authoredSchema: populationRegionSchema,
};
