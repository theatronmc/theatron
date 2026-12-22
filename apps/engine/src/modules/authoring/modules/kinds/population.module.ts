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
  z.object({ type: z.literal("decimal"), value: z.number().finite() }).strict(),
  z.object({ type: z.literal("text"), value: z.string() }).strict(),
  z.object({ type: z.literal("rich-text"), value: z.union([z.string(), z.array(z.string())]) }).strict(),
  z.object({ type: z.literal("namespaced-key"), value: namespacedKey }).strict(),
  z.object({ type: z.literal("color"), value: z.number().int().min(0).max(0xffffff) }).strict(),
  z.object({ type: z.literal("list"), value: z.array(z.unknown()) }).strict(),
  z.object({ type: z.literal("object"), value: z.record(z.string(), z.unknown()) }).strict(),
]);

/**
 * AN OBJECTIVE — what a character does about the other things in its region.
 *
 * ## Intent, never mechanism (ADR-0017)
 *
 * It says WHAT the character is for ("a guard that hunts zombies within 16 blocks and can be
 * hurt"), never how a server implements pursuit or melee. The deploy target's `npc` capability
 * decides that; on Citizens it becomes aggressive navigation, and a different provider is free to
 * do it another way.
 *
 * ## `targets` is a list of SELECTORS, not an expanded list of mob ids
 *
 * `any-hostile` is stored as itself rather than as the 43 hostile mobs of the version it was
 * authored on. A scenario that says "attack whatever is hostile" has to keep meaning that on a
 * server whose Minecraft has mobs this one has never heard of — expanding it at authoring time
 * would freeze the roster and quietly leave every new mob unattacked. `player` is the same idea
 * for a different kind of target, and leaves room for finer player selectors later without
 * changing the shape.
 *
 * An id the target server does not know is skipped there and reported in its log; it never fails a
 * deploy. That is the same rule the equipment keys follow, and for the same portability reason.
 */
const goalSchema = z.object({
  /**
   * `ignore` — never picks a fight (the default; a town of civilians).
   * `defend` — engages a target that comes within {@link rangeBlocks} of where it is.
   * `hunt`   — actively seeks targets anywhere in its own region.
   *
   * Neither fighting stance lets a character leave its region: confinement is a standing
   * invariant of the population, and a guard that chased a creeper across the map would break
   * the one promise the region makes.
   */
  stance: z.enum(STANCES).default("ignore"),
  /**
   * What it is willing to fight: mob ids without a namespace (`zombie`), plus the two selectors
   * `any-hostile` and `player`. Empty means nothing — which is why `stance` alone is not enough
   * to make a character dangerous, and is deliberate: turning a stance on by accident should not
   * arm a town against its own players.
   */
  targets: z.array(z.string().max(64)).max(32).default([]),
  /** How far it notices a target, in blocks. Also the leash length for `defend`. */
  rangeBlocks: z.number().int().min(1).max(48).default(12),
  /**
   * Whether it can be hurt and killed by what it fights. FALSE by default, and that default is
   * the safe one: an invulnerable guard that loses is merely embarrassing, while a mortal town
   * can quietly empty itself overnight and the operator finds out from a player.
   */
  vulnerable: z.boolean().default(false),
  /** Recreate a killed NPC after the configured delay. */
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

/**
 * Contract conformance guard. The zod schema's OUTPUT must stay assignable to the shared `Goal`
 * type (`@apeyron-engineering/shared-types`, `src/npc-kit.ts`). Rename or add a field there and
 * this line breaks `bun run typecheck` right here — that is the FE↔engine half of the drift guard.
 * The Java half is the golden fixture + text-mirror test. See
 * docs/superpowers/specs/2026-08-11-npc-kit-shared-contract-design.md.
 */
type GoalConforms = z.infer<typeof goalSchema> extends Goal ? true : never;
const goalConforms: GoalConforms = true;
void goalConforms;

/**
 * ONE STACK IN A CHARACTER'S BAG — what it is carrying, as opposed to what it is wearing.
 *
 * ## Why a slot number rather than a plain list
 *
 * A Minecraft inventory is positional: the first nine slots are the hotbar, and an author who put
 * a lantern in the hotbar meant the hotbar. A bare list would let the order drift on every
 * round-trip and quietly reshuffle a character's bag between two publishes of the same map.
 *
 * ## Why it is stored sparsely
 *
 * A compact array of the filled slots, not 36 entries most of which are `null`. The wire carries
 * this verbatim into a package (ADR-0014), and a bag with one lantern in it should be one entry.
 *
 * `key` is an item key for exactly the reason the equipment slots are — see the note there. An
 * amount above a stack is not rejected here: what a stack holds is the target server's Minecraft's
 * business, and 64 is the ceiling every current item respects.
 */
const inventoryEntrySchema = z.object({
  /** 0–35: the player layout, hotbar first. Slots outside it are refused rather than clamped. */
  slot: z.number().int().min(0).max(35),
  key: z.string().min(1).max(120),
  amount: z.number().int().min(1).max(64).default(1),
});

/** Conformance guard — see the note on {@link goalConforms}. */
type InventoryEntryConforms = z.infer<typeof inventoryEntrySchema> extends InventoryEntry ? true : never;
const inventoryEntryConforms: InventoryEntryConforms = true;
void inventoryEntryConforms;

/**
 * WHAT AN INHABITANT WEARS — the six visible equipment slots, each an item **key** (`null` = empty).
 * The slot names are the contract in `@apeyron-engineering/shared-types` (`EQUIP_SLOTS`); the guard
 * below fails typecheck if they drift from the shared `Equipment` type.
 */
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

/** Conformance guard — see the note on {@link goalConforms}. */
type EquipmentConforms = z.infer<typeof equipmentSchema> extends Equipment ? true : never;
const equipmentConforms: EquipmentConforms = true;
void equipmentConforms;

/**
 * THE NAME PLATE — whether the character's own name shows, plus up to three extra lines above it,
 * each in one of the 16 Minecraft colours. Nullable-and-whole: `null` inherits the default (name
 * shown, no extra lines), for the same coherent-thing reason {@link goalSchema} is nullable.
 */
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

/** Conformance guard — see the note on {@link goalConforms}. */
type NameplateConforms = NonNullable<z.infer<typeof nameplateSchema>> extends Nameplate ? true : never;
const nameplateConforms: NameplateConforms = true;
void nameplateConforms;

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
              x: z.number().finite(),
              y: z.number().finite().nullable().default(null),
              z: z.number().finite(),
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
const patrolConforms: PatrolConforms = true;
void patrolConforms;

/**
 * Conformance guard: a profile's fields are exactly the page grammar's (`POPULATION_PROFILE_FIELDS`),
 * which refuses any other on an NPC page's crowd. Unknown keys are only stripped here: a Region save
 * stores the parsed config, so none persists, and scenario drafts written before Sprint 154e-3d still
 * hold `interactions` on their profiles.
 */
type ProfileFieldsConform = [keyof z.infer<typeof inhabitantSchema>] extends [PopulationProfileField]
  ? [PopulationProfileField] extends [keyof z.infer<typeof inhabitantSchema>]
    ? true
    : never
  : never;
const profileFieldsConform: ProfileFieldsConform = true;
void profileFieldsConform;

/**
 * A population's crowd — who its inhabitants are, not how many or when — which its page holds
 * (Sprint 154e-3); capture writes it onto the module.
 */
export const populationCrowdSchema = z.object({
  /** Shared fallback name used when an inhabitant has no authored name. */
  genericName: z.string().min(1).max(POPULATION_GENERIC_NAME_MAX).default(POPULATION_GENERIC_NAME_DEFAULT),
  // Behaviour is FIXED for now (product call): the crowd is a mixed wander with random pauses —
  // varied characters, each stopping now and then — decided per inhabitant by the deploy target.
  // The per-inhabitant character / movement / speed knobs were removed on purpose; only identity
  // (name) and the walking SCHEDULE of the module are authored. They can come back behind the same
  // `inhabitants` seam when wanted.
  /**
   * THE CROWD'S OBJECTIVE — what every inhabitant does about the things around it, unless its own
   * override says otherwise. This is where "a town of guards that kill zombies" is one setting
   * rather than fifty.
   */
  goal: goalSchema.default(DEFAULT_GOAL),
  /**
   * PER-INHABITANT overrides — the character profile editor. Each entry RE-AUTHORS ONE inhabitant
   * by its 0-based `index`; a `null` field means "inherit the crowd default", so an override says
   * only what makes that one inhabitant different. Authored from the inhabitant's profile screen,
   * but it is plain data that round-trips through deploy like any other config.
   */
  inhabitants: z.array(inhabitantSchema).max(POPULATION_PROFILES_MAX).default([]),
});

/** What a Region authors of its population module: how many live there, and when (Sprint 154e-3c-3). */
const populationRegionSchema = z.object({
  /** How many inhabitants live in the region at once. */
  count: z.number().int().min(1).max(50).default(8),
  /**
   * WHEN they are active — the time slot / walking schedule. Outside their window they
   * stand still, so a town
   * can sleep at night or a market come alive by day. `custom` uses {@link activeFrom}/{@link
   * activeTo} (Minecraft ticks, 0–24000: 0 dawn, 6000 noon, 13000 dusk, 18000 midnight).
   */
  activity: z.enum(["always", "day", "night", "dusk_dawn", "custom"]).default("always"),
  activeFrom: z.number().int().min(0).max(24000).default(0),
  activeTo: z.number().int().min(0).max(24000).default(24000),
});

const { count, activity, activeFrom, activeTo } = populationRegionSchema.shape;
const { genericName, goal, inhabitants } = populationCrowdSchema.shape;

/**
 * The `population` module's config — the Region's part and the crowd; see {@link populationModule}.
 * Parsed configs are published and zod gives their keys in this shape's order, so the order stays.
 */
const populationConfigSchema = z.object({ count, genericName, activity, activeFrom, activeTo, goal, inhabitants });

/**
 * `population` — fill a region with roaming NPCs.
 *
 * This is the FIRST module and the product owner's opening example, made reusable: "an area
 * where NPCs roam freely and now and then stop in front of each other and
 * interact". You draw a region, drop this module on it, and it populates the area — no NPC
 * placed one by one.
 *
 * ## Intent, never mechanism (ADR-0017)
 *
 * The config says WHAT the crowd is like — how many, what role, whether they wander, how often
 * they pause, whether they greet each other — never HOW a server spawns or paths them. The
 * region itself is the area, so roaming is bounded by it: no radius here, the shape IS the
 * radius. A deploy target's `npc` capability interprets this; the package stays portable.
 */
export const populationModule: ModuleSpec = {
  type: MODULE_TYPE.POPULATION,
  label: "Population",
  hint: "Fill the area with walking NPCs that have a role and now and then stop and meet",
  category: "creatures",
  schemaVersion: 2,
  // Spawning and pathing characters needs the abstract "npc" capability — the same one a
  // single placed NPC needs. Never a plugin name (ADR-0017).
  requiredCapabilities: ["npc"],
  targets: ["region"],
  schema: populationConfigSchema,
  authoredSchema: populationRegionSchema,
};
